package app.zhushen.lunhui;

import android.os.Bundle;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.ServerPath;

public class MainActivity extends BridgeActivity {
    ContentStore content;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // 只允许已签名的更新决定本地资源目录，保留原来的 HTTPS origin 和 IndexedDB。
        getSharedPreferences(com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME, MODE_PRIVATE)
            .edit().remove(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH).apply();
        content = new ContentStore(this);
        boolean restore = content.active() > 0;
        bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.ASSET_PATH,
            restore ? "content-start" : Bridge.DEFAULT_WEB_ASSET_DIR));
        registerPlugin(ContentUpdate.ReadOnlyWebView.class);
        registerPlugin(ContentUpdate.class);
        registerPlugin(BackgroundGenerationPlugin.class);
        registerPlugin(MetheusHttp.class);
        super.onCreate(savedInstanceState);
        if (bridge != null) ContentUpdate.boot(bridge, content, restore);
    }
}
