use crate::{SecretCipher, StorageError};

pub struct DpapiCipher;

#[cfg(windows)]
impl SecretCipher for DpapiCipher {
    fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, StorageError> {
        use std::ptr;
        use windows_sys::Win32::Foundation::LocalFree;
        use windows_sys::Win32::Security::Cryptography::{
            CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        };

        let len = u32::try_from(plaintext.len()).map_err(|_| StorageError::SecretEncryptFailed)?;
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: len,
            pbData: if plaintext.is_empty() {
                ptr::null_mut()
            } else {
                plaintext.as_ptr() as *mut u8
            },
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };

        // SAFETY: `in_blob` points to valid `plaintext` slice for duration of FFI call;
        // Windows allocates `out_blob.pbData` via LocalAlloc on success, freed below via LocalFree.
        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                ptr::null(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 {
            return Err(StorageError::SecretEncryptFailed);
        }

        let out = unsafe {
            let bytes = if out_blob.cbData == 0 || out_blob.pbData.is_null() {
                Vec::new()
            } else {
                std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec()
            };
            if !out_blob.pbData.is_null() {
                LocalFree(out_blob.pbData as _);
            }
            bytes
        };
        Ok(out)
    }

    fn open(&self, ciphertext: &[u8]) -> Result<Vec<u8>, StorageError> {
        use std::ptr;
        use windows_sys::Win32::Foundation::LocalFree;
        use windows_sys::Win32::Security::Cryptography::{
            CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        };

        if ciphertext.is_empty() {
            return Err(StorageError::SecretDecryptFailed);
        }
        let len = u32::try_from(ciphertext.len()).map_err(|_| StorageError::SecretDecryptFailed)?;
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: len,
            pbData: ciphertext.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };

        // SAFETY: `in_blob` points to valid `ciphertext` slice; output buffer freed via LocalFree.
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 {
            return Err(StorageError::SecretDecryptFailed);
        }

        let out = unsafe {
            let bytes = if out_blob.cbData == 0 || out_blob.pbData.is_null() {
                Vec::new()
            } else {
                std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec()
            };
            if !out_blob.pbData.is_null() {
                LocalFree(out_blob.pbData as _);
            }
            bytes
        };
        Ok(out)
    }
}

#[cfg(not(windows))]
impl SecretCipher for DpapiCipher {
    fn seal(&self, _plaintext: &[u8]) -> Result<Vec<u8>, StorageError> {
        Err(StorageError::SecretEncryptFailed)
    }

    fn open(&self, _ciphertext: &[u8]) -> Result<Vec<u8>, StorageError> {
        Err(StorageError::SecretDecryptFailed)
    }
}

pub struct LocalKeyAeadCipher {
    key: ring::aead::LessSafeKey,
    rng: ring::rand::SystemRandom,
}

impl LocalKeyAeadCipher {
    pub fn from_key_bytes(key_bytes: &[u8; 32]) -> Result<Self, StorageError> {
        let unbound = ring::aead::UnboundKey::new(&ring::aead::CHACHA20_POLY1305, key_bytes)
            .map_err(|_| StorageError::SecretEncryptFailed)?;
        Ok(Self {
            key: ring::aead::LessSafeKey::new(unbound),
            rng: ring::rand::SystemRandom::new(),
        })
    }

    pub fn ephemeral() -> Result<Self, StorageError> {
        use ring::rand::SecureRandom;
        let rng = ring::rand::SystemRandom::new();
        let mut key_bytes = [0u8; 32];
        rng.fill(&mut key_bytes)
            .map_err(|_| StorageError::SecretEncryptFailed)?;
        let res = Self::from_key_bytes(&key_bytes);
        key_bytes.fill(0);
        res
    }

