package app.zhushen.lunhui;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;

/** 单线程操作。只持久化经过验证的 ZIP、签名清单和版本号，不持久化可执行目录路径。 */
final class ContentStore {
    private static final String REPOSITORY = "1102052563-a11y/zhushen-space";
    private final Context app;
    private final SharedPreferences prefs;
    private final File root;
    private PublicKey key;
    private ContentPatch available;
    private File live;
    final String shell;

    ContentStore(Context context) {
        app = context.getApplicationContext();
        try {
            shell = app.getPackageManager().getPackageInfo(app.getPackageName(), 0).versionName;
        } catch (Exception e) {
            throw new IllegalStateException("无法读取安装包版本", e);
        }
        prefs = app.getSharedPreferences("content-updates", Context.MODE_PRIVATE);
        root = new File(app.getNoBackupFilesDir(), "content-updates");
        if (!shell.equals(prefs.getString("shell", ""))) prefs.edit().clear().putString("shell", shell).apply();
    }

    int active() { return prefs.getInt("active", 0); }
    private int ready() { return prefs.getInt("ready", 0); }
    private int highest() { return prefs.getInt("highest", 0); }
    private File folder(int revision) { return new File(root, "r" + revision); }
    private static File archive(File folder) { return new File(folder, "delta.zip"); }
    private static File document(File folder) { return new File(folder, "android.json"); }

    private void save(SharedPreferences.Editor edit) throws IOException {
        if (!edit.commit()) throw new IOException("无法保存补丁状态");
    }

    private PublicKey publicKey() throws Exception {
        if (key == null) {
            byte[] encoded = ContentPatch.read(app.getResources().openRawResource(R.raw.content_key), 8192);
            key = KeyFactory.getInstance("RSA").generatePublic(
                new X509EncodedKeySpec(Base64.decode(encoded, Base64.DEFAULT)));
        }
        return key;
    }

    private ContentPatch readPatch(int revision) throws Exception {
        byte[] bytes = ContentPatch.read(new FileInputStream(document(folder(revision))), ContentPatch.MAX_MANIFEST);
        ContentPatch patch = ContentPatch.verify(bytes, publicKey(), shell);
        if (patch.revision != revision) throw new SecurityException("补丁版本不匹配");
        return patch;
    }

    private File assemble(int revision) throws Exception {
        ContentPatch patch = readPatch(revision);
        File snapshot = new File(root, "web-" + UUID.randomUUID());
        try {
            patch.assemble(archive(folder(revision)), snapshot, app.getAssets());
            return snapshot;
        } catch (Exception e) {
            delete(snapshot);
            throw e;
        }
    }

    /** 未确认的页面上次可能在启动中崩溃。此时直接恢复内置入口，保留防回放水位。 */
    File boot() throws Exception {
        cleanup();
        if (active() != 0) {
            if (prefs.getBoolean("trial", false)) rollback();
            else {
                try { live = assemble(active()); }
                catch (Exception e) { rollback(); }
            }
        }
        if (ready() > 0) {
            try {
                ContentPatch patch = readPatch(ready());
                patch.verifyArchive(archive(folder(ready())));
                if (patch.revision <= highest()) throw new SecurityException();
                available = patch;
            } catch (Exception e) {
                save(prefs.edit().remove("ready"));
            }
        }
        cleanup();
        return live;
    }

    JSObject status() {
        JSObject state = new JSObject();
        state.put("shell", shell);
        state.put("active", active());
        if (ready() > highest()) state.put("ready", ready());
        if (available != null && available.revision > highest()) {
            JSObject data = new JSObject();
            data.put("revision", available.revision);
            data.put("size", available.size);
            data.put("notes", available.notes);
            state.put("available", data);
        }
        return state;
    }

    void check() throws Exception {
        String url = "https://raw.githubusercontent.com/" + REPOSITORY + "/master/updates/" + shell + "/android.json";
        available = null;
        HttpsURLConnection connection = open(url, true);
        if (connection == null) return;
        try {
            byte[] bytes = ContentPatch.read(connection.getInputStream(), ContentPatch.MAX_MANIFEST);
            ContentPatch patch = ContentPatch.verify(bytes, publicKey(), shell);
            if (patch.revision > highest() && patch.revision >= ready()) available = patch;
        } finally { connection.disconnect(); }
    }

