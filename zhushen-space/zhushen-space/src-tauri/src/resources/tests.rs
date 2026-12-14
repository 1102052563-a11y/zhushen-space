use super::*;
use std::io::Write;
use tauri::http::header::HeaderName;

const URL: &str = "tauri://localhost/wiki/file.webp";

fn request(
    root: &Path,
    method: Method,
    url: &str,
    headers: &[(HeaderName, &str)],
) -> AssetResponse {
    let mut req = Request::builder().method(method).uri(url);
    for (name, value) in headers {
        req = req.header(name.clone(), *value);
    }
    let mut response = Response::builder()
        .header(CONTENT_TYPE, "text/html")
        .header(CONTENT_LENGTH, "4")
        .header(CONTENT_ENCODING, "gzip")
        .header("Access-Control-Allow-Origin", "http://tauri.localhost")
        .body(Cow::Borrowed(&b"game"[..]))
        .unwrap();
    serve(
        root,
        &crate::packs::Mounts::default(),
        &req.body(Vec::new()).unwrap(),
        &mut response,
    );
    response
}

fn sample() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let wiki = dir.path().join("wiki");
    fs::create_dir_all(wiki.join("世界")).unwrap();
    fs::write(wiki.join("世界/index.html"), "page").unwrap();
    fs::write(wiki.join("file.webp"), "0123456789").unwrap();
    fs::write(wiki.join("empty.json"), "").unwrap();
    dir
}

#[test]
fn serves_only_packaged_namespaces() {
    let dir = sample();
    let root = dir.path();
    fs::write(root.join("other.json"), "{}").unwrap();
    fs::hard_link(root.join("other.json"), root.join("wiki/linked.json")).unwrap();
    for url in [
        "tauri://localhost/wiki/%E4%B8%96%E7%95%8C/?v=1",
        "tauri://localhost/wiki/%E4%B8%96%E7%95%8C",
    ] {
        let res = request(root, Method::GET, url, &[]);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.body().as_ref(), b"page");
        assert_eq!(res.headers()[CONTENT_TYPE], "text/html");
        assert_eq!(
            res.headers()["Access-Control-Allow-Origin"],
            "http://tauri.localhost"
        );
        assert!(!res.headers().contains_key(CONTENT_ENCODING));
    }
    for url in [
        "tauri://localhost/wiki/missing",
        "tauri://localhost/wiki/%ff",
        "tauri://localhost/wiki/linked.json",
        "tauri://localhost/wiki/%2e%2e/other.json",
        "tauri://localhost/wiki/%2e%2e%5cother.json",
        "tauri://localhost/wiki/%2e%2e%20/other.json",
        "tauri://localhost/wiki/C%3A/other.json",
        "tauri://localhost/wiki/file.webp%3Asecret",
    ] {
        let res = request(root, Method::GET, url, &[(RANGE, "bytes=0-2")]);
        assert_eq!(res.status(), StatusCode::NOT_FOUND, "{url}");
        assert!(res.body().is_empty());
        assert_eq!(res.headers()[CONTENT_LENGTH], "0");
        assert!(!res.headers().contains_key(ETAG));
    }
    for url in [
        "tauri://localhost/other.json",
        "https://example.org/wiki/file.webp",
        "tauri://localhost:8080/wiki/file.webp",
    ] {
        assert_eq!(
            request(root, Method::GET, url, &[]).body().as_ref(),
            b"game"
        );
    }
    let post = request(root, Method::POST, URL, &[]);
    assert_eq!(post.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(post.headers()[ALLOW], "GET, HEAD");
    assert!(post.body().is_empty());
}

