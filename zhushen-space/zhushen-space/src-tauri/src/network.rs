//! 模型请求保留上游状态码及原始字节。协议解析、重试、Key 轮换仍由前端负责。
mod scheduler;
use reqwest::{redirect, Client, Method, Url};
use scheduler::{Kind, Scheduler};
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    State, WebviewWindow,
};
use tokio::{
    sync::oneshot,
    time::{sleep_until, Instant},
};

const MAX_BYTES: usize = 256 * 1024 * 1024;
const BATCH_BYTES: usize = 32 * 1024;
const BATCH_DELAY: Duration = Duration::from_millis(12);

#[derive(Deserialize)]
pub struct ModelRequest {
    url: String,
    method: String,
    headers: HashMap<String, String>,
    body: Option<String>,
    #[serde(default)]
    kind: Kind,
    #[serde(default, rename = "minGapMs")]
    min_gap_ms: u32,
}

#[derive(Default)]
struct Pending {
    requests: HashMap<u32, Active>,
    body_bytes: usize,
}

struct Active {
    token: Arc<()>,
    cancel: oneshot::Sender<()>,
    bytes: usize,
}

struct Registration {
    id: u32,
    token: Arc<()>,
    registry: Arc<Mutex<Pending>>,
    cancelled: oneshot::Receiver<()>,
}

impl Pending {
    fn take(&mut self, id: u32) -> Option<Active> {
        let item = self.requests.remove(&id)?;
        self.body_bytes -= item.bytes;
        Some(item)
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        if let Ok(mut active) = self.registry.lock() {
            // 重载后 WebView 可能复用 channel id。旧请求不能释放新请求的记录。
            if active
                .requests
                .get(&self.id)
                .is_some_and(|r| Arc::ptr_eq(&r.token, &self.token))
            {
                active.take(self.id);
            }
        }
    }
}

#[derive(Clone)]
pub struct Network {
    client: Client,
    active: Arc<Mutex<Pending>>,
    scheduler: Arc<Scheduler>,
    #[cfg(windows)]
    grants: Arc<Mutex<HashSet<String>>>,
    #[cfg(windows)]
    prompt: Arc<tokio::sync::Mutex<()>>,
}

