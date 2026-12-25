package app.zhushen.lunhui;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.WebViewListener;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

/** 只为用户开启的在途请求提供保护。状态变更、权限回调及服务生命周期都在主线程串行处理。 */
@CapacitorPlugin(name = "BackgroundGeneration")
public final class BackgroundGenerationPlugin extends Plugin {
    private final List<PluginCall> waiting = new ArrayList<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable startTimeout = () -> fail("启动后台生成超时，请回到前台重试");
    private ActivityResultLauncher<String> permission;
    private boolean asking;
    private boolean destroyed;
    private boolean stopping;
    private GenerationService service;
    private int rendererPriority;
    private boolean waivePriority;

    @Override
    public void load() {
        permission = bridge.registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            asking = false;
            // 授权期间可能已完成任务或关闭开关。不能据迟到的回调重新启动。
            if (waiting.isEmpty()) return;
            if (granted) start();
            else fail("未获得通知权限，后台生成未开启。请在系统设置中允许通知");
        });
        // Builder 在插件 load 返回后才安装监听器列表，等 Bridge 完成构造再追加。
        main.post(() -> {
            if (!destroyed) bridge.addWebViewListener(new WebViewListener() {
                @Override public void onPageStarted(WebView view) { stop(); }
            });
        });
    }

    @PluginMethod
    public void setActive(PluginCall call) {
        bridge.executeOnMainThread(() -> {
            Boolean active = call.getBoolean("active");
            if (active == null) {
                call.reject("active 必须是布尔值");
            } else if (!active) {
                stop();
                resolve(call, false);
            } else if (service != null) {
                resolve(call, true);
            } else if (!visible()) {
                call.reject("请在应用前台启动生成");
            } else {
                waiting.add(call);
                if (asking || waiting.size() > 1) return;
                if (Build.VERSION.SDK_INT >= 33 && getContext().checkSelfPermission(
                        Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    try {
                        asking = true;
                        permission.launch(Manifest.permission.POST_NOTIFICATIONS);
                    } catch (RuntimeException e) {
                        asking = false;
                        fail("无法请求通知权限，请在系统设置中允许通知");
                    }
                } else start();
            }
        });
    }

    private boolean visible() {
        return !destroyed && !getActivity().isFinishing() &&
            getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
    }

    private void start() {
        if (!visible()) {
            fail("请在应用前台启动生成");
            return;
        }
        try {
            GenerationService.request(this);
            main.postDelayed(startTimeout, 10_000);
        } catch (RuntimeException e) {
            fail("系统未允许启动后台生成，请检查通知和电池设置");
        }
    }

    private static void resolve(PluginCall call, boolean active) {
        JSObject result = new JSObject();
        result.put("active", active);
        call.resolve(result);
    }

    void fail(String message) {
        main.removeCallbacks(startTimeout);
        GenerationService.cancelRequest(this);
        for (PluginCall call : waiting) call.reject(message);
        waiting.clear();
    }

    void started(GenerationService instance) {
        main.removeCallbacks(startTimeout);
        if (destroyed || waiting.isEmpty()) {
            instance.finish();
            return;
        }
        WebView view = bridge.getWebView();
        if (Build.VERSION.SDK_INT >= 26) {
            rendererPriority = view.getRendererRequestedPriority();
            waivePriority = view.getRendererPriorityWaivedWhenNotVisible();
            view.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }
        service = instance;
        if (!getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
            instance.background(true);
        }
        for (PluginCall call : waiting) resolve(call, true);
        waiting.clear();
    }

    void stopped(GenerationService instance) {
        if (service != instance) return;
        service = null;
        if (Build.VERSION.SDK_INT >= 26 && !destroyed) {
            bridge.getWebView().setRendererPriorityPolicy(rendererPriority, waivePriority);
        }
        if (!destroyed && !stopping && waiting.isEmpty()) notifyListeners("stopped", new JSObject());
    }

    private void stop() {
        main.removeCallbacks(startTimeout);
        GenerationService.cancelRequest(this);
        if (service != null) {
            stopping = true;
            try { service.finish(); }
            finally { stopping = false; }
        }
        for (PluginCall call : waiting) resolve(call, false);
        waiting.clear();
    }

    @Override protected void handleOnPause() {
        if (service == null) return;
        try { service.background(true); }
        catch (RuntimeException e) { if (service != null) service.finish(); }
    }

    @Override protected void handleOnStop() {
        // 保持该 WebView 处理网络回调，避免全局更改其他 WebView 的定时器。
        if (service != null) bridge.getWebView().onResume();
    }

    @Override protected void handleOnResume() {
        if (service != null) service.background(false);
    }

    @Override protected void handleOnDestroy() {
        destroyed = true;
        stop();
    }
}
