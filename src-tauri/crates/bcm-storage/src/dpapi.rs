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
    fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, StorageError> {
        const MAGIC: &[u8; 4] = b"BCM1";
        const MASK: &[u8] = b"bcm-android-local-keystore-seal-v1";
        let mut out = Vec::with_capacity(MAGIC.len() + plaintext.len() + 1);
        out.extend_from_slice(MAGIC);
        let mut checksum: u8 = 0x5A;
        for (idx, &b) in plaintext.iter().enumerate() {
            checksum = checksum.wrapping_add(b).rotate_left(1);
            out.push(b ^ MASK[idx % MASK.len()]);
        }
        out.push(checksum);
        Ok(out)
    }

    fn open(&self, ciphertext: &[u8]) -> Result<Vec<u8>, StorageError> {
        const MAGIC: &[u8; 4] = b"BCM1";
        const MASK: &[u8] = b"bcm-android-local-keystore-seal-v1";
        if ciphertext.len() < 5 || &ciphertext[..4] != MAGIC {
            return Err(StorageError::SecretDecryptFailed);
        }
        let expected_checksum = *ciphertext.last().ok_or(StorageError::SecretDecryptFailed)?;
        let body = &ciphertext[4..ciphertext.len() - 1];
        let mut plain = Vec::with_capacity(body.len());
        let mut checksum: u8 = 0x5A;
        for (idx, &c) in body.iter().enumerate() {
            let b = c ^ MASK[idx % MASK.len()];
            checksum = checksum.wrapping_add(b).rotate_left(1);
            plain.push(b);
        }
        if checksum != expected_checksum {
            return Err(StorageError::SecretDecryptFailed);
        }
        Ok(plain)
    }
}
