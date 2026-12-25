package com.omnivpn.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.omnivpn.app.bridge.OmniJsBridge
import com.omnivpn.app.core.AndroidCoreEngine
import com.omnivpn.app.vpn.FloatingSpeedService
import com.omnivpn.app.vpn.OmniVpnService
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    companion object {
        const val EXTRA_AUTO_CONNECT_LAST = "auto_connect_last"
        private const val PERM_GET_INSTALLED_APPS = "com.android.permission.GET_INSTALLED_APPS"
    }

    private lateinit var webView: WebView
    private lateinit var jsBridge: OmniJsBridge
    private var pendingVpnStart: (() -> Unit)? = null
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    @Volatile
    private var pendingImportText: String? = null

    private val vpnPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode == RESULT_OK) {
            pendingVpnStart?.invoke()
        }
        pendingVpnStart = null
    }

    private val filePickerLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri: Uri? ->
        val cb = fileChooserCallback
        fileChooserCallback = null
        if (cb != null) {
            cb.onReceiveValue(if (uri != null) arrayOf(uri) else null)
        }
    }

    private val qrScanLauncher = registerForActivityResult(ScanContract()) { result ->
        val content = result?.contents?.trim()
        if (!content.isNullOrEmpty()) {
            dispatchImportToWeb(content)
        }
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { /* 授权后下次连接或刷新通知栏即可显示常驻管理卡片 */ }

    private val appListPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (::webView.isInitialized) {
            val detail = JSONObject().put("granted", granted).toString()
            webView.post {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('omni-applist-permission', { detail: $detail }));",
                    null,
                )
            }
        }
    }

    private fun openAppDetailsSettings() {
        runCatching {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:$packageName"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        }
    }

    private fun requestAppListPermission(openSettingsFallback: Boolean): Boolean {
        val permDefined = runCatching {
            packageManager.getPermissionInfo(PERM_GET_INSTALLED_APPS, 0)
            true
        }.getOrDefault(false)

        if (permDefined) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                PERM_GET_INSTALLED_APPS,
            ) == PackageManager.PERMISSION_GRANTED
            if (granted) {
                if (openSettingsFallback) openAppDetailsSettings()
                return true
            }
            val canRequest = runCatching {
                appListPermissionLauncher.launch(PERM_GET_INSTALLED_APPS)
                true
            }.getOrDefault(false)
            if (canRequest) return true
        }
        if (openSettingsFallback || !permDefined) {
            openAppDetailsSettings()
        }
        return false
    }

    private fun ensureNotificationPermission(openSettingsIfDenied: Boolean = false): Boolean {
        val enabled = NotificationManagerCompat.from(this).areNotificationsEnabled()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                if (openSettingsIfDenied && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                    openAppNotificationSettings()
                } else {
                    notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
                return false
            }
        }
        if (!enabled && openSettingsIfDenied) {
            openAppNotificationSettings()
            return false
        }
        return enabled
    }

    private fun openAppNotificationSettings() {
        runCatching {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        window.statusBarColor = 0xFF020617.toInt()
        @Suppress("DEPRECATION")
        window.navigationBarColor = 0xFF020617.toInt()

        handleIncomingIntent(intent, dispatchNow = false)
        // Android 13/14/15 运行时申请通知权限，确保系统下拉通知栏常驻网速与管理卡片正常显示
        ensureNotificationPermission(openSettingsIfDenied = false)

        val container = FrameLayout(this).apply {
            setBackgroundColor(0xFF020617.toInt())
        }
        // 严格适配 Android 15 (targetSdk 35) Edge-to-Edge：按系统状态栏与底部导航条高度设置安全区内边距
        ViewCompat.setOnApplyWindowInsetsListener(container) { view, windowInsets ->
            val bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        webView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
            setBackgroundColor(0xFF020617.toInt())
        }
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowFileAccessFromFileURLs = true
            allowUniversalAccessFromFileURLs = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        }
        var loadedFromOta = false
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
            }
            @Suppress("DEPRECATION")
            override fun onReceivedError(
                view: WebView?,
                errorCode: Int,
                description: String?,
                failingUrl: String?,
            ) {
                super.onReceivedError(view, errorCode, description, failingUrl)
                if (loadedFromOta && failingUrl != null && failingUrl.contains("ota-ui")) {
                    loadedFromOta = false
                    runCatching { java.io.File(filesDir, "ota-ui").deleteRecursively() }
                    view?.loadUrl("file:///android_asset/web/index.html")
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = filePathCallback
                filePickerLauncher.launch(arrayOf("*/*"))
                return true
            }
        }
        jsBridge = OmniJsBridge(
            this,
            onRequestVpnPermission = { intent: Intent, onGranted: () -> Unit ->
                pendingVpnStart = onGranted
                vpnPermissionLauncher.launch(intent)
            },
            pendingImportProvider = {
                val txt = pendingImportText
                pendingImportText = null
                txt
            },
            onDispatchWebEvent = { eventName: String, detailJson: String ->
                webView.post {
                    webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('$eventName', { detail: $detailJson }));",
                        null,
                    )
                }
            },
            onLaunchQrScan = {
                val opts = ScanOptions().apply {
                    setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                    setPrompt("对准节点或订阅二维码")
                    setBeepEnabled(false)
                    setOrientationLocked(false)
                }
                qrScanLauncher.launch(opts)
            },
            onRequestNotificationPermission = {
                ensureNotificationPermission(openSettingsIfDenied = true)
            },
            onRequestAppListPermission = { openSettings ->
                requestAppListPermission(openSettings)
            },
            onReloadWebUrl = { url ->
                loadedFromOta = url.contains("ota-ui")
                webView.post { webView.loadUrl(url) }
            },
        )
        webView.addJavascriptInterface(jsBridge, "omniAndroidBridge")
        container.addView(webView)
        val startUrl = resolveWebEntryUrl()
        loadedFromOta = startUrl.contains("ota-ui")
        webView.loadUrl(startUrl)
        setContentView(container)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack()
                else moveTaskToBack(true)
            }
        })
    }

    override fun onResume() {
        super.onResume()
        val floatingActive = FloatingSpeedService.syncWithPreference(applicationContext)
        if (::jsBridge.isInitialized) {
            jsBridge.tryResumePendingInstall()
        }
        if (::webView.isInitialized) {
            webView.post {
                val detail = JSONObject().put("enabled", floatingActive).toString()
                val vpnDetail = JSONObject()
                    .put("connected", AndroidCoreEngine.isRunning)
                    .put("nodeName", AndroidCoreEngine.activeNodeName)
                    .toString()
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('omni-floating-changed', { detail: $detail }));window.dispatchEvent(new CustomEvent('omni-vpn-sync', { detail: $vpnDetail }));window.dispatchEvent(new CustomEvent('omni-permissions-refresh'));",
                    null,
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingIntent(intent, dispatchNow = true)
    }

    private fun handleIncomingIntent(intent: Intent?, dispatchNow: Boolean) {
        if (intent == null) return
        if (intent.getBooleanExtra(EXTRA_AUTO_CONNECT_LAST, false)) {
            intent.removeExtra(EXTRA_AUTO_CONNECT_LAST)
            val resumeIntent = OmniVpnService.buildResumeIntent(this)
            if (resumeIntent != null && !AndroidCoreEngine.isRunning) {
                val prep = VpnService.prepare(this)
                if (prep != null) {
                    pendingVpnStart = { startForegroundService(resumeIntent) }
                    vpnPermissionLauncher.launch(prep)
                } else {
                    startForegroundService(resumeIntent)
                }
            }
        }
        val incoming = when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        }?.trim()
        if (incoming.isNullOrBlank()) return
        if (dispatchNow && ::webView.isInitialized) {
            dispatchImportToWeb(incoming)
        } else {
            pendingImportText = incoming
        }
    }

    private fun dispatchImportToWeb(text: String) {
        val escaped = JSONObject.quote(text)
        webView.post {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('omni-incoming-import', { detail: $escaped }));",
                null,
            )
        }
    }

    /** 检查是否存在高于当前 APK 版本的 OTA 热更新 UI 包；若 APK 已升级至更高版本则自动清理过期 OTA */
    private fun resolveWebEntryUrl(): String {
        val otaRoot = java.io.File(filesDir, "ota-ui")
        val metaFile = java.io.File(otaRoot, "meta.json")
        val indexFile = java.io.File(otaRoot, "current/index.html")
        if (!metaFile.exists() || !indexFile.exists()) {
            return "file:///android_asset/web/index.html"
        }
        return runCatching {
            val nativeVer = packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0.0"
            val meta = JSONObject(metaFile.readText(Charsets.UTF_8))
            val uiVer = meta.optString("uiVersion", "").trim()
            if (uiVer.isNotEmpty() && compareSemver(uiVer, nativeVer) > 0) {
                "file://${indexFile.absolutePath}"
            } else {
                otaRoot.deleteRecursively()
                "file:///android_asset/web/index.html"
            }
        }.getOrDefault("file:///android_asset/web/index.html")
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
}