impl Network {
    pub fn new() -> reqwest::Result<Self> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(300))
            .timeout(Duration::from_secs(1800))
            .redirect(redirect::Policy::custom(|attempt| {
                if attempt.previous().len() <= 4
                    && attempt
                        .previous()
                        .first()
                        .is_some_and(|url| url.origin() == attempt.url().origin())
                {
                    attempt.follow()
                } else {
                    attempt.stop()
                }
            }))
            .build()?;
        Ok(Self {
            client,
            active: Default::default(),
            scheduler: Default::default(),
            #[cfg(windows)]
            grants: Default::default(),
            #[cfg(windows)]
            prompt: Default::default(),
        })
    }

    fn prepare(&self, input: ModelRequest) -> Result<reqwest::Request, &'static str> {
        let url = Url::parse(&input.url).map_err(|_| "模型地址格式有误")?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err("请使用不含用户凭据的 HTTP 或 HTTPS 地址");
        }
        let method = match input.method.as_str() {
            "GET" if input.body.is_none() => Method::GET,
            "POST" => Method::POST,
            _ => return Err("仅支持模型 GET 和 POST 请求"),
        };
        let mut builder = self.client.request(method, url);
        for (name, value) in input.headers {
            match name.as_str() {
                "accept"
                | "content-type"
                | "authorization"
                | "x-api-key"
                | "x-goog-api-key"
                | "anthropic-version"
                | "anthropic-dangerous-direct-browser-access"
                | "x-upstream" => {
                    builder = builder.header(name, value);
                }
                _ => return Err("模型请求含不支持的请求头"),
            }
        }
        if let Some(body) = input.body {
            if body.len() > MAX_BYTES {
                return Err("模型请求超过 256 MiB");
            }
            builder = builder.body(body);
        }
        builder
            .build()
            .map_err(|_| "模型请求格式有误，请检查地址和请求头")
    }

    #[cfg(windows)]
    async fn authorize(&self, window: &WebviewWindow, url: &Url) -> Result<(), &'static str> {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONQUESTION, MB_YESNO,
        };
        let origin = url.origin().ascii_serialization();
        let allowed = || self.grants.lock().is_ok_and(|g| g.contains(&origin));
        if allowed() {
            return Ok(());
        }
        let guard = self.prompt.clone().lock_owned().await;
        if allowed() {
            return Ok(());
        }
        let hwnd = window.hwnd().map_err(|_| "无法打开联网确认窗口")?.0 as usize;
        // 将锁留在阻塞线程，防止并发调用或等待期间取消请求时叠出多个对话框。
        let (_guard, origin) = tauri::async_runtime::spawn_blocking(move || {
            let warning = if origin.starts_with("http:") { "\n该地址使用未加密的 HTTP。" } else { "" };
            let text = format!("本次运行期间，允许游戏连接以下地址吗？\n\n{origin}\n\n请求可能包含 API Key、剧情或媒体内容。请只允许你信任的服务。{warning}\0");
            let text: Vec<u16> = text.encode_utf16().collect();
            let title: Vec<u16> = "轮回乐园 · 联网确认\0".encode_utf16().collect();
            // SAFETY: 两个 UTF-16 缓冲区以 NUL 结尾，在对话框返回前一直有效。
            let answer = unsafe {
                MessageBoxW(hwnd as _, text.as_ptr(), title.as_ptr(), MB_YESNO | MB_DEFBUTTON2 | MB_ICONQUESTION)
            };
            if answer == IDYES {
                Ok((guard, origin))
            } else {
                Err("未允许连接该服务")
            }
        }).await.map_err(|_| "联网确认失败")??;
        // 超时或取消后即使确认框仍打开，也不再记录授权。
        self.grants
            .lock()
            .map_err(|_| "联网确认状态异常")?
            .insert(origin);
        Ok(())
    }

    async fn transfer(
        &self,
        request: reqwest::Request,
        events: &Channel,
    ) -> Result<(), &'static str> {
        let mut res = self
            .client
            .execute(request)
            .await
            .map_err(transport_error)?;
        if !(200..=599).contains(&res.status().as_u16()) {
            return Err("模型服务返回了异常状态码");
        }
        if res.status().is_redirection() && res.headers().contains_key("location") {
            return Err("已拦截跨域或过多的重定向，请填写最终地址");
        }
        let mut headers = HashMap::new();
        for key in ["content-type", "retry-after", "x-request-id"] {
            if let Some(value) = res.headers().get(key).and_then(|v| v.to_str().ok()) {
                headers.insert(key, value);
            }
        }
        let status = res.status();
        events.send(InvokeResponseBody::Json(json!({
            "status": status.as_u16(), "statusText": status.canonical_reason().unwrap_or(""), "headers": headers
        }).to_string())).map_err(|_| "无法发送响应头")?;
        // 首包立即交付。后续小片只在固定时间窗内合并，不能随新包延长截止时间。
        let mut batch = Vec::new();
        let send = |bytes| {
            events
                .send(InvokeResponseBody::Raw(bytes))
                .map_err(|_| "无法发送响应内容")
        };
        let mut total = 0usize;
        let mut deadline = Instant::now();
        loop {
            let read = res.chunk();
            tokio::pin!(read);
            let chunk = if batch.is_empty() {
                read.await
            } else {
                tokio::select! {
                    biased;
                    _ = sleep_until(deadline) => {
                        send(std::mem::take(&mut batch))?;
                        read.await
                    }
                    next = &mut read => next,
                }
            };
            let Some(chunk) = chunk.map_err(transport_error)? else {
                if !batch.is_empty() {
                    send(batch)?;
                }
                break;
            };
            if chunk.is_empty() {
                continue;
            }
            total += chunk.len();
            if total > MAX_BYTES {
                return Err("模型响应超过 256 MiB");
            }
            if batch.is_empty() && (total == chunk.len() || chunk.len() >= BATCH_BYTES) {
                send(chunk.to_vec())?;
            } else {
                if batch.is_empty() {
                    deadline = Instant::now() + BATCH_DELAY;
                }
                batch.extend_from_slice(&chunk);
                if batch.len() >= BATCH_BYTES {
                    send(std::mem::take(&mut batch))?;
                }
            }
        }
        Ok(())
    }

    fn register(&self, id: u32, kind: Kind, bytes: usize) -> Result<Registration, String> {
        let mut active = self.active.lock().map_err(|_| "网络状态异常")?;
        let foreground = matches!(kind, Kind::Narrative | Kind::Agent);
        let capacity = if foreground { 64 } else { 60 };
        if active.requests.contains_key(&id) || active.requests.len() >= capacity {
            return Err("并发请求过多，请稍后再试".into());
        }
        let budget = if foreground { 2 * MAX_BYTES } else { MAX_BYTES };
        if bytes > 0 && active.body_bytes.saturating_add(bytes) > budget {
            return Err("等待处理的模型请求内容过大，请稍后重试".into());
        }
        let (tx, rx) = oneshot::channel();
        let token = Arc::new(());
        active.body_bytes += bytes;
        active.requests.insert(
            id,
            Active {
                token: token.clone(),
                cancel: tx,
                bytes,
            },
        );
        Ok(Registration {
            id,
            token,
            registry: self.active.clone(),
            cancelled: rx,
        })
    }

    fn cancel(&self, id: u32) {
        if let Ok(mut active) = self.active.lock() {
            if let Some(item) = active.take(id) {
                let _ = item.cancel.send(());
            }
        }
    }

    pub fn cancel_all(&self) {
        if let Ok(mut active) = self.active.lock() {
            // 丢弃 sender 会唤醒所有接收端。排队和传输中的任务均会释放名额。
            *active = Pending::default();
        }
    }

    async fn run(
        &self,
        events: &Channel,
        mut registration: Registration,
        task: impl std::future::Future<Output = Result<(), &'static str>>,
    ) {
        let result = tokio::select! {
            biased;
            _ = &mut registration.cancelled => return,
            result = task => result,
        };
        drop(registration);
        let end = match result {
            Ok(()) => json!({"done":true}),
            Err(error) => json!({"error":error}),
        };
        let _ = events.send(InvokeResponseBody::Json(end.to_string()));
    }
}

