use crate::{SecretCipher, StorageError};
use zeroize::Zeroizing;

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

    fn open(&self, ciphertext: &[u8]) -> Result<Zeroizing<Vec<u8>>, StorageError> {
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
                Zeroizing::new(Vec::new())
            } else {
                let slice =
                    std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
                let z = Zeroizing::new(slice.to_vec());
                std::ptr::write_bytes(out_blob.pbData, 0, out_blob.cbData as usize);
                z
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

    fn open(&self, _ciphertext: &[u8]) -> Result<Zeroizing<Vec<u8>>, StorageError> {
        Err(StorageError::SecretDecryptFailed)
    }
}

pub struct LocalKeyAeadCipher {
    key: ring::aead::LessSafeKey,
    rng: ring::rand::SystemRandom,
}

pub struct LocalKeyAeadInit {
    pub cipher: LocalKeyAeadCipher,
    pub created_new_key: bool,
    pub quarantined_corrupt_key: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MasterKeyStatus {
    pub created_new_key: bool,
    pub quarantined_corrupt_key: bool,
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
        let mut key_bytes = Zeroizing::new([0u8; 32]);
        rng.fill(key_bytes.as_mut_slice())
            .map_err(|_| StorageError::SecretEncryptFailed)?;
        Self::from_key_bytes(&key_bytes)
    }

    pub fn from_or_create_key_file(key_path: &std::path::Path) -> Result<Self, StorageError> {
        Ok(Self::from_or_create_key_file_with_status(key_path)?.cipher)
    }

    pub fn from_or_create_key_file_with_status(
        key_path: &std::path::Path,
    ) -> Result<LocalKeyAeadInit, StorageError> {
        Self::from_or_create_key_file_with_options_and_status(key_path, true)
    }

    pub(crate) fn from_or_create_key_file_with_options_and_status(
        key_path: &std::path::Path,
        allow_hard_link: bool,
    ) -> Result<LocalKeyAeadInit, StorageError> {
        use ring::rand::SecureRandom;
        use std::io::Write;

        let mut quarantined_corrupt_key = false;
        match std::fs::symlink_metadata(key_path) {
            Ok(_meta) => {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let mode = _meta.permissions().mode();
                    // Only strip group/other/exec bits; never grant owner r/w on an intentionally locked (e.g. 0o000/0o400) key file.
                    if (mode & 0o177) != 0 {
                        let _ = std::fs::set_permissions(
                            key_path,
                            std::fs::Permissions::from_mode(mode & 0o600),
                        );
                    }
                }
                match std::fs::read(key_path) {
                    Ok(raw_vec) => {
                        let raw = Zeroizing::new(raw_vec);
                        if raw.len() == 32 {
                            let mut arr = Zeroizing::new([0u8; 32]);
                            arr.copy_from_slice(&raw);
                            return Ok(LocalKeyAeadInit {
                                cipher: Self::from_key_bytes(&arr)?,
                                created_new_key: false,
                                quarantined_corrupt_key: false,
                            });
                        }
                        drop(raw);
                        if crate::quarantine_file_with_timestamp(
                            key_path,
                            crate::current_unix_ms(),
                        )
                        .is_none()
                        {
                            return Err(StorageError::Sqlite(
                                "failed to quarantine corrupted master key".into(),
                            ));
                        }
                        quarantined_corrupt_key = true;
                        eprintln!(
                            "[bcm-storage] quarantined corrupted .master.key and regenerating clean key"
                        );
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => {
                        return Err(StorageError::Sqlite(format!(
                            "read existing master key failed: {e}"
                        )));
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                return Err(StorageError::Sqlite(format!(
                    "stat existing master key failed: {e}"
                )));
            }
        }

        if let Some(parent) = key_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| StorageError::Sqlite(format!("create key dir: {e}")))?;
            }
        }

        let rng = ring::rand::SystemRandom::new();
        let mut key_bytes = Zeroizing::new([0u8; 32]);
        rng.fill(key_bytes.as_mut_slice())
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
            file.write_all(key_bytes.as_slice())
                .and_then(|_| file.sync_all())
                .map_err(|_| StorageError::SecretEncryptFailed)?;
            drop(file);

            if allow_hard_link {
                match std::fs::hard_link(&tmp_path, key_path) {
                    Ok(()) => {
                        let _ = std::fs::remove_file(&tmp_path);
                        return Ok(());
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                        let _ = std::fs::remove_file(&tmp_path);
                        won_existing_key = true;
                        return Ok(());
                    }
                    Err(_) => {}
                }
            }

