use super::*;
use crate::backup::{linked, regular_file};
use serde::Deserialize;
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::PathBuf,
};
use tempfile::NamedTempFile;

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub(super) struct Activation {
    pub highest: u64,
    pub confirmed: bool,
}

pub(super) struct Cache {
    dir: PathBuf,
    _lock: File,
}

const MARKER: &str = "activation.json";

fn safe(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !linked(&m))
}

impl Cache {
    pub fn open(base: &Path) -> Result<(Self, Activation)> {
        // 按安装程序版本隔离缓存。原生升级后永远不会把旧页面覆盖到新接口上。
        let dir = base.join(format!("content-{SHELL}"));
        for path in [base, dir.as_path()] {
            fs::create_dir_all(path).map_err(|_| CACHE_ERROR)?;
            if !safe(path) {
                return Err(CACHE_ERROR.into());
            }
        }
        let lock = dir.join("session.lock");
        match File::options().write(true).create_new(true).open(&lock) {
            Ok(_) => (),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
            Err(_) => return Err(CACHE_ERROR.into()),
        }
        let lock = regular_file(&lock).map_err(|_| CACHE_ERROR)?;
        lock.try_lock().map_err(|_| CACHE_ERROR)?;
        let path = dir.join(MARKER);
        let state = match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Activation::default(),
            Ok(m) if m.len() <= 1024 => {
                let file = regular_file(&path).map_err(|_| CACHE_ERROR)?;
                let state: Activation =
                    serde_json::from_reader(file.take(1025)).map_err(|_| CACHE_ERROR)?;
                if state.highest > MAX_REVISION || (state.confirmed && state.highest == 0) {
                    return Err(CACHE_ERROR.into());
                }
                state
            }
            _ => return Err(CACHE_ERROR.into()),
        };
        let cache = Self { dir, _lock: lock };
        if !state.confirmed {
            cache.forget(state.highest);
        }
        Ok((cache, state))
    }

    fn path(&self, revision: u64) -> PathBuf {
        self.dir.join(format!("revision-{revision}.bin"))
    }

    fn atomic(&self, path: &Path, chunks: &[&[u8]]) -> Result<()> {
        if !safe(&self.dir) || !self.dir.parent().is_some_and(safe) {
            return Err(CACHE_ERROR.into());
        }
        let mut temp = NamedTempFile::new_in(&self.dir).map_err(|_| CACHE_ERROR)?;
        for chunk in chunks {
            temp.write_all(chunk).map_err(|_| CACHE_ERROR)?;
        }
        temp.as_file().sync_all().map_err(|_| CACHE_ERROR)?;
        temp.persist(path).map_err(|_| CACHE_ERROR)?;
        Ok(())
    }

    pub fn record(&self, highest: u64, confirmed: bool) -> Result<()> {
        let bytes =
            serde_json::to_vec(&Activation { highest, confirmed }).map_err(|_| CACHE_ERROR)?;
        self.atomic(&self.dir.join(MARKER), &[&bytes])
    }

    pub fn install(&self, ready: &Prepared) -> Result<()> {
        let len = (ready.envelope.len() as u32).to_le_bytes();
        self.atomic(
            &self.path(ready.revision),
            &[&len, &ready.envelope, &ready.archive],
        )
    }

    pub fn forget(&self, revision: u64) {
        if revision != 0 && safe(&self.dir) && self.dir.parent().is_some_and(safe) {
            let path = self.path(revision);
            if regular_file(&path).is_ok() {
                let _ = fs::remove_file(path);
            }
        }
    }

    pub fn load(&self, revision: u64) -> Result<Files> {
        // 本地文件同样不受信。每次离线启动重新验证签名、目标平台、版本和整个 ZIP。
        let mut file = regular_file(&self.path(revision)).map_err(|_| CACHE_ERROR)?;
        let size = file.metadata().map_err(|_| CACHE_ERROR)?.len();
        let mut prefix = [0u8; 4];
        file.read_exact(&mut prefix).map_err(|_| BAD_ZIP)?;
        let length = u32::from_le_bytes(prefix) as usize;
        if !(1..=MAX_ENVELOPE).contains(&length) {
            return Err(INVALID.into());
        }
        let mut envelope = vec![0; length];
        file.read_exact(&mut envelope).map_err(|_| BAD_ZIP)?;
        let offer = Offer::verify(envelope)?;
        if offer.info.revision != revision || size != (4 + length + offer.info.size) as u64 {
            return Err(INVALID.into());
        }
        let mut archive = vec![0; offer.info.size];
        file.read_exact(&mut archive).map_err(|_| BAD_ZIP)?;
        Ok(offer.prepare(archive)?.files)
    }
}