// reqwest 错误文本可能含有带密钥的完整 URL。
fn transport_error(err: reqwest::Error) -> &'static str {
    if err.is_timeout() {
        "模型服务响应超时"
    } else if err.is_connect() {
        "无法连接模型服务，请检查服务地址、网络和证书"
    } else {
        "模型请求失败或响应中断"
    }
}

#[tauri::command]
pub async fn model_http(
    window: WebviewWindow,
    network: State<'_, Network>,
    request: ModelRequest,
    events: Channel,
) -> Result<(), String> {
    crate::ensure_local(&window)?;
    let network = network.inner().clone();
    let kind = request.kind;
    let gap = request.min_gap_ms;
    let bytes = request.body.as_ref().map_or(0, String::len);
    let request = network.prepare(request)?;
    let rx = network.register(events.id(), kind, bytes)?;
    // 先登记再向前端确认，保证即使在收到第一个字节之前也可以取消。
    tauri::async_runtime::spawn(async move {
        network
            .run(&events, rx, async {
                let stage = |name| {
                    events
                        .send(InvokeResponseBody::Json(json!({"stage":name}).to_string()))
                        .map_err(|_| "无法发送任务状态")
                };
                stage("authorizing")?;
                #[cfg(windows)]
                network.authorize(&window, request.url()).await?;
                stage("queued")?;
                let _permit = network.scheduler.acquire(kind, gap).await;
                stage("running")?;
                network.transfer(request, &events).await
            })
            .await;
    });
    Ok(())
}

#[tauri::command]
pub async fn cancel_model_http(
    window: WebviewWindow,
    network: State<'_, Network>,
    id: u32,
) -> Result<(), String> {
    crate::ensure_local(&window)?;
    network.cancel(id);
    Ok(())
}

#[cfg(test)]
mod tests;
