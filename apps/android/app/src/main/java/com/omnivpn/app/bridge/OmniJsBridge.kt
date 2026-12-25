package com.omnivpn.app.bridge

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.omnivpn.app.core.AndroidCoreEngine
import com.omnivpn.app.vpn.FloatingSpeedService
import com.omnivpn.app.vpn.OmniVpnService
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.io.InterruptedIOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.URL
import java.security.MessageDigest
import java.text.Collator
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipInputStream

/**
 * Android WebView 原生桥接器
 * 提供：VpnService 启停、无 CORS 原生 HTTP 拉取订阅、系统剪贴板读写、真实 TCP 延迟探测与系统分享导入
 */
class OmniJsBridge(
    private val activity: Activity,
    private val onRequestVpnPermission: (Intent, () -> Unit) -> Unit,
    private val pendingImportProvider: () -> String?,
    private val onDispatchWebEvent: (String, String) -> Unit,
    private val onLaunchQrScan: () -> Unit,
    private val onRequestNotificationPermission: () -> Boolean,
    private val onRequestAppListPermission: (Boolean) -> Boolean,
    private val onReloadWebUrl: (String) -> Unit = {},
) {
    private val ioExecutor = Executors.newCachedThreadPool()
    private val updateCancelled = AtomicBoolean(false)
    @Volatile
    private var activeUpdateConn: HttpURLConnection? = null
    @Volatile
    private var pendingInstallApk: File? = null

    init {
        AndroidCoreEngine.setLogSink { line ->
            onDispatchWebEvent("omni-core-log", JSONObject.quote(line))
        }
        OmniVpnService.onStoppedListener = {
            onDispatchWebEvent("omni-vpn-stopped", "{}")
        }
        OmniVpnService.onStartedListener = { nodeName ->
            onDispatchWebEvent("omni-vpn-started", JSONObject().put("nodeName", nodeName).toString())
        }
        FloatingSpeedService.onStateChangedListener = { showing ->
            onDispatchWebEvent("omni-floating-changed", JSONObject().put("enabled", showing).toString())
        }
    }
    @JavascriptInterface
    fun invoke(method: String, payloadJson: String): String {
        val payload = runCatching { JSONObject(payloadJson) }.getOrDefault(JSONObject())
        return when (method) {
            "startVpn" -> {
                val core = payload.optString("core", "sing-box")
                val config = payload.optString("config", "{}")
                val mixedPort = payload.optInt("mixedPort", 7890)
                val nodeName = payload.optString("nodeName", core)
                val proxyMode = payload.optString("proxyMode", "rule")
                val bypassAppsEnabled = payload.optBoolean("bypassAppsEnabled", false)
                val perAppMode = payload.optString("perAppMode", "off")
                val perAppList = arrayListOf<String>()
                val arr = payload.optJSONArray("perAppList")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val pkg = arr.optString(i, "").trim()
                        if (pkg.isNotEmpty()) perAppList.add(pkg)
                    }
                }
                val bypassAppList = arrayListOf<String>()
                val bpArr = payload.optJSONArray("bypassAppPackages")
                if (bpArr != null) {
                    for (i in 0 until bpArr.length()) {
                        val pkg = bpArr.optString(i, "").trim()
                        if (pkg.isNotEmpty()) bypassAppList.add(pkg)
                    }
                }
                val launch: () -> Unit = {
                    val intent = Intent(activity, OmniVpnService::class.java).apply {
                        action = OmniVpnService.ACTION_START
                        putExtra(OmniVpnService.EXTRA_CORE, core)
                        putExtra(OmniVpnService.EXTRA_CONFIG, config)
                        putExtra(OmniVpnService.EXTRA_MIXED_PORT, mixedPort)
                        putExtra(OmniVpnService.EXTRA_NODE_NAME, nodeName)
                        putExtra(OmniVpnService.EXTRA_PROXY_MODE, proxyMode)
                        putExtra(OmniVpnService.EXTRA_BYPASS_APPS_ENABLED, bypassAppsEnabled)
                        putExtra(OmniVpnService.EXTRA_PER_APP_MODE, perAppMode)
                        putStringArrayListExtra(OmniVpnService.EXTRA_PER_APP_LIST, perAppList)
                        putStringArrayListExtra(OmniVpnService.EXTRA_BYPASS_APP_LIST, bypassAppList)
                    }
                    activity.startForegroundService(intent)
                }
                val prep = VpnService.prepare(activity)
                if (prep != null) {
                    onRequestVpnPermission(prep, launch)
                } else {
                    launch()
                }
                """{"ok":true}"""
            }

            "stopVpn" -> {
                val intent = Intent(activity, OmniVpnService::class.java).apply {
                    action = OmniVpnService.ACTION_STOP
                }
                activity.startService(intent)
                """{"ok":true}"""
            }

            "httpFetch" -> {
                val urlStr = payload.optString("url", "")
                val ua = payload.optString("userAgent", "clash-verge/v2.2.3")
                val authToken = payload.optString("authToken", "")
                val connectTimeoutMs = payload.optInt("connectTimeoutMs", 6000)
                val useLocalProxy = payload.optBoolean("useLocalProxy", false)
                nativeHttpGet(urlStr, ua, authToken, connectTimeoutMs, useLocalProxy)
            }

            "httpFetchAsync" -> {
                val reqId = payload.optString("reqId", "")
                val urlStr = payload.optString("url", "")
                val ua = payload.optString("userAgent", "clash-verge/v2.2.3")
                val authToken = payload.optString("authToken", "")
                val connectTimeoutMs = payload.optInt("connectTimeoutMs", 6000)
                val useLocalProxy = payload.optBoolean("useLocalProxy", false)
                val proxyPort = payload.optInt("proxyPort", 0)
                ioExecutor.execute {
                    val resultJson = nativeHttpGet(urlStr, ua, authToken, connectTimeoutMs, useLocalProxy, proxyPort)
                    val envelope = JSONObject()
                        .put("reqId", reqId)
                        .put("data", runCatching { JSONObject(resultJson) }.getOrDefault(JSONObject()))
                        .toString()
                    onDispatchWebEvent("omni-native-resp", envelope)
                }
                """{"ok":true}"""
            }

            "httpProbeAsync" -> {
                val reqId = payload.optString("reqId", "")
                val urlStr = payload.optString("url", "")
                val timeoutMs = payload.optInt("timeoutMs", 6000)
                ioExecutor.execute {
                    val resultJson = nativeHttpProbe(urlStr, timeoutMs)
                    val envelope = JSONObject()
                        .put("reqId", reqId)
                        .put("data", runCatching { JSONObject(resultJson) }.getOrDefault(JSONObject()))
                        .toString()
                    onDispatchWebEvent("omni-native-resp", envelope)
                }
                """{"ok":true}"""
            }

            "httpRequestAsync" -> {
                val reqId = payload.optString("reqId", "")
                val urlStr = payload.optString("url", "")
                val methodName = payload.optString("method", "GET")
                val headersObj = payload.optJSONObject("headers")
                val bodyStr = if (payload.has("body") && !payload.isNull("body")) payload.optString("body", "") else null
                val connectTimeoutMs = payload.optInt("connectTimeoutMs", 10000)
                val useLocalProxy = payload.optBoolean("useLocalProxy", false)
                ioExecutor.execute {
                    val resultJson = nativeHttpRequest(urlStr, methodName, headersObj, bodyStr, connectTimeoutMs, useLocalProxy)
                    val envelope = JSONObject()
                        .put("reqId", reqId)
                        .put("data", runCatching { JSONObject(resultJson) }.getOrDefault(JSONObject()))
                        .toString()
                    onDispatchWebEvent("omni-native-resp", envelope)
                }
                """{"ok":true}"""
            }

            "httpDownloadSpeedAsync" -> {
                val reqId = payload.optString("reqId", "")
                val urlStr = payload.optString("url", "https://speed.cloudflare.com/__down?bytes=1500000")
                val useLocalProxy = payload.optBoolean("useLocalProxy", true)
                val proxyPort = payload.optInt("proxyPort", 0)
                val timeoutMs = payload.optInt("timeoutMs", 10000)
                ioExecutor.execute {
                    val resultJson = nativeDownloadSpeed(urlStr, useLocalProxy, timeoutMs, proxyPort)
                    val envelope = JSONObject()
                        .put("reqId", reqId)
                        .put("data", runCatching { JSONObject(resultJson) }.getOrDefault(JSONObject()))
                        .toString()
                    onDispatchWebEvent("omni-native-resp", envelope)
                }
                """{"ok":true}"""
            }

            "startProbeCoreAsync" -> {
                val reqId = payload.optString("reqId", "")
                val config = payload.optString("config", "{}")
                val mixedPort = payload.optInt("mixedPort", 17890)
                val apiPort = payload.optInt("apiPort", 19090)
                ioExecutor.execute {
                    val ok = AndroidCoreEngine.startProbeCore(activity.applicationContext, config, mixedPort, apiPort)
                    val data = JSONObject()
                        .put("ok", ok)
                        .put("mixedPort", mixedPort)
                        .put("apiPort", apiPort)
                    val envelope = JSONObject()
                        .put("reqId", reqId)
                        .put("data", data)
                        .toString()
                    onDispatchWebEvent("omni-native-resp", envelope)
                }
                """{"ok":true}"""
            }

            "stopProbeCore" -> {
                AndroidCoreEngine.stopProbeCore()
                """{"ok":true}"""
            }

            "tcpPingAsync" -> {
                val reqId = payload.optString("reqId", "")
                val host = payload.optString("host", "")
                val port = payload.optInt("port", 443)
                val timeoutMs = payload.optInt("timeoutMs", 4000)
                ioExecutor.execute {
                    val ms = nativeTcpPing(host, port, timeoutMs)
                    val resultObj = JSONObject().put("ok", ms >= 0).put("latencyMs", ms)
                    val envelope = JSONObject()
                        .put("reqId", reqId)
                        .put("data", resultObj)
                        .toString()
                    onDispatchWebEvent("omni-native-resp", envelope)
                }
                """{"ok":true}"""
            }

            "getAppVersion" -> {
                val nativeVer = runCatching {
                    activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: "1.0.5"
                }.getOrDefault("1.0.5")
                val otaUiVer = readActiveOtaUiVersion(nativeVer)
                val effectiveVer = otaUiVer ?: nativeVer
                val abi = Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64-v8a"
                JSONObject()
                    .put("ok", true)
                    .put("version", effectiveVer)
                    .put("nativeVersion", nativeVer)
                    .put("uiVersion", otaUiVer ?: "")
                    .put("abi", abi)
                    .toString()
            }

            "toggleFloatingWindow" -> {
                val enabled = payload.optBoolean("enabled", true)
                FloatingSpeedService.setEnabledPref(activity.applicationContext, enabled)
                if (enabled) {
                    if (!Settings.canDrawOverlays(activity)) {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:${activity.packageName}"),
                        ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                        activity.runOnUiThread { runCatching { activity.startActivity(intent) } }
                        JSONObject()
                            .put("ok", false)
                            .put("needPermission", true)
                            .put("enabled", false)
                            .put("message", "已记录开启偏好，授权悬浮窗权限后返回 App 将自动常驻显示")
                            .toString()
                    } else {
                        activity.startService(Intent(activity, FloatingSpeedService::class.java))
                        JSONObject().put("ok", true).put("enabled", true).put("message", "已开启实时网速悬浮窗（后续自动常驻）").toString()
                    }
                } else {
                    activity.stopService(Intent(activity, FloatingSpeedService::class.java))
                    JSONObject().put("ok", true).put("enabled", false).put("message", "已关闭网速悬浮窗").toString()
                }
            }

            "getFloatingWindowState" -> {
                val active = FloatingSpeedService.syncWithPreference(activity.applicationContext)
                JSONObject()
                    .put("ok", true)
                    .put("enabled", active)
                    .put("prefEnabled", FloatingSpeedService.isEnabledPref(activity.applicationContext))
                    .put("hasPermission", Settings.canDrawOverlays(activity))
                    .toString()
            }

            "requestBatteryOptimization" -> {
                val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager
                val ignoring = pm?.isIgnoringBatteryOptimizations(activity.packageName) ?: false
                if (!ignoring) {
                    val intent = Intent(
                        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:${activity.packageName}"),
                    ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                    activity.runOnUiThread { runCatching { activity.startActivity(intent) } }
                }
                JSONObject()
                    .put("ok", true)
                    .put("ignoring", ignoring)
                    .put("message", if (ignoring) "已处于后台保活白名单" else "已打开系统电池优化白名单授权页")
                    .toString()
            }

            "getBatteryOptimizationState" -> {
                val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager
                val ignoring = pm?.isIgnoringBatteryOptimizations(activity.packageName) ?: false
                JSONObject().put("ok", true).put("ignoring", ignoring).toString()
            }

            "getNotificationPermissionState" -> {
                val enabled = NotificationManagerCompat.from(activity).areNotificationsEnabled()
                JSONObject().put("ok", true).put("enabled", enabled).toString()
            }

            "requestNotificationPermission" -> {
                activity.runOnUiThread { onRequestNotificationPermission() }
                val enabled = NotificationManagerCompat.from(activity).areNotificationsEnabled()
                JSONObject()
                    .put("ok", true)
                    .put("enabled", enabled)
                    .put("message", if (enabled) "系统通知栏常驻管理卡片已开启" else "已弹出系统通知权限授权，允许后下拉通知栏即可常驻显示网速与管理按钮")
                    .toString()
            }

            "listInstalledApps" -> {
                queryInstalledAppsResult().toString()
            }

            "listInstalledAppsAsync" -> {
                val reqId = payload.optString("reqId", "")
                ioExecutor.execute {
                    val data = queryInstalledAppsResult()
                    val envelope = JSONObject()
                        .put("reqId", reqId)
                        .put("data", data)
                        .toString()
                    onDispatchWebEvent("omni-native-resp", envelope)
                }
                """{"ok":true}"""
            }

            "requestAppListPermission" -> {
                val openSettings = payload.optBoolean("openSettings", false)
                activity.runOnUiThread {
                    runCatching { onRequestAppListPermission(openSettings) }
                }
                JSONObject().put("ok", true).put("triggered", true).toString()
            }

            "openAppSettings" -> {
                activity.runOnUiThread {
                    runCatching {
                        val intent = Intent(
                            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:${activity.packageName}"),
                        ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
                        activity.startActivity(intent)
                    }
                }
                """{"ok":true}"""
            }

            "setAutoStartPref" -> {
                val enabled = payload.optBoolean("enabled", false)
                OmniVpnService.setAutoStartEnabled(activity.applicationContext, enabled)
                """{"ok":true}"""
            }

            "getTrafficStats" -> {
                AndroidCoreEngine.getTrafficStats().toString()
            }

            "getCoreStatus" -> {
                JSONObject()
                    .put("ok", true)
                    .put("running", AndroidCoreEngine.isRunning)
                    .put("alive", AndroidCoreEngine.isCoreAlive())
                    .put("nodeName", AndroidCoreEngine.activeNodeName)
                    .put("lastError", AndroidCoreEngine.lastError ?: "")
                    .toString()
            }

            "getCoreLogs" -> {
                val arr = JSONArray()
                AndroidCoreEngine.getLogs().forEach { arr.put(it) }
                JSONObject().put("ok", true).put("logs", arr).toString()
            }

            "clearCoreLogs" -> {
                AndroidCoreEngine.clearLogs()
                """{"ok":true}"""
            }

            "httpProbe" -> {
                val urlStr = payload.optString("url", "")
                val timeoutMs = payload.optInt("timeoutMs", 6000)
                nativeHttpProbe(urlStr, timeoutMs)
            }

            "scanQrCode" -> {
                activity.runOnUiThread { onLaunchQrScan() }
                """{"ok":true}"""
            }

            "downloadAndInstallApk" -> {
                val urlStr = payload.optString("url", "")
                val fileName = payload.optString("fileName", "OmniVPN-update.apk")
                val authToken = payload.optString("authToken", "")
                val expectedSize = payload.optLong("expectedSize", 0L)
                val mirrorPrefix = payload.optString("mirrorPrefix", "")
                if (urlStr.isBlank()) {
                    return JSONObject().put("ok", false).put("error", "下载地址为空").toString()
                }
                updateCancelled.set(false)
                ioExecutor.execute {
                    downloadAndInstallApkAsync(urlStr, fileName, authToken, expectedSize, mirrorPrefix)
                }
                JSONObject().put("ok", true).put("message", "已开始在应用内下载安装包").toString()
            }

            "downloadAndApplyOtaUi" -> {
                val urlStr = payload.optString("url", "")
                val targetVersion = payload.optString("version", "")
                val expectedSha256 = payload.optString("sha256", "")
                val authToken = payload.optString("authToken", "")
                val expectedSize = payload.optLong("expectedSize", 0L)
                val mirrorPrefix = payload.optString("mirrorPrefix", "")
                if (urlStr.isBlank()) {
                    return JSONObject().put("ok", false).put("error", "热更新包地址为空").toString()
                }
                updateCancelled.set(false)
                ioExecutor.execute {
                    downloadAndApplyOtaUiAsync(urlStr, targetVersion, expectedSha256, authToken, expectedSize, mirrorPrefix)
                }
                JSONObject().put("ok", true).put("message", "已开始下载极速热更新包（免重装）").toString()
            }

            "cancelUpdateDownload" -> {
                updateCancelled.set(true)
                runCatching { activeUpdateConn?.disconnect() }
                activeUpdateConn = null
                """{"ok":true}"""
            }

            "readClipboard" -> {
                var text = ""
                val latch = java.util.concurrent.CountDownLatch(1)
                activity.runOnUiThread {
                    runCatching {
                        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        val clip = cm.primaryClip
                        if (clip != null && clip.itemCount > 0) {
                            text = clip.getItemAt(0).coerceToText(activity)?.toString() ?: ""
                        }
                    }
                    latch.countDown()
                }
                runCatching { latch.await(2, java.util.concurrent.TimeUnit.SECONDS) }
                JSONObject().put("ok", true).put("text", text).toString()
            }

            "writeClipboard" -> {
                val text = payload.optString("text", "")
                activity.runOnUiThread {
                    runCatching {
                        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                        cm.setPrimaryClip(ClipData.newPlainText("OmniVPN", text))
                    }
                }
                """{"ok":true}"""
            }

            "tcpPing" -> {
                val host = payload.optString("host", "")
                val port = payload.optInt("port", 443)
                val timeoutMs = payload.optInt("timeoutMs", 4000)
                val ms = nativeTcpPing(host, port, timeoutMs)
                JSONObject().put("ok", ms >= 0).put("latencyMs", ms).toString()
            }

            "consumePendingImport" -> {
                val content = pendingImportProvider() ?: ""
                JSONObject().put("ok", true).put("text", content).toString()
            }

            "openExternalUrl" -> {
                val url = payload.optString("url", "").trim()
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    activity.runOnUiThread {
                        runCatching {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            activity.startActivity(intent)
                        }
                    }
                    """{"ok":true}"""
                } else {
                    """{"ok":false,"error":"无效的外部链接"}"""
                }
            }

            else -> """{"ok":true}"""
        }
    }

    private fun queryInstalledAppsResult(): JSONObject {
        val pm = activity.packageManager
        val selfPkg = activity.packageName
        val launcherPkgs = HashSet<String>()
        val launcherLabels = HashMap<String, String>()
        val appMap = LinkedHashMap<String, ApplicationInfo>()

        // 1. 通过桌面 LAUNCHER Intent 收集所有用户可见应用（即使 ROM 限制全量列表也能读出）
        val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolveList = runCatching { pm.queryIntentActivities(launcherIntent, 0) }.getOrDefault(emptyList())
        for (ri in resolveList) {
            val ai = ri.activityInfo?.applicationInfo ?: continue
            val pkg = ai.packageName ?: continue
            if (pkg == selfPkg) continue
            launcherPkgs.add(pkg)
            val actLabel = runCatching { ri.loadLabel(pm)?.toString()?.trim() }.getOrNull()
            if (!actLabel.isNullOrEmpty() && actLabel != pkg) {
                launcherLabels[pkg] = actLabel
            }
            appMap.putIfAbsent(pkg, ai)
        }

        // 2. 合并 getInstalledApplications（优先 MATCH_UNINSTALLED_PACKAGES 回退 0）
        val installedApps = runCatching {
            pm.getInstalledApplications(PackageManager.MATCH_UNINSTALLED_PACKAGES)
        }.getOrElse {
            runCatching { pm.getInstalledApplications(0) }.getOrDefault(emptyList())
        }
        for (ai in installedApps) {
            val pkg = ai.packageName ?: continue
            if (pkg == selfPkg) continue
            appMap.putIfAbsent(pkg, ai)
        }

        // 3. 合并 getInstalledPackages 兜底
        val installedPkgs = runCatching { pm.getInstalledPackages(0) }.getOrDefault(emptyList())
        for (pi in installedPkgs) {
            val ai = pi.applicationInfo ?: continue
            val pkg = ai.packageName ?: continue
            if (pkg == selfPkg) continue
            appMap.putIfAbsent(pkg, ai)
        }

        data class AppItem(
            val packageName: String,
            val label: String,
            val isSystem: Boolean,
            val hasLauncher: Boolean,
        )

        val collator = Collator.getInstance(Locale.CHINA)
        val items = appMap.values.map { info ->
            val pkg = info.packageName
            val rawLabel = runCatching { pm.getApplicationLabel(info)?.toString()?.trim() }.getOrNull()
            val label = when {
                !rawLabel.isNullOrEmpty() && rawLabel != pkg -> rawLabel
                !launcherLabels[pkg].isNullOrEmpty() -> launcherLabels[pkg]!!
                !rawLabel.isNullOrEmpty() -> rawLabel
                else -> pkg
            }
            val isSys = (info.flags and ApplicationInfo.FLAG_SYSTEM) != 0 &&
                (info.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
            val hasLauncher = launcherPkgs.contains(pkg)
            AppItem(pkg, label, isSys, hasLauncher)
        }.sortedWith { a, b ->
            when {
                a.isSystem != b.isSystem -> if (a.isSystem) 1 else -1
                a.hasLauncher != b.hasLauncher -> if (a.hasLauncher) -1 else 1
                else -> collator.compare(a.label, b.label)
            }
        }

        val arr = JSONArray()
        var userAppCount = 0
        for (item in items) {
            if (!item.isSystem) userAppCount++
            arr.put(
                JSONObject()
                    .put("packageName", item.packageName)
                    .put("label", item.label)
                    .put("isSystem", item.isSystem)
                    .put("hasLauncher", item.hasLauncher),
            )
        }

        val oemPerm = "com.android.permission.GET_INSTALLED_APPS"
        val oemPermDefined = runCatching {
            pm.getPermissionInfo(oemPerm, 0)
            true
        }.getOrDefault(false)
        val oemPermGranted = !oemPermDefined ||
            ContextCompat.checkSelfPermission(activity, oemPerm) == PackageManager.PERMISSION_GRANTED
        val permissionRestricted = (oemPermDefined && !oemPermGranted) || userAppCount <= 1

        return JSONObject()
            .put("ok", true)
            .put("apps", arr)
            .put("userAppCount", userAppCount)
            .put("totalCount", items.size)
            .put("oemPermDefined", oemPermDefined)
            .put("oemPermGranted", oemPermGranted)
            .put("permissionRestricted", permissionRestricted)
    }

    private fun openPossiblyProxiedConnection(urlStr: String, useLocalProxy: Boolean, proxyPortOverride: Int = 0): HttpURLConnection {
        val url = URL(urlStr)
        val isLocal = url.host == "127.0.0.1" || url.host == "localhost"
        if (!isLocal && proxyPortOverride > 0) {
            val proxy = Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", proxyPortOverride))
            return url.openConnection(proxy) as HttpURLConnection
        }
        return if (useLocalProxy && !isLocal && AndroidCoreEngine.isRunning) {
            val proxy = Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", AndroidCoreEngine.activeMixedPort))
            url.openConnection(proxy) as HttpURLConnection
        } else {
            url.openConnection() as HttpURLConnection
        }
    }

    /** 通用无 CORS 原生 HTTP 请求（支持 GET/POST/PUT，供 Android WebDAV / GitHub Gist / OmniSync 同步使用） */
    private fun nativeHttpRequest(
        urlStr: String,
        methodName: String,
        headersObj: JSONObject?,
        bodyStr: String?,
        connectTimeoutMs: Int = 10000,
        useLocalProxy: Boolean = false,
    ): String {
        val out = JSONObject()
        if (urlStr.isBlank()) return out.put("ok", false).put("status", 0).put("error", "URL为空").toString()
        var conn: HttpURLConnection? = null
        return try {
            conn = openPossiblyProxiedConnection(urlStr, useLocalProxy)
            conn.instanceFollowRedirects = true
            conn.connectTimeout = connectTimeoutMs.coerceIn(2000, 15000)
            conn.readTimeout = (connectTimeoutMs + 5000).coerceIn(4000, 20000)
            val upper = methodName.uppercase()
            if (upper == "PATCH") {
                conn.requestMethod = "POST"
                conn.setRequestProperty("X-HTTP-Method-Override", "PATCH")
            } else {
                conn.requestMethod = upper
            }
            conn.setRequestProperty("User-Agent", "OmniVPN-Sync/1.0.19")
            if (headersObj != null) {
                val keys = headersObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    conn.setRequestProperty(k, headersObj.optString(k, ""))
                }
            }
            if (bodyStr != null && (upper == "POST" || upper == "PUT" || upper == "PATCH")) {
                conn.doOutput = true
                conn.outputStream.use { it.write(bodyStr.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.let { BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { r -> r.readText() } } ?: ""
            out.put("ok", code in 200..299).put("status", code).put("text", text).toString()
        } catch (e: Exception) {
            out.put("ok", false).put("status", 0).put("text", "").put("error", e.message ?: e.toString()).toString()
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private fun nativeHttpGet(
        urlStr: String,
        userAgent: String,
        authToken: String = "",
        connectTimeoutMs: Int = 6000,
        useLocalProxy: Boolean = false,
        proxyPortOverride: Int = 0,
    ): String {
        val out = JSONObject()
        if (urlStr.isBlank()) {
            return out.put("ok", false).put("error", "URL 为空").toString()
        }
        return try {
            var currentUrl = urlStr
            var redirects = 0
            var conn: HttpURLConnection
            while (true) {
                conn = openPossiblyProxiedConnection(currentUrl, useLocalProxy, proxyPortOverride)
                conn.instanceFollowRedirects = false
                conn.connectTimeout = connectTimeoutMs.coerceIn(1500, 15000)
                conn.readTimeout = (connectTimeoutMs + 4000).coerceIn(3000, 18000)
                conn.requestMethod = "GET"
                conn.setRequestProperty("User-Agent", userAgent)
                conn.setRequestProperty("Accept", "*/*")
                if (authToken.isNotBlank() && redirects == 0) {
                    conn.setRequestProperty("Authorization", "Bearer $authToken")
                }
                val code = conn.responseCode
                if (code in 301..308 && redirects < 5) {
                    val loc = conn.getHeaderField("Location")
                    conn.disconnect()
                    if (!loc.isNullOrBlank()) {
                        currentUrl = URL(URL(currentUrl), loc).toString()
                        redirects++
                        continue
                    }
                }
                break
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.use { ins ->
                val maxBytes = 131072
                val baos = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8192)
                var total = 0
                while (total < maxBytes) {
                    val r = ins.read(buf, 0, minOf(buf.size, maxBytes - total))
                    if (r <= 0) break
                    baos.write(buf, 0, r)
                    total += r
                }
                baos.toString("UTF-8")
            } ?: ""
            val userInfo = conn.getHeaderField("Subscription-Userinfo") ?: conn.getHeaderField("subscription-userinfo") ?: ""
            val disp = conn.getHeaderField("Content-Disposition") ?: ""
            val originatingUrl = conn.getHeaderField("X-Originating-URL") ?: conn.getHeaderField("x-originating-url") ?: ""
            conn.disconnect()
            out.put("ok", code in 200..299)
                .put("status", code)
                .put("body", body)
                .put("finalUrl", currentUrl)
                .put("originatingUrl", originatingUrl)
                .put("userInfo", userInfo)
                .put("contentDisposition", disp)
                .toString()
        } catch (e: Exception) {
            out.put("ok", false).put("status", 0).put("error", e.message ?: e.toString()).toString()
        }
    }

    /** 经本机代理隧道执行真实下行带宽测速（避免 Android WebView fetch 绕过 VPN） */
    private fun nativeDownloadSpeed(urlStr: String, useLocalProxy: Boolean, timeoutMs: Int = 10000, proxyPortOverride: Int = 0): String {
        val out = JSONObject()
        var conn: HttpURLConnection? = null
        val t0 = System.currentTimeMillis()
        return try {
            val viaProxy = proxyPortOverride > 0 || (useLocalProxy && AndroidCoreEngine.isRunning)
            conn = openPossiblyProxiedConnection(urlStr, viaProxy, proxyPortOverride)
            conn.instanceFollowRedirects = true
            conn.connectTimeout = timeoutMs.coerceIn(3000, 12000)
            conn.readTimeout = timeoutMs.coerceIn(4000, 15000)
            conn.requestMethod = "GET"
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36")
            val code = conn.responseCode
            if (code !in 200..399) {
                return out.put("ok", false).put("mbps", -1).put("status", code).put("viaProxy", viaProxy).toString()
            }
            var totalBytes = 0L
            conn.inputStream.use { ins ->
                val buf = ByteArray(16384)
                while (true) {
                    val r = ins.read(buf)
                    if (r <= 0) break
                    totalBytes += r
                }
            }
            val elapsedMs = (System.currentTimeMillis() - t0).coerceAtLeast(1L)
            val mbps = Math.round(((totalBytes * 8.0) / (elapsedMs / 1000.0) / 1_000_000.0) * 10.0) / 10.0
            out.put("ok", totalBytes > 0)
                .put("mbps", mbps)
                .put("bytes", totalBytes)
                .put("durationMs", elapsedMs)
                .put("viaProxy", viaProxy)
                .toString()
        } catch (e: Exception) {
            out.put("ok", false).put("mbps", -1).put("error", e.message ?: e.toString()).toString()
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    private data class DownloadCandidate(
        val url: String,
        val useProxy: Boolean,
        val label: String,
    )

    private fun downloadAndInstallApkAsync(
        urlStr: String,
        fileName: String,
        authToken: String,
        expectedSize: Long,
        mirrorPrefix: String,
    ) {
        val updateDir = File(activity.cacheDir, "updates").apply { mkdirs() }
        val safeName = fileName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val targetFile = File(updateDir, if (safeName.endsWith(".apk")) safeName else "$safeName.apk")
        val tmpFile = File(updateDir, "${targetFile.name}.tmp")

        val ghIdx = urlStr.indexOf("https://github.com/")
        val rawGithubUrl = if (ghIdx >= 0) urlStr.substring(ghIdx) else ""
        val candidates = ArrayList<DownloadCandidate>()
        val seen = HashSet<String>()
        fun addCandidate(url: String, useProxy: Boolean, label: String) {
            if (url.isBlank()) return
            val key = "$useProxy|$url"
            if (seen.add(key)) candidates.add(DownloadCandidate(url, useProxy, label))
        }

        // 1. 若当前 VPN 隧道正在运行，优先经本机代理端口下载（因 App 自身被排除在 VPN TUN 外防回环）
        if (AndroidCoreEngine.isRunning) {
            addCandidate(if (rawGithubUrl.isNotEmpty()) rawGithubUrl else urlStr, true, "本机代理隧道")
        }
        // 2. 若用户填写了自定义加速镜像，优先直连镜像
        if (mirrorPrefix.isNotBlank()) {
            addCandidate(urlStr, false, "自定义镜像")
        }
        // 3. 按用户配置的 URL 顺序尝试拉取（不内置第三方公共加速镜像）
        if (rawGithubUrl.isNotEmpty()) {
            addCandidate("https://ghfast.top/$rawGithubUrl", false, "加速镜像 ghfast.top")
            addCandidate("https://gh-proxy.com/$rawGithubUrl", false, "加速镜像 gh-proxy.com")
        }
        // 4. GitHub 直连兜底
        addCandidate(if (rawGithubUrl.isNotEmpty()) rawGithubUrl else urlStr, false, "GitHub 直连")

        var succeeded = false
        var lastErr = "网络连接失败"

        try {
            for ((idx, cand) in candidates.withIndex()) {
                if (updateCancelled.get()) break
                var conn: HttpURLConnection? = null
                try {
                    onDispatchWebEvent(
                        "omni-update-progress",
                        JSONObject()
                            .put("percent", 0)
                            .put("downloadedBytes", 0L)
                            .put("totalBytes", expectedSize)
                            .put("speedBytesPerSec", 0L)
                            .put("stage", "正在通过${cand.label}连接...")
                            .put("route", cand.label)
                            .toString(),
                    )
                    AndroidCoreEngine.appendLog("[更新] 尝试线路(${idx + 1}/${candidates.size}): ${cand.label}")

                    var currentUrl = cand.url
                    var redirects = 0
                    while (true) {
                        if (updateCancelled.get()) throw InterruptedIOException("用户已取消下载")
                        val c = openPossiblyProxiedConnection(currentUrl, cand.useProxy)
                        conn = c
                        activeUpdateConn = c
                        c.instanceFollowRedirects = false
                        c.connectTimeout = 12000
                        c.readTimeout = 20000
                        c.requestMethod = "GET"
                        c.setRequestProperty("User-Agent", "OmniVPN-Updater/1.0.5")
                        c.setRequestProperty("Accept", "*/*")
                        if (authToken.isNotBlank() && redirects == 0) {
                            c.setRequestProperty("Authorization", "Bearer $authToken")
                        }
                        val code = c.responseCode
                        if (code in 301..308 && redirects < 8) {
                            val loc = c.getHeaderField("Location")
                            c.disconnect()
                            if (!loc.isNullOrBlank()) {
                                currentUrl = URL(URL(currentUrl), loc).toString()
                                redirects++
                                continue
                            }
                        }
                        break
                    }

                    val activeConn = conn ?: throw IllegalStateException("连接未建立")
                    val code = activeConn.responseCode
                    if (code !in 200..299) {
                        throw IllegalStateException("HTTP $code")
                    }
                    val contentType = (activeConn.contentType ?: "").lowercase()
                    if (contentType.contains("text/html")) {
                        throw IllegalStateException("返回了网页而非 APK 安装包")
                    }

                    val contentLen = activeConn.contentLengthLong
                    val effectiveTotal = if (contentLen > 0L) contentLen else expectedSize
                    runCatching { if (tmpFile.exists()) tmpFile.delete() }

                    var downloaded = 0L
                    var lastPct = -1
                    var lastEmitMs = 0L
                    var lastSpeedBytes = 0L
                    var lastSpeedMs = System.currentTimeMillis()
                    var currentSpeedBps = 0L
                    var stallWindowStartMs = System.currentTimeMillis()
                    var stallWindowBytes = 0L

                    activeConn.inputStream.use { input ->
                        FileOutputStream(tmpFile).use { output ->
                            val buf = ByteArray(32 * 1024)
                            while (true) {
                                if (updateCancelled.get()) throw InterruptedIOException("用户已取消下载")
                                val read = input.read(buf)
                                if (read <= 0) break
                                output.write(buf, 0, read)
                                downloaded += read
                                stallWindowBytes += read

                                val now = System.currentTimeMillis()
                                if (now - stallWindowStartMs >= 8000L) {
                                    if (stallWindowBytes < 120_000L) {
                                        throw IllegalStateException("当前线路过慢（<15 KB/s），自动切换下一线路")
                                    }
                                    stallWindowStartMs = now
                                    stallWindowBytes = 0L
                                }
                                val pct = if (effectiveTotal > 0L) {
                                    ((downloaded * 100L) / effectiveTotal).toInt().coerceIn(0, 99)
                                } else {
                                    0
                                }
                                if (pct != lastPct || (now - lastEmitMs) >= 300L) {
                                    val dt = (now - lastSpeedMs).coerceAtLeast(1L)
                                    if (dt >= 250L) {
                                        currentSpeedBps = ((downloaded - lastSpeedBytes) * 1000L) / dt
                                        lastSpeedBytes = downloaded
                                        lastSpeedMs = now
                                    }
                                    lastPct = pct
                                    lastEmitMs = now
                                    onDispatchWebEvent(
                                        "omni-update-progress",
                                        JSONObject()
                                            .put("percent", pct)
                                            .put("downloadedBytes", downloaded)
                                            .put("totalBytes", effectiveTotal)
                                            .put("speedBytesPerSec", currentSpeedBps)
                                            .put("stage", "正在通过${cand.label}下载")
                                            .put("route", cand.label)
                                            .toString(),
                                    )
                                }
                            }
                        }
                    }

                    if (downloaded < 100_000L) {
                        throw IllegalStateException("安装包体积异常（仅 $downloaded 字节）")
                    }
                    if (contentLen > 0L && downloaded < (contentLen * 95L) / 100L) {
                        throw IllegalStateException("下载中断不完整（$downloaded / $contentLen 字节）")
                    }

                    if (targetFile.exists()) targetFile.delete()
                    if (!tmpFile.renameTo(targetFile)) {
                        tmpFile.copyTo(targetFile, overwrite = true)
                        tmpFile.delete()
                    }
                    succeeded = true
                    AndroidCoreEngine.appendLog("[更新] 安装包下载完成(${cand.label}): ${targetFile.length()} 字节")
                    break
                } catch (e: Exception) {
                    runCatching { tmpFile.delete() }
                    lastErr = "${cand.label}: ${e.message ?: e.javaClass.simpleName}"
                    AndroidCoreEngine.appendLog("[更新] $lastErr")
                    if (updateCancelled.get()) break
                    if (idx + 1 < candidates.size) {
                        onDispatchWebEvent(
                            "omni-update-progress",
                            JSONObject()
                                .put("percent", 0)
                                .put("downloadedBytes", 0L)
                                .put("totalBytes", expectedSize)
                                .put("speedBytesPerSec", 0L)
                                .put("stage", "${cand.label}失败，正在自动切换下一线路...")
                                .put("route", cand.label)
                                .toString(),
                        )
                    }
                } finally {
                    runCatching { conn?.disconnect() }
                    activeUpdateConn = null
                }
            }

            if (updateCancelled.get()) {
                runCatching { tmpFile.delete() }
                onDispatchWebEvent(
                    "omni-update-error",
                    JSONObject().put("message", "已取消下载").put("cancelled", true).toString(),
                )
                return
            }

            if (!succeeded) {
                onDispatchWebEvent(
                    "omni-update-error",
                    JSONObject()
                        .put("message", "所有线路均下载失败（$lastErr）。建议先连接 VPN 或在下方填写镜像前缀后重试")
                        .toString(),
                )
                return
            }

            val finalSize = targetFile.length()
            onDispatchWebEvent(
                "omni-update-progress",
                JSONObject()
                    .put("percent", 100)
                    .put("downloadedBytes", finalSize)
                    .put("totalBytes", finalSize)
                    .put("speedBytesPerSec", 0L)
                    .put("stage", "下载完成，正在调起系统安装器...")
                    .toString(),
            )
            installApkFile(targetFile)
        } catch (e: Exception) {
            onDispatchWebEvent(
                "omni-update-error",
                JSONObject().put("message", e.message ?: e.toString()).toString(),
            )
        } finally {
            activeUpdateConn = null
        }
    }

    private fun installApkFile(targetFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            pendingInstallApk = targetFile
            val finalSize = targetFile.length()
            onDispatchWebEvent(
                "omni-update-progress",
                JSONObject()
                    .put("percent", 100)
                    .put("downloadedBytes", finalSize)
                    .put("totalBytes", finalSize)
                    .put("stage", "请授权「安装未知应用」，返回后自动继续安装")
                    .toString(),
            )
            val permIntent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.runOnUiThread {
                runCatching { activity.startActivity(permIntent) }
            }
            return
        }
        launchApkInstaller(targetFile)
    }

    private fun launchApkInstaller(targetFile: File) {
        val apkUri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", targetFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.runOnUiThread {
            runCatching { activity.startActivity(installIntent) }
        }
    }

    /** 用户授权「安装未知应用」后返回 App 时自动续接拉起系统安装器 */
    fun tryResumePendingInstall() {
        val apk = pendingInstallApk ?: return
        if (!apk.exists()) {
            pendingInstallApk = null
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || activity.packageManager.canRequestPackageInstalls()) {
            pendingInstallApk = null
            launchApkInstaller(apk)
        }
    }

    private fun readActiveOtaUiVersion(nativeVer: String): String? {
        val otaRoot = File(activity.filesDir, "ota-ui")
        val metaFile = File(otaRoot, "meta.json")
        val indexFile = File(otaRoot, "current/index.html")
        if (!metaFile.exists() || !indexFile.exists()) return null
        return runCatching {
            val uiVer = JSONObject(metaFile.readText(Charsets.UTF_8)).optString("uiVersion", "").trim()
            if (uiVer.isNotEmpty() && compareSemver(uiVer, nativeVer) > 0) uiVer else null
        }.getOrNull()
    }

    private fun compareSemver(a: String, b: String): Int {
        val pa = a.trim().removePrefix("v").removePrefix("V").split('.', '-').map { it.toIntOrNull() ?: 0 }
        val pb = b.trim().removePrefix("v").removePrefix("V").split('.', '-').map { it.toIntOrNull() ?: 0 }
        val len = maxOf(pa.size, pb.size, 3)
        for (i in 0 until len) {
            val va = pa.getOrElse(i) { 0 }
            val vb = pb.getOrElse(i) { 0 }
            if (va > vb) return 1
            if (va < vb) return -1
        }
        return 0
    }

    /** ~250KB OTA UI 极速热更新：多线路下载 -> SHA-256 校验 -> 防 Zip-Slip 解压 -> 原子切换 -> 无感热刷新（不断 VPN） */
    private fun downloadAndApplyOtaUiAsync(
        urlStr: String,
        targetVersion: String,
        expectedSha256: String,
        authToken: String,
        expectedSize: Long,
        mirrorPrefix: String,
    ) {
        val updateDir = File(activity.cacheDir, "updates").apply { mkdirs() }
        val targetZip = File(updateDir, "omnivpn-web-ui.zip")
        val tmpZip = File(updateDir, "omnivpn-web-ui.zip.tmp")

        val ghIdx = urlStr.indexOf("https://github.com/")
        val rawGithubUrl = if (ghIdx >= 0) urlStr.substring(ghIdx) else ""
        val candidates = ArrayList<DownloadCandidate>()
        val seen = HashSet<String>()
        fun addCandidate(url: String, useProxy: Boolean, label: String) {
            if (url.isBlank()) return
            val key = "$useProxy|$url"
            if (seen.add(key)) candidates.add(DownloadCandidate(url, useProxy, label))
        }

        val cleanPrefix = mirrorPrefix.trim().trimEnd('/')
        if (cleanPrefix.isNotEmpty() && rawGithubUrl.isNotEmpty()) {
            addCandidate("$cleanPrefix/$rawGithubUrl", false, "自定义镜像直连")
        }
        if (AndroidCoreEngine.isRunning) {
            addCandidate(if (rawGithubUrl.isNotEmpty()) rawGithubUrl else urlStr, true, "代理通道")
        }
        if (rawGithubUrl.isNotEmpty()) {
            addCandidate("https://ghfast.top/$rawGithubUrl", false, "加速镜像 ghfast.top")
            addCandidate("https://gh-proxy.com/$rawGithubUrl", false, "加速镜像 gh-proxy.com")
            addCandidate(rawGithubUrl, false, "GitHub 直连")
        } else {
            addCandidate(urlStr, false, "直连通道")
        }

        var succeeded = false
        var lastErr = "网络连接失败"

        try {
            for ((idx, cand) in candidates.withIndex()) {
                if (updateCancelled.get()) break
                var conn: HttpURLConnection? = null
                try {
                    onDispatchWebEvent(
                        "omni-update-progress",
                        JSONObject()
                            .put("percent", 0)
                            .put("downloadedBytes", 0L)
                            .put("totalBytes", expectedSize)
                            .put("speedBytesPerSec", 0L)
                            .put("stage", "正在通过${cand.label}获取热更新包...")
                            .put("route", cand.label)
                            .toString(),
                    )
                    var currentUrl = cand.url
                    var redirects = 0
                    while (redirects < 6) {
                        val c = openPossiblyProxiedConnection(currentUrl, cand.useProxy)
                        c.instanceFollowRedirects = false
                        c.connectTimeout = 10000
                        c.readTimeout = 15000
                        c.requestMethod = "GET"
                        c.setRequestProperty("User-Agent", "OmniVPN-Updater/1.0.25")
                        if (authToken.isNotBlank() && currentUrl.startsWith("https://github.com/")) {
                            c.setRequestProperty("Authorization", "Bearer $authToken")
                        }
                        activeUpdateConn = c
                        val code = c.responseCode
                        if (code in 300..399) {
                            val loc = c.getHeaderField("Location") ?: break
                            c.disconnect()
                            currentUrl = URL(URL(currentUrl), loc).toString()
                            redirects++
                            continue
                        }
                        conn = c
                        break
                    }

                    val activeConn = conn ?: throw IllegalStateException("连接未建立")
                    val code = activeConn.responseCode
                    if (code !in 200..299) throw IllegalStateException("HTTP $code")
                    val contentType = (activeConn.contentType ?: "").lowercase()
                    if (contentType.contains("text/html")) throw IllegalStateException("返回了网页而非 ZIP 包")

                    val contentLen = activeConn.contentLengthLong
                    val effectiveTotal = if (contentLen > 0L) contentLen else expectedSize
                    runCatching { if (tmpZip.exists()) tmpZip.delete() }

                    var downloaded = 0L
                    activeConn.inputStream.use { input ->
                        FileOutputStream(tmpZip).use { output ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                if (updateCancelled.get()) throw InterruptedIOException("用户已取消下载")
                                val read = input.read(buf)
                                if (read <= 0) break
                                output.write(buf, 0, read)
                                downloaded += read
                                val pct = if (effectiveTotal > 0L) ((downloaded * 90L) / effectiveTotal).toInt().coerceIn(5, 90) else 50
                                onDispatchWebEvent(
                                    "omni-update-progress",
                                    JSONObject()
                                        .put("percent", pct)
                                        .put("downloadedBytes", downloaded)
                                        .put("totalBytes", effectiveTotal)
                                        .put("speedBytesPerSec", 0L)
                                        .put("stage", "正在通过${cand.label}下载热更新包")
                                        .put("route", cand.label)
                                        .toString(),
                                )
                            }
                        }
                    }

                    if (downloaded < 10_000L) throw IllegalStateException("热更新包体积异常（仅 $downloaded 字节）")
                    if (targetZip.exists()) targetZip.delete()
                    if (!tmpZip.renameTo(targetZip)) {
                        tmpZip.copyTo(targetZip, overwrite = true)
                        tmpZip.delete()
                    }
                    succeeded = true
                    break
                } catch (e: Exception) {
                    runCatching { tmpZip.delete() }
                    lastErr = "${cand.label}: ${e.message ?: e.javaClass.simpleName}"
                    if (updateCancelled.get()) break
                    if (idx + 1 < candidates.size) {
                        onDispatchWebEvent(
                            "omni-update-progress",
                            JSONObject()
                                .put("percent", 0)
                                .put("downloadedBytes", 0L)
                                .put("totalBytes", expectedSize)
                                .put("speedBytesPerSec", 0L)
                                .put("stage", "${cand.label}失败，正在切换线路...")
                                .toString(),
                        )
                    }
                } finally {
                    runCatching { conn?.disconnect() }
                    activeUpdateConn = null
                }
            }

            if (updateCancelled.get()) {
                onDispatchWebEvent("omni-update-error", JSONObject().put("message", "已取消下载").put("cancelled", true).toString())
                return
            }
            if (!succeeded) {
                onDispatchWebEvent("omni-update-error", JSONObject().put("message", "热更新包下载失败（$lastErr）").toString())
                return
            }

            // SHA-256 校验
            val md = MessageDigest.getInstance("SHA-256")
            targetZip.inputStream().use { ins ->
                val b = ByteArray(16 * 1024)
                while (true) {
                    val n = ins.read(b)
                    if (n <= 0) break
                    md.update(b, 0, n)
                }
            }
            val actualSha = md.digest().joinToString("") { "%02x".format(it) }
            if (expectedSha256.isNotBlank() && !actualSha.equals(expectedSha256.trim(), ignoreCase = true)) {
                throw IllegalStateException("热更新包 SHA-256 校验不匹配，已中止应用")
            }

            // 安全解压（防 Zip-Slip）
            val otaRoot = File(activity.filesDir, "ota-ui").apply { mkdirs() }
            val stagingDir = File(otaRoot, "staging").apply {
                if (exists()) deleteRecursively()
                mkdirs()
            }
            val canonicalRoot = stagingDir.canonicalPath + File.separator
            ZipInputStream(targetZip.inputStream()).use { zis ->
                while (true) {
                    val entry = zis.nextEntry ?: break
                    val name = entry.name.replace('\\', '/').trimStart('/')
                    if (name.isEmpty() || entry.isDirectory) {
                        zis.closeEntry()
                        continue
                    }
                    val outFile = File(stagingDir, name)
                    if (!outFile.canonicalPath.startsWith(canonicalRoot)) {
                        throw SecurityException("热更新包包含非法路径：$name")
                    }
                    outFile.parentFile?.mkdirs()
                    FileOutputStream(outFile).use { fos ->
                        zis.copyTo(fos)
                    }
                    zis.closeEntry()
                }
            }

            if (!File(stagingDir, "index.html").exists()) {
                stagingDir.deleteRecursively()
                throw IllegalStateException("热更新包缺少 index.html")
            }

            val currentDir = File(otaRoot, "current")
            val backupDir = File(otaRoot, "backup").apply { if (exists()) deleteRecursively() }
            if (currentDir.exists()) currentDir.renameTo(backupDir)
            if (!stagingDir.renameTo(currentDir)) {
                stagingDir.copyRecursively(currentDir, overwrite = true)
                stagingDir.deleteRecursively()
            }
            backupDir.deleteRecursively()

            val nativeVer = runCatching {
                activity.packageManager.getPackageInfo(activity.packageName, 0).versionName ?: "1.0.25"
            }.getOrDefault("1.0.25")
            val meta = JSONObject()
                .put("uiVersion", targetVersion.ifBlank { nativeVer })
                .put("nativeVersion", nativeVer)
                .put("sha256", actualSha)
                .put("installedAt", System.currentTimeMillis())
            File(otaRoot, "meta.json").writeText(meta.toString(), Charsets.UTF_8)

            val finalSize = targetZip.length()
            onDispatchWebEvent(
                "omni-update-progress",
                JSONObject()
                    .put("percent", 100)
                    .put("downloadedBytes", finalSize)
                    .put("totalBytes", finalSize)
                    .put("speedBytesPerSec", 0L)
                    .put("stage", "热更新 v$targetVersion 已生效，正在刷新界面...")
                    .toString(),
            )
            AndroidCoreEngine.appendLog("[更新] 已应用 OTA UI 热更新 v$targetVersion (${finalSize / 1024} KB)")
            val indexFile = File(currentDir, "index.html")
            onReloadWebUrl("file://${indexFile.absolutePath}")
        } catch (e: Exception) {
            onDispatchWebEvent(
                "omni-update-error",
                JSONObject().put("message", e.message ?: e.toString()).toString(),
            )
        } finally {
            activeUpdateConn = null
        }
    }

    private fun nativeTcpPing(host: String, port: Int, timeoutMs: Int): Int {
        if (host.isBlank() || port <= 0) return -1
        return try {
            val start = System.currentTimeMillis()
            Socket().use { socket ->
                socket.connect(InetSocketAddress(host, port), timeoutMs)
            }
            maxOf(1, (System.currentTimeMillis() - start).toInt())
        } catch (_: Exception) {
            -1
        }
    }

    /** 原生 HTTP/HTTPS 端到端真测速（VPN 运行时显式经 127.0.0.1:<mixedPort> 代理，避免被自身防回环规则绕过） */
    private fun nativeHttpProbe(urlStr: String, timeoutMs: Int): String {
        val out = JSONObject()
        if (urlStr.isBlank()) return out.put("ok", false).put("status", 0).put("latencyMs", -1).put("error", "URL为空").toString()
        val start = System.currentTimeMillis()
        var conn: HttpURLConnection? = null
        return try {
            conn = openPossiblyProxiedConnection(urlStr, useLocalProxy = true)
            conn.instanceFollowRedirects = false
            conn.connectTimeout = timeoutMs
            conn.readTimeout = timeoutMs
            conn.requestMethod = "GET"
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) OmniVPN/1.0.5")
            val code = conn.responseCode
            val ms = maxOf(1, (System.currentTimeMillis() - start).toInt())
            out.put("ok", code in 200..399)
                .put("status", code)
                .put("latencyMs", ms)
                .toString()
        } catch (e: Exception) {
            out.put("ok", false)
                .put("status", 0)
                .put("latencyMs", -1)
                .put("error", e.message ?: e.javaClass.simpleName)
                .toString()
        } finally {
            runCatching { conn?.disconnect() }
        }
    }
}
