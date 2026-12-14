use super::{catalog, read_limited, write_atomic, Entry, Pack, Result};
use crate::{backup::regular_file, storage::protection};
use flate2::read::GzDecoder;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::{self, Cursor, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
};

pub(super) struct Mounted {
    pub pack: Pack,
    pub file: PathBuf,
    index: HashMap<String, usize>,
}

impl Mounted {
    fn new(root: &Path, pack: Pack) -> Self {
        let index = pack
            .files
            .iter()
            .enumerate()
            .map(|(i, e)| (e.path.clone(), i))
            .collect();
        Self {
            file: root.join(pack.filename()),
            pack,
            index,
        }
    }
}

#[derive(Clone, Default)]
pub(crate) struct Mounts(Arc<RwLock<HashMap<String, Arc<Mounted>>>>);

impl Mounts {
    pub(crate) fn installed(&self, id: &str) -> bool {
        self.current(id).is_some()
    }
    pub(super) fn current(&self, id: &str) -> Option<Arc<Mounted>> {
        self.0.read().ok()?.get(id).cloned()
    }

    pub(super) fn load(root: &Path) -> Self {
        let mounts = Self::default();
        for id in include_str!("../../resources.txt").split_whitespace() {
            if let Ok(pack) = read_index(root, id) {
                mounts.add(root, pack);
            }
        }
        mounts
    }

    pub(super) fn add(&self, root: &Path, pack: Pack) {
        self.0
            .write()
            .unwrap()
            .insert(pack.id.clone(), Arc::new(Mounted::new(root, pack)));
    }

    pub(super) fn activate(&self, root: &Path, pack: &Pack, part: &Path) -> Result<()> {
        let target = root.join(pack.filename());
        // 保护上个版本的完整路径表，升级程序或检查在线资源后，原包仍能按自己的索引工作。
        let json = serde_json::to_vec(pack).map_err(|_| "资源索引编码失败")?;
        let data = protection::protect(&json).map_err(|_| "无法保护本机资源索引")?;
        let previous = self.current(&pack.id);
        fs::rename(part, &target).map_err(|_| "无法启用已下载的包，请检查磁盘空间或文件占用")?;
        let index = root.join(format!("{}.index", pack.id));
        if let Err(error) = write_atomic(&index, &data) {
            if previous.as_ref().is_none_or(|m| m.file != target) {
                let _ = fs::rename(&target, part);
            }
            return Err(error);
        }
        self.add(root, pack.clone());
        if let Some(old) = previous.filter(|m| m.file != target) {
            let _ = super::remove_if_present(&old.file);
        }
        Ok(())
    }

    pub(super) fn remove(&self, root: &Path, pack: &Pack) -> Result<()> {
        if let Some(old) = self.current(&pack.id) {
            super::remove_if_present(&old.file)?;
        } else {
            super::remove_if_present(&root.join(pack.filename()))?;
        }
        super::remove_if_present(&root.join(format!("{}.index", pack.id)))?;
        self.0.write().unwrap().remove(&pack.id);
        Ok(())
    }

    pub(crate) fn asset(&self, id: &str, name: &str) -> Option<PackReader> {
        let m = self.current(id)?;
        let path = name.strip_suffix('/').unwrap_or(name);
        let found = if path.is_empty() {
            m.index.get("index.html")
        } else {
            m.index
                .get(path)
                .or_else(|| m.index.get(&format!("{path}/index.html")))
        };
        let entry = m.pack.files.get(*found?)?.clone();
        let file = regular_file(&m.file).ok()?;
        if file.metadata().ok()?.len() != m.pack.size {
            return None;
        }
        Some(PackReader {
            file,
            entry,
            decoded: None,
        })
    }
}

fn read_index(root: &Path, id: &str) -> Result<Pack> {
    let encrypted = read_limited(&root.join(format!("{id}.index")), catalog::LIMIT + 65536)?;
    let json = protection::unprotect(&encrypted).map_err(|_| "资源索引损坏")?;
    let pack: Pack = serde_json::from_slice(&json).map_err(|_| "资源索引格式异常")?;
    pack.validate()?;
    if pack.id != id {
        return Err("资源索引与包名不符".into());
    }
    Ok(pack)
}

// HEAD/304 不读包体。只有命中的单个文件会解码，并在交给 WebView 前校验其内容。
// 不将包内任何路径拼成文件系统路径，避免百科的 HTML/JS 跨目录访问本地文件。
pub(crate) struct PackReader {
    file: fs::File,
    pub entry: Entry,
    decoded: Option<Cursor<Vec<u8>>>,
}

impl PackReader {
    fn cursor(&mut self) -> io::Result<&mut Cursor<Vec<u8>>> {
        if self.decoded.is_none() {
            let e = &self.entry;
            self.file.seek(SeekFrom::Start(e.offset))?;
            let span = (&mut self.file).take(e.length);
            let mut bytes = Vec::with_capacity(e.size as usize);
            if e.gzip {
                GzDecoder::new(span)
                    .take(e.size + 1)
                    .read_to_end(&mut bytes)?;
            } else {
                let mut span = span;
                span.read_to_end(&mut bytes)?;
            }
            if bytes.len() as u64 != e.size
                || crate::updates::hex(&Sha256::digest(&bytes)) != e.sha256
            {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "资源已损坏，请校验修复",
                ));
            }
            self.decoded = Some(Cursor::new(bytes));
        }
        Ok(self.decoded.as_mut().unwrap())
    }
}

impl Read for PackReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.cursor()?.read(buf)
    }
}

impl Seek for PackReader {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
        self.cursor()?.seek(pos)
    }
}