#[test]
fn serves_exact_ranges_suffixes_and_unsatisfiable_offsets() {
    let dir = sample();
    let root = dir.path();
    for (range, expected, content_range) in [
        ("bytes=0-0", "0", "bytes 0-0/10"),
        ("bytes=3-6", "3456", "bytes 3-6/10"),
        ("bytes=7-", "789", "bytes 7-9/10"),
        ("bytes=-4", "6789", "bytes 6-9/10"),
        ("bytes=8-999999999999999999999", "89", "bytes 8-9/10"),
        ("BYTES=-99", "0123456789", "bytes 0-9/10"),
    ] {
        let res = request(root, Method::GET, URL, &[(RANGE, range)]);
        assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(res.headers()[ACCEPT_RANGES], "bytes");
        assert_eq!(res.headers()[CONTENT_TYPE], "image/webp");
        assert_eq!(res.headers()[CONTENT_RANGE], content_range);
        assert_eq!(res.headers()[CONTENT_LENGTH], expected.len().to_string());
        assert_eq!(res.body().as_ref(), expected.as_bytes());
    }
    for range in [
        "bytes=10-",
        "bytes=5-1",
        "bytes=-0",
        "bytes=bad-",
        "bytes=999999999999999999999-",
    ] {
        let res = request(root, Method::GET, URL, &[(RANGE, range)]);
        assert_eq!(res.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(res.headers()[CONTENT_RANGE], "bytes */10");
        assert_eq!(res.headers()[CONTENT_LENGTH], "0");
        assert!(res.body().is_empty());
    }
    let empty = request(
        root,
        Method::GET,
        "tauri://localhost/wiki/empty.json",
        &[(RANGE, "bytes=0-")],
    );
    assert_eq!(empty.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(empty.headers()[CONTENT_RANGE], "bytes */0");
    for range in ["items=2-4", "bytes=0-2,6-8"] {
        let res = request(root, Method::GET, URL, &[(RANGE, range)]);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.body().as_ref(), b"0123456789");
        assert!(!res.headers().contains_key(CONTENT_RANGE));
    }
}

#[test]
fn head_and_conditional_get_only_reuse_unchanged_resources() {
    let dir = sample();
    let root = dir.path();
    let head = request(root, Method::HEAD, URL, &[(RANGE, "bytes=2-4")]);
    assert_eq!(head.status(), StatusCode::OK);
    assert!(head.body().is_empty());
    assert_eq!(head.headers()[CONTENT_LENGTH], "10");
    let tag = head.headers()[ETAG].to_str().unwrap();
    let validators = format!("\"other\", {tag}");
    let cached = request(root, Method::GET, URL, &[(IF_NONE_MATCH, &validators)]);
    assert_eq!(cached.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(cached.headers()[ETAG], tag);
    assert!(!cached.headers().contains_key(CONTENT_LENGTH));
    assert!(cached.body().is_empty());
    let mismatch = request(
        root,
        Method::GET,
        URL,
        &[(IF_RANGE, tag), (RANGE, "bytes=2-4")],
    );
    assert_eq!(mismatch.status(), StatusCode::OK);
    assert_eq!(mismatch.body().as_ref(), b"0123456789");
    fs::write(root.join("wiki/file.webp"), b"new").unwrap();
    let changed = request(root, Method::GET, URL, &[(IF_NONE_MATCH, tag)]);
    assert_eq!(changed.status(), StatusCode::OK);
    assert_ne!(changed.headers()[ETAG], tag);
    assert_eq!(changed.body().as_ref(), b"new");
    fs::write(root.join("wiki/test.json.gz"), [31, 139, 8]).unwrap();
    let gzip = request(
        root,
        Method::GET,
        "tauri://localhost/wiki/test.json.gz",
        &[],
    );
    assert_eq!(gzip.headers()[CONTENT_TYPE], "application/gzip");
    assert!(!gzip.headers().contains_key(CONTENT_ENCODING));
    assert_eq!(gzip.body().as_ref(), [31, 139, 8]);
}

// 记录文件接口实际返回的字节数，防止仅裁剪响应体却仍从磁盘读取完整文件。
struct Counted {
    file: File,
    bytes: usize,
}

impl Read for Counted {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let n = self.file.read(buffer)?;
        self.bytes += n;
        Ok(n)
    }
}

impl Seek for Counted {
    fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
        self.file.seek(pos)
    }
}

#[test]
fn range_io_is_proportional_to_requested_bytes() -> io::Result<()> {
    const SIZE: u64 = 20 * 1024 * 1024;
    const START: u64 = 17 * 1024 * 1024;
    const PART: usize = 64 * 1024;
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("novel-vectors");
    fs::create_dir(&path)?;
    let mut file = File::create(path.join("vectors.bin.0"))?;
    file.set_len(SIZE)?;
    file.seek(SeekFrom::Start(START))?;
    file.write_all(&vec![42; PART])?;
    drop(file);
    let asset = open_asset(dir.path(), "novel-vectors", "novel-vectors/vectors.bin.0").unwrap();
    let tag = asset.etag.clone().unwrap();
    let mut measured = Asset {
        source: Counted {
            file: asset.source,
            bytes: 0,
        },
        len: asset.len,
        mime: asset.mime,
        etag: asset.etag,
    };
    let url = "tauri://localhost/novel-vectors/vectors.bin.0";
    let mut counts = Vec::new();
    for (req, status) in [
        (Request::head(url), StatusCode::OK),
        (
            Request::get(url).header(IF_NONE_MATCH, tag),
            StatusCode::NOT_MODIFIED,
        ),
        (
            Request::get(url).header(RANGE, format!("bytes={SIZE}-")),
            StatusCode::RANGE_NOT_SATISFIABLE,
        ),
        (
            Request::get(url).header(RANGE, format!("bytes={START}-{}", START + PART as u64 - 1)),
            StatusCode::PARTIAL_CONTENT,
        ),
    ] {
        let mut res = Response::default();
        empty(&mut res, StatusCode::NOT_FOUND);
        measured.source.bytes = 0;
        measured.respond(&req.body(Vec::new()).unwrap(), &mut res)?;
        assert_eq!(res.status(), status);
        assert_eq!(res.headers()[CONTENT_TYPE], "application/octet-stream");
        if status == StatusCode::PARTIAL_CONTENT {
            assert_eq!(res.body().as_ref(), vec![42; PART]);
        } else {
            assert!(res.body().is_empty());
        }
        counts.push(measured.source.bytes);
    }
    eprintln!("external asset bytes: full={SIZE}, [HEAD, 304, 416, range]={counts:?}");
    assert_eq!(counts, [0, 0, 0, PART]);
    Ok(())
}
