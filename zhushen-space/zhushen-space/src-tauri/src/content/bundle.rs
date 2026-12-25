use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::{Cursor, Read},
};
use zip::ZipArchive;

const BAD_SIGNATURE: &str = "内容清单签名验证失败，已保留当前版本";
const MAX_FILES: usize = 4096;
const MAX_EXPANDED: u64 = 192 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Payload {
    schema: u8,
    platform: String,
    shell: String,
    revision: u64,
    size: usize,
    sha256: String,
    notes: String,
}

#[derive(Clone)]
pub(super) struct Offer {
    pub info: Info,
    pub envelope: Vec<u8>,
    pub sha256: String,
}

pub(super) struct Prepared {
    pub revision: u64,
    pub envelope: Vec<u8>,
    pub archive: Vec<u8>,
    pub files: Files,
}

fn decode(text: &str) -> Result<String> {
    let bytes = STANDARD.decode(text.trim()).map_err(|_| BAD_SIGNATURE)?;
    String::from_utf8(bytes).map_err(|_| BAD_SIGNATURE.into())
}

pub(super) fn verify_signature(key: &str, signature: &str, bytes: &[u8]) -> Result<()> {
    let key = PublicKey::decode(&decode(key)?).map_err(|_| BAD_SIGNATURE)?;
    let sig = Signature::decode(&decode(signature)?).map_err(|_| BAD_SIGNATURE)?;
    let mut verifier = key.verify_stream(&sig).map_err(|_| BAD_SIGNATURE)?;
    verifier.update(bytes);
    verifier.finalize().map_err(|_| BAD_SIGNATURE.into())
}

impl Offer {
    pub fn verify(envelope: Vec<u8>) -> Result<Self> {
        if envelope.len() > MAX_ENVELOPE {
            return Err(INVALID.into());
        }
        let doc: Envelope = serde_json::from_slice(&envelope).map_err(|_| INVALID)?;
        let bytes = STANDARD.decode(doc.payload).map_err(|_| INVALID)?;
        // 必须先验证原始字节。文件大小、下载版本及哈希只能来自同一个签名载荷。
        verify_signature(include_str!("../../updater.pub"), &doc.signature, &bytes)?;
        Self::parse(envelope, &bytes)
    }

    pub(super) fn parse(envelope: Vec<u8>, bytes: &[u8]) -> Result<Self> {
        let p: Payload = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
        if p.schema != 1
            || p.platform != "windows"
            || p.shell != SHELL
            || !(1..=MAX_REVISION).contains(&p.revision)
            || !(1..=MAX_ZIP).contains(&p.size)
            || p.sha256.len() != 64
            || !p
                .sha256
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return Err(INVALID.into());
        }
        Ok(Self {
            info: Info {
                revision: p.revision,
                size: p.size,
                notes: p.notes.chars().take(1500).collect(),
            },
            envelope,
            sha256: p.sha256,
        })
    }

    pub fn filename(&self) -> String {
        format!("Lunhui-{SHELL}-r{}-windows.zip", self.info.revision)
    }

    pub fn url(&self) -> String {
        format!(
            "{}/download/content-v{SHELL}-r{}/{}",
            crate::updates::ORIGIN,
            self.info.revision,
            self.filename()
        )
    }

    pub fn prepare(self, archive: Vec<u8>) -> Result<Prepared> {
        if archive.len() != self.info.size
            || crate::updates::hex(&Sha256::digest(&archive)) != self.sha256
        {
            return Err("内容包大小或 SHA-256 校验不符".into());
        }
        let files = unpack(&archive, self.info.revision)?;
        Ok(Prepared {
            revision: self.info.revision,
            envelope: self.envelope,
            archive,
            files,
        })
    }
}

fn valid_path(name: &str) -> bool {
    let first = name.split('/').next().unwrap_or_default();
    name.len() <= 4096
        && !name.contains(['\\', ':', '?', '#', '<', '>', '|', '"', '*', '\u{fffd}'])
        && !name.chars().any(char::is_control)
        && name
            .split('/')
            .all(|part| !part.is_empty() && !part.ends_with(['.', ' ']))
        && !include_str!("../../resources.txt")
            .split_whitespace()
            .any(|dir| dir.eq_ignore_ascii_case(first))
}

pub(super) fn unpack(bytes: &[u8], revision: u64) -> Result<Files> {
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| BAD_ZIP)?;
    if !(1..=MAX_FILES).contains(&zip.len()) || zip.has_overlapping_files().map_err(|_| BAD_ZIP)? {
        return Err(BAD_ZIP.into());
    }
    let mut names = HashSet::new();
    let mut files = Files::new();
    let mut remaining = MAX_EXPANDED;
    for i in 0..zip.len() {
        let item = zip.by_index(i).map_err(|_| BAD_ZIP)?;
        let name = std::str::from_utf8(item.name_raw())
            .map_err(|_| BAD_ZIP)?
            .to_owned();
        let size = item.size();
        if size > remaining
            || !item.is_file()
            || item.encrypted()
            || item.enclosed_name().is_none()
            || !valid_path(&name)
            || !names.insert(name.to_lowercase())
        {
            return Err(BAD_ZIP.into());
        }
        let mut data = Vec::new();
        data.try_reserve_exact(size as usize).map_err(|_| BAD_ZIP)?;
        item.take(size + 1)
            .read_to_end(&mut data)
            .map_err(|_| BAD_ZIP)?;
        if data.len() as u64 != size {
            return Err(BAD_ZIP.into());
        }
        remaining -= size;
        files.insert(name, data);
    }
    let html = std::str::from_utf8(files.get("index.html").ok_or(BAD_ZIP)?).map_err(|_| BAD_ZIP)?;
    let marker = format!(r#"<meta name="lunhui-revision" content="{revision}""#);
    if !html.contains(&marker) {
        return Err("内容入口未标记正确版本".into());
    }
    Ok(files)
}
