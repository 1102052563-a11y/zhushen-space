use crate::backup::{linked, regular_file};
use percent_encoding::percent_decode_str;
use std::{
    borrow::Cow,
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom},
    ops::Range,
    path::Path,
    time::UNIX_EPOCH,
};
use tauri::http::{
    header::{
        ACCEPT_RANGES, ALLOW, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE,
        CONTENT_TYPE, ETAG, IF_NONE_MATCH, IF_RANGE, LAST_MODIFIED, RANGE, TRANSFER_ENCODING,
    },
    HeaderValue, Method, Request, Response, StatusCode,
};

const DIRECTORIES: &str = include_str!("../resources.txt");
type AssetResponse = Response<Cow<'static, [u8]>>;

// 保留原来的 /wiki/、/worlddetail/ 等 URL。未知命名空间仍走 Tauri 内嵌资源。
pub fn serve(
    root: &Path,
    mounts: &crate::packs::Mounts,
    request: &Request<Vec<u8>>,
    response: &mut AssetResponse,
) {
    let uri = request.uri();
    if uri.scheme_str() != Some("tauri") || uri.authority().map(|a| a.as_str()) != Some("localhost")
    {
        return;
    }
    let Some(path) = uri.path().strip_prefix('/') else {
        return;
    };
    let decoded = percent_decode_str(path).decode_utf8_lossy();
    let directory = decoded.split('/').next().unwrap_or_default();
    if !DIRECTORIES.split_whitespace().any(|dir| dir == directory) {
        return;
    }
    // 无本地音乐时仍让内置的空清单通过，兼容没有音乐文件的构建。
    if decoded == "bgm/manifest.json" && !mounts.installed(directory) {
        return;
    }

    // 路由确定后清除框架给首页设置的响应内容，保留其安全策略与跨域头。
    empty(response, StatusCode::NOT_FOUND);
    if request.method() != Method::GET && request.method() != Method::HEAD {
        *response.status_mut() = StatusCode::METHOD_NOT_ALLOWED;
        response
            .headers_mut()
            .insert(ALLOW, HeaderValue::from_static("GET, HEAD"));
        return;
    }
    if decoded.contains('\u{fffd}') {
        return;
    }
    let name = decoded.split_once('/').map_or("", |(_, name)| name);
    if let Some(reader) = mounts.asset(directory, name) {
        let mime = mime_guess::from_path(&reader.entry.path).first_or_octet_stream();
        let mut asset = Asset {
            len: reader.entry.size,
            mime: HeaderValue::from_str(mime.as_ref())
                .unwrap_or(HeaderValue::from_static("application/octet-stream")),
            etag: HeaderValue::from_str(&format!("\"{}\"", reader.entry.sha256)).ok(),
            source: reader,
        };
        if asset.respond(request, response).is_err() {
            empty(response, StatusCode::INTERNAL_SERVER_ERROR);
        }
        return;
    }
    // 分包版禁止从旧静态目录补读已移除、未安装或校验失败的文件。
    if root.join("packs.txt").is_file() {
        return;
    }
    let Some(mut asset) = open_asset(root, directory, &decoded) else {
        return;
    };
    if asset.respond(request, response).is_err() {
        empty(response, StatusCode::INTERNAL_SERVER_ERROR);
    }
}

fn empty(response: &mut AssetResponse, status: StatusCode) {
    *response.status_mut() = status;
    *response.body_mut() = Cow::Borrowed(b"");
    let headers = response.headers_mut();
    for name in [
        CONTENT_TYPE,
        CONTENT_ENCODING,
        CONTENT_RANGE,
        TRANSFER_ENCODING,
        ACCEPT_RANGES,
        ETAG,
        LAST_MODIFIED,
    ] {
        headers.remove(name);
    }
    headers.insert(CONTENT_LENGTH, HeaderValue::from_static("0"));
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
}

// 增量资源来自已验签的内存快照。保留 Tauri 安全头，禁止 WebView 缓存覆盖下一次切换。
pub(crate) fn serve_content(
    path: &str,
    bytes: &[u8],
    request: &Request<Vec<u8>>,
    response: &mut AssetResponse,
) {
    empty(response, StatusCode::NOT_FOUND);
    if request.method() != Method::GET && request.method() != Method::HEAD {
        *response.status_mut() = StatusCode::METHOD_NOT_ALLOWED;
        response
            .headers_mut()
            .insert(ALLOW, HeaderValue::from_static("GET, HEAD"));
        return;
    }
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let mut asset = Asset {
        len: bytes.len() as u64,
        mime: HeaderValue::from_str(mime.as_ref())
            .unwrap_or(HeaderValue::from_static("application/octet-stream")),
        etag: None,
        source: io::Cursor::new(bytes),
    };
    if asset.respond(request, response).is_err() {
        empty(response, StatusCode::INTERNAL_SERVER_ERROR);
    }
}

struct Asset<R> {
    source: R,
    len: u64,
    mime: HeaderValue,
    etag: Option<HeaderValue>,
}

