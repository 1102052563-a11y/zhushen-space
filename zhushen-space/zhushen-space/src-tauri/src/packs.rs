//! 独立静态资源。WebView 只传包名和操作，来源、文件名、校验值及目标目录均由宿主确定。
mod catalog;
mod mount;
mod transfer;

use crate::{
    backup::{linked, regular_file},
    updates,
};
use catalog::{Catalog, Entry, Pack};
pub(crate) use mount::Mounts;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::{ipc::Channel, State, WebviewWindow};
use tempfile::NamedTempFile;
use tokio::sync::Mutex;

type Result<T> = std::result::Result<T, String>;
const BUSY: &str = "已有资源任务正在运行";
const CANCELLED: &str = "已取消资源任务";
const CACHE: &str = "catalog.signed";

#[cfg(test)]
mod tests;

pub(crate) struct Packs {
    root: PathBuf,
    offline: Vec<PathBuf>,
    pub mounts: Mounts,
    catalog: Mutex<Option<Arc<Catalog>>>,
    cancel: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    id: String,
    version: String,
    size: u64,
    files: usize,
    installed_version: Option<String>,
    installed_size: u64,
    local: bool,
    partial: u64,
    damaged: bool,
}

#[derive(Serialize)]
pub(crate) struct Listing {
    release: String,
    inbox: String,
    packs: Vec<Info>,
}

#[derive(Serialize, Clone)]
pub(crate) struct Progress {
    done: u64,
    total: u64,
    reused: u64,
}

#[derive(Serialize)]
pub(crate) struct Outcome {
    damaged: bool,
    reused: u64,
}

fn safe_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !linked(&m))
}

fn read_limited(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    regular_file(path)?
        .take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|_| "读取资源信息失败")?;
    if data.len() as u64 > limit {
        return Err("资源信息超过大小限制".into());
    }
    Ok(data)
}

fn write_atomic(path: &Path, data: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or("资源目录无效")?;
    let mut temp = NamedTempFile::new_in(dir).map_err(|_| "无法新建资源索引")?;
    temp.write_all(data)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "写入资源索引失败")?;
    temp.persist(path).map_err(|_| "更新资源索引失败")?;
    Ok(())
}

fn remove_if_present(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Ok(meta) if meta.is_file() && !linked(&meta) => (),
        _ => return Err("资源文件异常，无法移除".into()),
    }
    fs::remove_file(path).map_err(|_| "无法移除资源，请检查文件占用".into())
}

fn file_size(path: &Path) -> Option<u64> {
    regular_file(path).ok()?.metadata().ok().map(|m| m.len())
}

impl Packs {
    pub fn new(base: &Path, exe_dir: &Path) -> Self {
        let root = base.join("resource-packs");
        let mounts = if safe_dir(base) && safe_dir(&root) {
            Mounts::load(&root)
        } else {
            Mounts::default()
        };
        let mut offline = vec![root.join("inbox"), exe_dir.join("packs")];
        // 本地项目生成的便携版与离线包目录并排。不会访问其他盘符或扫描用户文件。
        if let Some(parent) = exe_dir
            .parent()
            .filter(|_| exe_dir.ends_with("dist-windows"))
        {
            offline.push(parent.join("dist-packs"));
        }
        Self {
            root,
            offline,
            mounts,
            catalog: Mutex::new(None),
            cancel: AtomicBool::new(false),
        }
    }

    fn directories(&self) -> Result<()> {
        for path in [
            self.root.parent().ok_or("本地数据目录无效")?,
            &self.root,
            &self.offline[0],
        ] {
            fs::create_dir_all(path).map_err(|_| "无法创建本机资源目录")?;
            if !safe_dir(path) {
                return Err("资源目录不能使用链接或联接点".into());
            }
        }
        Ok(())
    }

    fn local(&self, pack: &Pack) -> Option<PathBuf> {
        let name = pack.filename();
        self.offline
            .iter()
            .filter(|d| safe_dir(d))
            .map(|d| d.join(&name))
            .find(|path| fs::symlink_metadata(path).is_ok())
    }

    fn part(&self, pack: &Pack) -> PathBuf {
        self.root.join(format!("{}.part", pack.filename()))
    }
    fn damaged(&self, id: &str) -> PathBuf {
        self.root.join(format!("{id}.damaged"))
    }

