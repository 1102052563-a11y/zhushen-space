package app.zhushen.lunhui;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.Manifest;
import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.UiAutomation;
import android.content.Context;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import androidx.lifecycle.Lifecycle;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/** 运行真实安装包、WebView 和原生服务，不发送模型请求。 */
@RunWith(AndroidJUnit4.class)
public class BackgroundGenerationTest {
    private final Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
    private final UiAutomation device = InstrumentationRegistry.getInstrumentation().getUiAutomation();

    @Test public void generationSurvivesHomeAndReleasesResources() throws Exception {
        if (Build.VERSION.SDK_INT >= 33) {
            device.grantRuntimePermission(app.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        }
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            await("Capacitor did not expose BackgroundGeneration", () -> "true".equals(js(scenario,
                "document.readyState === 'complete' && !!(window.Capacitor && Capacitor.Plugins && " +
                "Capacitor.Plugins.BackgroundGeneration && Capacitor.Plugins.BackgroundGeneration.setActive)")));
            setActive(scenario, false);
            await("Service running before generation", () -> service() == null && !lockHeld());
            setActive(scenario, true);
            await("Missing foreground service or notification", () -> foreground() && notification());
            assertTrue("Wake lock should be released in foreground", !lockHeld());

            shell("input keyevent KEYCODE_HOME");
            await("Home did not stop the activity", () -> scenario.getState() == Lifecycle.State.CREATED);
            await("Service or CPU lock lost after Home", () -> foreground() && lockHeld());

            shell("am start -W -n " + app.getPackageName() + "/.MainActivity");
            await("Activity did not resume", () -> scenario.getState() == Lifecycle.State.RESUMED);
            await("Foreground must retain service but release CPU lock", () -> foreground() && !lockHeld());
            assertEquals("WebView reloaded after Home", "true", js(scenario, "window.__generationResult"));
            setActive(scenario, false);
            await("Service, notification or lock leaked", () -> service() == null && !notification() && !lockHeld());
        }
    }

    private void setActive(ActivityScenario<MainActivity> scenario, boolean active) throws Exception {
        js(scenario, "window.__generationResult = null;" +
            "window.Capacitor.Plugins.BackgroundGeneration.setActive({active:" + active + "})" +
            ".then(r => window.__generationResult = r.active, e => window.__generationResult = String(e)); void 0");
        await("setActive did not settle", () -> !"null".equals(js(scenario, "window.__generationResult")));
        assertEquals("setActive failed", String.valueOf(active), js(scenario, "window.__generationResult"));
    }

    private String js(ActivityScenario<MainActivity> scenario, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> output = new AtomicReference<>();
        scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(script, value -> {
            output.set(value);
            done.countDown();
        }));
        assertTrue("WebView failed to respond", done.await(15, TimeUnit.SECONDS));
        return output.get();
    }

    @SuppressWarnings("deprecation") // Android 8+ 仍可查询本应用自己的服务。
    private ActivityManager.RunningServiceInfo service() {
        for (ActivityManager.RunningServiceInfo info :
             app.getSystemService(ActivityManager.class).getRunningServices(Integer.MAX_VALUE)) {
            if (GenerationService.class.getName().equals(info.service.getClassName())) return info;
        }
        return null;
    }

    private boolean foreground() {
        ActivityManager.RunningServiceInfo info = service();
        return info != null && info.foreground;
    }

    private boolean notification() {
        for (StatusBarNotification status : app.getSystemService(NotificationManager.class).getActiveNotifications()) {
            Notification n = status.getNotification();
            if ((n.flags & Notification.FLAG_FOREGROUND_SERVICE) != 0 && n.contentIntent != null) return true;
        }
        return false;
    }

    private boolean lockHeld() throws Exception {
        // 只读取当前持有的锁，不匹配 dumpsys 后面的历史事件。
        for (String line : shell("dumpsys power").split("\n")) {
            if (line.trim().startsWith("PARTIAL_WAKE_LOCK") && line.contains("Lunhui:ModelGeneration")) return true;
        }
        return false;
    }

    private String shell(String command) throws Exception {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                new ParcelFileDescriptor.AutoCloseInputStream(device.executeShellCommand(command))))) {
            StringBuilder output = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) output.append(line).append('\n');
            return output.toString();
        }
    }

    private interface Probe { boolean ready() throws Exception; }

    private void await(String failure, Probe probe) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 30_000;
        do {
            if (probe.ready()) return;
            SystemClock.sleep(200);
        } while (SystemClock.elapsedRealtime() < deadline);
        fail(failure);
    }
}
