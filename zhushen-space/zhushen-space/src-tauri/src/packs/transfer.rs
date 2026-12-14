//! .lhpack 的有序压缩分片。只写本版本的 .part，最终验证成功后由挂载层原子切换。
use super::{Entry, Pack, Result, CANCELLED};
use crate::backup::{linked, regular_file, single_link};
use crate::updates::hex;
use reqwest::{header, Client, StatusCode};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    ops::Range,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

pub(super) enum Source {
    Local(PathBuf),
    Remote(Client, String),
}

const READ: &str = "无法读取资源包文件，请检查文件是否完整";
const WRITE: &str = "无法写入资源包缓存，请检查权限和可用空间";
const INTERRUPTED: &str = "资源包下载中断，请稍后继续";
const INVALID_RANGE: &str = "资源包服务器返回的字节范围或长度不符";
const BAD_HASH: &str = "资源包校验不通过，请重新获取损坏的分片";
const BUFFER: usize = 256 * 1024;

fn check(cancel: &AtomicBool) -> Result<()> {
    if cancel.load(Ordering::Acquire) {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}

fn open_part(path: &Path) -> Result<File> {
    let mut options = OpenOptions::new();
    options.read(true).write(true);
    // 验证已打开的句柄前，不截断也不写入。首次创建必须独占。
    match path.symlink_metadata() {
        Ok(m) if m.is_file() && !linked(&m) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            options.create_new(true);
        }
        _ => return Err(WRITE.into()),
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options
            .share_mode(0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path).map_err(|_| WRITE)?;
    let meta = file.metadata().map_err(|_| WRITE)?;
    if !meta.is_file() || linked(&meta) || !single_link(&file) {
        return Err(WRITE.into());
    }
    Ok(file)
}

fn matches_hash(
    src: &mut File,
    offset: u64,
    entry: &Entry,
    cancel: &AtomicBool,
    buf: &mut [u8],
    mut whole: Option<&mut Sha256>,
) -> Result<bool> {
    let mut hash = Sha256::new();
    src.seek(SeekFrom::Start(offset)).map_err(|_| READ)?;
    let mut left = entry.length;
    while left > 0 {
        check(cancel)?;
        let n = left.min(buf.len() as u64) as usize;
        src.read_exact(&mut buf[..n]).map_err(|_| READ)?;
        hash.update(&buf[..n]);
        if let Some(total) = whole.as_mut() {
            total.update(&buf[..n]);
        }
        left -= n as u64;
    }
    Ok(hex(&hash.finalize()) == entry.stored_hash)
}

enum Origin {
    Part,
    Previous(u64),
    Fetch,
}

struct Job {
    span: Range<u64>,
    origin: Origin,
}

#[derive(Default)]
struct Plan {
    jobs: Vec<Job>,
    // 文件尾的半片没有独立校验值。续完后若校验失败，单独重取这一片。
    resume: Option<Range<u64>>,
}

impl Plan {
    fn push(&mut self, span: Range<u64>, origin: Origin) {
        if span.is_empty() {
            return;
        }
        if let Some(last) = self.jobs.last_mut() {
            if matches!(
                (&last.origin, &origin),
                (Origin::Fetch, Origin::Fetch) | (Origin::Part, Origin::Part)
            ) {
                last.span.end = span.end;
                return;
            }
        }
        self.jobs.push(Job { span, origin });
    }

    // 大量零碎改动时，只保留最值得复用的间隔，其余连同缺片合并请求。
    fn coalesce(&mut self) {
        let gaps: Vec<_> = self
            .jobs
            .iter()
            .filter(|j| matches!(j.origin, Origin::Fetch))
            .map(|j| j.span.clone())
            .collect();
        if gaps.len() <= 32 {
            return;
        }
        let mut breaks: Vec<_> = gaps.windows(2).map(|g| g[0].end..g[1].start).collect();
        breaks.sort_by_key(|r| r.end - r.start);
        breaks.truncate(gaps.len() - 32);
        breaks.sort_by_key(|r| r.start);
        let mut merged = breaks.into_iter().peekable();
        for job in std::mem::take(&mut self.jobs) {
            if merged.peek().is_some_and(|r| r.end <= job.span.start) {
                merged.next();
            }
            let fetch = merged.peek().is_some_and(|r| r.contains(&job.span.start));
            if fetch
                && self
                    .resume
                    .as_ref()
                    .is_some_and(|r| job.span.contains(&r.start))
            {
                self.resume = None;
            }
            self.push(job.span, if fetch { Origin::Fetch } else { job.origin });
        }
    }
}

fn plan(
    pack: &Pack,
    part: &mut File,
    mut previous: Option<(&Pack, &mut File)>,
    cancel: &AtomicBool,
    buf: &mut [u8],
) -> Result<Plan> {
    let mut out = Plan::default();
    let len = part.metadata().map_err(|_| READ)?.len();
    let mut old = HashMap::new();
    if let Some((before, _)) = &previous {
        for entry in &before.files {
            old.insert((&entry.stored_hash, entry.length), entry.offset);
        }
    }
    for entry in &pack.files {
        check(cancel)?;
        let span = entry.offset..entry.offset + entry.length;
        if span.end <= len && matches_hash(part, span.start, entry, cancel, buf, None)? {
            out.push(span, Origin::Part);
            continue;
        }
        if let (Some(&offset), Some((_, file))) = (
            old.get(&(&entry.stored_hash, entry.length)),
            previous.as_mut(),
        ) {
            if matches_hash(file, offset, entry, cancel, buf, None).unwrap_or(false) {
                out.push(span, Origin::Previous(offset));
                continue;
            }
        }
        if len > span.start && len < span.end {
            out.resume = Some(span.start..len);
            out.push(span.start..len, Origin::Part);
            out.push(len..span.end, Origin::Fetch);
        } else {
            out.push(span, Origin::Fetch);
        }
    }
    out.coalesce();
    Ok(out)
}

struct Output<'a> {
    file: File,
    total: u64,
    reused: u64,
    cancel: &'a AtomicBool,
    progress: &'a (dyn Fn(u64, u64) + Send + Sync),
    last: Instant,
}