    fn current(&self, state: &mut Option<Arc<Catalog>>) -> Result<Arc<Catalog>> {
        if let Some(c) = state {
            return Ok(c.clone());
        }
        let mut current = Catalog::parse(catalog::EMBEDDED)
            .map_err(|_| "当前构建没有有效的内置清单，请先构建桌面资源")?;
        if let Ok(saved) = catalog::cached(&self.root.join(CACHE)) {
            if saved.newer_than(&current) {
                current = saved;
            }
        }
        let catalog = Arc::new(current);
        *state = Some(catalog.clone());
        Ok(catalog)
    }

    fn update(&self, state: &mut Option<Arc<Catalog>>, bytes: &[u8], sig: &[u8]) -> Result<()> {
        let next = catalog::signed(bytes, sig)?;
        let current = self.current(state)?;
        if next.newer_than(&current) {
            // schema 1 的更新必须保留既有分组，防止已安装的包从管理界面消失。
            if current.packs.iter().any(|p| next.get(&p.id).is_err()) {
                return Err("新资源清单缺少已有分组，请检查客户端版本".into());
            }
            catalog::cache(&self.root.join(CACHE), bytes, sig)?;
            *state = Some(Arc::new(next));
        }
        Ok(())
    }

    fn listing(&self, c: &Catalog) -> Listing {
        let packs = c
            .packs
            .iter()
            .map(|pack| {
                let current = self.mounts.current(&pack.id);
                let has_index = self.root.join(format!("{}.index", pack.id)).exists();
                let damaged = self.damaged(&pack.id).exists()
                    || current
                        .as_ref()
                        .map_or(has_index, |m| file_size(&m.file) != Some(m.pack.size));
                Info {
                    id: pack.id.clone(),
                    version: pack.version.clone(),
                    size: pack.size,
                    files: pack.files.len(),
                    installed_version: current.as_ref().map(|m| m.pack.version.clone()),
                    installed_size: current.as_ref().map_or(0, |m| m.pack.size),
                    local: self.local(pack).is_some(),
                    partial: file_size(&self.part(pack)).unwrap_or(0).min(pack.size),
                    damaged,
                }
            })
            .collect();
        Listing {
            release: c.release.clone(),
            inbox: self.offline[0].display().to_string(),
            packs,
        }
    }

    async fn manage(
        &self,
        pack: &Pack,
        release: &str,
        action: &str,
        local_only: bool,
        on_progress: &Channel<Progress>,
    ) -> Result<Outcome> {
        let part = self.part(pack);
        let damaged = self.damaged(&pack.id);
        let mounted = self.mounts.current(&pack.id);
        let mut outcome = Outcome {
            damaged: false,
            reused: 0,
        };
        match action {
            "clearPartial" => remove_if_present(&part)?,
            "remove" => {
                self.mounts.remove(&self.root, pack)?;
                remove_if_present(&damaged)?;
            }
            "verify" => {
                let current = mounted.ok_or("资源未安装或本地索引损坏，请重新安装")?;
                let total = current.pack.size;
                let good = verify(&current.file, &current.pack, &self.cancel, |done| {
                    let _ = on_progress.send(Progress {
                        done,
                        total,
                        reused: 0,
                    });
                })?;
                outcome.damaged = !good;
                if good {
                    remove_if_present(&damaged)?;
                } else {
                    write_atomic(&damaged, b"1")?;
                }
            }
            "install" | "repair" => {
                let source = if let Some(local) = self.local(pack) {
                    if file_size(&local) != Some(pack.size) {
                        return Err("离线包大小不匹配或文件不可用，请重新复制或移出该文件".into());
                    }
                    transfer::Source::Local(local)
                } else {
                    if local_only {
                        return Err("未找到对应离线包，请刷新本地列表".into());
                    }
                    let url = format!(
                        "{}/download/desktop-v{release}/{}",
                        updates::ORIGIN,
                        pack.filename()
                    );
                    transfer::Source::Remote(updates::client()?, url)
                };
                let old = mounted
                    .as_ref()
                    .filter(|m| file_size(&m.file).is_some())
                    .map(|m| (&m.pack, m.file.as_path()));
                let reused = std::sync::atomic::AtomicU64::new(0);
                transfer::prepare(pack, &part, source, old, &self.cancel, |done, available| {
                    reused.store(available, Ordering::Relaxed);
                    let _ = on_progress.send(Progress {
                        done,
                        total: pack.size,
                        reused: available,
                    });
                })
                .await?;
                if self.cancel.load(Ordering::Acquire) {
                    return Err(CANCELLED.into());
                }
                self.mounts.activate(&self.root, pack, &part)?;
                remove_if_present(&damaged)?;
                outcome.reused = reused.load(Ordering::Relaxed);
            }
            _ => return Err("不支持的资源操作".into()),
        }
        Ok(outcome)
    }
}

