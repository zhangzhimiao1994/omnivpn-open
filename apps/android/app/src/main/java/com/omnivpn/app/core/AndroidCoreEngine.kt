package com.omnivpn.app.core

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Android 真实流量转发核心引擎：
 * 1. 启动随 APK 打包的原生 libsingbox.so（监听 127.0.0.1:<mixedPort> + Clash API）
 * 2. 自动修正 Android 沙盒配置（关闭 SELinux 禁止的 auto_detect_interface、移除冲突的 tun/fakeip、使用稳定 UDP DNS）
 * 3. 通过 hev-socks5-tunnel (hev.htproxy.TProxyService) 将 VpnService TUN fd 流量转发至 sing-box
 * 4. 实时采集 sing-box 与 hev-socks5-tunnel 日志并推送至 WebView，支持启动存活检测与真实速率统计
 */
object AndroidCoreEngine {
    private const val TAG = "OmniVPN-Core"
    private val logBuffer = CopyOnWriteArrayList<String>()
    private val logExecutor = Executors.newSingleThreadExecutor()
    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.US)
    private val ansiRegex = Regex("\u001B\\[[0-9;]*[a-zA-Z]")

    @Volatile
    private var logSink: ((String) -> Unit)? = null

    @Volatile
    private var tproxyLogFile: File? = null

    @Volatile
    var isRunning: Boolean = false
        private set

    @Volatile
    var activeMixedPort: Int = 7890
        private set

    @Volatile
    var activeNodeName: String = "OmniVPN"

    @Volatile
    var lastError: String? = null
        private set

    @Volatile
    private var singBoxProcess: Process? = null

    @Volatile
    private var probeProcess: Process? = null

    @Volatile
    var probeRunning: Boolean = false
        private set

    @Volatile
    var activeProbeMixedPort: Int = 17890
        private set

    @Volatile
    var activeProbeApiPort: Int = 19090
        private set

    @Volatile
    private var lastTxBytes: Long = 0L
    @Volatile
    private var lastRxBytes: Long = 0L
    @Volatile
    private var lastStatTimeMs: Long = 0L

    fun setLogSink(sink: ((String) -> Unit)?) {
        logSink = sink
    }

    fun appendLog(line: String) {
        val clean = ansiRegex.replace(line, "")
        val formatted = "[${timeFmt.format(Date())}] $clean"
        Log.i(TAG, formatted)
        logBuffer.add(formatted)
        while (logBuffer.size > 500) {
            logBuffer.removeAt(0)
        }
        runCatching { logSink?.invoke(formatted) }
    }

    fun clearLogs() {
        logBuffer.clear()
        runCatching { tproxyLogFile?.writeText("") }
    }

    fun getLogs(): List<String> {
        val result = ArrayList<String>(logBuffer)
        val tf = tproxyLogFile
        if (tf != null && tf.exists() && tf.length() > 0) {
            runCatching {
                val tail = tf.readLines().takeLast(40).filter { it.isNotBlank() }
                for (l in tail) {
                    result.add("[tproxy] $l")
                }
            }
        }
        return result
    }

    fun isCoreAlive(): Boolean {
        val p = singBoxProcess ?: return false
        return runCatching { p.isAlive }.getOrDefault(false)
    }

    fun start(context: Context, core: String, configContent: String, tunFd: Int, mixedPort: Int = 7890, nodeName: String = "OmniVPN") {
        stopProbeCore()
        stop()
        lastError = null
        activeMixedPort = mixedPort
        if (nodeName.isNotBlank()) activeNodeName = nodeName

        // 1. 释放内置离线精确规则集 (.srs) 并预处理 Android sing-box 配置
        val rulesDir = ensureBundledRuleSets(context)
        val preparedConfig = sanitizeAndroidSingBoxConfig(configContent, mixedPort, rulesDir = rulesDir)
        val configFile = File(context.filesDir, "active-sing-box.json")
        configFile.writeText(preparedConfig)
        appendLog("已写入 Android 内核配置 (${preparedConfig.length} 字节), mixedPort=$mixedPort, tunFd=$tunFd")

        // 2. 启动 nativeLibraryDir/libsingbox.so
        val singBoxBin = File(context.applicationInfo.nativeLibraryDir, "libsingbox.so")
        if (singBoxBin.exists()) {
            try {
                singBoxBin.setExecutable(true, false)
                appendLog("发现原生内核: ${singBoxBin.absolutePath} (${singBoxBin.length()} 字节)")
                val pb = ProcessBuilder(singBoxBin.absolutePath, "run", "-c", configFile.absolutePath)
                    .directory(context.filesDir)
                    .redirectErrorStream(true)
                pb.environment()["NO_COLOR"] = "1"
                val proc = pb.start()
                singBoxProcess = proc

                logExecutor.execute {
                    try {
                        BufferedReader(InputStreamReader(proc.inputStream)).use { reader ->
                            var line: String?
                            while (reader.readLine().also { line = it } != null) {
                                val text = line?.trim()
                                if (!text.isNullOrEmpty()) {
                                    appendLog("[sing-box] $text")
                                }
                            }
                        }
                    } catch (_: Exception) {
                    } finally {
                        val exitCode = runCatching { proc.exitValue() }.getOrNull()
                        if (exitCode != null && isRunning) {
                            appendLog("[sing-box] ERROR 进程已退出 (code=$exitCode)")
                            lastError = "sing-box 进程异常退出 (code=$exitCode)"
                            isRunning = false
                        }
                    }
                }

                // 等待 350ms 校验进程是否存活
                runCatching { Thread.sleep(350) }
                if (!proc.isAlive) {
                    val code = runCatching { proc.exitValue() }.getOrDefault(-1)
                    lastError = "sing-box 启动失败并退出 (code=$code)，请查看下方日志"
                    appendLog("ERROR: $lastError")
                    isRunning = false
                    return
                }
                appendLog("sing-box 内核已成功运行 (alive=true)")
            } catch (e: Exception) {
                lastError = "启动 libsingbox.so 失败: ${e.message}"
                appendLog("ERROR: $lastError")
                isRunning = false
                return
            }
        } else {
            lastError = "未找到 ${singBoxBin.absolutePath}，请安装包含原生核心的 Release APK"
            appendLog("ERROR: $lastError")
            isRunning = false
            return
        }

        // 3. 写出 hev-socks5-tunnel 配置并接管 TUN fd 转发到 127.0.0.1:<mixedPort>
        val tpLog = File(context.filesDir, "tproxy.log")
        runCatching { tpLog.writeText("") }
        tproxyLogFile = tpLog

        val tproxyFile = File(context.filesDir, "tproxy.yml")
        tproxyFile.writeText(
            """
            tunnel:
              mtu: 8500
            socks5:
              port: $mixedPort
              address: 127.0.0.1
              udp: 'udp'
            misc:
              task-stack-size: 81920
              connect-timeout: 5000
              read-write-timeout: 60000
              log-file: ${tpLog.absolutePath}
              log-level: info
            """.trimIndent(),
        )

        val tunnelStarted = invokeTProxyStart(tproxyFile.absolutePath, tunFd)
        lastTxBytes = 0L
        lastRxBytes = 0L
        lastStatTimeMs = System.currentTimeMillis()
        isRunning = tunnelStarted && isCoreAlive()
        if (!tunnelStarted) {
            lastError = "hev-socks5-tunnel 启动失败 (tunFd=$tunFd)"
            appendLog("ERROR: $lastError")
        } else {
            appendLog("TUN 隧道转发已就绪: core=$core, tunFd=$tunFd, mixed=127.0.0.1:$mixedPort")
        }
    }

    fun stop() {
        invokeTProxyStop()
        val proc = singBoxProcess
        singBoxProcess = null
        if (proc != null) {
            runCatching { proc.destroy() }
        }
        if (isRunning) {
            isRunning = false
            appendLog("已停止 Android 代理内核与 TUN 隧道")
        }
    }

    /** 启动无感临时测速内核（不占 VpnService / TUN，仅开本地端口供未连接或新节点测试延迟） */
    fun startProbeCore(
        context: Context,
        configContent: String,
        probeMixedPort: Int = 17890,
        probeApiPort: Int = 19090,
    ): Boolean {
        stopProbeCore()
        val singBoxBin = File(context.applicationInfo.nativeLibraryDir, "libsingbox.so")
        if (!singBoxBin.exists()) return false
        return try {
            singBoxBin.setExecutable(true, false)
            val rulesDir = ensureBundledRuleSets(context)
            val prepared = sanitizeAndroidSingBoxConfig(configContent, probeMixedPort, probeApiPort, rulesDir)
            val cfgFile = File(context.filesDir, "probe-sing-box.json")
            cfgFile.writeText(prepared)
            val pb = ProcessBuilder(singBoxBin.absolutePath, "run", "-c", cfgFile.absolutePath)
                .directory(context.filesDir)
                .redirectErrorStream(true)
            pb.environment()["NO_COLOR"] = "1"
            val proc = pb.start()
            probeProcess = proc
            Thread {
                runCatching {
                    BufferedReader(InputStreamReader(proc.inputStream)).use { reader ->
                        while (reader.readLine() != null) {
                            // 排空输出流防止阻塞
                        }
                    }
                }
            }.apply { isDaemon = true }.start()

            // 等待临时内核 Clash API 端口就绪（最多 1.5s）
            val deadline = System.currentTimeMillis() + 1500L
            var ready = false
            while (System.currentTimeMillis() < deadline) {
                if (!proc.isAlive) break
                val ok = runCatching {
                    java.net.Socket().use { s ->
                        s.connect(java.net.InetSocketAddress("127.0.0.1", probeApiPort), 150)
                        true
                    }
                }.getOrDefault(false)
                if (ok) {
                    ready = true
                    break
                }
                runCatching { Thread.sleep(80) }
            }
            if (ready && proc.isAlive) {
                probeRunning = true
                activeProbeMixedPort = probeMixedPort
                activeProbeApiPort = probeApiPort
                true
            } else {
                stopProbeCore()
                false
            }
        } catch (_: Exception) {
            stopProbeCore()
            false
        }
    }

    fun stopProbeCore() {
        val proc = probeProcess
        probeProcess = null
        probeRunning = false
        if (proc != null) {
            runCatching { proc.destroy() }
        }
    }

    fun getTrafficStats(): JSONObject {
        val now = System.currentTimeMillis()
        val raw = invokeTProxyGetStats()
        val txBytes = if (raw != null && raw.size >= 4) raw[1] else 0L
        val rxBytes = if (raw != null && raw.size >= 4) raw[3] else 0L

        val elapsedSec = if (lastStatTimeMs > 0 && now > lastStatTimeMs) {
            (now - lastStatTimeMs) / 1000.0
        } else {
            1.0
        }
        val upRate = if (txBytes >= lastTxBytes && elapsedSec > 0) {
            ((txBytes - lastTxBytes) / elapsedSec).toLong()
        } else {
            0L
        }
        val downRate = if (rxBytes >= lastRxBytes && elapsedSec > 0) {
            ((rxBytes - lastRxBytes) / elapsedSec).toLong()
        } else {
            0L
        }

        lastTxBytes = txBytes
        lastRxBytes = rxBytes
        lastStatTimeMs = now

        return JSONObject()
            .put("ok", true)
            .put("running", isRunning && isCoreAlive())
            .put("upBytesPerSec", upRate)
            .put("downBytesPerSec", downRate)
            .put("totalUpBytes", txBytes)
            .put("totalDownBytes", rxBytes)
            .put("lastError", lastError ?: "")
            .put("timestamp", now)
    }

    /** 将随 APK 打包的官方精确 .srs 二进制规则集释放到 filesDir/rules/，0ms 离线精确匹配中国域名/IP */
    private fun ensureBundledRuleSets(context: Context): File {
        val rulesDir = File(context.filesDir, "rules").apply { mkdirs() }
        runCatching {
            val assetFiles = context.assets.list("rules") ?: emptyArray()
            for (name in assetFiles) {
                if (!name.endsWith(".srs")) continue
                val dest = File(rulesDir, name)
                if (dest.exists() && dest.length() > 0L) continue
                context.assets.open("rules/$name").use { input ->
                    dest.outputStream().use { output -> input.copyTo(output) }
                }
            }
        }
        return rulesDir
    }

    /**
     * 针对 Android 沙盒环境修正 sing-box 1.14 配置：
     * 1. 移除 tun 入站（由 VpnService + hev-socks5-tunnel 接管），强制保留 127.0.0.1:<mixedPort>
     * 2. 关闭 route.auto_detect_interface（避免 Android 11+ SELinux 阻止 RTNETLINK）
     * 3. 优先将随包本地 .srs 规则集重写为绝对路径（默认不预置任何区域定向规则集）
     * 4. 规范 DNS 为纯中性标准 UDP DNS
     */
    internal fun sanitizeAndroidSingBoxConfig(
        rawConfig: String,
        mixedPort: Int,
        clashApiPortOverride: Int = 0,
        rulesDir: File? = null,
    ): String {
        return try {
            val root = JSONObject(rawConfig)

            // 1. 入站修正
            val inbounds = root.optJSONArray("inbounds")
            val filtered = JSONArray()
            var hasMixed = false
            if (inbounds != null) {
                for (i in 0 until inbounds.length()) {
                    val item = inbounds.optJSONObject(i) ?: continue
                    val type = item.optString("type", "")
                    if (type == "tun") continue
                    if (type == "mixed") {
                        hasMixed = true
                        item.put("listen", "127.0.0.1")
                        item.put("listen_port", mixedPort)
                    }
                    filtered.put(item)
                }
            }
            if (!hasMixed) {
                filtered.put(
                    JSONObject()
                        .put("type", "mixed")
                        .put("tag", "mixed-in")
                        .put("listen", "127.0.0.1")
                        .put("listen_port", mixedPort),
                )
            }
            root.put("inbounds", filtered)

            // 2. 路由修正：Android 沙盒关闭 auto_detect_interface，优先将 rule_set 切换为本地内置 .srs
            val route = root.optJSONObject("route") ?: JSONObject()
            route.put("auto_detect_interface", false)
            route.put("default_domain_resolver", "local-dns")
            if (rulesDir != null) {
                val rsArr = route.optJSONArray("rule_set")
                var localCount = 0
                if (rsArr != null) {
                    for (i in 0 until rsArr.length()) {
                        val item = rsArr.optJSONObject(i) ?: continue
                        val tag = item.optString("tag", "")
                        if (tag.isBlank()) continue
                        val localFile = File(rulesDir, "$tag.srs")
                        if (localFile.exists() && localFile.length() > 0L) {
                            item.put("type", "local")
                            item.put("format", "binary")
                            item.put("path", localFile.absolutePath)
                            item.remove("url")
                            item.remove("download_detour")
                            localCount++
                        }
                    }
                }
                if (localCount > 0 && clashApiPortOverride == 0) {
                    appendLog("已加载 $localCount 份本地规则集 (.srs)")
                }
            }
            root.put("route", route)

            // 3. DNS 修正：使用纯中性标准 UDP DNS
            val dnsServers = JSONArray()
                .put(JSONObject().put("type", "udp").put("tag", "local-dns").put("server", "1.1.1.1"))
                .put(JSONObject().put("type", "udp").put("tag", "remote-dns").put("server", "8.8.8.8").put("detour", "PROXY"))
            val dnsFinal = if (route.optString("final", "PROXY") == "direct") "local-dns" else "remote-dns"
            val dns = JSONObject()
                .put("strategy", "prefer_ipv4")
                .put("servers", dnsServers)
                .put("final", dnsFinal)
            root.put("dns", dns)

            // 4. 日志开启 info 级别便于排查
            root.put("log", JSONObject().put("level", "info").put("timestamp", true))

            // 5. 若为临时测速内核，强制隔离 Clash API 端口避免与主 VPN 冲突
            if (clashApiPortOverride > 0) {
                val exp = root.optJSONObject("experimental") ?: JSONObject()
                val clashApi = exp.optJSONObject("clash_api") ?: JSONObject()
                clashApi.put("external_controller", "127.0.0.1:$clashApiPortOverride")
                exp.put("clash_api", clashApi)
                root.put("experimental", exp)
            }

            root.toString(2)
        } catch (_: Exception) {
            rawConfig
        }
    }

    private fun invokeTProxyStart(configPath: String, tunFd: Int): Boolean {
        return try {
            val clazz = Class.forName("hev.htproxy.TProxyService")
            val method = clazz.getMethod("TProxyStartService", String::class.java, Int::class.javaPrimitiveType)
            (method.invoke(null, configPath, tunFd) as? Boolean) ?: true
        } catch (e: Throwable) {
            appendLog("ERROR: hev-socks5-tunnel 未加载或启动异常: ${e.message}")
            false
        }
    }

    private fun invokeTProxyStop() {
        runCatching {
            val clazz = Class.forName("hev.htproxy.TProxyService")
            val method = clazz.getMethod("TProxyStopService")
            method.invoke(null)
        }
    }

    private fun invokeTProxyGetStats(): LongArray? {
        return runCatching {
            val clazz = Class.forName("hev.htproxy.TProxyService")
            val method = clazz.getMethod("TProxyGetStats")
            method.invoke(null) as? LongArray
        }.getOrNull()
    }
}
