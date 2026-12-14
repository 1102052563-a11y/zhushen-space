//! 最小化时向 WebView2 请求较低的内存目标，不暂停脚本、流式输出或网络。
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{Manager, Window, WindowEvent};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL as Level,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW as LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL as NORMAL,
};
use windows_core::Interface;

// Windows 的最小化与还原都会触发 Resized。不要用零尺寸或普通切焦推断最小化。
// 已降低目标时，回到前台再检查一次，便于还原失败后重试。
fn transition(
    label: &str,
    event: &WindowEvent,
    low: bool,
    minimized: impl FnOnce() -> Option<bool>,
) -> Option<Level> {
    if label != "main"
        || !(matches!(event, WindowEvent::Resized(_))
            || low && matches!(event, WindowEvent::Focused(true)))
    {
        return None;
    }
    match (low, minimized()?) {
        (false, true) => Some(LOW),
        (true, false) => Some(NORMAL),
        _ => None,
    }
}

#[derive(Default)]
pub(super) struct MemoryTarget {
    low: Arc<AtomicBool>,
}

impl MemoryTarget {
    pub(super) fn on_event(&self, window: &Window, event: &WindowEvent) {
        let Some(target) = transition(
            window.label(),
            event,
            self.low.load(Ordering::Relaxed),
            || window.is_minimized().ok(),
        ) else {
            return;
        };
        let Some(view) = window.get_webview_window("main") else {
            return;
        };
        let low = self.low.clone();
        // SAFETY: with_webview 在 UI 线程调用，所有 COM 对象仅在回调中使用。
        // 旧运行时可能没有 _19 接口。只记录成功的切换，不让失败阻止窗口还原或关闭。
        let _ = view.with_webview(move |platform| {
            let result = unsafe { platform.controller().CoreWebView2() }
                .and_then(|core| core.cast::<ICoreWebView2_19>())
                .and_then(|core| unsafe { core.SetMemoryUsageTargetLevel(target) });
            if result.is_ok() {
                low.store(target == LOW, Ordering::Relaxed);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_main_window_minimization_changes_the_target() {
        let resize = WindowEvent::Resized(tauri::PhysicalSize::new(0, 0));
        assert_eq!(transition("main", &resize, false, || Some(false)), None);
        assert_eq!(transition("main", &resize, false, || Some(true)), Some(LOW));
        assert_eq!(transition("main", &resize, true, || Some(true)), None);
        assert_eq!(
            transition("main", &resize, true, || Some(false)),
            Some(NORMAL)
        );
        assert_eq!(transition("main", &resize, true, || None), None);
        assert_eq!(transition("other", &resize, false, || unreachable!()), None);
    }

    #[test]
    fn ordinary_focus_changes_are_ignored_and_restore_can_retry() {
        for focused in [false, true] {
            assert_eq!(
                transition(
                    "main",
                    &WindowEvent::Focused(focused),
                    false,
                    || unreachable!()
                ),
                None
            );
        }
        let focus = WindowEvent::Focused(true);
        assert_eq!(transition("main", &focus, true, || Some(true)), None);
        assert_eq!(
            transition("main", &focus, true, || Some(false)),
            Some(NORMAL)
        );
    }
}
