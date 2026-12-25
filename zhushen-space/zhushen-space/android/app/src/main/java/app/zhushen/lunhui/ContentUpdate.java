package app.zhushen.lunhui;

import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "ContentUpdate")
public final class ContentUpdate extends Plugin {
    // 网络、验签和解包不占用 Capacitor 的其他插件线程。跨 Activity 也不并发写入暂存区。
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean destroyed;

    /** 覆盖 Capacitor 自带的可写目录插件，不向网页提供任意目录切换能力。 */
    @CapacitorPlugin(name = "WebView")
    public static final class ReadOnlyWebView extends Plugin {
        @PluginMethod public void getServerBasePath(PluginCall call) {
            JSObject data = new JSObject();
            data.put("path", bridge.getServerBasePath());
            call.resolve(data);
        }
    }

    private static void route(Bridge bridge, File directory) {
        if (directory == null) bridge.getLocalServer().hostAssets(Bridge.DEFAULT_WEB_ASSET_DIR);
        else bridge.getLocalServer().hostFiles(directory.getAbsolutePath());
    }

    static void boot(Bridge bridge, ContentStore store, boolean restore) {
        worker.execute(() -> {
            File snapshot = null;
            try { snapshot = store.boot(); }
            catch (Exception e) {
                try { store.rollback(); } catch (Exception ignored) { /* 保底仍使用 APK */ }
            }
            if (restore) {
                File root = snapshot;
                bridge.executeOnMainThread(() -> {
                    if (bridge.getActivity().isDestroyed()) return;
                    route(bridge, root);
                    bridge.reload();
                });
            }
        });
    }

    @PluginMethod public void run(PluginCall call) {
        String action = call.getString("action", "");
        int revision = call.getInt("revision", -1);
        if (revision < 0) {
            call.reject("请提供有效的补丁版本");
            return;
        }
        ContentStore store = ((MainActivity) getActivity()).content;
        worker.execute(() -> {
            if (destroyed) return;
            try {
                switch (action) {
                    case "status": break;
                    case "check": store.check(); break;
                    case "download": store.download(revision); break;
                    case "apply": route(bridge, store.apply(revision)); break;
                    case "confirm": store.confirm(revision); break;
                    case "rollback":
                        store.rollback();
                        route(bridge, null);
                        break;
                    default: call.reject("不支持的补丁操作"); return;
                }
                // apply 和 rollback 仅切换路由。等 JS 收到结果再由它执行 location.reload()。
                if (!destroyed) call.resolve(store.status());
            } catch (SecurityException e) {
                if (!destroyed) call.reject(e.getMessage());
            } catch (Exception e) {
                if (!destroyed) call.reject("check".equals(action) ? "无法从 GitHub 检查补丁，请联网后重试"
                    : "download".equals(action) ? "下载补丁失败，请检查网络和剩余空间"
                    : "未能处理补丁，请检查文件完整性和剩余空间");
            }
        });
    }

    @Override protected void handleOnDestroy() { destroyed = true; }
}
