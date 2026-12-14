//! Windows 更新只接受本项目的 GitHub Releases。前端不能传入链接、签名、文件路径或命令行参数。
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use reqwest::{redirect, Client, StatusCode, Url};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{BufWriter, Read, Seek, Write},
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, Manager, State, WebviewWindow};
use tempfile::TempPath;
use tokio::sync::oneshot;

const CURRENT: &str = env!("CARGO_PKG_VERSION");
const PUBLIC_KEY: &str = include_str!("../updater.pub");
pub(crate) const ORIGIN: &str = "https://github.com/1102052563-a11y/zhushen-space/releases";
const MAX_MANIFEST: usize = 64 * 1024;
const MAX_PACKAGE: u64 = 2 * 1024 * 1024 * 1024;
const BUSY: &str = "已有更新任务正在进行";
const INVALID: &str = "更新清单不完整或格式不正确";
const BAD_SIGNATURE: &str = "更新包签名不正确，已拒绝安装";
type Result<T> = std::result::Result<T, String>;

#[derive(Deserialize)]
struct Manifest {
    version: String,
    #[serde(default)]
    notes: String,
    platforms: Platforms,
}
#[derive(Deserialize)]
struct Platforms {
    #[serde(rename = "windows-x86_64")]
    windows: Package,
}
#[derive(Clone, Deserialize)]
struct Package {
    url: String,
    size: u64,
    sha256: String,
    signature: String,
}
#[derive(Clone, Serialize)]
pub(crate) struct Info {
    version: String,
    size: u64,
    notes: String,
}
#[derive(Clone)]
struct Release {
    info: Info,
    package: Package,
}
#[derive(Default)]
pub(crate) struct Updates {
    // 检查、下载和启动安装互斥。取消通道独立，等响应或读分片时都能中断。
    operation: tokio::sync::Mutex<Session>,
    cancel: Mutex<Option<oneshot::Sender<()>>>,
}
#[derive(Default)]
struct Session {
    release: Option<Release>,
    ready: Option<Staged>,
}

// Windows 独占写句柄须在 TempPath 尝试删除前释放，字段声明顺序就是释放顺序。
struct Staged {
    file: File,
    path: TempPath,
}

fn filename(version: &str) -> String {
    format!("Lunhui-{version}-x64.msi")
}

fn parse_manifest(data: &[u8]) -> Result<Release> {
    if data.len() > MAX_MANIFEST {
        return Err(INVALID.into());
    }
    let doc: Manifest = serde_json::from_slice(data).map_err(|_| INVALID)?;
    let version = doc.version;
    let v = Version::parse(&version).map_err(|_| INVALID)?;
    let package = doc.platforms.windows;
    if !v.build.is_empty()
        || !v.pre.is_empty()
        || version != v.to_string()
        || v.major > 255
        || v.minor > 255
        || v.patch > 65535
        || package.url
            != format!(
                "{ORIGIN}/download/desktop-v{version}/{}",
                filename(&version)
            )
        || !(1..=MAX_PACKAGE).contains(&package.size)
        || package.sha256.len() != 64
        || !package.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        || package.signature.len() > 4096
        || Signature::decode(&decode(&package.signature)?).is_err()
    {
        return Err(INVALID.into());
    }
    let info = Info {
        version,
        size: package.size,
        notes: doc.notes.chars().take(1500).collect(),
    };
    Ok(Release { info, package })
}

fn newer(release: &Release) -> bool {
    Version::parse(&release.info.version)
        .is_ok_and(|v| v > Version::parse(CURRENT).expect("Cargo version"))
}

fn decode(value: &str) -> Result<String> {
    let bytes = STANDARD.decode(value.trim()).map_err(|_| BAD_SIGNATURE)?;
    String::from_utf8(bytes).map_err(|_| BAD_SIGNATURE.into())
}

