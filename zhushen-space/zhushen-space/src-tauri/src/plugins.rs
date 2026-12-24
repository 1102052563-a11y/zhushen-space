//! Two browser extensions. All packages stay in memory or in one local ZIP per plugin.
//! Local reads never contact GitHub. Only explicit check/update requests use the network.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{redirect, Client};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{Manager, State, WebviewWindow};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

type Result<T> = std::result::Result<T, String>;
const MAX_ZIP: usize = 64 * 1024 * 1024;
const MAX_UNPACKED: u64 = 48 * 1024 * 1024;
const INVALID: &str = "插件资源无效，请恢复内置版本或重新安装应用。";
const PLUGINS: [Plugin; 2] = [Plugin::Helper, Plugin::Template];

#[derive(Deserialize, Serialize, Copy, Clone, Debug)]
pub(crate) enum Plugin {
    #[serde(rename = "JS-Slash-Runner")]
    Helper,
    #[serde(rename = "ST-Prompt-Template")]
    Template,
}
impl Plugin {
    fn id(self) -> &'static str {
        match self {
            Self::Helper => "JS-Slash-Runner",
            Self::Template => "ST-Prompt-Template",
        }
    }
    fn repo(self) -> &'static str {
        match self {
            Self::Helper => "N0VI028/JS-Slash-Runner",
            Self::Template => "zonde306/ST-Prompt-Template",
        }
    }
    fn digest(self) -> &'static str {
        match self {
            Self::Helper => env!("LUNHUI_HELPER_SHA256"),
            Self::Template => env!("LUNHUI_TEMPLATE_SHA256"),
        }
    }
    fn filename(self) -> String {
        format!("{}.zip", self.id())
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Request {
    List,
    Read { plugin: Plugin },
    Check { plugin: Plugin },
    Update { plugin: Plugin },
    Reset { plugin: Plugin },
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Info {
    id: Plugin,
    version: String,
    revision: String,
    bundled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    current: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    latest_revision: Option<String>,
}
impl Info {
    fn compared(mut self, revision: String) -> Self {
        self.current = Some(self.revision == revision);
        self.latest_revision = Some(revision);
        self
    }
}

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum Response {
    List(Vec<Info>),
    Info(Info),
    Read {
        #[serde(flatten)]
        info: Info,
        manifest: Value,
        files: BTreeMap<String, String>,
    },
}

struct Package {
    info: Info,
    manifest: Value,
    files: BTreeMap<String, Vec<u8>>,
}
impl Package {
    fn response(self) -> Response {
        Response::Read {
            info: self.info,
            manifest: self.manifest,
            files: self
                .files
                .into_iter()
                .map(|(name, bytes)| (name, STANDARD.encode(bytes)))
                .collect(),
        }
    }
    // Never cache repository source files, maps, links or executables.
    fn save(&self, dir: &Path) -> Result<()> {
        fs::create_dir_all(dir).map_err(|e| format!("无法创建插件缓存，{e}"))?;
        check_dir(dir)?;
        let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
        let mut zip = ZipWriter::new(temp.as_file_mut());
        zip.set_comment(self.info.revision.clone());
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        for (name, bytes) in &self.files {
            zip.start_file(name.as_str(), opts)
                .map_err(|e| e.to_string())?;
            zip.write_all(bytes).map_err(|e| e.to_string())?;
        }
        zip.finish()
            .map_err(|e| e.to_string())?
            .sync_all()
            .map_err(|e| e.to_string())?;
        temp.persist(dir.join(self.info.id.filename()))
            .map_err(|e| format!("写入插件失败，{e}"))?;
        Ok(())
    }
}

fn valid_revision(sha: &str) -> bool {
    sha.len() == 40 && sha.bytes().all(|c| c.is_ascii_hexdigit())
}
fn browser_file(name: &str) -> bool {
    if matches!(
        name,
        "manifest.json" | "LICENSE" | "settings.html" | "dist/@types.zip"
    ) {
        return true;
    }
    if name.len() > 320
        || name.split('/').any(|part| matches!(part, "" | "." | ".."))
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-/@".contains(&b))
    {
        return false;
    }
    matches!(
        name.split_once('/'),
        Some(("dist" | "lib" | "libs" | "locales" | "i18n", _))
    ) && matches!(
        name.rsplit_once('.'),
        Some((
            _,
            "js" | "mjs"
                | "json"
                | "css"
                | "html"
                | "txt"
                | "ttf"
                | "woff"
                | "woff2"
                | "svg"
                | "png"
                | "webp"
        ))
    )
}

fn parse(
    plugin: Plugin,
    data: &[u8],
    remote: Option<&str>,
    bundled: bool,
    full: bool,
) -> Result<Package> {
    if data.len() > MAX_ZIP {
        return Err(INVALID.into());
    }
    let mut zip = ZipArchive::new(Cursor::new(data)).map_err(|_| INVALID)?;
    let revision = match remote {
        Some(sha) => sha.to_owned(),
        None => std::str::from_utf8(zip.comment())
            .map_err(|_| INVALID)?
            .to_owned(),
    };
    if !valid_revision(&revision) || zip.len() > 4096 {
        return Err(INVALID.into());
    }
    let prefix = remote
        .map(|sha| format!("{}-{sha}/", plugin.id()))
        .unwrap_or_default();
    let mut files = BTreeMap::new();
    let mut names = HashSet::new();
    let mut remaining = MAX_UNPACKED;
    for index in 0..zip.len() {
        let file = zip.by_index(index).map_err(|_| INVALID)?;
        if file.is_dir() {
            continue;
        }
        let name = file.name().strip_prefix(&prefix).ok_or(INVALID)?.to_owned();
        if !browser_file(&name) {
            if remote.is_some() {
                continue;
            }
            return Err(INVALID.into());
        }
        if file.is_symlink() || !names.insert(name.clone()) {
            return Err(INVALID.into());
        }
        let size = file.size();
        remaining = remaining.checked_sub(size).ok_or(INVALID)?;
        if size > 16 * 1024 * 1024 || (name == "manifest.json" && size > 128 * 1024) {
            return Err(INVALID.into());
        }
        if !full && name != "manifest.json" {
            continue;
        }
        let mut bytes = Vec::new();
        file.take(size + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| INVALID)?;
        if bytes.len() as u64 != size || bytes.starts_with(b"MZ") {
            return Err(INVALID.into());
        }
        files.insert(name, bytes);
    }
    let manifest: Value =
        serde_json::from_slice(files.get("manifest.json").ok_or(INVALID)?).map_err(|_| INVALID)?;
    let version = manifest["version"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 80)
        .ok_or(INVALID)?
        .to_owned();
    let entry = manifest["js"].as_str().ok_or(INVALID)?;
    let css = manifest["css"].as_str().unwrap_or_default();
    if !names.contains("LICENSE")
        || !entry.ends_with(".js")
        || !names.contains(entry)
        || (!css.is_empty() && !names.contains(css))
        || (full && files.get(entry).is_none_or(Vec::is_empty))
    {
        return Err(INVALID.into());
    }
    let info = Info {
        id: plugin,
        version,
        revision,
        bundled,
        current: None,
        latest_revision: None,
    };
    Ok(Package {
        info,
        manifest,
        files,
    })
}

fn check_dir(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_dir() {
        return Err(INVALID.into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

struct Paths {
    bundled: PathBuf,
    cache: PathBuf,
}
impl Paths {
    fn new(window: &WebviewWindow) -> Result<Self> {
        let mut base = window
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?;
        let bundled = if tauri::is_dev() {
            base.push("dev");
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist-desktop-resources/plugins")
        } else {
            window
                .path()
                .resource_dir()
                .map_err(|e| e.to_string())?
                .join("static/plugins")
        };
        Ok(Self {
            bundled,
            cache: base.join("browser-plugins"),
        })
    }
    fn load(&self, plugin: Plugin, full: bool, reset: bool) -> Result<Package> {
        let cache = self.cache.join(plugin.filename());
        if self.cache.try_exists().map_err(|e| e.to_string())? {
            check_dir(&self.cache)?;
        }
        let cached = cache.try_exists().map_err(|e| e.to_string())?;
        let bundled = reset || !cached;
        let path = if bundled {
            self.bundled.join(plugin.filename())
        } else {
            cache.clone()
        };
        let meta = fs::symlink_metadata(&path)
            .map_err(|e| format!("无法读取 {} 插件，{e}", plugin.id()))?;
        if !meta.is_file() || meta.len() > MAX_ZIP as u64 {
            return Err(INVALID.into());
        }
        let data = fs::read(&path).map_err(|e| e.to_string())?;
        if bundled {
            let digest: String = Sha256::digest(&data)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            if digest != plugin.digest() && !(tauri::is_dev() && plugin.digest().is_empty()) {
                return Err("内置插件校验失败，请使用同一发行版本的资源。".into());
            }
        }
        let package = parse(plugin, &data, None, bundled, full)?;
        if reset && cached {
            fs::remove_file(cache).map_err(|e| format!("恢复内置插件失败，{e}"))?;
        }
        Ok(package)
    }
}

async fn download(client: &Client, url: String, limit: usize) -> Result<Vec<u8>> {
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("连接 GitHub 失败，{e}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "GitHub 返回 HTTP {}，请稍后重试。",
            response.status().as_u16()
        ));
    }
    if response.content_length().is_some_and(|n| n > limit as u64) {
        return Err(INVALID.into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("下载插件失败，{e}"))?
    {
        if chunk.len() > limit - bytes.len() {
            return Err(INVALID.into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn local<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

async fn sync(paths: Paths, plugin: Plugin, update: bool) -> Result<Info> {
    let client = Client::builder()
        .user_agent(concat!("Lunhui-Desktop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(12))
        .timeout(Duration::from_secs(90))
        .redirect(redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let repo = plugin.repo();
    let body = download(
        &client,
        format!("https://api.github.com/repos/{repo}/git/ref/heads/main"),
        64 * 1024,
    )
    .await?;
    let reference: Value = serde_json::from_slice(&body).map_err(|_| "读取 GitHub 提交失败。")?;
    let revision = reference["object"]["sha"]
        .as_str()
        .filter(|s| valid_revision(s))
        .ok_or(INVALID)?
        .to_owned();
    let (paths, info) = local(move || {
        let info = paths.load(plugin, false, false)?.info;
        Ok((paths, info))
    })
    .await?;
    if !update || revision == info.revision {
        return Ok(info.compared(revision));
    }
    let data = download(
        &client,
        format!("https://codeload.github.com/{repo}/zip/{revision}"),
        MAX_ZIP,
    )
    .await?;
    local(move || {
        let package = parse(plugin, &data, Some(&revision), false, true)?;
        package.save(&paths.cache)?;
        Ok(package.info.compared(revision))
    })
    .await
}

#[derive(Default)]
pub(crate) struct PluginPackages(tokio::sync::Mutex<()>);

#[tauri::command]
pub(crate) async fn plugin_package(
    window: WebviewWindow,
    request: Request,
    packages: State<'_, PluginPackages>,
) -> Result<Response> {
    crate::ensure_local(&window)?;
    let paths = Paths::new(&window)?;
    match request {
        Request::List => {
            local(move || {
                let list = PLUGINS
                    .into_iter()
                    .map(|id| paths.load(id, false, false).map(|p| p.info))
                    .collect::<Result<Vec<_>>>()?;
                Ok(Response::List(list))
            })
            .await
        }
        Request::Read { plugin } => {
            local(move || Ok(paths.load(plugin, true, false)?.response())).await
        }
        Request::Check { plugin } => sync(paths, plugin, false).await.map(Response::Info),
        Request::Update { plugin } => {
            let _guard = packages.0.lock().await;
            sync(paths, plugin, true).await.map(Response::Info)
        }
        Request::Reset { plugin } => {
            let _guard = packages.0.lock().await;
            local(move || Ok(Response::Info(paths.load(plugin, false, true)?.info))).await
        }
    }
}

#[cfg(test)]
mod tests;
