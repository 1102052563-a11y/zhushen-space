use super::*;
use crate::updates::hex;
use std::io::Seek;

fn example(path: &str, content: &[u8]) -> Pack {
    let hash = hex(&Sha256::digest(content));
    Pack {
        id: "wiki".into(),
        size: content.len() as u64,
        version: hash[..16].into(),
        sha256: hash.clone(),
        files: vec![Entry {
            path: path.into(),
            gzip: false,
            offset: 0,
            length: content.len() as u64,
            size: content.len() as u64,
            sha256: hash.clone(),
            stored_hash: hash,
        }],
    }
}

#[test]
fn only_registered_directories_and_safe_pack_layouts() {
    let good = example("子页/剧情.html", b"abc");
    good.validate().unwrap();
    for path in [
        "", "../x", "a/../x", "a//x", "C:x", "a\\x", "abc. ", "./x", "/g.txt",
    ] {
        assert!(example(path, b"hello").validate().is_err(), "{path}");
    }
    let mut bad = good.clone();
    bad.id = "assets".into();
    assert!(bad.validate().is_err());
    bad = good.clone();
    bad.files[0].offset = 11;
    assert!(bad.validate().is_err());
    bad = good.clone();
    bad.version = "../../outside-test".into();
    assert!(bad.validate().is_err());
    let mut entry = good.files[0].clone();
    entry.offset = good.size;
    bad = good;
    bad.size *= 2;
    bad.files.push(entry);
    assert!(bad.validate().is_err());
    assert!(catalog::signed(b"{}", b"not a signature").is_err());
}

#[cfg(windows)]
#[tokio::test]
async fn lifecycle_install_read_verify_repair_update_reload_and_remove() {
    use std::borrow::Cow;
    use tauri::http::{Request, Response, StatusCode};
    let tmp = tempfile::tempdir().unwrap();
    let runtime = Packs::new(tmp.path(), tmp.path());
    runtime.directories().unwrap();
    let progress = Channel::new(|_| Ok(()));
    let src = b"<html>original wiki</html>";
    let pack = example("index.html", src);
    let inbox = &runtime.offline[0];
    let old = inbox.join(pack.filename());
    assert!(runtime
        .manage(&pack, "0.5.0", "install", true, &progress)
        .await
        .is_err());
    fs::write(&old, src).unwrap();
    runtime
        .manage(&pack, "0.5.0", "install", true, &progress)
        .await
        .unwrap();
    let active = runtime.root.join(pack.filename());
    let request = |mounts: &Mounts, url: &str| {
        let mut result = Response::new(Cow::Borrowed(&b"fallback"[..]));
        crate::resources::serve(
            tmp.path(),
            mounts,
            &Request::get(url)
                .header("Range", "bytes=6-13")
                .body(vec![])
                .unwrap(),
            &mut result,
        );
        result
    };
    let url = "tauri://localhost/wiki/";
    assert_eq!(request(&runtime.mounts, url).body().as_ref(), b"original");
    assert_eq!(
        request(&runtime.mounts, "tauri://localhost/wiki/%2e%2e/index.html").status(),
        StatusCode::NOT_FOUND
    );
    fs::write(&active, vec![42; src.len()]).unwrap();
    assert_eq!(
        request(&runtime.mounts, url).status(),
        StatusCode::INTERNAL_SERVER_ERROR
    );
    assert!(
        runtime
            .manage(&pack, "0.5.0", "verify", true, &progress)
            .await
            .unwrap()
            .damaged
    );
    assert!(runtime.damaged("wiki").exists());
    runtime
        .manage(&pack, "0.5.0", "repair", true, &progress)
        .await
        .unwrap();
    assert!(
        !runtime
            .manage(&pack, "0.5.0", "verify", true, &progress)
            .await
            .unwrap()
            .damaged
    );
    let new_source = b"<html>modified wiki</html>";
    let next = example("index.html", new_source);
    let new_path = inbox.join(next.filename());
    fs::write(&new_path, src).unwrap();
    assert!(runtime
        .manage(&next, "0.5.1", "install", true, &progress)
        .await
        .is_err());
    assert_eq!(request(&runtime.mounts, url).body().as_ref(), b"original");
    fs::write(&new_path, new_source).unwrap();
    runtime
        .manage(&next, "0.5.1", "install", true, &progress)
        .await
        .unwrap();
    assert!(!active.exists());
    let reloaded = Packs::new(tmp.path(), tmp.path());
    assert_eq!(request(&reloaded.mounts, url).body().as_ref(), b"modified");
    reloaded
        .manage(&next, "0.5.1", "remove", true, &progress)
        .await
        .unwrap();
    assert!(old.exists() && new_path.exists());
    assert_eq!(
        request(&reloaded.mounts, url).status(),
        StatusCode::NOT_FOUND
    );
}

#[test]
fn verify_pack_release() {
    let Some(dir) = std::env::var_os("LUNHUI_PACK_DIR") else {
        return;
    };
    let root = PathBuf::from(dir);
    let sig = fs::read(std::env::var_os("LUNHUI_PACK_SIGNATURE").unwrap()).unwrap();
    let data = read_limited(&root.join(catalog::FILE), catalog::LIMIT).unwrap();
    let c = catalog::signed(&data, &sig).unwrap();
    if std::env::var_os("LUNHUI_VERIFY_EMBEDDED").is_some() {
        assert!(catalog::EMBEDDED == data, "内置目录与发行目录不一致");
        assert_eq!(c.release, env!("CARGO_PKG_VERSION"));
    }
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join(CACHE);
    catalog::cache(&path, &data, &sig).unwrap();
    assert_eq!(catalog::cached(&path).unwrap().release, c.release);
    let mut changed = data.clone();
    changed[12] ^= 1;
    assert!(catalog::signed(&changed, &sig).is_err());
    let mounts = Mounts::default();
    for pack in &c.packs {
        let source = root.join(pack.filename());
        assert!(
            verify(&source, pack, &AtomicBool::new(false), |_| {}).unwrap(),
            "{}",
            pack.id
        );
        let mut file = regular_file(&source).unwrap();
        mounts.add(&root, pack.clone());
        for entry in &pack.files {
            file.seek(std::io::SeekFrom::Start(entry.offset)).unwrap();
            let mut stored = vec![0; entry.length as usize];
            file.read_exact(&mut stored).unwrap();
            assert_eq!(hex(&Sha256::digest(&stored)), entry.stored_hash);
            let reader = mounts.asset(&pack.id, &entry.path).unwrap();
            let mut bytes = vec![];
            reader.take(entry.size + 1).read_to_end(&mut bytes).unwrap();
            assert_eq!(bytes.len() as u64, entry.size);
            assert_eq!(hex(&Sha256::digest(&bytes)), entry.sha256);
        }
    }
}
