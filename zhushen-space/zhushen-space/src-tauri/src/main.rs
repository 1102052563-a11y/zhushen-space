#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod background;
mod backup;
mod content;
mod network;
mod packs;
mod plugins;
mod resources;
mod storage;
mod updates;
#[cfg(windows)]
mod webview_memory;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Manager, WebviewWindowBuilder};

#[derive(Default)]
struct CloseGuard(AtomicBool);

#[tauri::command]
async fn enable_close_guard(window: tauri::WebviewWindow) -> Result<(), String> {
    ensure_local(&window)?;
    window
        .state::<CloseGuard>()
        .0
        .store(true, Ordering::Release);
    Ok(())
}

#[tauri::command]
async fn finish_close(window: tauri::WebviewWindow) -> Result<(), String> {
    ensure_local(&window)?;
    window.state::<network::Network>().cancel_all();
    window.destroy().map_err(|e| e.to_string())
}

fn local_origin(url: &tauri::Url, dev: bool) -> bool {
    matches!(
        (url.scheme(), url.host_str(), url.port()),
        ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None)
    ) || (dev && url.origin().ascii_serialization() == "http://127.0.0.1:1420")
}

fn ensure_local(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main"
        && window
            .url()
            .is_ok_and(|url| local_origin(&url, tauri::is_dev()))
    {
        Ok(())
    } else {
        Err("仅限游戏主窗口使用桌面功能".into())
    }
}

fn main() {
    #[cfg(windows)]
    let memory = webview_memory::MemoryTarget::default();
    tauri::Builder::default()
        .manage(storage::Storage::default())
        .manage(plugins::PluginPackages::default())
        .manage(CloseGuard::default())
        .manage(background::Generation::default())
        .manage(updates::Updates::default())
        .on_page_load(|view, payload| {
            if view.label() == "main"
                && matches!(payload.event(), tauri::webview::PageLoadEvent::Started)
            {
                view.state::<network::Network>().cancel_all();
                view.state::<background::Generation>().stop();
                let _ = view.window().set_title("轮回乐园");
                view.state::<CloseGuard>().0.store(false, Ordering::Release);
            }
        })
        .on_window_event(move |window, event| {
            let generating = window.state::<background::Generation>().active();
            #[cfg(windows)]
            if !generating || matches!(event, tauri::WindowEvent::Focused(true)) {
                memory.on_event(window, event);
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if background::minimize_on_close(window, generating) {
                    api.prevent_close();
                    return;
                }
                if window.label() == "main"
                    && window.state::<CloseGuard>().0.load(Ordering::Acquire)
                {
                    if let Some(view) = window.get_webview_window("main") {
                        if view
                            .eval("window.dispatchEvent(new Event('lunhui:close'))")
                            .is_ok()
                        {
                            api.prevent_close();
                        }
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            storage::storage_request,
            plugins::plugin_package,
            packs::resource_packs,
            packs::check_resource_packs,
            packs::manage_resource_pack,
            packs::open_pack_inbox,
            packs::cancel_resource_pack,
            updates::desktop_update_info,
            updates::check_desktop_update,
            updates::download_desktop_update,
            updates::cancel_desktop_update,
            updates::install_desktop_update,
            content::content_update,
            enable_close_guard,
            background::set_background_generation,
            finish_close,
            network::model_http,
            network::cancel_model_http,
            backup::backup_directory,
            backup::open_backup_directory,
            backup::list_backups,
            backup::write_backup,
            backup::read_backup,
        ])
        .setup(|app| {
            app.manage(network::Network::new()?);
            let config = &app.config().app.windows[0];
            let mut window = WebviewWindowBuilder::from_config(app, config)?;
            let mut base = app.path().app_local_data_dir()?;
            if tauri::is_dev() {
                base.push("dev");
            }
            let resources = app.path().resource_dir()?;
            let content = content::Content::new(&base, !tauri::is_dev());
            let routes = content.routes.clone();
            app.manage(content);
            let packs = packs::Packs::new(&base, &resources);
            let mounts = packs.mounts.clone();
            app.manage(packs);
            // 开发时所有请求由 Vite 处理，发布版直接读取已验证的资源包。
            if !tauri::is_dev() {
                let root = resources.join("static");
                window = window.on_web_resource_request(move |request, response| {
                    if !routes.serve(&request, response) {
                        resources::serve(&root, &mounts, &request, response);
                    }
                });
            }
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("无法启动轮回乐园");
}

#[test]
fn desktop_commands_require_local_origin() {
    let allowed = |s: &str, dev| local_origin(&tauri::Url::parse(s).unwrap(), dev);
    assert!(allowed("http://tauri.localhost/", false));
    assert!(allowed("tauri://localhost/", false));
    assert!(!allowed("https://tauri.localhost.example.org/", false));
    assert!(!allowed("http://127.0.0.1:1420/", false));
    assert!(allowed("http://127.0.0.1:1420/", true));
}
