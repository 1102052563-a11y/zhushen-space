package app.zhushen.lunhui;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.content.res.Resources;
import android.util.Base64;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Signature;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Test;
import org.junit.runner.RunWith;

/** 测试进程注入临时资源，生产安装包不包含测试公钥、私钥或调试入口。 */
@RunWith(AndroidJUnit4.class)
public class ContentPatchTest {
    private static KeyPair keys;
    private Context context;
    private ContentStore store;
    private File temp;

    @BeforeClass public static void generateKey() throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        keys = generator.generateKeyPair();
    }

    @SuppressWarnings("deprecation")
    @Before public void setUp() {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        temp = new File(app.getCacheDir(), "content-update-test");
        Resources original = app.getResources();
        Resources resources = new Resources(app.getAssets(), original.getDisplayMetrics(), original.getConfiguration()) {
            @Override public InputStream openRawResource(int id) {
                if (id != R.raw.content_key) return super.openRawResource(id);
                return new ByteArrayInputStream(Base64.encode(keys.getPublic().getEncoded(), Base64.NO_WRAP));
            }
        };
        context = new ContextWrapper(app) {
            @Override public Context getApplicationContext() { return this; }
            @Override public Resources getResources() { return resources; }
            @Override public File getNoBackupFilesDir() { return temp; }
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return app.getSharedPreferences("test-content-update", MODE_PRIVATE);
            }
        };
        cleanup();
        store = new ContentStore(context);
    }

    @After public void cleanup() {
        context.getSharedPreferences("test-content-update", Context.MODE_PRIVATE).edit().clear().commit();
        remove(temp);
    }

    private static void remove(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) remove(child);
        file.delete();
    }

    private static byte[] zip(String... entries) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(output)) {
            for (String name : entries) {
                zip.putNextEntry(new ZipEntry(name));
                zip.write("热更新".getBytes(StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        return output.toByteArray();
    }

    private byte[] sign(int revision, byte[] archive) throws Exception {
        StringBuilder hash = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(archive)) {
            hash.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        byte[] body = new JSONObject().put("schema", 1).put("platform", "android").put("shell", store.shell)
            .put("revision", revision).put("size", archive.length).put("sha256", hash.toString())
            .put("notes", "测试").toString().getBytes(StandardCharsets.UTF_8);
        Signature signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(keys.getPrivate());
        signer.update(body);
        return new JSONObject().put("payload", Base64.encodeToString(body, Base64.NO_WRAP))
            .put("signature", Base64.encodeToString(signer.sign(), Base64.NO_WRAP))
            .toString().getBytes(StandardCharsets.UTF_8);
    }

    private interface Attempt { void run() throws Exception; }

    private static void reject(Attempt attempt) throws Exception {
        try { attempt.run(); fail("Expected validation failure"); }
        catch (SecurityException expected) { /* 拒绝不受信任的输入 */ }
    }

    @Test public void signedDeltaSurvivesColdBootAndIgnoresModifiedSnapshot() throws Exception {
        byte[] delta = zip("index.html", "assets/中文 资源.txt");
        byte[] signed = sign(1, delta);
        store.accept(signed, new ByteArrayInputStream(delta));
        store = new ContentStore(context);
        assertNull(store.boot());
        assertEquals(1, store.status().getInt("ready"));
        reject(() -> store.apply(2));
        File page = store.apply(1);
        assertTrue(new File(page, "assets/中文 资源.txt").isFile());
        assertTrue(new File(page, "cover-bg.webp").isFile());
        reject(() -> store.confirm(2));
        store.confirm(1);
        try (FileOutputStream out = new FileOutputStream(new File(page, "index.html"))) { out.write(42); }
        store = new ContentStore(context);
        File restored = store.boot();
        assertEquals(1, store.active());
        assertEquals("热更新", new String(ContentPatch.read(
            new FileInputStream(new File(restored, "index.html")), 100), StandardCharsets.UTF_8));

        byte[] next = zip("index.html");
        store.accept(sign(2, next), new ByteArrayInputStream(next));
        assertFalse(new File(store.apply(2), "assets/中文 资源.txt").exists());
        store.confirm(2);
        store.rollback();
        assertEquals(0, store.active());
        reject(() -> store.accept(signed, new ByteArrayInputStream(delta)));
    }

    @Test public void unconfirmedAndCorruptVersionsFallBackToApk() throws Exception {
        byte[] delta = zip("index.html");
        byte[] first = sign(1, delta);
        store.accept(first, new ByteArrayInputStream(delta));
        store.apply(1);
        store = new ContentStore(context);
        assertNull(store.boot());
        assertEquals(0, store.active());
        reject(() -> store.accept(first, new ByteArrayInputStream(delta)));
        store.accept(sign(2, delta), new ByteArrayInputStream(delta));
        store.apply(2);
        store.confirm(2);
        try (FileOutputStream out = new FileOutputStream(new File(temp, "content-updates/r2/delta.zip"))) {
            out.write(42);
        }
        store = new ContentStore(context);
        assertNull(store.boot());
        assertEquals(0, store.active());
    }

    @Test public void rejectSignatureMismatchWrongShellAndWrongDigest() throws Exception {
        byte[] delta = zip("index.html");
        byte[] signed = sign(1, delta);
        JSONObject doc = new JSONObject(new String(signed, StandardCharsets.UTF_8));
        byte[] signature = Base64.decode(doc.getString("signature"), Base64.DEFAULT);
        signature[0] ^= 1;
        byte[] bad = doc.put("signature", Base64.encodeToString(signature, Base64.NO_WRAP))
            .toString().getBytes(StandardCharsets.UTF_8);
        reject(() -> store.accept(bad, new ByteArrayInputStream(delta)));
        reject(() -> ContentPatch.verify(signed, keys.getPublic(), "999.0.0"));
        delta[0] ^= 1;
        reject(() -> store.accept(signed, new ByteArrayInputStream(delta)));
        assertFalse(store.status().has("ready"));
    }

    @Test public void rejectUnsafeOrIncompleteSignedArchives() throws Exception {
        int i = 0;
        for (String name : new String[] { "cordova.js", "native-bridge.js", "_capacitor_file_/test",
                "assets/..\\test", "assets/%2e%2e/a", "plugins/malicious.js", "assets/new.dex", "noindex" }) {
            byte[] data = name.equals("noindex") ? zip("sample.txt") : zip("index.html", name);
            int revision = ++i;
            store.accept(sign(revision, data), new ByteArrayInputStream(data));
            reject(() -> store.apply(revision));
            assertEquals(0, store.active());
        }
    }
}
