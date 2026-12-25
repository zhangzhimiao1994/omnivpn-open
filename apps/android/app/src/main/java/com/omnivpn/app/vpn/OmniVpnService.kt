package com.omnivpn.app.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.Settings
import android.service.quicksettings.TileService
import com.omnivpn.app.MainActivity
import com.omnivpn.app.R
import com.omnivpn.app.core.AndroidCoreEngine
import java.io.File

/**
 * Android 原生 VpnService 实现
 * 1. 建立 TUN 虚拟网卡并配置分应用代理（强制排除自身防回环）
 * 2. 驱动 AndroidCoreEngine (sing-box + hev-socks5-tunnel) 执行真转发
 * 3. 在系统下拉通知中心常驻展示当前节点、实时上下行速率、累计流量、连接时长与快捷管理按钮（断开 / 悬浮网速 / 打开管理）
 */
class OmniVpnService : VpnService() {
    companion object {
        const val ACTION_START = "com.omnivpn.START"
        const val ACTION_STOP = "com.omnivpn.STOP"
        const val ACTION_TOGGLE_FLOAT = "com.omnivpn.TOGGLE_FLOAT"
        const val EXTRA_CORE = "core"
        const val EXTRA_CONFIG = "config"
        const val EXTRA_MIXED_PORT = "mixed_port"
        const val EXTRA_NODE_NAME = "node_name"
        const val EXTRA_PROXY_MODE = "proxy_mode"
        const val EXTRA_BYPASS_APPS_ENABLED = "bypass_apps_enabled"
        const val EXTRA_PER_APP_MODE = "per_app_mode"
        const val EXTRA_PER_APP_LIST = "per_app_list"
        const val EXTRA_BYPASS_APP_LIST = "bypass_app_list"
        private const val CHANNEL_ID = "omnivpn_tunnel_v2"
        private const val NOTIF_ID = 1001
        private const val LAST_VPN_PREFS = "omnivpn_last_vpn"
        private const val LAST_CONFIG_FILE = "last-vpn-config.json"

        @Volatile
        var onStoppedListener: (() -> Unit)? = null

        @Volatile
        var onStartedListener: ((String) -> Unit)? = null

        fun saveLastProfile(
            context: Context,
            core: String,
            config: String,
            mixedPort: Int,
            nodeName: String,
            proxyMode: String,
            bypassAppsEnabled: Boolean,
            perAppMode: String,
            perAppList: ArrayList<String>,
            bypassAppList: ArrayList<String>,
        ) {
            runCatching {
                File(context.filesDir, LAST_CONFIG_FILE).writeText(config)
                context.getSharedPreferences(LAST_VPN_PREFS, Context.MODE_PRIVATE).edit()
                    .putString("core", core)
                    .putInt("mixedPort", mixedPort)
                    .putString("nodeName", nodeName)
                    .putString("proxyMode", proxyMode)
                    .putBoolean("bypassAppsEnabled", bypassAppsEnabled)
                    .putString("perAppMode", perAppMode)
                    .putString("perAppList", perAppList.joinToString("\n"))
                    .putString("bypassAppList", bypassAppList.joinToString("\n"))
                    .apply()
            }
        }

        fun hasSavedProfile(context: Context): Boolean {
            val f = File(context.filesDir, LAST_CONFIG_FILE)
            return f.exists() && f.length() > 10L
        }

        fun getSavedNodeName(context: Context): String? {
            if (!hasSavedProfile(context)) return null
            return context.getSharedPreferences(LAST_VPN_PREFS, Context.MODE_PRIVATE)
                .getString("nodeName", null)
                ?.takeIf { it.isNotBlank() }
        }

        fun setAutoStartEnabled(context: Context, enabled: Boolean) {
            runCatching {
                context.getSharedPreferences(LAST_VPN_PREFS, Context.MODE_PRIVATE).edit()
                    .putBoolean("autoStartEnabled", enabled)
                    .apply()
            }
        }

        fun isAutoStartEnabled(context: Context): Boolean {
            return runCatching {
                context.getSharedPreferences(LAST_VPN_PREFS, Context.MODE_PRIVATE)
                    .getBoolean("autoStartEnabled", false)
            }.getOrDefault(false)
        }

        fun buildResumeIntent(context: Context): Intent? {
            val cfgFile = File(context.filesDir, LAST_CONFIG_FILE)
            if (!cfgFile.exists() || cfgFile.length() <= 10L) return null
            val config = runCatching { cfgFile.readText() }.getOrNull() ?: return null
            val prefs = context.getSharedPreferences(LAST_VPN_PREFS, Context.MODE_PRIVATE)
            val perAppList = ArrayList(
                (prefs.getString("perAppList", "") ?: "").split("\n").map { it.trim() }.filter { it.isNotEmpty() },
            )
            val bypassAppList = ArrayList(
                (prefs.getString("bypassAppList", "") ?: "").split("\n").map { it.trim() }.filter { it.isNotEmpty() },
            )
            return Intent(context, OmniVpnService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_CORE, prefs.getString("core", "sing-box") ?: "sing-box")
                putExtra(EXTRA_CONFIG, config)
                putExtra(EXTRA_MIXED_PORT, prefs.getInt("mixedPort", 7890))
                putExtra(EXTRA_NODE_NAME, prefs.getString("nodeName", "OmniVPN") ?: "OmniVPN")
                putExtra(EXTRA_PROXY_MODE, prefs.getString("proxyMode", "rule") ?: "rule")
                putExtra(EXTRA_BYPASS_APPS_ENABLED, prefs.getBoolean("bypassAppsEnabled", false))
                putExtra(EXTRA_PER_APP_MODE, prefs.getString("perAppMode", "off") ?: "off")
                putStringArrayListExtra(EXTRA_PER_APP_LIST, perAppList)
                putStringArrayListExtra(EXTRA_BYPASS_APP_LIST, bypassAppList)
            }
        }