fn open_asset(root: &Path, directory: &str, relative: &str) -> Option<Asset<File>> {
    // Windows 盘符、反斜线、NTFS 数据流及路径回退均不允许。校验路径后再打开普通文件。
    if relative.contains(['\\', ':', '\0'])
        || relative
            .strip_suffix('/')
            .unwrap_or(relative)
            .split('/')
            .any(|s| s.is_empty() || s.ends_with(['.', ' ']))
        || linked(&fs::symlink_metadata(root).ok()?)
    {
        return None;
    }
    let root = root.canonicalize().ok()?;
    let mut path = root.join(relative);
    if relative.ends_with('/') || path.is_dir() {
        path.push("index.html");
    }
    let path = path.canonicalize().ok()?;
    if !path.starts_with(root.join(directory)) {
        return None;
    }
    let source = regular_file(&path).ok()?;
    let meta = source.metadata().ok()?;
    let len = meta.len();
    // 以版本文件的大小及修改时间作弱验证器，命中时无需为校验再读整个文件。
    let etag = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .and_then(|d| HeaderValue::from_str(&format!("W/\"{len:x}-{:x}\"", d.as_nanos())).ok());
    // chunks.json.gz 由前端主动解压，不能加 Content-Encoding 导致浏览器先解压一次。
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let mime = HeaderValue::from_str(mime.as_ref()).ok()?;
    Some(Asset {
        source,
        len,
        mime,
        etag,
    })
}

impl<R: Read + Seek> Asset<R> {
    fn respond(
        &mut self,
        request: &Request<Vec<u8>>,
        response: &mut AssetResponse,
    ) -> io::Result<()> {
        let headers = response.headers_mut();
        headers.insert(CONTENT_TYPE, self.mime.clone());
        headers.insert(ACCEPT_RANGES, HeaderValue::from_static("bytes"));
        if let Some(tag) = &self.etag {
            headers.insert(ETAG, tag.clone());
            headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
        }
        let unchanged = request
            .headers()
            .get_all(IF_NONE_MATCH)
            .iter()
            .filter_map(|v| v.to_str().ok())
            .flat_map(|s| s.split(','))
            .map(str::trim)
            .any(|candidate| {
                candidate == "*"
                    || self
                        .etag
                        .as_ref()
                        .and_then(|tag| tag.to_str().ok())
                        .is_some_and(|tag| {
                            tag.trim_start_matches("W/") == candidate.trim_start_matches("W/")
                        })
            });
        if unchanged {
            headers.remove(CONTENT_LENGTH);
            *response.status_mut() = StatusCode::NOT_MODIFIED;
            return Ok(());
        }

        // HEAD 总是返回完整表示的长度。If-Range 需要强验证器，弱标签不能保证逐字节相同。
        let mut ranges = request.headers().get_all(RANGE).iter();
        let range = if request.method() == Method::GET && !request.headers().contains_key(IF_RANGE)
        {
            ranges
                .next()
                .filter(|_| ranges.next().is_none())
                .and_then(|v| v.to_str().ok())
        } else {
            None
        };
        let (status, span) = match range.map_or(Ok(None), |s| byte_range(s, self.len)) {
            Err(()) => {
                headers.insert(
                    CONTENT_RANGE,
                    format!("bytes */{}", self.len).parse().unwrap(),
                );
                *response.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
                return Ok(());
            }
            Ok(Some(span)) => {
                headers.insert(
                    CONTENT_RANGE,
                    format!("bytes {}-{}/{}", span.start, span.end - 1, self.len)
                        .parse()
                        .unwrap(),
                );
                (StatusCode::PARTIAL_CONTENT, span)
            }
            Ok(None) => (StatusCode::OK, 0..self.len),
        };
        let count = span.end - span.start;
        headers.insert(CONTENT_LENGTH, HeaderValue::from(count));
        *response.status_mut() = status;
        if request.method() == Method::HEAD || count == 0 {
            return Ok(());
        }
        if span.start != 0 {
            self.source.seek(SeekFrom::Start(span.start))?;
        }
        let size = usize::try_from(count).map_err(io::Error::other)?;
        let mut bytes = Vec::new();
        bytes.try_reserve_exact(size).map_err(io::Error::other)?;
        bytes.resize(size, 0);
        self.source.read_exact(&mut bytes)?;
        *response.body_mut() = Cow::Owned(bytes);
        Ok(())
    }
}

// 单段 bytes 范围使用左闭右开区间。未知单位或多段请求可忽略 Range 并返回完整 200。
fn byte_range(value: &str, len: u64) -> Result<Option<Range<u64>>, ()> {
    let Some((unit, value)) = value.trim().split_once('=') else {
        return Ok(None);
    };
    if !unit.eq_ignore_ascii_case("bytes") || value.contains(',') {
        return Ok(None);
    }
    let (first, last) = value.trim().split_once('-').ok_or(())?;
    let number = |s: &str| {
        if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
            return Err(());
        }
        // 远超 u64 的结束位置与后缀长度也可以安全裁至文件末尾。
        Ok(s.parse::<u64>().unwrap_or(u64::MAX))
    };
    let (start, end) = if first.is_empty() {
        (len.saturating_sub(number(last)?), len)
    } else {
        let end = if last.is_empty() {
            len
        } else {
            number(last)?.saturating_add(1).min(len)
        };
        (number(first)?, end)
    };
    if start >= end {
        return Err(());
    }
    Ok(Some(start..end))
}

#[cfg(test)]
mod tests;
