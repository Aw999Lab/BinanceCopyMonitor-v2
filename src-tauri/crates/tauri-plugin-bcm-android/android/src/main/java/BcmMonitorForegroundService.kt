package com.bcm.terminal.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import java.util.concurrent.atomic.AtomicBoolean

class BcmMonitorForegroundService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            isRunning.set(false)
            releaseWakeLock()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        ensureChannels(this)
        acquireWakeLock()
        val notification = buildOngoingNotification(this)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                SERVICE_NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(SERVICE_NOTIFICATION_ID, notification)
        }
        isRunning.set(true)
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning.set(false)
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        isRunning.set(false)
        releaseWakeLock()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
        if (Build.VERSION.SDK_INT >= 35) {
            super.onTimeout(startId, fgsType)
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
            setReferenceCounted(false)
            acquire()
        }
        wakeLock = wl
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Exception) {
            // Ignore already-released WakeLock.
        } finally {
            wakeLock = null
        }
    }

    companion object {
        const val SERVICE_CHANNEL_ID = "bcm_monitor_service"
        const val ALERT_CHANNEL_ID = "bcm_alerts"
        const val SERVICE_NOTIFICATION_ID = 101
        const val ACTION_STOP = "com.bcm.terminal.android.ACTION_STOP_MONITOR"
        private const val WAKE_LOCK_TAG = "bcm:monitor_keepalive"

        val isRunning = AtomicBoolean(false)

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
