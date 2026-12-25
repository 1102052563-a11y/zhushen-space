use super::*;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Cursor, Write},
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

const HTML: &str = r#"<meta name="lunhui-revision" content="1">"#;

fn zip(items: &[(&str, &str)]) -> Vec<u8> {
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in items {
        archive
            .start_file(
                *name,
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
            )
            .unwrap();
        archive.write_all(body.as_bytes()).unwrap();
    }
    archive.finish().unwrap().into_inner()
}

fn sample() -> (Offer, Vec<u8>) {
    let bytes = zip(&[("index.html", HTML), ("assets/中文 图.js", "demo")]);
    let offer = Offer {
        info: Info {
            revision: 1,
            size: bytes.len(),
            notes: "本地测试".into(),
        },
        envelope: b"{}".to_vec(),
        sha256: crate::updates::hex(&Sha256::digest(&bytes)),
    };
    (offer, bytes)
}

#[test]
fn manifest_binds_platform_shell_revision_and_hash() {
    let valid = json!({"schema":1,"platform":"windows","shell":SHELL,"revision":1,
        "sha256":"e".repeat(64),"notes":"测试","size":27});
    let parse = |p: &serde_json::Value| Offer::parse(vec![], &serde_json::to_vec(p).unwrap());
    assert_eq!(
        parse(&valid).unwrap().url(),
        format!(
            "{}/download/content-v{SHELL}-r1/Lunhui-{SHELL}-r1-windows.zip",
            crate::updates::ORIGIN
        )
    );
    for (key, value) in [
        ("schema", json!(2)),
        ("platform", json!("android")),
        ("shell", json!("bad")),
        ("revision", json!(0)),
        ("revision", json!(MAX_REVISION + 1)),
        ("size", json!(MAX_ZIP + 1)),
        ("url", json!("https://example.org")),
        ("sha256", json!("A".repeat(64))),
    ] {
        let mut doc = valid.clone();
        doc[key] = value;
        assert!(parse(&doc).is_err(), "{key}");
    }
    assert!(Offer::verify(serde_json::to_vec(&valid).unwrap()).is_err());
    assert!(Offer::verify(br#"{"payload":"e30=","signature":"ZmFrZQ=="}"#.to_vec()).is_err());
    let (offer, mut bytes) = sample();
    bytes[8] ^= 1;
    assert!(offer.prepare(bytes).is_err());
}

#[test]
fn only_safe_browser_assets_can_override_the_shell() {
    for path in [
        "/index.js",
        "../index.js",
        "assets/../file",
        "x\\y",
        "C:/x",
        "a//b",
        "x:stream",
        "a?b",
        "x/ /y",
        "wiki/index.html",
        "portraits/test.webp",
        "x/#fragment",
        "x/./test",
    ] {
        let data = zip(&[("index.html", HTML), (path, "demo")]);
        assert!(bundle::unpack(&data, 1).is_err(), "{path}");
    }
    assert!(bundle::unpack(&zip(&[("a.js", "demo")]), 1).is_err());
    assert!(bundle::unpack(&zip(&[("index.html", HTML)]), 2).is_err());
    assert!(bundle::unpack(
        &zip(&[("index.html", HTML), ("a.js", "1"), ("A.js", "2")]),
        1
    )
    .is_err());
    let files = bundle::unpack(
        &zip(&[
            ("index.html", HTML),
            ("fonts/字体.woff2", "font"),
            ("plugins/示例.zip", "zip"),
        ]),
        1,
    )
    .unwrap();
    assert_eq!(files.len(), 3);
}

fn request(routes: &Routes, url: &str) -> Option<Vec<u8>> {
    let req = Request::builder().uri(url).body(Vec::new()).unwrap();
    let mut res = Response::builder()
        .header("Content-Encoding", "gzip")
        .header("Access-Control-Allow-Origin", "http://tauri.localhost")
        .body(Cow::Borrowed(&b"original"[..]))
        .unwrap();
    if !routes.serve(&req, &mut res) {
        return None;
    }
    assert_eq!(res.headers()["cache-control"], "no-store");
    assert_eq!(
        res.headers()["access-control-allow-origin"],
        "http://tauri.localhost"
    );
    assert!(!res.headers().contains_key("content-encoding"));
    Some(res.into_body().into_owned())
}

#[test]
fn unconfirmed_patch_runs_once_then_reverts_without_retry() {
    let tmp = tempfile::tempdir().unwrap();
    let mut client = Content::new(tmp.path(), true);
    let (offer, bytes) = sample();
    let state = client.session.get_mut();
    state.select(Some(offer.clone()));
    assert_eq!(state.status().available.unwrap().revision, 1);
    state.ready = Some(offer.clone().prepare(bytes).unwrap());
    assert_eq!(state.status().ready, Some(1));
    assert!(state.apply(&client.routes, 2).is_err());
    state.apply(&client.routes, 1).unwrap();
    assert!(state.confirm(0).is_err());
    assert_eq!(
        request(&client.routes, "tauri://localhost/").unwrap(),
        HTML.as_bytes()
    );
    assert_eq!(
        request(
            &client.routes,
            "tauri://localhost/assets/%E4%B8%AD%E6%96%87%20%E5%9B%BE.js?v=1"
        )
        .unwrap(),
        b"demo"
    );
    assert!(request(&client.routes, "tauri://localhost/assets/other.js").is_none());
    assert!(request(&client.routes, "https://example.org/").is_none());
    drop(client);
    let mut restarted = Content::new(tmp.path(), true);
    let state = restarted.session.get_mut();
    assert_eq!(state.active, 0);
    assert_eq!(state.highest, 1);
    state.select(Some(offer));
    assert!(state.status().available.is_none());
    assert!(request(&restarted.routes, "tauri://localhost/").is_none());
}

#[test]
fn offline_boot_rejects_unsigned_cache_and_preserves_highest() {
    let tmp = tempfile::tempdir().unwrap();
    let mut client = Content::new(tmp.path(), true);
    let (offer, bytes) = sample();
    let state = client.session.get_mut();
    state.ready = Some(offer.prepare(bytes).unwrap());
    state.apply(&client.routes, 1).unwrap();
    state.confirm(1).unwrap();
    drop(client);
    let mut next = Content::new(tmp.path(), true);
    assert_eq!(next.session.get_mut().highest, 1);
    assert_eq!(next.session.get_mut().active, 0);
}

// 发版机可用实际签名的 windows.json 和 ZIP 验证完整路径，不访问网络或用户数据。
#[test]
fn verify_windows_content_release() {
    let Some(dir) = std::env::var_os("LUNHUI_WINDOWS_CONTENT_DIR") else {
        return;
    };
    let dir = Path::new(&dir);
    let offer = Offer::verify(fs::read(dir.join("windows.json")).unwrap()).unwrap();
    let revision = offer.info.revision;
    let bytes = fs::read(dir.join(offer.filename())).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let mut client = Content::new(tmp.path(), true);
    let state = client.session.get_mut();
    state.ready = Some(offer.clone().prepare(bytes).unwrap());
    state.apply(&client.routes, revision).unwrap();
    state.confirm(revision).unwrap();
    let original = request(&client.routes, "tauri://localhost/").unwrap();
    drop(client);
    let mut next = Content::new(tmp.path(), true);
    assert_eq!(next.session.get_mut().active, revision);
    assert_eq!(
        request(&next.routes, "tauri://localhost/index.html").unwrap(),
        original
    );
    next.session.get_mut().rollback(&next.routes).unwrap();
    assert!(request(&next.routes, "tauri://localhost/").is_none());
    drop(next);
    let mut previous = Content::new(tmp.path(), true);
    let state = previous.session.get_mut();
    state.select(Some(offer));
    assert_eq!(state.active, 0);
    assert!(state.status().available.is_none());
}
