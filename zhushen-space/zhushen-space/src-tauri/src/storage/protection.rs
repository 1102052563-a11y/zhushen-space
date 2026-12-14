//! Current-user DPAPI protection for persisted state. No plaintext fallback.
use super::Result;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::Value;

const PREFIX: &str = "dpapi:v1:";

#[cfg(windows)]
fn dpapi(bytes: &[u8], decrypt: bool) -> Result<Vec<u8>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().map_err(|_| "待保护的数据过大")?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: Both APIs use input only for reading during this call. No prompts,
    // optional entropy, description or machine-wide access are requested.
    let ok = unsafe {
        if decrypt {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
    };
    if ok == 0 {
        let error = std::io::Error::last_os_error();
        let message = if decrypt {
            "无法解密本地数据，请使用创建该数据的 Windows 用户配置文件，并检查文件是否损坏"
        } else {
            "Windows 无法加密本地数据，已取消写入"
        };
        return Err(format!("{message}（{error}）").into());
    }
    if output.pbData.is_null() {
        return Err("Windows 未返回有效的加密或解密结果".into());
    }
    let len = output.cbData as usize;
    // SAFETY: A successful call returns a LocalAlloc buffer of exactly cbData
    // initialized bytes. Copy before clearing and releasing the OS-owned memory.
    let result = unsafe {
        let copy = std::slice::from_raw_parts(output.pbData, len).to_vec();
        if decrypt {
            for i in 0..len {
                output.pbData.add(i).write_volatile(0);
            }
        }
        LocalFree(output.pbData.cast());
        copy
    };
    Ok(result)
}

#[cfg(not(windows))]
fn dpapi(_: &[u8], _: bool) -> Result<Vec<u8>> {
    Err("本地数据保护需要 Windows DPAPI，当前系统不支持".into())
}

pub(crate) fn protect(bytes: &[u8]) -> Result<Vec<u8>> {
    dpapi(bytes, false)
}

pub(crate) fn unprotect(bytes: &[u8]) -> Result<Vec<u8>> {
    dpapi(bytes, true)
}

pub(super) fn seal(plain: &str) -> Result<String> {
    let mut cipher = String::from(PREFIX);
    STANDARD.encode_string(protect(plain.as_bytes())?, &mut cipher);
    Ok(cipher)
}

pub(super) fn open(cipher: &str) -> Result<String> {
    let payload = cipher
        .strip_prefix(PREFIX)
        .filter(|s| !s.is_empty())
        .ok_or("本地数据未加密或加密版本不受支持，已停止加载")?;
    let bytes = STANDARD
        .decode(payload)
        .map_err(|_| "本地密文格式错误，已停止加载")?;
    String::from_utf8(unprotect(&bytes)?).map_err(|_| "本地数据解密后编码无效".into())
}

// Include older, nested snapshots as well as the main and undo snapshots.
// Chat, archive and image payloads are independent of the store map.
fn collect_stores<'a>(node: &'a mut Value, fields: &mut Vec<&'a mut Value>) {
    match node {
        Value::Object(map) => {
            for (key, child) in map {
                match key.as_str() {
                    "stores" => fields.push(child),
                    "messages" | "images" | "narrativeArchive" => {}
                    _ => collect_stores(child, fields),
                }
            }
        }
        Value::Array(items) => {
            for child in items {
                collect_stores(child, fields);
            }
        }
        _ => {}
    }
}

fn transform_slot(slot: &mut Value, transform: fn(&Value) -> Result<Value>) -> Result<()> {
    let data = slot.get("data").ok_or("缺少存档数据")?;
    if data.get("stores").is_none() {
        return Err("缺少存档状态".into());
    }
    if data
        .get("undo")
        .is_some_and(|u| !u.is_null() && u.get("stores").is_none())
    {
        return Err("缺少回退点状态".into());
    }
    let mut fields = Vec::new();
    collect_stores(slot, &mut fields);
    // Stage all replacements first, so even a damaged undo leaves the caller's
    // slot unchanged. Large message and image arrays are never cloned.
    let replacements = fields
        .iter()
        .map(|v| transform(v))
        .collect::<Result<Vec<_>>>()?;
    for (field, value) in fields.into_iter().zip(replacements) {
        *field = value;
    }
    Ok(())
}

pub(super) fn seal_slot(slot: &mut Value) -> Result<()> {
    transform_slot(slot, |value| {
        if !value.is_object() {
            return Err("存档状态格式无效，已取消写入".into());
        }
        Ok(Value::String(seal(&serde_json::to_string(value)?)?))
    })
}

pub(super) fn open_slot(slot: &mut Value) -> Result<()> {
    transform_slot(slot, |value| {
        let cipher = value.as_str().ok_or("存档状态缺少密文，已停止加载")?;
        let stores: Value =
            serde_json::from_str(&open(cipher)?).map_err(|_| "存档状态解密后内容损坏")?;
        if !stores.is_object() {
            return Err("存档状态解密后格式无效".into());
        }
        Ok(stores)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rejects_unprotected_or_malformed_values() {
        for bad in [
            "plain",
            "dpapi:v2:AAAA",
            "dpapi:v1:",
            "dpapi:v1:!!",
            "dpapi:v1:AAAA",
        ] {
            assert!(open(bad).is_err());
        }
        let mut plain = json!({"data":{"stores":{"drpg-settings":"plain"}}});
        assert!(open_slot(&mut plain).is_err());
        assert!(seal_slot(&mut json!({"data":{}})).is_err());
        assert!(seal_slot(&mut json!({"data":{"stores":"already sealed"}})).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn protects_binary_and_utf8_with_current_user() {
        let raw = b"\0\xff\x80\xfc\x0a";
        let cipher = protect(raw).unwrap();
        assert_ne!(cipher, raw);
        assert_eq!(unprotect(&cipher).unwrap(), raw);
        assert!(unprotect(&cipher[..cipher.len() / 2]).is_err());
        let plain = "LZ Unicode 压缩数据🌌\0换行\n";
        let sealed = seal(plain).unwrap();
        assert!(sealed.starts_with(PREFIX));
        assert!(!sealed.contains(plain));
        assert_eq!(open(&sealed).unwrap(), plain);
    }

    #[cfg(windows)]
    #[test]
    fn snapshots_round_trip_without_touching_messages_or_images() {
        let slot = json!({
            "id":"main",
            "data":{
                "stores":{"drpg-settings":"test-secret-current"},
                "undo":{"stores":{"drpg-misc":"test-secret-undo"},"messages":[{"text":"旧剧情"}]},
                "history":[{"data":{"stores":{"drpg-settings":"test-secret-history"}}}],
                "messages":[{"text":"剧情","stores":"part of a message"}],
                "images":{"B1":"picture"}
            }
        });
        let mut encoded = slot.clone();
        seal_slot(&mut encoded).unwrap();
        assert!(!encoded.to_string().contains("test-secret-"));
        assert_eq!(encoded["data"]["messages"], slot["data"]["messages"]);
        assert_eq!(encoded["data"]["images"], slot["data"]["images"]);
        let mut broken = encoded.clone();
        broken["data"]["undo"]["stores"] = json!({});
        let before = broken.clone();
        assert!(open_slot(&mut broken).is_err());
        assert_eq!(broken, before);
        open_slot(&mut encoded).unwrap();
        assert_eq!(encoded, slot);
    }

    #[cfg(not(windows))]
    #[test]
    fn unsupported_platform_does_not_write_plaintext() {
        assert!(seal("secret").is_err());
        assert!(protect(b"secret").is_err());
        assert!(unprotect(b"secret").is_err());
    }
}