// 复用 Tauri CLI signer 的 Minisign 签名格式。整个 MSI 不进 WebView，也不在 Rust 中整包分配内存。
pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn verify_file(file: &mut File, release: &Release, key: &str) -> Result<()> {
    let key = PublicKey::decode(&decode(key)?).map_err(|_| BAD_SIGNATURE)?;
    let signature =
        Signature::decode(&decode(&release.package.signature)?).map_err(|_| BAD_SIGNATURE)?;
    let mut verifier = key.verify_stream(&signature).map_err(|_| BAD_SIGNATURE)?;
    let mut hash = Sha256::new();
    let mut buf = vec![0; 256 * 1024];
    let bad = "更新文件长度或校验值不符";
    if file.metadata().map_err(|_| bad)?.len() != release.info.size {
        return Err(bad.into());
    }
    file.rewind().map_err(|_| bad)?;
    loop {
        let n = file.read(&mut buf).map_err(|_| bad)?;
        if n == 0 {
            break;
        }
        verifier.update(&buf[..n]);
        hash.update(&buf[..n]);
    }
    verifier.finalize().map_err(|_| BAD_SIGNATURE)?;
    // 版本和文件名也必须来自已认证的签名，防止旧包被改写清单后当作新版本安装。
    let fields: Vec<_> = signature.trusted_comment().split('\t').collect();
    let signed = |prefix: &str| fields.iter().find_map(|s| s.strip_prefix(prefix));
    if signed("version:") != Some(&release.info.version)
        || signed("file:") != Some(&filename(&release.info.version))
    {
        return Err("更新包的签名版本或文件名不符".into());
    }
    if !hex(&hash.finalize()).eq_ignore_ascii_case(&release.package.sha256) {
        return Err(bad.into());
    }
    Ok(())
}

fn allowed_redirect(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && (url.as_str().starts_with(&format!("{ORIGIN}/download/"))
            || url.host_str() == Some("release-assets.githubusercontent.com"))
}

pub(crate) fn client() -> Result<Client> {
    Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(12))
        .read_timeout(Duration::from_secs(45))
        .user_agent(concat!("Lunhui-Desktop/", env!("CARGO_PKG_VERSION")))
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() <= 4 && allowed_redirect(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| "无法创建更新连接".into())
}

