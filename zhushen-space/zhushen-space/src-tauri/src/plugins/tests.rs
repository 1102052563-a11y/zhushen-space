use super::*;

const SHA: &str = "c73b9b497d46eaa704b95159f20a9c4cea611667";

fn source_archive(prefix: &str, script: &[u8]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let files: [(&str, &[u8]); 5] = [
        (
            "manifest.json",
            br#"{"version":"4.13.2","js":"dist/index.js","css":""}"#,
        ),
        ("LICENSE", b"example"),
        ("dist/index.js", script),
        ("dist/index.js.map", b"unused"),
        ("dist/tool.exe", b"MZ"),
    ];
    for (name, bytes) in files {
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file(format!("{prefix}{name}"), options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

#[test]
fn only_known_browser_paths_and_revisions() {
    for path in [
        "../dist/index.js",
        "dist/../../root.js",
        "dist/app.exe",
        "libs/a:stream.js",
        "lib/script.bat",
        "dist/main.js.map",
    ] {
        assert!(!browser_file(path));
    }
    assert!(browser_file("libs/buffer.mjs"));
    assert!(browser_file("dist/433.index.js"));
    assert!(valid_revision(SHA));
    assert!(!valid_revision("../../other"));
    assert!(serde_json::from_str::<Request>(r#"{"action":"check","plugin":"other"}"#).is_err());
    assert!(serde_json::from_str::<Request>(
        r#"{"action":"update","plugin":"JS-Slash-Runner","url":"https://example.org"}"#
    )
    .is_err());
}

#[test]
fn remote_archive_is_filtered_and_cached_atomically() {
    let tmp = tempfile::tempdir().unwrap();
    let prefix = format!("JS-Slash-Runner-{SHA}/");
    let data = source_archive(&prefix, b"console.log(42)");
    let package = parse(Plugin::Helper, &data, Some(SHA), false, true).unwrap();
    assert_eq!(package.files.len(), 3);
    package.save(tmp.path()).unwrap();
    package.save(tmp.path()).unwrap();
    let paths = Paths {
        cache: tmp.path().to_owned(),
        bundled: tmp.path().join("missing"),
    };
    let cached = paths.load(Plugin::Helper, true, false).unwrap();
    let value = serde_json::to_value(cached.response()).unwrap();
    assert_eq!(value["id"], "JS-Slash-Runner");
    assert_eq!(value["bundled"], false);
    assert_eq!(value["revision"], SHA);
    assert_eq!(value["manifest"]["version"], "4.13.2");
    assert_eq!(
        value["files"]["dist/index.js"],
        STANDARD.encode(b"console.log(42)")
    );
    assert!(value["files"].get("dist/tool.exe").is_none());
    // A missing recovery package cannot destroy a known good cached one.
    assert!(paths.load(Plugin::Helper, false, true).is_err());
    assert!(paths.load(Plugin::Helper, false, false).is_ok());
}

#[test]
fn rejects_wrong_repository_and_invalid_browser_files() {
    let prefix = format!("JS-Slash-Runner-{SHA}/");
    let zip = source_archive(&prefix, b"console.log(42)");
    assert!(parse(Plugin::Template, &zip, Some(SHA), false, true).is_err());
    for bytes in [&b"MZfake"[..], &b""[..]] {
        assert!(parse(
            Plugin::Helper,
            &source_archive(&prefix, bytes),
            Some(SHA),
            false,
            true
        )
        .is_err());
    }
}

#[test]
fn bundled_extensions_are_readable_when_built() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist-desktop-resources/plugins");
    if !base.exists() {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let paths = Paths {
        cache: temp.path().join("cache"),
        bundled: base,
    };
    for (plugin, version) in [(Plugin::Helper, "4.13.2"), (Plugin::Template, "1.17.10.1")] {
        let package = paths.load(plugin, true, false).unwrap();
        assert_eq!(package.info.version, version);
        assert!(package.info.bundled);
        assert!(package.files.contains_key("dist/index.js"));
        assert!(package.files.keys().all(|name| browser_file(name)));
        package.save(&paths.cache).unwrap();
        assert!(!paths.load(plugin, false, false).unwrap().info.bundled);
        assert!(paths.load(plugin, false, true).unwrap().info.bundled);
        assert!(!paths.cache.join(plugin.filename()).exists());
    }
}

// Explicit opt-in. A temporary, older cache forces the real update path even
// when the built-in bundle is already current. No game profile is opened.
#[tokio::test]
#[ignore = "requires GitHub API and codeload network access"]
async fn github_update_in_temporary_cache() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist-desktop-resources/plugins");
    let temp = tempfile::tempdir().unwrap();
    let paths = || Paths {
        cache: temp.path().join("cache"),
        bundled: base.clone(),
    };
    for plugin in PLUGINS {
        let mut old = paths().load(plugin, true, false).unwrap();
        old.info.revision = "0".repeat(40);
        old.save(&paths().cache).unwrap();
        let check = sync(paths(), plugin, false).await.unwrap();
        assert_eq!(check.current, Some(false));
        let result = sync(paths(), plugin, true).await.unwrap();
        assert_eq!(result.current, Some(true));
        assert!(!result.bundled);
        assert_eq!(
            result.revision,
            paths().load(plugin, true, false).unwrap().info.revision
        );
        eprintln!("{} {} {}", plugin.id(), result.version, result.revision);
    }
}