impl Output<'_> {
    fn report(&mut self, done: u64) {
        if self.last.elapsed() >= Duration::from_millis(120) {
            (self.progress)(done, self.reused);
            self.last = Instant::now();
        }
    }

    fn copy(
        &mut self,
        src: &mut File,
        offset: u64,
        span: Range<u64>,
        buf: &mut [u8],
        reuse: bool,
    ) -> Result<()> {
        src.seek(SeekFrom::Start(offset)).map_err(|_| READ)?;
        self.file
            .seek(SeekFrom::Start(span.start))
            .map_err(|_| WRITE)?;
        let mut pos = span.start;
        while pos < span.end {
            check(self.cancel)?;
            let n = (span.end - pos).min(buf.len() as u64) as usize;
            src.read_exact(&mut buf[..n]).map_err(|_| READ)?;
            self.file.write_all(&buf[..n]).map_err(|_| WRITE)?;
            pos += n as u64;
            if reuse {
                self.reused += n as u64;
            }
            self.report(pos);
        }
        Ok(())
    }

    // true 表示源不支持 Range，已从头获取全包，可以停止其余分片请求。
    async fn fill(&mut self, source: &Source, span: Range<u64>, buf: &mut [u8]) -> Result<bool> {
        check(self.cancel)?;
        match source {
            Source::Local(path) => {
                let mut src = regular_file(path).map_err(|_| "无法打开离线资源包")?;
                if src.metadata().map_err(|_| READ)?.len() != self.total {
                    return Err("离线资源包大小与清单不一致".into());
                }
                self.copy(&mut src, span.start, span, buf, false)?;
                Ok(false)
            }
            Source::Remote(client, url) => {
                let cancel = self.cancel;
                tokio::select! {
                    result = self.download(client, url, span) => result,
                    _ = async {
                        while !cancel.load(Ordering::Acquire) {
                            tokio::time::sleep(Duration::from_millis(100)).await;
                        }
                    } => Err(CANCELLED.into()),
                }
            }
        }
    }

    async fn download(&mut self, client: &Client, url: &str, mut span: Range<u64>) -> Result<bool> {
        let mut ranged = span.start != 0 || span.end != self.total;
        let mut response = loop {
            check(self.cancel)?;
            let mut request = client.get(url).header(header::ACCEPT_ENCODING, "identity");
            if ranged {
                request = request.header(
                    header::RANGE,
                    format!("bytes={}-{}", span.start, span.end - 1),
                );
            }
            let res = request
                .timeout(Duration::from_secs(3600))
                .send()
                .await
                .map_err(|_| INTERRUPTED)?;
            if ranged
                && matches!(
                    res.status(),
                    StatusCode::RANGE_NOT_SATISFIABLE
                        | StatusCode::BAD_REQUEST
                        | StatusCode::NOT_IMPLEMENTED
                )
            {
                ranged = false;
                continue;
            }
            break res;
        };
        let full = match response.status() {
            StatusCode::PARTIAL_CONTENT if ranged => {
                let expected = format!("bytes {}-{}/{}", span.start, span.end - 1, self.total);
                let mut ranges = response.headers().get_all(header::CONTENT_RANGE).iter();
                if ranges.next().and_then(|v| v.to_str().ok()) != Some(expected.as_str())
                    || ranges.next().is_some()
                {
                    return Err(INVALID_RANGE.into());
                }
                false
            }
            StatusCode::OK => {
                if response.headers().contains_key(header::CONTENT_RANGE) {
                    return Err(INVALID_RANGE.into());
                }
                span = 0..self.total;
                self.reused = 0;
                true
            }
            StatusCode::NOT_FOUND => {
                return Err("更新源尚未提供这个资源包，可将离线包放入导入目录".into())
            }
            status => return Err(format!("获取资源包失败（HTTP {}）", status.as_u16())),
        };
        if response
            .content_length()
            .is_some_and(|n| n != span.end - span.start)
            || response
                .headers()
                .get_all(header::CONTENT_ENCODING)
                .iter()
                .any(|v| !v.as_bytes().eq_ignore_ascii_case(b"identity"))
        {
            return Err(INVALID_RANGE.into());
        }
        self.file
            .seek(SeekFrom::Start(span.start))
            .map_err(|_| WRITE)?;
        let mut pos = span.start;
        while let Some(chunk) = response.chunk().await.map_err(|_| INTERRUPTED)? {
            check(self.cancel)?;
            pos += chunk.len() as u64;
            if pos > span.end {
                return Err(INVALID_RANGE.into());
            }
            self.file.write_all(&chunk).map_err(|_| WRITE)?;
            self.report(pos);
        }
        if pos != span.end {
            return Err(INTERRUPTED.into());
        }
        Ok(full)
    }
}

