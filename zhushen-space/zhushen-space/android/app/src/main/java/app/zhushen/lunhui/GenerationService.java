package app.zhushen.lunhui;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.lang.ref.WeakReference;

/** 与 WebView 同进程，仅在模型收发数据期间运行，不在进程重建后自动恢复。 */
public final class GenerationService extends Service {
    private static final String CHANNEL = "model_generation";
    private static final int NOTIFICATION_ID = 401;
    private static final long LIMIT_MS = 30 * 60_000L;
    private static WeakReference<BackgroundGenerationPlugin> pending = new WeakReference<>(null);
    private static long requestId;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable timeout = this::finish;
    private BackgroundGenerationPlugin owner;
    private PowerManager.WakeLock lock;
    private long deadline;

    static void request(BackgroundGenerationPlugin plugin) {
        Context context = plugin.getContext();
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) throw new IllegalStateException("Notifications disabled");
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,
                context.getString(R.string.generation_channel), NotificationManager.IMPORTANCE_LOW));
            if (manager.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) {
                throw new IllegalStateException("Notification channel disabled");
            }
        }

        pending = new WeakReference<>(plugin);
        Intent intent = new Intent(context, GenerationService.class).putExtra("requestId", ++requestId);
        ContextCompat.startForegroundService(context, intent);
    }

    static void cancelRequest(BackgroundGenerationPlugin plugin) {
        if (pending.get() == plugin) pending.clear();
    }

    private Notification notification() {
        Intent open = new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_generation)
            .setContentTitle(getString(R.string.generation_title))
            .setContentText(getString(R.string.generation_message))
            .setContentIntent(tap)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        BackgroundGenerationPlugin plugin = intent != null && intent.getLongExtra("requestId", -1) == requestId
            ? pending.get() : null;
        if (plugin != null) pending.clear();
        try {
            // 即使启动指令在排队期间已撤销，也先履行 startForegroundService 的提升契约。
            int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), type);
            if (plugin == null) {
                if (owner == null) stopSelfResult(startId);
                return START_NOT_STICKY;
            }
            owner = plugin;
            lock = getSystemService(PowerManager.class).newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK, "Lunhui:ModelGeneration");
            lock.setReferenceCounted(false);
            deadline = SystemClock.elapsedRealtime() + LIMIT_MS;
            main.postDelayed(timeout, LIMIT_MS);
            plugin.started(this);
        } catch (RuntimeException e) {
            finish();
            if (plugin != null) plugin.fail("系统无法提供后台保护，请保持应用在前台");
        }
        return START_NOT_STICKY;
    }

    /** 仅在应用离开前台时持有 CPU 锁，反复切换前后台不会延长单次上限。 */
    void background(boolean paused) {
        long remaining = deadline - SystemClock.elapsedRealtime();
        if (remaining <= 0) {
            finish();
            return;
        }
        if (paused && !lock.isHeld()) lock.acquire(remaining);
        else if (!paused && lock.isHeld()) lock.release();
    }

    private void release() {
        main.removeCallbacks(timeout);
        if (lock != null && lock.isHeld()) lock.release();
        lock = null;
        stopForeground(STOP_FOREGROUND_REMOVE);
        BackgroundGenerationPlugin plugin = owner;
        owner = null;
        if (plugin != null) plugin.stopped(this);
    }

    void finish() {
        try { release(); }
        finally { stopSelf(); }
    }

    @Override public void onTimeout(int startId, int fgsType) { finish(); }

    @Override public void onDestroy() {
        release();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
