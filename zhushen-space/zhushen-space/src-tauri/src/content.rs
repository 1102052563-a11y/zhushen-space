//! 内容版与安装程序、可选离线资料包互相独立。ZIP 只解到内存，不把条目名用作磁盘路径。
mod bundle;
mod cache;
#[cfg(test)]
mod tests;

use bundle::{Offer, Prepared};
use cache::Cache;
use percent_encoding::percent_decode_str;
use serde::Serialize;
use std::{
    borrow::Cow,
    collections::HashMap,
    path::Path,
    sync::{Arc, RwLock},
    time::Duration,
};
use tauri::{
    http::{Request, Response},
    State, WebviewWindow,
};
use tokio::sync::Mutex;

type Result<T> = std::result::Result<T, String>;
type Files = HashMap<String, Vec<u8>>;
const SHELL: &str = env!("CARGO_PKG_VERSION");
const MAX_REVISION: u64 = (1 << 53) - 1;
const MAX_ENVELOPE: usize = 64 * 1024;
const MAX_ZIP: usize = 96 * 1024 * 1024;
const INVALID: &str = "内容更新清单无效或与当前客户端不兼容";
const BAD_ZIP: &str = "内容更新包不完整或含有不支持的文件";
const CACHE_ERROR: &str = "无法访问内容更新缓存，请检查磁盘空间、目录权限及其他客户端实例";

#[derive(Default, Clone)]
pub(crate) struct Routes(Arc<RwLock<Files>>);

impl Routes {
    pub(crate) fn serve(
        &self,
        request: &Request<Vec<u8>>,
        response: &mut Response<Cow<'static, [u8]>>,
    ) -> bool {
        let uri = request.uri();
        if uri.scheme_str() != Some("tauri")
            || uri.authority().map(|a| a.as_str()) != Some("localhost")
        {
            return false;
        }
        let path = uri.path().strip_prefix('/').unwrap_or(uri.path());
        let path = if path.is_empty() { "index.html" } else { path };
        let Ok(path) = percent_decode_str(path).decode_utf8() else {
            return false;
        };
        let files = self.0.read().unwrap_or_else(|e| e.into_inner());
        let Some(bytes) = files.get(path.as_ref()) else {
            return false;
        };
        crate::resources::serve_content(&path, bytes, request, response);
        true
    }

    fn switch(&self, files: Files) {
        *self.0.write().unwrap_or_else(|e| e.into_inner()) = files;
    }
}

#[derive(Serialize, Clone)]
struct Info {
    revision: u64,
    size: usize,
    notes: String,
}

#[derive(Serialize)]
pub(crate) struct Status {
    shell: &'static str,
    active: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    available: Option<Info>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ready: Option<u64>,
}

pub(crate) struct Content {
    pub routes: Routes,
    session: Mutex<Session>,
}

#[derive(Default)]
struct Session {
    cache: Option<Cache>,
    highest: u64,
    active: u64,
    pending: bool,
    offer: Option<Offer>,
    ready: Option<Prepared>,
}

impl Content {
    pub fn new(base: &Path, enabled: bool) -> Self {
        let routes = Routes::default();
        let mut session = Session::default();
        // 仅在进程启动时读取已确认版本。试运行未确认时保留最高版本号，回到内置页面。
        if enabled {
            if let Ok((cache, state)) = Cache::open(base) {
                session.highest = state.highest;
                if state.confirmed {
                    if let Ok(files) = cache.load(state.highest) {
                        routes.switch(files);
                        session.active = state.highest;
                    } else {
                        let _ = cache.record(state.highest, false);
                    }
                }
                session.cache = Some(cache);
            }
        }
        Self {
            routes,
            session: Mutex::new(session),
        }
    }
}

impl Session {
    fn status(&self) -> Status {
        Status {
            shell: SHELL,
            active: self.active,
            available: self.offer.as_ref().map(|o| o.info.clone()),
            ready: self.ready.as_ref().map(|p| p.revision),
        }
    }

    fn select(&mut self, offer: Option<Offer>) {
        self.ready = None;
        self.offer = offer.filter(|o| o.info.revision > self.highest);
    }

