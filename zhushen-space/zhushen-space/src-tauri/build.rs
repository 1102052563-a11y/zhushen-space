fn main() {
    use sha2::{Digest, Sha256};
    for (id, var) in [
        ("JS-Slash-Runner", "LUNHUI_HELPER_SHA256"),
        ("ST-Prompt-Template", "LUNHUI_TEMPLATE_SHA256"),
    ] {
        let path = format!("../dist-desktop-resources/plugins/{id}.zip");
        println!("cargo:rerun-if-changed={path}");
        let digest = match std::fs::read(&path) {
            Ok(bytes) => Sha256::digest(bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>(),
            Err(e) if std::env::var_os("LUNHUI_REQUIRE_PACKS").is_some() => {
                panic!("桌面版缺少内置插件 {path}，{e}");
            }
            Err(_) => String::new(),
        };
        println!("cargo:rustc-env={var}={digest}");
    }
    // 发行版固定内置资源清单。首次开发或独立运行 cargo test 可没有桌面构建产物。
    let source = std::path::Path::new("../dist-packs/resource-packs.json");
    println!("cargo:rerun-if-changed={}", source.display());
    let out =
        std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("resource-packs.json");
    if source.is_file() {
        std::fs::copy(source, out).expect("无法嵌入资源清单");
    } else {
        if std::env::var_os("LUNHUI_REQUIRE_PACKS").is_some() {
            panic!("桌面版构建缺少 dist-packs/resource-packs.json");
        }
        std::fs::write(out, b"").unwrap();
    }
    println!("cargo:rerun-if-env-changed=LUNHUI_REQUIRE_PACKS");
    // GNU windres 无法可靠读取含中文的源码绝对路径，使用构建目录中的图标副本。
    println!("cargo:rerun-if-changed=icons/icon.ico");
    let icon = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("icon.ico");
    std::fs::copy("icons/icon.ico", &icon).expect("无法复制应用图标");
    let windows = tauri_build::WindowsAttributes::new().window_icon_path(icon);
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("Tauri 构建配置错误");
}
