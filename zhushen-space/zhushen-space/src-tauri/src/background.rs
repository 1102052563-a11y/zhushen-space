//! 只在本机用户允许且任务仍在执行时拦截主窗口的关闭动作。
use std::sync::{mpsc, Mutex};
use tauri::{Manager, UserAttentionType, WebviewWindow, Window};

#[derive(Default)]
pub(crate) struct Generation(Mutex<Option<mpsc::Sender<()>>>);

impl Generation {
    pub(crate) fn active(&self) -> bool {
        self.0.lock().unwrap().is_some()
    }

    pub(crate) fn stop(&self) -> bool {
        // 丢弃唯一发送端，立即唤醒并释放等待线程。页面重载也必须释放。
        self.0.lock().unwrap().take().is_some()
    }

    fn start(&self) -> Result<bool, String> {
        let mut guard = self.0.lock().unwrap();
        if guard.is_some() {
            return Ok(false);
        }
        let (tx, rx) = mpsc::channel();
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::Power::{
                SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED,
            };
            let (started, result) = mpsc::sync_channel(1);
            // Windows 执行状态属于线程。用同一个工作线程申请和释放，不要求屏幕常亮。
            std::thread::Builder::new()
                .name("lunhui-generation".into())
                .spawn(move || {
                    let ok =
                        unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) } != 0;
                    if started.send(ok).is_ok() && ok {
                        // 渲染进程异常时也不能无限期阻止系统睡眠。
                        let _ = rx.recv_timeout(std::time::Duration::from_secs(30 * 60));
                    }
                    if ok {
                        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
                    }
                })
                .map_err(|e| e.to_string())?;
            if !result.recv().unwrap_or(false) {
                return Err("Windows 未能启用后台运行，请保持电脑唤醒".into());
            }
        }
        #[cfg(not(windows))]
        drop(rx);
        *guard = Some(tx);
        Ok(true)
    }
}

fn should_minimize(main: bool, generating: bool, minimized: bool) -> bool {
    main && generating && !minimized
}

pub(crate) fn minimize_on_close(window: &Window, generating: bool) -> bool {
    generating
        && should_minimize(
            window.label() == "main",
            generating,
            window.is_minimized().unwrap_or(false),
        )
        && window.minimize().is_ok()
}

#[tauri::command]
pub(crate) fn set_background_generation(
    window: WebviewWindow,
    active: bool,
    notify: bool,
) -> Result<(), String> {
    crate::ensure_local(&window)?;
    let guard = window.state::<Generation>();
    if active {
        if guard.start()? {
            let _ = window.set_title("轮回乐园 · 正在生成");
        }
    } else if guard.stop() {
        let _ = window.set_title("轮回乐园");
        if notify && !window.is_focused().unwrap_or(true) {
            let _ = window.request_user_attention(Some(UserAttentionType::Informational));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closing_an_idle_or_already_minimized_window_exits_normally() {
        assert!(should_minimize(true, true, false));
        assert!(!should_minimize(true, false, false));
        assert!(!should_minimize(true, true, true));
        assert!(!should_minimize(false, true, false));
    }

    #[test]
    fn repeated_start_and_stop_release_only_once() {
        let state = Generation::default();
        assert!(!state.active());
        assert!(state.start().unwrap());
        assert!(!state.start().unwrap());
        assert!(state.active());
        assert!(state.stop());
        assert!(!state.stop());
        assert!(!state.active());
    }
}