        fun requestTileRefresh(context: Context) {
            runCatching {
                TileService.requestListeningState(
                    context,
                    ComponentName(context, OmniTileService::class.java),
                )
            }
        }

        fun formatRate(bytesPerSec: Long): String {
            if (bytesPerSec <= 0) return "0 B/s"
            val units = arrayOf("B/s", "KB/s", "MB/s", "GB/s")
            var v = bytesPerSec.toDouble()
            var i = 0
            while (v >= 1024 && i < units.size - 1) {
                v /= 1024
                i++
            }
            return if (v >= 100) "${v.toInt()} ${units[i]}" else String.format("%.1f %s", v, units[i])
        }

        fun formatBytes(bytes: Long): String {
            if (bytes <= 0) return "0 B"
            val units = arrayOf("B", "KB", "MB", "GB")
            var v = bytes.toDouble()
            var i = 0
            while (v >= 1024 && i < units.size - 1) {
                v /= 1024
                i++
            }
            return if (v >= 100) "${v.toInt()} ${units[i]}" else String.format("%.1f %s", v, units[i])
        }

        fun formatUptime(elapsedSec: Long): String {
            val s = elapsedSec.coerceAtLeast(0L)
            val h = s / 3600
            val m = (s % 3600) / 60
            val sec = s % 60
            return String.format("%02d:%02d:%02d", h, m, sec)
        }
    }

    private var tunInterface: ParcelFileDescriptor? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var currentNodeName: String = "OmniVPN"
    private var connectedAtMs: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val statsTicker = object : Runnable {
        override fun run() {
            if (!AndroidCoreEngine.isRunning) return
            val st = AndroidCoreEngine.getTrafficStats()
            val up = st.optLong("upBytesPerSec", 0L)
            val down = st.optLong("downBytesPerSec", 0L)
            val totalUp = st.optLong("totalUpBytes", 0L)
            val totalDown = st.optLong("totalDownBytes", 0L)
            val elapsedSec = if (connectedAtMs > 0L) (System.currentTimeMillis() - connectedAtMs) / 1000L else 0L
            val line1 = "proxy  · ${formatRate(up)} ↑   ${formatRate(down)} ↓"
            val line2 = "total  · ${formatBytes(totalUp)} ↑   ${formatBytes(totalDown)} ↓  · ${formatUptime(elapsedSec)}"
            updateNotification(currentNodeName, line1, line2)
            mainHandler.postDelayed(this, 1000L)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopTunnel()
                runCatching { onStoppedListener?.invoke() }
                requestTileRefresh(applicationContext)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } else {
                    @Suppress("DEPRECATION")
                    stopForeground(true)
                }
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_TOGGLE_FLOAT -> {
                if (FloatingSpeedService.isShowing) {
                    FloatingSpeedService.setEnabledPref(applicationContext, false)
                    stopService(Intent(this, FloatingSpeedService::class.java))
                } else if (Settings.canDrawOverlays(this)) {
                    FloatingSpeedService.setEnabledPref(applicationContext, true)
                    startService(Intent(this, FloatingSpeedService::class.java))
                } else {
                    FloatingSpeedService.setEnabledPref(applicationContext, true)
                    runCatching {
                        val permIntent = Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:$packageName"),
                        ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                        startActivity(permIntent)
                    }
                }
                return START_STICKY
            }
            ACTION_START -> {
                val core = intent.getStringExtra(EXTRA_CORE) ?: "sing-box"
                val config = intent.getStringExtra(EXTRA_CONFIG) ?: "{}"
                val mixedPort = intent.getIntExtra(EXTRA_MIXED_PORT, 7890)
                val nodeName = intent.getStringExtra(EXTRA_NODE_NAME)?.takeIf { it.isNotBlank() } ?: core
                val proxyMode = intent.getStringExtra(EXTRA_PROXY_MODE) ?: "rule"
                val bypassAppsEnabled = intent.getBooleanExtra(EXTRA_BYPASS_APPS_ENABLED, false)
                val perAppMode = intent.getStringExtra(EXTRA_PER_APP_MODE) ?: "off"
                val perAppList = intent.getStringArrayListExtra(EXTRA_PER_APP_LIST) ?: arrayListOf()
                val bypassAppList = intent.getStringArrayListExtra(EXTRA_BYPASS_APP_LIST) ?: arrayListOf()
                currentNodeName = nodeName
                connectedAtMs = System.currentTimeMillis()
                saveLastProfile(
                    applicationContext,
                    core,
                    config,
                    mixedPort,
                    nodeName,
                    proxyMode,
                    bypassAppsEnabled,
                    perAppMode,
                    ArrayList(perAppList),
                    ArrayList(bypassAppList),
                )
                startForeground(
                    NOTIF_ID,
                    buildNotification(nodeName, "proxy  · 正在建立隧道...", "OmniVPN 后台常驻管理已就绪"),
                )
                FloatingSpeedService.syncWithPreference(applicationContext)
                startTunnel(core, config, mixedPort, nodeName, proxyMode, bypassAppsEnabled, perAppMode, perAppList, bypassAppList)
                if (AndroidCoreEngine.isRunning) {
                    runCatching { onStartedListener?.invoke(nodeName) }
                }
                requestTileRefresh(applicationContext)
            }
        }
        return START_STICKY
    }

    private fun startTunnel(
        core: String,
        configJson: String,
        mixedPort: Int,
        nodeName: String,
        proxyMode: String,
        bypassAppsEnabled: Boolean,
        perAppMode: String,
        perAppList: List<String>,
        bypassAppList: List<String>,
    ) {
        stopTunnel()
        val builder = Builder()
            .setSession("OmniVPN ($nodeName)")
            .setMtu(8500)
            .addAddress("172.19.0.1", 30)
            .addRoute("0.0.0.0", 0)
            .addDnsServer("1.1.1.1")

        // 分应用代理支持（任何模式都确保排除自身防回环；不硬编码任何第三方应用绕过清单）
        var autoBypassedCount = 0
        if (perAppMode == "whitelist" && perAppList.isNotEmpty()) {
            perAppList.filter { it != packageName }.forEach { pkg ->
                runCatching { builder.addAllowedApplication(pkg) }
            }
        } else if (perAppMode == "blacklist") {
            perAppList.forEach { pkg -> runCatching { builder.addDisallowedApplication(pkg) } }
            runCatching { builder.addDisallowedApplication(packageName) }
        } else {
            if (proxyMode == "rule" && bypassAppsEnabled && bypassAppList.isNotEmpty()) {
                bypassAppList.forEach { pkg ->
                    if (pkg != packageName) {
                        val ok = runCatching {
                            builder.addDisallowedApplication(pkg)
                            true
                        }.getOrDefault(false)
                        if (ok) autoBypassedCount++
                    }
                }
            }
            runCatching { builder.addDisallowedApplication(packageName) }
        }

        tunInterface = builder.establish()
        val tunFd = tunInterface?.fd ?: return
        if (autoBypassedCount > 0) {
            AndroidCoreEngine.appendLog("已按用户配置绕过 $autoBypassedCount 个本地应用")
        }
        AndroidCoreEngine.start(applicationContext, core, configJson, tunFd, mixedPort, nodeName)
        registerNetworkWatcher()
        connectedAtMs = System.currentTimeMillis()
        mainHandler.removeCallbacks(statsTicker)
        mainHandler.postDelayed(statsTicker, 1000L)
    }

    private fun registerNetworkWatcher() {
        unregisterNetworkWatcher()
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val req = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build()
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
                    runCatching { setUnderlyingNetworks(arrayOf(network)) }
                }
                AndroidCoreEngine.appendLog("检测到底层网络切换（Wi-Fi/5G），已自动刷新隧道路由")
            }

            override fun onLost(network: Network) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP_MR1) {
                    val active = runCatching { cm.activeNetwork }.getOrNull()
                    runCatching {
                        setUnderlyingNetworks(if (active != null && active != network) arrayOf(active) else null)
                    }
                }
            }
        }
        networkCallback = cb
        runCatching { cm.registerNetworkCallback(req, cb) }
    }

    private fun unregisterNetworkWatcher() {
        val cb = networkCallback ?: return
        networkCallback = null
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        runCatching { cm.unregisterNetworkCallback(cb) }
    }

    private fun stopTunnel() {
        unregisterNetworkWatcher()
        mainHandler.removeCallbacks(statsTicker)
        connectedAtMs = 0L
        AndroidCoreEngine.stop()
        runCatching { tunInterface?.close() }
        tunInterface = null
    }

    override fun onRevoke() {
        AndroidCoreEngine.appendLog("VPN 权限被系统或其他应用接管，正在自动清理隧道")
        stopTunnel()
        runCatching { onStoppedListener?.invoke() }
        requestTileRefresh(applicationContext)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        } else {
            @Suppress("DEPRECATION")
            runCatching { stopForeground(true) }
        }
        stopSelf()
        super.onRevoke()
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "OmniVPN 常驻连接与实时网速",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                setSound(null, null)
                enableVibration(false)
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(title: String, line1: String, line2: String): Notification {
        ensureChannel()
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stopIntent = Intent(this, OmniVpnService::class.java).apply { action = ACTION_STOP }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val floatIntent = Intent(this, OmniVpnService::class.java).apply { action = ACTION_TOGGLE_FLOAT }
        val floatPending = PendingIntent.getService(
            this,
            2,
            floatIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return builder
            .setContentTitle(title)
            .setContentText(line1)
            .setStyle(Notification.BigTextStyle().bigText("$line1\n$line2"))
            .setSmallIcon(R.drawable.ic_stat_omnivpn)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(openPending)
            .addAction(Notification.Action.Builder(null, "断开连接", stopPending).build())
            .addAction(Notification.Action.Builder(null, "悬浮网速", floatPending).build())
            .addAction(Notification.Action.Builder(null, "打开管理", openPending).build())
            .build()
    }

    private fun updateNotification(title: String, line1: String, line2: String) {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        nm.notify(NOTIF_ID, buildNotification(title, line1, line2))
    }

    override fun onDestroy() {
        stopTunnel()
        super.onDestroy()
    }
}
