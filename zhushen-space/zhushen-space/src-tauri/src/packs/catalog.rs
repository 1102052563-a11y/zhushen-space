use super::{read_limited, write_atomic, Result};
use crate::updates::{client, ORIGIN};
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path, time::Duration};

pub(super) const LIMIT: u64 = 12 * 1024 * 1024;
pub(super) const FILE: &str = "resource-packs.json";
pub(super) const SIGNATURE: &str = "resource-packs.json.sig";
pub(super) const EMBEDDED: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/resource-packs.json"));
const BAD: &str = "资源清单格式不兼容或内容无效";
const INVALID: &str = "资源清单签名校验失败，已保留原清单";

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Entry {
    pub path: String,
    pub offset: u64,
    pub length: u64,
    pub size: u64,
    pub gzip: bool,
    pub sha256: String,
    pub stored_hash: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub(super) struct Pack {
    pub id: String,
    pub version: String,
    pub size: u64,
    pub sha256: String,
    pub files: Vec<Entry>,
}

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub(super) struct Catalog {
    schema: u32,
    pub release: String,
    pub packs: Vec<Pack>,
}

fn hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub(super) fn known(name: &str) -> bool {
    include_str!("../../resources.txt")
        .split_whitespace()
        .any(|dir| dir == name)
}

fn valid_path(path: &str) -> bool {
    path.len() <= 4096
        && !path.contains(['\\', ':', '\u{fffd}'])
        && !path.chars().any(char::is_control)
        && path
            .split('/')
            .all(|p| !p.is_empty() && !p.ends_with(['.', ' ']))
}

impl Pack {
    pub fn filename(&self) -> String {
        format!("{}-{}.lhpack", self.id, self.version)
    }

    pub fn validate(&self) -> Result<()> {
        if !known(&self.id)
            || !hex(&self.version, 16)
            || !hex(&self.sha256, 64)
            || self.size == 0
            || self.size > 2_u64 << 30
            || self.files.is_empty()
            || self.files.len() > 50000
        {
            return Err(BAD.into());
        }
        let mut paths = HashSet::new();
        let mut offset = 0;
        for f in &self.files {
            if !valid_path(&f.path)
                || !paths.insert(f.path.to_lowercase())
                || f.size > 128 << 20
                || f.length > 128 << 20
                || f.offset != offset
                || (!f.gzip && (f.size != f.length || f.sha256 != f.stored_hash))
                || (f.gzip && f.length == 0)
                || !hex(&f.sha256, 64)
                || !hex(&f.stored_hash, 64)
            {
                return Err(format!("{BAD}（{}）", self.id));
            }
            offset += f.length;
        }
        if offset != self.size {
            return Err(BAD.into());
        }
        Ok(())
    }
}

impl Catalog {
    pub fn parse(bytes: &[u8]) -> Result<Self> {
        if bytes.len() as u64 > LIMIT {
            return Err(BAD.into());
        }
        let c: Self = serde_json::from_slice(bytes).map_err(|_| BAD)?;
        let version = Version::parse(&c.release).map_err(|_| BAD)?;
        if c.schema != 1
            || !version.pre.is_empty()
            || !version.build.is_empty()
            || c.packs.is_empty()
        {
            return Err(BAD.into());
        }
        let mut ids = HashSet::new();
        for pack in &c.packs {
            pack.validate()?;
            if !ids.insert(&pack.id) {
                return Err(BAD.into());
            }
        }
        Ok(c)
    }

    pub fn get(&self, id: &str) -> Result<&Pack> {
        self.packs
            .iter()
            .find(|p| p.id == id)
            .ok_or_else(|| "资源包不存在".into())
    }

    pub fn newer_than(&self, other: &Catalog) -> bool {
        Version::parse(&self.release).unwrap() > Version::parse(&other.release).unwrap()
    }
}

fn decode(b: &[u8]) -> Result<String> {
    let encoded = std::str::from_utf8(b).map_err(|_| INVALID)?.trim();
    String::from_utf8(STANDARD.decode(encoded).map_err(|_| INVALID)?).map_err(|_| INVALID.into())
}

pub(super) fn signed(bytes: &[u8], sig: &[u8]) -> Result<Catalog> {
    if bytes.len() as u64 > LIMIT || sig.len() > 4096 {
        return Err(INVALID.into());
    }
    let key =
        PublicKey::decode(&decode(include_bytes!("../../updater.pub"))?).map_err(|_| INVALID)?;
    let signature = Signature::decode(&decode(sig)?).map_err(|_| INVALID)?;
    let mut verifier = key.verify_stream(&signature).map_err(|_| INVALID)?;
    verifier.update(bytes);
    verifier.finalize().map_err(|_| INVALID)?;
    let c = Catalog::parse(bytes)?;
    let comment = signature.trusted_comment();
    let field = |name: &str| comment.split('\t').find_map(|s| s.strip_prefix(name));
    if field("file:") != Some(FILE) || field("version:") != Some(c.release.as_str()) {
        return Err(INVALID.into());
    }
    Ok(c)
}

// 一个文件保存签名和原始字节，避免在更新两份文件之间中断后丢失旧清单。
pub(super) fn cache(path: &Path, bytes: &[u8], sig: &[u8]) -> Result<()> {
    let mut data = Vec::with_capacity(4 + sig.len() + bytes.len());
    data.extend_from_slice(&(sig.len() as u32).to_le_bytes());
    data.extend_from_slice(sig);
    data.extend_from_slice(bytes);
    write_atomic(path, &data)
}

pub(super) fn cached(path: &Path) -> Result<Catalog> {
    let data = read_limited(path, LIMIT + 4100)?;
    let len = u32::from_le_bytes(data.get(..4).ok_or(INVALID)?.try_into().unwrap()) as usize;
    if len > 4096 || len + 4 >= data.len() {
        return Err(INVALID.into());
    }
    signed(&data[4 + len..], &data[4..4 + len])
}

async fn fetch(client: &reqwest::Client, name: &str, max: usize) -> Result<Vec<u8>> {
    let mut response = client
        .get(format!("{ORIGIN}/latest/download/{name}"))
        .timeout(Duration::from_secs(35))
        .send()
        .await
        .map_err(|_| "无法连接资源更新源")?;
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "尚未获取资源清单（HTTP {}），可使用离线包",
            response.status().as_u16()
        ));
    }
    let mut bytes = vec![];
    while let Some(chunk) = response.chunk().await.map_err(|_| "资源清单下载中断")? {
        if bytes.len() + chunk.len() > max {
            return Err(BAD.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(super) async fn fetch_update() -> Result<(Vec<u8>, Vec<u8>)> {
    let client = client()?;
    Ok((
        fetch(&client, FILE, LIMIT as usize).await?,
        fetch(&client, SIGNATURE, 4096).await?,
    ))
}