    void download(int revision) throws Exception {
        ContentPatch target = available;
        if (target == null || target.revision != revision || revision <= highest()) {
            throw new SecurityException("补丁已变更，请重新检查更新");
        }
        String release = shell + "-r" + revision;
        String url = "https://github.com/" + REPOSITORY + "/releases/download/content-v" + release
            + "/Lunhui-" + release + "-android.zip";
        HttpsURLConnection connection = open(url, false);
        try (InputStream in = connection.getInputStream()) {
            accept(target.document, in);
        } finally { connection.disconnect(); }
    }

    /** 完整校验后才原子发布暂存目录。断网或写满时不改当前已运行的版本。 */
    void accept(byte[] document, InputStream in) throws Exception {
        ContentPatch patch = ContentPatch.verify(document, publicKey(), shell);
        int revision = patch.revision;
        if (revision <= highest() || revision < ready()) throw new SecurityException("不能重复安装旧补丁");
        File staging = new File(root, "incoming-" + UUID.randomUUID());
        if (!staging.mkdirs()) throw new IOException("无法创建下载目录");
        try {
            patch.saveArchive(in, archive(staging));
            try (FileOutputStream out = new FileOutputStream(document(staging))) {
                out.write(document);
                out.getFD().sync();
            }
            File dest = folder(revision);
            delete(dest);
            if (!staging.renameTo(dest)) throw new IOException("暂存补丁失败");
            save(prefs.edit().putInt("ready", revision));
            available = patch;
            cleanup();
        } finally { delete(staging); }
    }

    File apply(int revision) throws Exception {
        if (revision <= highest() || revision != ready() || prefs.getBoolean("trial", false)) {
            throw new SecurityException("没有匹配的待安装补丁");
        }
        File snapshot;
        try { snapshot = assemble(revision); }
        catch (Exception e) {
            save(prefs.edit().remove("ready").putInt("highest", revision));
            cleanup();
            throw e;
        }
        save(prefs.edit().putInt("active", revision).putInt("highest", revision)
            .putBoolean("trial", true).remove("ready"));
        live = snapshot;
        return live;
    }

    void confirm(int revision) throws IOException {
        if (revision != active()) throw new SecurityException("页面版本与运行版本不匹配");
        if (prefs.getBoolean("trial", false)) {
            save(prefs.edit().remove("trial"));
            cleanup();
        }
    }

    void rollback() throws IOException {
        save(prefs.edit().remove("active").remove("trial"));
        live = null;
    }

    private void cleanup() {
        File[] entries = root.listFiles();
        if (entries == null) return;
        for (File entry : entries) {
            if (!entry.equals(live) && !entry.equals(folder(active())) && !entry.equals(folder(ready()))) delete(entry);
        }
    }

    private static void delete(File file) {
        try {
            if (file.isDirectory() && file.getCanonicalFile().equals(file.getAbsoluteFile())) {
                File[] children = file.listFiles();
                if (children != null) for (File child : children) delete(child);
            }
            file.delete();
        } catch (IOException ignored) { /* 下次启动再清理 */ }
    }

    /** 清单固定使用 raw，安装包仅允许 GitHub Release 自身的 HTTPS 存储跳转。 */
    private static HttpsURLConnection open(String href, boolean manifest) throws IOException {
        URL url = new URL(href);
        for (int i = 0; i < 4; i++) {
            HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
            c.setRequestProperty("Accept-Encoding", "identity");
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(12_000);
            c.setReadTimeout(manifest ? 15_000 : 45_000);
            boolean transfer = false;
            try {
                int status = c.getResponseCode();
                if (status == 200) {
                    int limit = manifest ? ContentPatch.MAX_MANIFEST : ContentPatch.MAX_ARCHIVE;
                    if (c.getContentLengthLong() > limit) throw new SecurityException("补丁文件过大");
                    transfer = true;
                    return c;
                }
                if (manifest && status == 404) return null;
                String location = c.getHeaderField("Location");
                if (manifest || location == null || !(status == 301 || status == 302 || status == 303 || status == 307 || status == 308)) {
                    throw new IOException("GitHub 请求失败");
                }
                url = new URL(location);
                if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null || url.getPort() != -1
                        || !("release-assets.githubusercontent.com".equals(url.getHost()) ||
                             "objects.githubusercontent.com".equals(url.getHost()))) {
                    throw new SecurityException("已拒绝不可信的下载跳转");
                }
            } finally { if (!transfer) c.disconnect(); }
        }
        throw new IOException("下载重定向次数过多");
    }
}
