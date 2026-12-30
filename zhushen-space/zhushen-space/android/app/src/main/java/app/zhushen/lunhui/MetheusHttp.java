package app.zhushen.lunhui;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** CapacitorHttp 等待整份大图，且无法单独断开请求。这里只向同机 Metheus 转发原始响应分片。 */
@CapacitorPlugin(name = "MetheusHttp")
public class MetheusHttp extends Plugin {
    private final ConcurrentHashMap<String, HttpURLConnection> active = new ConcurrentHashMap<>();
    private final ExecutorService workers = Executors.newFixedThreadPool(3);

    @PluginMethod(returnType = PluginMethod.RETURN_CALLBACK)
    public void request(PluginCall call) {
        String path = call.getString("path", "");
        String body = call.getString("body");
        boolean generate = "/generate".equals(path);
        if ((!generate && !"/health".equals(path) && !"/props".equals(path) && !"/status".equals(path))
                || generate != (body != null)) {
            call.reject("无效的 Metheus 请求");
            return;
        }
        if (active.size() >= 3) {
            call.reject("Metheus 请求过多，请稍后再试");
            return;
        }
        try {
            URL url = new URL("http://127.0.0.1:8081" + path);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection(Proxy.NO_PROXY);
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(generate ? 600_000 : 10_000);
            active.put(call.getCallbackId(), conn);
            call.setKeepAlive(true);
            workers.execute(() -> transfer(call, conn, body));
        } catch (IOException e) {
            call.reject("无法连接本机 Metheus");
        }
    }

    private void transfer(PluginCall call, HttpURLConnection conn, String body) {
        try {
            if (!active.containsKey(call.getCallbackId())) throw new IOException();
            if (body != null) {
                byte[] data = body.getBytes(StandardCharsets.UTF_8);
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(data.length);
                try (OutputStream stream = conn.getOutputStream()) { stream.write(data); }
            }
            int status = conn.getResponseCode();
            if (status < 200 || status > 599 || (status >= 300 && status < 400)) throw new IOException();
            call.resolve(new JSObject().put("status", status).put("type", conn.getContentType()));
            try (InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream()) {
                byte[] buffer = new byte[48 * 1024];
                int n, total = 0;
                while (in != null && (n = in.read(buffer)) != -1) {
                    if ((total += n) > 48 * 1024 * 1024 || !active.containsKey(call.getCallbackId())) throw new IOException();
                    call.resolve(new JSObject().put("bytes", Base64.encodeToString(buffer, 0, n, Base64.NO_WRAP)));
                }
            }
            call.setKeepAlive(false);
            call.resolve(new JSObject().put("done", true));
        } catch (IOException | RuntimeException e) {
            call.setKeepAlive(false);
            call.reject("无法读取本机 Metheus 响应，请检查本地图片 API 是否已开启");
        } finally {
            active.remove(call.getCallbackId());
            conn.disconnect();
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        HttpURLConnection conn = active.remove(call.getString("id", ""));
        if (conn != null) conn.disconnect();
        call.resolve();
    }

    @Override protected void handleOnDestroy() {
        for (HttpURLConnection conn : active.values()) conn.disconnect();
        active.clear();
        workers.shutdownNow();
    }
}
