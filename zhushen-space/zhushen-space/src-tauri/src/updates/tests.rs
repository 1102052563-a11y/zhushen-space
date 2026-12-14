use super::*;
use serde_json::json;

// 独立测试身份，使用 Tauri CLI signer sign --app-version 9.1.2 签署固定的 22 字节样本。
const TEST_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDE4NDY4MzQwOEUxRTEyQTEKUldTaEVoNk9RSU5HR01hc0h0Z2lmRzg1UFVtdkpjMGhCUzNYTUJNY1dLOUxHL0NtL1pyOUl6elgK";
const TEST_SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTaEVoNk9RSU5HR0o0TUpBYXlGTHRJenl2ZmplT2M0a0EycHZsV0c3Mlk4eG5BY2JLQ25nQTRRUVhUbGJ2RnhTWi96SHAzdS9KbVdXNnVXcUluSDFCWkxxYzdHWDhlb0FrPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3MTg0Mjg4CWZpbGU6THVuaHVpLTkuMS4yLXg2NC5tc2kJdmVyc2lvbjo5LjEuMgpLalhHNnNYM2J5RGpCaXZ4enNYdjFmd0tDVXVYSkVSbWFGUWFCcHFxT3JwV2taaTBXL041N216bFJnZnNIMTFkWDdJQkRad3JiNW9QcHVGVXNtY0hBZz09Cg==";
const BODY: &[u8] = b"desktop update fixture";

fn manifest(version: &str) -> serde_json::Value {
    json!({
        "version": version, "notes": "测试版本", "platforms": {"windows-x86_64": {
            "url": format!("{ORIGIN}/download/desktop-v{version}/{}",filename(version)),
            "size": BODY.len(), "sha256": hex(&Sha256::digest(BODY)), "signature": TEST_SIGNATURE
        }}
    })
}
fn parse(doc: serde_json::Value) -> Result<Release> {
    parse_manifest(&doc.to_string().into_bytes())
}

#[test]
fn only_stable_upgrades_from_this_project() {
    assert!(newer(&parse(manifest("9.1.2")).unwrap()));
    assert!(!newer(&parse(manifest(CURRENT)).unwrap()));
    assert!(!newer(&parse(manifest("0.1.0")).unwrap()));
    for version in ["1.0.0-beta", "v1.2.3", "2.0.0+build", "999.0.0", "../path"] {
        assert!(parse(manifest(version)).is_err());
    }
    for (key, value) in [
        ("size", json!(0)),
        ("size", json!(MAX_PACKAGE + 1)),
        ("signature", json!("bad")),
        ("url", json!("https://example.org/update.msi")),
        ("sha256", json!("abcdef")),
    ] {
        let mut m = manifest("9.1.2");
        m["platforms"]["windows-x86_64"][key] = value;
        assert!(parse(m).is_err());
    }
    assert!(parse_manifest(&vec![b' '; MAX_MANIFEST + 1]).is_err());
}

#[test]
fn redirects_are_bounded_to_https_release_assets() {
    let ok = |s: &str| allowed_redirect(&Url::parse(s).unwrap());
    assert!(ok(&format!("{ORIGIN}/download/desktop-v9.1.2/latest.json")));
    assert!(ok(
        "https://release-assets.githubusercontent.com/github-production-release-asset/123"
    ));
    for url in [
        "https://github.com/another/project/releases/download/foo.exe",
        "http://release-assets.githubusercontent.com/file",
        "https://release-assets.githubusercontent.com.evil.test/a",
        "https://user@release-assets.githubusercontent.com/a",
        "https://release-assets.githubusercontent.com:8443/a",
    ] {
        assert!(!ok(url));
    }
}

#[test]
fn signature_binds_contents_name_key_version_and_checksum() {
    let dir = tempfile::tempdir().unwrap();
    let mut temp = create_file(dir.path()).unwrap();
    let file = &mut temp.file;
    file.write_all(BODY).unwrap();
    let mut release = parse(manifest("9.1.2")).unwrap();
    verify_file(file, &release, TEST_KEY).unwrap();
    assert!(verify_file(file, &release, PUBLIC_KEY).is_err());
    assert!(verify_file(file, &parse(manifest("9.1.3")).unwrap(), TEST_KEY).is_err());
    release.package.sha256 = "0".repeat(64);
    assert!(verify_file(file, &release, TEST_KEY).is_err());
    file.rewind().unwrap();
    file.write_all(b"X").unwrap();
    assert_eq!(
        verify_file(file, &parse(manifest("9.1.2")).unwrap(), TEST_KEY).unwrap_err(),
        BAD_SIGNATURE
    );
    file.set_len(3).unwrap();
    assert!(verify_file(file, &release, TEST_KEY).is_err());
    let path = temp.path.to_path_buf();
    drop(temp);
    assert!(!path.exists());
}

#[test]
fn staged_file_remains_protected_until_handoff() {
    let dir = tempfile::tempdir().unwrap();
    let temp = create_file(dir.path()).unwrap();
    #[cfg(windows)]
    assert!(OpenOptions::new().write(true).open(&temp.path).is_err());
    let lock = temp.file;
    let path = temp.path.keep().unwrap();
    assert!(path.is_file());
    drop(lock);
    assert!(File::open(path).is_ok());
}

#[test]
fn verify_release_artifact() {
    let Some(dir) = std::env::var_os("LUNHUI_RELEASE_DIR") else {
        return;
    };
    let dir = Path::new(&dir);
    let release = parse_manifest(&fs::read(dir.join("latest.json")).unwrap()).unwrap();
    assert_eq!(release.info.version, CURRENT);
    let name = filename(CURRENT);
    let detached = fs::read_to_string(dir.join(format!("{name}.sig"))).unwrap();
    assert_eq!(detached.trim(), release.package.signature);
    let mut file = File::open(dir.join(name)).unwrap();
    verify_file(&mut file, &release, PUBLIC_KEY).unwrap();
}