    fn apply(&mut self, routes: &Routes, revision: u64) -> Result<()> {
        let cache = self.cache.as_ref().ok_or(CACHE_ERROR)?;
        let ready = self
            .ready
            .as_ref()
            .filter(|p| p.revision == revision && revision > self.highest)
            .ok_or("请先下载并验证对应内容版本")?;
        // 先保存完整的已验证包，再原子写入试运行标记。崩溃时不会切到半份内容。
        cache.install(ready)?;
        cache.record(revision, false)?;
        cache.forget(self.highest);
        self.highest = revision;
        self.active = revision;
        self.pending = true;
        self.offer = None;
        routes.switch(self.ready.take().unwrap().files);
        Ok(())
    }

    fn confirm(&mut self, revision: u64) -> Result<()> {
        if revision != self.active {
            return Err("当前页面与试运行内容版本不一致，请重新打开客户端".into());
        }
        if self.pending {
            self.cache
                .as_ref()
                .ok_or(CACHE_ERROR)?
                .record(revision, true)?;
            self.pending = false;
        }
        Ok(())
    }

    fn rollback(&mut self, routes: &Routes) -> Result<()> {
        if self.active != 0 {
            let cache = self.cache.as_ref().ok_or(CACHE_ERROR)?;
            cache.record(self.highest, false)?;
            cache.forget(self.highest);
        }
        routes.switch(Files::new());
        self.active = 0;
        self.pending = false;
        self.select(None);
        Ok(())
    }
}

async fn fetch(url: String, expected: Option<usize>) -> Result<Option<Vec<u8>>> {
    let limit = expected.unwrap_or(MAX_ENVELOPE);
    let mut response = crate::updates::client()?
        .get(url)
        .timeout(Duration::from_secs(if expected.is_some() {
            600
        } else {
            25
        }))
        .send()
        .await
        .map_err(|_| "无法连接 GitHub 内容更新源")?;
    if response.status() == reqwest::StatusCode::NOT_FOUND && expected.is_none() {
        return Ok(None);
    }
    if response.status() != reqwest::StatusCode::OK {
        return Err(format!(
            "读取内容更新失败（HTTP {}）",
            response.status().as_u16()
        ));
    }
    if response
        .content_length()
        .is_some_and(|size| size > limit as u64)
    {
        return Err("内容更新超过预期大小".into());
    }
    let mut bytes = Vec::with_capacity(limit);
    while let Some(chunk) = response.chunk().await.map_err(|_| "内容下载中断，请重试")? {
        if chunk.len() > limit - bytes.len() {
            return Err("内容更新超过预期大小".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if expected.is_some_and(|size| bytes.len() != size) {
        return Err(BAD_ZIP.into());
    }
    Ok(Some(bytes))
}

#[tauri::command]
pub(crate) async fn content_update(
    window: WebviewWindow,
    content: State<'_, Content>,
    action: String,
    revision: u64,
) -> Result<Status> {
    crate::ensure_local(&window)?;
    let mut state = content.session.lock().await;
    let action = action.as_str();
    if !matches!(action, "download" | "apply" | "confirm") && revision != 0 {
        return Err("内容版本参数无效".into());
    }
    match action {
        "status" => {}
        "confirm" => state.confirm(revision)?,
        "rollback" => state.rollback(&content.routes)?,
        "check" => {
            state.cache.as_ref().ok_or(CACHE_ERROR)?;
            let url = format!("https://raw.githubusercontent.com/1102052563-a11y/zhushen-space/master/updates/{SHELL}/windows.json");
            let offer = fetch(url, None).await?.map(Offer::verify).transpose()?;
            state.select(offer);
        }
        "download" => {
            let offer = state
                .offer
                .as_ref()
                .filter(|o| o.info.revision == revision && revision > state.highest)
                .ok_or("请先检查对应的内容版本")?
                .clone();
            let bytes = fetch(offer.url(), Some(offer.info.size))
                .await?
                .ok_or(BAD_ZIP)?;
            let ready = tauri::async_runtime::spawn_blocking(move || offer.prepare(bytes))
                .await
                .map_err(|_| BAD_ZIP)??;
            state.ready = Some(ready);
        }
        "apply" => state.apply(&content.routes, revision)?,
        _ => return Err("未知的内容更新操作".into()),
    }
    Ok(state.status())
}