    pub fn from_or_create_key_file(key_path: &std::path::Path) -> Result<Self, StorageError> {
        use ring::rand::SecureRandom;
        use std::io::Write;

        if std::fs::symlink_metadata(key_path).is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(key_path, std::fs::Permissions::from_mode(0o600));
            }
            if let Ok(mut raw) = std::fs::read(key_path) {
                if raw.len() == 32 {
                    let mut arr = [0u8; 32];
                    arr.copy_from_slice(&raw);
                    raw.fill(0);
                    let res = Self::from_key_bytes(&arr);
                    arr.fill(0);
                    return res;
                }
                raw.fill(0);
            }
            let _ = crate::quarantine_file_with_timestamp(key_path, crate::current_unix_ms());
            eprintln!("[bcm-storage] quarantined corrupted .master.key and regenerating clean key");
        }

        if let Some(parent) = key_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| StorageError::Sqlite(format!("create key dir: {e}")))?;
            }
        }

        let rng = ring::rand::SystemRandom::new();
        let mut key_bytes = [0u8; 32];
        rng.fill(&mut key_bytes)
            .map_err(|_| StorageError::SecretEncryptFailed)?;

        let tmp_seq = {
            static KEY_TMP_SEQ: std::sync::atomic::AtomicU64 =
                std::sync::atomic::AtomicU64::new(0);
            KEY_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        };
        let tmp_path = crate::sqlite_sidecar_path(
            key_path,
            &format!(".tmp.{}.{tmp_seq}", crate::current_unix_ms()),
        );
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut won_existing_key = false;
        let write_result = (|| -> Result<(), StorageError> {
            let mut file = opts
                .open(&tmp_path)
                .map_err(|_| StorageError::SecretEncryptFailed)?;
            file.write_all(&key_bytes)
                .and_then(|_| file.sync_all())
                .map_err(|_| StorageError::SecretEncryptFailed)?;
            drop(file);

            match std::fs::hard_link(&tmp_path, key_path) {
                Ok(()) => {
                    let _ = std::fs::remove_file(&tmp_path);
                    Ok(())
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    let _ = std::fs::remove_file(&tmp_path);
                    won_existing_key = true;
                    Ok(())
                }
                Err(_) => std::fs::rename(&tmp_path, key_path)
                    .map_err(|_| StorageError::SecretEncryptFailed),
            }
        })();
        if let Err(err) = write_result {
            let _ = std::fs::remove_file(&tmp_path);
            key_bytes.fill(0);
            return Err(err);
        }

        if won_existing_key {
            key_bytes.fill(0);
            if let Ok(mut raw) = std::fs::read(key_path) {
                if raw.len() == 32 {
                    let mut arr = [0u8; 32];
                    arr.copy_from_slice(&raw);
                    raw.fill(0);
                    let res = Self::from_key_bytes(&arr);
                    arr.fill(0);
                    return res;
                }
                raw.fill(0);
            }
            return Err(StorageError::SecretDecryptFailed);
        }

        let res = Self::from_key_bytes(&key_bytes);
        key_bytes.fill(0);
        res
    }
}

impl SecretCipher for LocalKeyAeadCipher {
    fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, StorageError> {
        use ring::aead::{Aad, Nonce, NONCE_LEN};
        use ring::rand::SecureRandom;

        let mut nonce_bytes = [0u8; NONCE_LEN];
        self.rng
            .fill(&mut nonce_bytes)
            .map_err(|_| StorageError::SecretEncryptFailed)?;

        let mut in_out = plaintext.to_vec();
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(b"bcm-v2-secret"),
                &mut in_out,
            )
            .map_err(|_| StorageError::SecretEncryptFailed)?;

        let mut out = Vec::with_capacity(NONCE_LEN + in_out.len());
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&in_out);
        Ok(out)
    }

    fn open(&self, ciphertext: &[u8]) -> Result<Vec<u8>, StorageError> {
        use ring::aead::{Aad, Nonce, CHACHA20_POLY1305, NONCE_LEN};

        if ciphertext.len() < NONCE_LEN + CHACHA20_POLY1305.tag_len() {
            return Err(StorageError::SecretDecryptFailed);
        }
        let mut nonce_bytes = [0u8; NONCE_LEN];
        nonce_bytes.copy_from_slice(&ciphertext[..NONCE_LEN]);
        let mut in_out = ciphertext[NONCE_LEN..].to_vec();
        let plain = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(b"bcm-v2-secret"),
                &mut in_out,
            )
            .map_err(|_| StorageError::SecretDecryptFailed)?;
        Ok(plain.to_vec())
    }
}

pub fn platform_cipher_for_db(
    db_path: &std::path::Path,
) -> Result<std::sync::Arc<dyn SecretCipher>, StorageError> {
    #[cfg(windows)]
    {
        let _ = db_path;
        Ok(std::sync::Arc::new(DpapiCipher))
    }
    #[cfg(not(windows))]
    {
        let key_path = db_path.with_extension("master.key");
        Ok(std::sync::Arc::new(
            LocalKeyAeadCipher::from_or_create_key_file(&key_path)?,
        ))
    }
}

pub fn platform_cipher_in_memory() -> Result<std::sync::Arc<dyn SecretCipher>, StorageError> {
    #[cfg(windows)]
    {
        Ok(std::sync::Arc::new(DpapiCipher))
    }
    #[cfg(not(windows))]
    {
        Ok(std::sync::Arc::new(LocalKeyAeadCipher::ephemeral()?))
    }
}

pub fn secret_storage_backend_name() -> &'static str {
    #[cfg(windows)]
    {
        "Windows DPAPI (CryptProtectData)"
    }
    #[cfg(target_os = "android")]
    {
        "Android App Sandbox Keystore (ChaCha20-Poly1305)"
    }
    #[cfg(all(not(windows), not(target_os = "android")))]
    {
        "OS 0600 KeyFile (ChaCha20-Poly1305)"
    }
}
