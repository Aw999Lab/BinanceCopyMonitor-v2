package com.bcm.terminal.android

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

class BcmMonitorForegroundService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            isRunning.set(false)
            lastStopReason.set("user_stopped")
            releaseLocks()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            pushNativeEvent(
                JSONObject().apply {
                    put("type", "serviceStopped")
                    put("reason", "user_stopped")
                    put("foregroundServiceActive", false)
                },
            )
            notifyStartWaiters()
            return START_NOT_STICKY
        }

        // Guard against orphan/sticky restarts after system process kill when Rust/Activity host is absent.
        if (intent == null || !isHostActive.get()) {
            if (intent?.action == ACTION_START) {
                ensureChannels(this)
                try {
                    startForegroundWithNotification(buildOngoingNotification(this))
                } catch (_: Exception) {
                    // Best-effort foreground promotion before immediate self-stop on Android 8-14.
                }
            }
            isRunning.set(false)
            lastStopReason.set("orphan_restart_aborted")
            releaseLocks()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf(startId)
            notifyStartWaiters()
            return START_NOT_STICKY
        }

        ensureChannels(this)
        acquireLocks()
        startForegroundWithNotification(buildOngoingNotification(this))
        lastStopReason.set(null)
        isRunning.set(true)
        notifyStartWaiters()
        return START_NOT_STICKY
    }

    private fun startForegroundWithNotification(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                SERVICE_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(SERVICE_NOTIFICATION_ID, notification)
        }
    }

    override fun onDestroy() {
        isRunning.set(false)
        releaseLocks()
        notifyStartWaiters()
        super.onDestroy()
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        isRunning.set(false)
        lastStopReason.set("timeout_data_sync_6h")
        releaseLocks()
        postTimeoutReminderNotification(this)
        pushNativeEvent(
            JSONObject().apply {
                put("type", "serviceTimeout")
                put("reason", "timeout_data_sync_6h")
                put("foregroundServiceActive", false)
            },
        )
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
        if (Build.VERSION.SDK_INT >= 35) {
            super.onTimeout(startId, fgsType)
        }
    }

    private fun acquireLocks() {
        if (wakeLock?.isHeld != true) {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
                    setReferenceCounted(false)
                    acquire(WAKE_LOCK_TIMEOUT_MS)
                }
            }
        }
        if (wifiLock?.isHeld != true) {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            if (wm != null) {
                try {
                    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    } else {
                        @Suppress("DEPRECATION")
                        WifiManager.WIFI_MODE_FULL_HIGH_PERF
                    }
                    wifiLock = wm.createWifiLock(mode, WIFI_LOCK_TAG).apply {
                        setReferenceCounted(false)
                        acquire()
                    }
                } catch (_: Exception) {
                    // Ignore WifiLock acquisition errors on devices without Wi-Fi feature.
                }
            }
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
            // Ignore already-released WakeLock.
        } finally {
            wakeLock = null
        }
        try {
            if (wifiLock?.isHeld == true) {
                wifiLock?.release()
            }
        } catch (_: Exception) {
            // Ignore already-released WifiLock.
        } finally {
            wifiLock = null
        }
    }

    companion object {
        const val SERVICE_CHANNEL_ID = "bcm_monitor_service"
        const val ALERT_CHANNEL_ID = "bcm_alerts"
        const val SERVICE_NOTIFICATION_ID = 101
        const val TIMEOUT_NOTIFICATION_ID = 102
        const val ACTION_START = "com.bcm.terminal.android.ACTION_START_MONITOR"
        const val ACTION_STOP = "com.bcm.terminal.android.ACTION_STOP_MONITOR"
        private const val WAKE_LOCK_TAG = "bcm:monitor_keepalive"
        private const val WIFI_LOCK_TAG = "bcm:monitor_wifi_keepalive"
        private const val WAKE_LOCK_TIMEOUT_MS = 6L * 60L * 60L * 1000L
        private const val MAX_QUEUED_EVENTS = 64

        val isHostActive = AtomicBoolean(false)
        val isRunning = AtomicBoolean(false)
        val lastStopReason = AtomicReference<String?>(null)

        private val mainHandler = Handler(Looper.getMainLooper())
        private val startWaitersLock = Any()
        private val pendingStartWaiters = mutableListOf<() -> Unit>()
        private val nativeEventQueue = ConcurrentLinkedQueue<String>()
        private val eventListenerLock = Any()
        private var nativeEventListener: (() -> Unit)? = null

        fun setNativeEventListener(listener: (() -> Unit)?) {
            synchronized(eventListenerLock) {
                nativeEventListener = listener
            }
            if (listener != null && !nativeEventQueue.isEmpty()) {
                listener()
            }
        }

        fun pushNativeEvent(event: JSONObject) {
            while (nativeEventQueue.size >= MAX_QUEUED_EVENTS) {
                nativeEventQueue.poll()
            }
            nativeEventQueue.offer(event.toString())
            val listener = synchronized(eventListenerLock) { nativeEventListener }
            listener?.invoke()
        }

        fun drainNativeEvents(): List<JSONObject> {
            val out = mutableListOf<JSONObject>()
            while (true) {
                val raw = nativeEventQueue.poll() ?: break
                try {
                    out.add(JSONObject(raw))
                } catch (_: Exception) {
                    // Ignore malformed queued entry.
                }
            }
            return out
        }

        fun awaitNextStart(timeoutMs: Long, onDone: () -> Unit) {
            if (isRunning.get()) {
                onDone()
                return
            }
            val completed = AtomicBoolean(false)
            lateinit var waiterRef: () -> Unit
            waiterRef = {
                if (completed.compareAndSet(false, true)) {
                    synchronized(startWaitersLock) {
                        pendingStartWaiters.remove(waiterRef)
                    }
                    onDone()
                }
            }
            synchronized(startWaitersLock) {
                if (isRunning.get()) {
                    if (completed.compareAndSet(false, true)) {
                        onDone()
                    }
                    return
                }
                pendingStartWaiters.add(waiterRef)
            }
            mainHandler.postDelayed({ waiterRef() }, timeoutMs)
        }

        private fun notifyStartWaiters() {
            val snapshot = synchronized(startWaitersLock) {
                if (pendingStartWaiters.isEmpty()) emptyList()
                else {
                    val copy = pendingStartWaiters.toList()
                    pendingStartWaiters.clear()
                    copy
                }
            }
            for (cb in snapshot) {
                cb()
            }
        }

        fun resolveSmallIcon(context: Context): Int {
            val appIcon = context.applicationInfo.icon
            return if (appIcon != 0) appIcon else android.R.drawable.stat_notify_sync
        }

        fun ensureChannels(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return

            if (nm.getNotificationChannel(SERVICE_CHANNEL_ID) == null) {
                val serviceChannel = NotificationChannel(
                    SERVICE_CHANNEL_ID,
                    "BCM 后台持续监控",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "保持行情 WebSocket、带单监控与策略信号在后台持续运行"
                    setShowBadge(false)
                    enableLights(false)
                    enableVibration(false)
                }
                nm.createNotificationChannel(serviceChannel)
            }

            if (nm.getNotificationChannel(ALERT_CHANNEL_ID) == null) {
                val alertChannel = NotificationChannel(
                    ALERT_CHANNEL_ID,
                    "BCM 重点行情与跟单告警",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "实时推送带单建仓/平仓、短线精灵异动与策略告警"
                    enableVibration(true)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                }
                nm.createNotificationChannel(alertChannel)
            }
        }

        private fun postTimeoutReminderNotification(context: Context) {
            val canNotify = NotificationManagerCompat.from(context).areNotificationsEnabled() &&
                (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                    ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.POST_NOTIFICATIONS,
                    ) == PackageManager.PERMISSION_GRANTED)
            if (!canNotify) return

            val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val contentPendingIntent = launchIntent?.let {
                PendingIntent.getActivity(
                    context,
                    3,
                    it,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            }
            val body = "受 Android 15+ dataSync 前台服务每 24 小时 6 小时系统上限限制，后台持续监控已暂停；请打开应用恢复或开启 ntfy/微信强提醒。"
            val notification = NotificationCompat.Builder(context, ALERT_CHANNEL_ID)
                .setSmallIcon(resolveSmallIcon(context))
                .setContentTitle("BCM Terminal 后台保活已达系统 6 小时上限")
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .apply {
                    if (contentPendingIntent != null) {
                        setContentIntent(contentPendingIntent)
                    }
                }
                .build()
            NotificationManagerCompat.from(context).notify(TIMEOUT_NOTIFICATION_ID, notification)
        }

        private fun buildOngoingNotification(context: Context): Notification {
            val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)?.apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val contentPendingIntent = launchIntent?.let {
                PendingIntent.getActivity(
                    context,
                    1,
                    it,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            }

            val stopIntent = Intent(context, BcmMonitorForegroundService::class.java).apply {
                action = ACTION_STOP
            }
            val stopPendingIntent = PendingIntent.getService(
                context,
                2,
                stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            return NotificationCompat.Builder(context, SERVICE_CHANNEL_ID)
                .setContentTitle("BCM Terminal")
                .setContentText("BCM Terminal 正在后台监控行情与跟单")
                .setSmallIcon(resolveSmallIcon(context))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .apply {
                    if (contentPendingIntent != null) {
                        setContentIntent(contentPendingIntent)
                    }
                }
                .addAction(0, "停止监控", stopPendingIntent)
                .build()
        }
    }
}