/// 上级已经校验清单、目录和更新源。旧包是只读参考，即使它缺失或损坏也可从源补齐。
pub(super) async fn prepare(
    pack: &Pack,
    part: &Path,
    source: Source,
    previous: Option<(&Pack, &Path)>,
    cancel: &AtomicBool,
    progress: impl Fn(u64, u64) + Send + Sync,
) -> Result<()> {
    check(cancel)?;
    pack.validate()?;
    let mut out = Output {
        file: open_part(part)?,
        total: pack.size,
        reused: 0,
        cancel,
        progress: &progress,
        last: Instant::now(),
    };
    if out.file.metadata().map_err(|_| READ)?.len() > pack.size {
        out.file.set_len(pack.size).map_err(|_| WRITE)?;
    }
    let mut old = previous.and_then(|(p, path)| regular_file(path).ok().map(|file| (p, file)));
    let mut buf = vec![0; BUFFER];
    let Plan { jobs, mut resume } = plan(
        pack,
        &mut out.file,
        old.as_mut().map(|(p, file)| (*p, file)),
        cancel,
        &mut buf,
    )?;
    for job in jobs {
        check(cancel)?;
        match job.origin {
            Origin::Part => {
                out.reused += job.span.end - job.span.start;
                out.report(job.span.end);
            }
            Origin::Previous(offset) => {
                let file = &mut old.as_mut().ok_or(READ)?.1;
                out.copy(file, offset, job.span, &mut buf, true)?;
            }
            Origin::Fetch => {
                if out.fill(&source, job.span, &mut buf).await? {
                    resume = None;
                    break;
                }
            }
        }
    }
    // 同一趟顺序读核对各个分片和整包。只在半片续传且前缀不匹配时额外重取该片。
    loop {
        check(cancel)?;
        let mut whole = Sha256::new();
        let mut verified = true;
        for entry in &pack.files {
            if !matches_hash(
                &mut out.file,
                entry.offset,
                entry,
                cancel,
                &mut buf,
                Some(&mut whole),
            )? {
                let Some(span) = resume.take().filter(|r| r.start == entry.offset) else {
                    return Err(BAD_HASH.into());
                };
                out.reused -= span.end - span.start;
                out.fill(&source, entry.offset..entry.offset + entry.length, &mut buf)
                    .await?;
                verified = false;
                break;
            }
        }
        if !verified {
            continue;
        }
        if hex(&whole.finalize()) != pack.sha256
            || out.file.metadata().map_err(|_| READ)?.len() != pack.size
        {
            return Err(BAD_HASH.into());
        }
        out.file.sync_all().map_err(|_| WRITE)?;
        check(cancel)?;
        progress(pack.size, out.reused);
        return check(cancel);
    }
}

#[cfg(test)]
mod tests;