async fn check() -> Result<Option<Release>> {
    let mut res = client()?
        .get(format!("{ORIGIN}/latest/download/latest.json"))
        .timeout(Duration::from_secs(25))
        .send()
        .await
        .map_err(|_| "无法连接 GitHub 更新源，请稍后重试")?;
    match res.status() {
        StatusCode::OK => {}
        StatusCode::NOT_FOUND => return Err("GitHub 尚未提供更新清单，请稍后再试。".into()),
        _ => {
            return Err(format!(
                "读取更新清单失败（HTTP {}）",
                res.status().as_u16()
            ))
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| INVALID)? {
        if bytes.len() + chunk.len() > MAX_MANIFEST {
            return Err(INVALID.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let release = parse_manifest(&bytes)?;
    Ok(newer(&release).then_some(release))
}

fn create_file(dir: &Path) -> Result<Staged> {
    let fail = "无法创建更新缓存，请检查剩余空间及目录权限";
    fs::create_dir_all(dir).map_err(|_| fail)?;
    let meta = dir.symlink_metadata().map_err(|_| fail)?;
    if !meta.is_dir() || crate::backup::linked(&meta) {
        return Err(fail.into());
    }
    // 文件经过验证后一直持有，直到启动安装才交给 Windows。禁止其他进程写入或替换。
    tempfile::Builder::new()
        .prefix("lunhui-update-")
        .suffix(".msi")
        .make_in(dir, |path| {
            let mut options = OpenOptions::new();
            #[cfg(windows)]
            {
                use std::os::windows::fs::OpenOptionsExt;
                options.share_mode(1);
            }
            options.read(true).write(true).create_new(true).open(path)
        })
        .map(|temp| {
            let (file, path) = temp.into_parts();
            Staged { file, path }
        })
        .map_err(|_| fail.into())
}

async fn download(dir: &Path, release: Release, progress: Channel<u64>) -> Result<Staged> {
    let mut res = client()?
        .get(&release.package.url)
        .timeout(Duration::from_secs(3600))
        .send()
        .await
        .map_err(|_| "连接更新下载地址失败")?;
    if res.status() != StatusCode::OK {
        return Err(format!("更新下载失败（HTTP {}）", res.status().as_u16()));
    }
    let total = release.info.size;
    if res.content_length().is_some_and(|len| len != total) {
        return Err("更新文件大小不符".into());
    }
    let mut temp = create_file(dir)?;
    let mut received = 0;
    let mut last = Instant::now();
    let io_error = "更新文件写入失败，请检查磁盘空间";
    {
        let mut out = BufWriter::with_capacity(256 * 1024, &mut temp.file);
        while let Some(chunk) = res.chunk().await.map_err(|_| "下载中断，请重试")? {
            received += chunk.len() as u64;
            if received > total {
                return Err("更新文件超过预期大小".into());
            }
            out.write_all(&chunk).map_err(|_| io_error)?;
            if last.elapsed() >= Duration::from_millis(160) || received == total {
                progress.send(received).map_err(|_| "窗口已关闭")?;
                last = Instant::now();
            }
        }
        out.flush().map_err(|_| io_error)?;
    }
    if received != total {
        return Err("更新文件下载不完整".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        temp.file.sync_all().map_err(|_| io_error)?;
        verify_file(&mut temp.file, &release, PUBLIC_KEY)?;
        Ok(temp)
    })
    .await
    .map_err(|_| "更新验证失败")?
}

#[tauri::command]
pub(crate) fn desktop_update_info(window: WebviewWindow) -> Result<serde_json::Value> {
    crate::ensure_local(&window)?;
    Ok(serde_json::json!({"version": CURRENT}))
}

#[tauri::command]
pub(crate) async fn check_desktop_update(
    window: WebviewWindow,
    updates: State<'_, Updates>,
) -> Result<Option<Info>> {
    crate::ensure_local(&window)?;
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return Err("当前平台不支持 Windows x64 更新".into());
    }
    let mut session = updates.operation.try_lock().map_err(|_| BUSY)?;
    let release = check().await?;
    session.ready = None;
    session.release = release;
    Ok(session.release.as_ref().map(|r| r.info.clone()))
}

#[tauri::command]
pub(crate) async fn download_desktop_update(
    window: WebviewWindow,
    updates: State<'_, Updates>,
    version: String,
    progress: Channel<u64>,
) -> Result<()> {
    crate::ensure_local(&window)?;
    let mut session = updates.operation.try_lock().map_err(|_| BUSY)?;
    let release = session
        .release
        .as_ref()
        .filter(|r| r.info.version == version && newer(r))
        .ok_or("请重新检查更新")?
        .clone();
    session.ready = None;
    let dir = window
        .app_handle()
        .path()
        .app_cache_dir()
        .map_err(|_| "更新缓存目录不可用")?
        .join("desktop-updates");
    let (tx, rx) = oneshot::channel();
    *updates.cancel.lock().map_err(|_| BUSY)? = Some(tx);
    let result = tokio::select! {
        biased;
        _ = rx => Err("下载已取消".to_string()),
        r = download(&dir, release, progress) => r,
    };
    updates.cancel.lock().map_err(|_| BUSY)?.take();
    session.ready = Some(result?);
    Ok(())
}

#[tauri::command]
pub(crate) fn cancel_desktop_update(
    window: WebviewWindow,
    updates: State<'_, Updates>,
) -> Result<()> {
    crate::ensure_local(&window)?;
    if let Some(tx) = updates.cancel.lock().map_err(|_| BUSY)?.take() {
        let _ = tx.send(());
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn install_desktop_update(
    window: WebviewWindow,
    updates: State<'_, Updates>,
    version: String,
) -> Result<()> {
    crate::ensure_local(&window)?;
    let mut session = updates.operation.try_lock().map_err(|_| BUSY)?;
    if !session
        .release
        .as_ref()
        .is_some_and(|r| r.info.version == version && newer(r))
    {
        return Err("请重新检查更新".into());
    }
    let file = session.ready.take().ok_or("请先下载并验证更新")?;
    #[cfg(windows)]
    {
        let Staged { file: lock, path } = file;
        let path = path.keep().map_err(|_| "无法保留已验证的更新文件")?;
        let system = std::env::var_os("SystemRoot").ok_or("无法定位 Windows 安装程序")?;
        let mut cmd =
            std::process::Command::new(Path::new(&system).join("System32").join("msiexec.exe"));
        let result = cmd.arg("/i").arg(&path).spawn();
        drop(lock);
        if result.is_err() {
            let _ = fs::remove_file(&path);
            return Err("启动 Windows 安装程序失败，请重新下载".into());
        }
        window.state::<crate::network::Network>().cancel_all();
        window.app_handle().exit(0);
        Ok(())
    }
    #[cfg(not(windows))]
    {
        drop(file);
        Err("需要 Windows x64".into())
    }
}

#[cfg(test)]
mod tests;