            // Filesystem does not support hard_link (or fallback forced): guard rename via
            // exclusive `.lock` creation so concurrent initializers never overwrite an active key.
            let lock_path = crate::sqlite_sidecar_path(key_path, ".lock");
            let mut lock_acquired = false;
            for attempt in 0..20_u32 {
                let mut lock_opts = std::fs::OpenOptions::new();
                lock_opts.write(true).create_new(true);
                match lock_opts.open(&lock_path) {
                    Ok(_) => {
                        lock_acquired = true;
                        break;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                        let is_stale = std::fs::metadata(&lock_path)
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .and_then(|t| t.elapsed().ok())
                            .map(|age| age > std::time::Duration::from_secs(30))
                            .unwrap_or(false);
                        if is_stale {
                            let _ = std::fs::remove_file(&lock_path);
                            continue;
                        }
                        if attempt < 19 {
                            std::thread::sleep(std::time::Duration::from_millis(25));
                        }
                    }
                    Err(_) => break,
                }
            }
            if !lock_acquired {
                return Err(StorageError::SecretEncryptFailed);
            }
            let res = match std::fs::symlink_metadata(key_path) {
                Ok(_) => {
                    let _ = std::fs::remove_file(&tmp_path);
                    won_existing_key = true;
                    Ok(())
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    std::fs::rename(&tmp_path, key_path)
                        .map_err(|_| StorageError::SecretEncryptFailed)
                }
                Err(_) => Err(StorageError::SecretEncryptFailed),
            };
            let _ = std::fs::remove_file(&lock_path);
            res
        })();
        if let Err(err) = write_result {
            let _ = std::fs::remove_file(&tmp_path);
            return Err(err);
        }

        if won_existing_key {
            drop(key_bytes);
            let raw_vec = std::fs::read(key_path).map_err(|e| {
                StorageError::Sqlite(format!("read winning master key failed: {e}"))
            })?;
            let raw = Zeroizing::new(raw_vec);
            if raw.len() == 32 {
                let mut arr = Zeroizing::new([0u8; 32]);
                arr.copy_from_slice(&raw);
                return Ok(LocalKeyAeadInit {
                    cipher: Self::from_key_bytes(&arr)?,
                    created_new_key: false,
                    quarantined_corrupt_key,
                });
            }
            return Err(StorageError::SecretDecryptFailed);
        }

        Ok(LocalKeyAeadInit {
            cipher: Self::from_key_bytes(&key_bytes)?,
            created_new_key: true,
            quarantined_corrupt_key,
        })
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

        let mut in_out = Zeroizing::new(plaintext.to_vec());
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(b"bcm-v2-secret"),
                &mut *in_out,
            )
            .map_err(|_| StorageError::SecretEncryptFailed)?;

        let mut out = Vec::with_capacity(NONCE_LEN + in_out.len());
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&in_out);
        Ok(out)
    }

    fn open(&self, ciphertext: &[u8]) -> Result<Zeroizing<Vec<u8>>, StorageError> {
        use ring::aead::{Aad, Nonce, CHACHA20_POLY1305, NONCE_LEN};

        if ciphertext.len() < NONCE_LEN + CHACHA20_POLY1305.tag_len() {
            return Err(StorageError::SecretDecryptFailed);
        }
        let mut nonce_bytes = [0u8; NONCE_LEN];
        nonce_bytes.copy_from_slice(&ciphertext[..NONCE_LEN]);
        let mut in_out = Zeroizing::new(ciphertext[NONCE_LEN..].to_vec());
        let plain = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(b"bcm-v2-secret"),
                &mut in_out,
            )
            .map_err(|_| StorageError::SecretDecryptFailed)?;
        Ok(Zeroizing::new(plain.to_vec()))
    }
}

pub fn platform_cipher_for_db(
    db_path: &std::path::Path,
) -> Result<std::sync::Arc<dyn SecretCipher>, StorageError> {
    Ok(platform_cipher_for_db_with_status(db_path)?.0)
}

pub fn platform_cipher_for_db_with_status(
    db_path: &std::path::Path,
) -> Result<(std::sync::Arc<dyn SecretCipher>, MasterKeyStatus), StorageError> {
    #[cfg(windows)]
    {
        let _ = db_path;
        Ok((
            std::sync::Arc::new(DpapiCipher),
            MasterKeyStatus::default(),
        ))
    }
    #[cfg(not(windows))]
    {
        let key_path = db_path.with_extension("master.key");
        let init = LocalKeyAeadCipher::from_or_create_key_file_with_status(&key_path)?;
        Ok((
            std::sync::Arc::new(init.cipher),
            MasterKeyStatus {
                created_new_key: init.created_new_key,
                quarantined_corrupt_key: init.quarantined_corrupt_key,
            },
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
        "Android App Sandbox 0600 KeyFile (ChaCha20-Poly1305)"
    }
    #[cfg(all(not(windows), not(target_os = "android")))]
    {
        "OS 0600 KeyFile (ChaCha20-Poly1305)"
    }
}
