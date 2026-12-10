package com.bcm.terminal.android

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class PostAlertArgs {
    lateinit var id: String
    lateinit var title: String
    lateinit var summary: String
    var severity: String? = null
    var symbol: String? = null
}

@TauriPlugin(
    permissions = [
        Permission(
            strings = ["android.permission.POST_NOTIFICATIONS"],
            alias = "postNotifications",
        ),
    ],
)
class BcmAndroidPlugin(private val activity: Activity) : Plugin(activity) {

    init {
        BcmMonitorForegroundService.ensureChannels(activity)
    }

    private fun isNotificationGranted(): Boolean {
        val managerEnabled = NotificationManagerCompat.from(activity).areNotificationsEnabled()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val runtimeGranted = ContextCompat.checkSelfPermission(
                activity,
                "android.permission.POST_NOTIFICATIONS",
            ) == PackageManager.PERMISSION_GRANTED
            return runtimeGranted && managerEnabled
        }
        return managerEnabled
    }

    private fun isIgnoringBatteryOptimizations(): Boolean {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return pm.isIgnoringBatteryOptimizations(activity.packageName)
    }

    private fun buildStatusObject(): JSObject {
        return JSObject().apply {
            put("supported", true)
            put("postNotificationsGranted", isNotificationGranted())
            put("foregroundServiceActive", BcmMonitorForegroundService.isRunning.get())
            put("ignoringBatteryOptimizations", isIgnoringBatteryOptimizations())
            put("sdkInt", Build.VERSION.SDK_INT)
        }
    }

    @Command
    fun getStatus(invoke: Invoke) {
        invoke.resolve(buildStatusObject())
    }

    @Command
    fun requestNotificationPermission(invoke: Invoke) {
        BcmMonitorForegroundService.ensureChannels(activity)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            invoke.resolve(buildStatusObject())
            return
        }
        if (getPermissionState("postNotifications") == PermissionState.GRANTED) {
            invoke.resolve(buildStatusObject())
            return
        }
        requestPermissionForAlias(
            "postNotifications",
            invoke,
            "onPostNotificationPermissionResult",
        )
    }

    @PermissionCallback
    fun onPostNotificationPermissionResult(invoke: Invoke) {
        invoke.resolve(buildStatusObject())
    }

    @Command
    fun startForegroundService(invoke: Invoke) {
        try {
            BcmMonitorForegroundService.ensureChannels(activity)
            val intent = Intent(activity, BcmMonitorForegroundService::class.java)
            ContextCompat.startForegroundService(activity, intent)
            invoke.resolve(buildStatusObject())
        } catch (ex: Exception) {
            invoke.reject("启动后台监控前台服务失败: ${ex.message ?: "unknown"}")
        }
    }

    @Command
    fun stopForegroundService(invoke: Invoke) {
        try {
            if (BcmMonitorForegroundService.isRunning.get()) {
                val stopIntent = Intent(activity, BcmMonitorForegroundService::class.java).apply {
                    action = BcmMonitorForegroundService.ACTION_STOP
                }
                activity.startService(stopIntent)
            }
            activity.stopService(Intent(activity, BcmMonitorForegroundService::class.java))
            BcmMonitorForegroundService.isRunning.set(false)
            invoke.resolve(buildStatusObject())
        } catch (ex: Exception) {
            invoke.reject("停止后台监控前台服务失败: ${ex.message ?: "unknown"}")
        }
    }

    @Command
    fun openBatteryOptimizationSettings(invoke: Invoke) {
        try {
            val pkgUri = Uri.parse("package:${activity.packageName}")
            val directIntent = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                pkgUri,
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                activity.startActivity(directIntent)
            } catch (_: Exception) {
                val fallbackIntent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(fallbackIntent)
            }
            invoke.resolve(buildStatusObject())
        } catch (ex: Exception) {
            invoke.reject("打开电池优化设置失败: ${ex.message ?: "unknown"}")
        }
    }

    @Command
    fun openNotificationSettings(invoke: Invoke) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                }
            } else {
                Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:${activity.packageName}"),
                )
            }.apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            invoke.resolve(buildStatusObject())
        } catch (ex: Exception) {
            invoke.reject("打开系统通知设置失败: ${ex.message ?: "unknown"}")
        }
    }

    @Command
    fun postAlertNotification(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(PostAlertArgs::class.java)
            BcmMonitorForegroundService.ensureChannels(activity)
            if (!isNotificationGranted()) {
                invoke.resolve(JSObject().apply { put("posted", false) })
                return
            }

            val launchIntent = activity.packageManager.getLaunchIntentForPackage(activity.packageName)?.apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val contentPendingIntent = launchIntent?.let {
                PendingIntent.getActivity(
                    activity,
                    10,
                    it,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            }

            val priority = if (args.severity == "CriticalPhone") {
                NotificationCompat.PRIORITY_MAX
            } else {
                NotificationCompat.PRIORITY_HIGH
            }
            val title = args.title.ifBlank {
                args.symbol?.takeIf { it.isNotBlank() }?.let { "$it 行情信号" } ?: "BCM Terminal 告警"
            }

            val notification = NotificationCompat.Builder(
                activity,
                BcmMonitorForegroundService.ALERT_CHANNEL_ID,
            )
                .setSmallIcon(BcmMonitorForegroundService.resolveSmallIcon(activity))
                .setContentTitle(title)
                .setContentText(args.summary)
                .setStyle(NotificationCompat.BigTextStyle().bigText(args.summary))
                .setPriority(priority)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setAutoCancel(true)
                .apply {
                    if (contentPendingIntent != null) {
                        setContentIntent(contentPendingIntent)
                    }
                }
                .build()

            val rawHash = args.id.hashCode() and 0x7fffffff
            val notifId = if (rawHash < 1000) rawHash + 1000 else rawHash
            NotificationManagerCompat.from(activity).notify(notifId, notification)
            invoke.resolve(JSObject().apply { put("posted", true) })
        } catch (ex: Exception) {
            invoke.reject("发送系统通知失败: ${ex.message ?: "unknown"}")
        }
    }
}
