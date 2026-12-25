package app.zhushen.lunhui;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.os.SystemClock;
import android.util.Base64;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

/** 可选本机集成验证。把正式签名清单和同版 ZIP 放入 androidTest/assets，
 * ZIP 中 index.html 仅标记 lunhui-revision，留给测试模拟启动确认或异常退出。 */
@RunWith(AndroidJUnit4.class)
public class ContentUpdateWebViewTest {
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final AssetManager fixtures = InstrumentationRegistry.getInstrumentation().getContext().getAssets();

    @Test public void productionSignatureActivatesAndRollsBackWithoutChangingOrigin() throws Exception {
        Assume.assumeTrue("No local signed fixture", Arrays.asList(fixtures.list("")).contains("android.json"));
        SharedPreferences prefs = app.getSharedPreferences("content-updates", Context.MODE_PRIVATE);
        Assume.assumeTrue("Use a clean test installation", prefs.getInt("active", 0) == 0
            && prefs.getInt("ready", 0) == 0 && prefs.getInt("highest", 0) == 0);
        byte[] document = ContentPatch.read(fixtures.open("android.json"), ContentPatch.MAX_MANIFEST);
        JSONObject envelope = new JSONObject(new String(document, StandardCharsets.UTF_8));
        byte[] body = Base64.decode(envelope.getString("payload"), Base64.DEFAULT);
        int revision = new JSONObject(new String(body, StandardCharsets.UTF_8)).getInt("revision");
        ContentStore store = new ContentStore(app);
        String zip = "Lunhui-" + store.shell + "-r" + revision + "-android.zip";
        try {
            body[0] ^= 1;
            byte[] bad = envelope.put("payload", Base64.encodeToString(body, Base64.NO_WRAP))
                .toString().getBytes(StandardCharsets.UTF_8);
            try {
                store.accept(bad, new ByteArrayInputStream(new byte[0]));
                fail("Signature mismatch must be rejected");
            } catch (SecurityException expected) {
                assertTrue(expected.getMessage().contains("签名"));
            }
            for (boolean confirm : new boolean[]{ false, true }) {
                prefs.edit().clear().commit();
                store = new ContentStore(app);
                try (InputStream archive = fixtures.open(zip)) { store.accept(document, archive); }
                try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
                    page(scenario, 0);
                    assertEquals(revision, run(scenario, "status", 0).getInt("ready"));
                    js(scenario, "localStorage.setItem('__patch_test', 'saved')");
                    assertEquals(revision, run(scenario, "apply", revision).getInt("active"));
                    js(scenario, "location.reload()");
                    page(scenario, revision);
                    if (confirm) assertEquals(revision, run(scenario, "confirm", revision).getInt("active"));
                }
                try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
                    page(scenario, confirm ? revision : 0);
                    assertEquals(confirm ? revision : 0, run(scenario, "status", 0).getInt("active"));
                    if (confirm) {
                        assertEquals(0, run(scenario, "rollback", 0).getInt("active"));
                        js(scenario, "location.reload()");
                        page(scenario, 0);
                    }
                    assertEquals("true", js(scenario, "localStorage.getItem('__patch_test') === 'saved'"));
                    js(scenario, "localStorage.removeItem('__patch_test')");
                }
            }
        } finally {
            prefs.edit().clear().commit();
            new ContentStore(app).boot();
        }
    }

    private void page(ActivityScenario<MainActivity> scenario, int revision) throws Exception {
        String marker = revision == 0 ? "document.getElementById('root')"
            : "document.querySelector('meta[name=lunhui-revision]')?.content === '" + revision + "'";
        await(scenario, "document.readyState === 'complete' && !!(" + marker + " && window.Capacitor && " +
            "Capacitor.Plugins && Capacitor.Plugins.ContentUpdate && Capacitor.Plugins.ContentUpdate.run)");
        assertEquals("true", js(scenario, "location.origin === 'https://localhost'"));
    }

    private JSONObject run(ActivityScenario<MainActivity> scenario, String action, int revision) throws Exception {
        js(scenario, "window.__patch = null; Capacitor.Plugins.ContentUpdate.run({action:'" + action
            + "',revision:" + revision + "}).then(r => window.__patch=r, e => window.__patch={error:String(e)});void 0");
        await(scenario, "!!window.__patch");
        JSONObject result = new JSONObject(js(scenario, "window.__patch"));
        assertFalse(result.toString(), result.has("error"));
        return result;
    }

    private void await(ActivityScenario<MainActivity> scenario, String condition) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 60_000;
        do {
            if ("true".equals(js(scenario, condition))) return;
            SystemClock.sleep(150);
        } while (SystemClock.elapsedRealtime() < deadline);
        fail("Timed out waiting for " + condition);
    }

    private String js(ActivityScenario<MainActivity> scenario, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> output = new AtomicReference<>();
        scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(script, value -> {
            output.set(value);
            done.countDown();
        }));
        assertTrue("WebView failed to respond", done.await(20, TimeUnit.SECONDS));
        return output.get();
    }
}