fn verify(
    path: &Path,
    pack: &Pack,
    cancel: &AtomicBool,
    mut report: impl FnMut(u64),
) -> Result<bool> {
    let Ok(mut file) = regular_file(path) else {
        return Ok(false);
    };
    let mut hash = Sha256::new();
    let mut buf = vec![0; 256 * 1024];
    let mut done = 0;
    let mut last = std::time::Instant::now();
    if file.metadata().map_err(|_| "读取资源包大小失败")?.len() != pack.size {
        return Ok(false);
    }
    while done < pack.size {
        if cancel.load(Ordering::Acquire) {
            return Err(CANCELLED.into());
        }
        let n = file.read(&mut buf).map_err(|_| "校验资源文件失败")?;
        if n == 0 {
            return Ok(false);
        }
        done += n as u64;
        hash.update(&buf[..n]);
        if last.elapsed().as_millis() >= 80 || done == pack.size {
            report(done);
            last = std::time::Instant::now();
        }
    }
    Ok(done == pack.size && updates::hex(&hash.finalize()) == pack.sha256)
}

#[tauri::command]
pub(crate) async fn resource_packs(
    window: WebviewWindow,
    packs: State<'_, Packs>,
) -> Result<Listing> {
    crate::ensure_local(&window)?;
    let mut state = packs.catalog.try_lock().map_err(|_| BUSY)?;
    packs.directories()?;
    let c = packs.current(&mut state)?;
    Ok(packs.listing(&c))
}

#[tauri::command]
pub(crate) async fn check_resource_packs(
    window: WebviewWindow,
    packs: State<'_, Packs>,
) -> Result<Listing> {
    crate::ensure_local(&window)?;
    let mut state = packs.catalog.try_lock().map_err(|_| BUSY)?;
    packs.directories()?;
    let inbox = &packs.offline[0];
    let (data, sig) =
        if inbox.join(catalog::FILE).exists() || inbox.join(catalog::SIGNATURE).exists() {
            (
                read_limited(&inbox.join(catalog::FILE), catalog::LIMIT)?,
                read_limited(&inbox.join(catalog::SIGNATURE), 4096)?,
            )
        } else {
            catalog::fetch_update().await?
        };
    packs.update(&mut state, &data, &sig)?;
    let c = packs.current(&mut state)?;
    Ok(packs.listing(&c))
}

#[tauri::command(async)]
pub(crate) fn open_pack_inbox(window: WebviewWindow, packs: State<'_, Packs>) -> Result<()> {
    crate::ensure_local(&window)?;
    packs.directories()?;
    crate::backup::show_directory(&packs.offline[0])
}

#[tauri::command]
pub(crate) async fn manage_resource_pack(
    window: WebviewWindow,
    packs: State<'_, Packs>,
    id: String,
    action: String,
    local_only: Option<bool>,
    on_progress: Channel<Progress>,
) -> Result<Outcome> {
    crate::ensure_local(&window)?;
    let mut state = packs.catalog.try_lock().map_err(|_| BUSY)?;
    packs.cancel.store(false, Ordering::Release);
    packs.directories()?;
    let c = packs.current(&mut state)?;
    let result = packs
        .manage(
            c.get(&id)?,
            &c.release,
            &action,
            local_only.unwrap_or(true),
            &on_progress,
        )
        .await;
    drop(state);
    result
}

#[tauri::command]
pub(crate) fn cancel_resource_pack(window: WebviewWindow, packs: State<'_, Packs>) -> Result<()> {
    crate::ensure_local(&window)?;
    packs.cancel.store(true, Ordering::Release);
    Ok(())
}
