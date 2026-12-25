package com.omnivpn.app

import com.omnivpn.app.core.AndroidCoreEngine
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

/**
 * Android 核心配置预处理与日志清洗 JVM 单元测试
 * 覆盖：TUN 移除与混合端口强制保留、SELinux auto_detect_interface 关闭、离线 .srs 重写、
 * DNS 去废弃项、临时测速核 Clash API 端口隔离、ANSI 转义符剥离
 */
class AndroidCoreEngineTest {

    private fun sampleSingBoxConfig(): String {
        val root = JSONObject()
            .put(
                "inbounds",
                JSONArray()
                    .put(JSONObject().put("type", "tun").put("tag", "tun-in").put("mtu", 9000))
                    .put(JSONObject().put("type", "mixed").put("tag", "mixed-in").put("listen", "0.0.0.0").put("listen_port", 1080)),
            )
            .put(
                "outbounds",
                JSONArray()
                    .put(JSONObject().put("type", "direct").put("tag", "direct"))
                    .put(JSONObject().put("type", "selector").put("tag", "PROXY").put("outbounds", JSONArray().put("direct"))),
            )
            .put(
                "route",
                JSONObject()
                    .put("auto_detect_interface", true)
                    .put("final", "PROXY")
                    .put(
                        "rule_set",
                        JSONArray()
                            .put(
                                JSONObject()
                                    .put("tag", "custom-direct")
                                    .put("type", "remote")
                                    .put("format", "binary")
                                    .put("url", "https://example.com/custom-direct.srs")
                                    .put("download_detour", "PROXY"),
                            )
                            .put(
                                JSONObject()
                                    .put("tag", "custom-proxy")
                                    .put("type", "remote")
                                    .put("format", "binary")
                                    .put("url", "https://example.com/custom-proxy.srs"),
                            ),
                    ),
            )
            .put(
                "experimental",
                JSONObject().put(
                    "clash_api",
                    JSONObject().put("external_controller", "127.0.0.1:9090"),
                ),
            )
        return root.toString()
    }

    @Test
    fun stripsTunInboundAndEnforcesLoopbackMixedPort() {
        val out = AndroidCoreEngine.sanitizeAndroidSingBoxConfig(sampleSingBoxConfig(), mixedPort = 7890)
        val root = JSONObject(out)
        val inbounds = root.getJSONArray("inbounds")
        assertEquals(1, inbounds.length())
        val mixed = inbounds.getJSONObject(0)
        assertEquals("mixed", mixed.getString("type"))
        assertEquals("127.0.0.1", mixed.getString("listen"))
        assertEquals(7890, mixed.getInt("listen_port"))
    }

    @Test
    fun disablesAutoDetectInterfaceAndRewritesLocalSrsRuleSets() {
        val tmpRules = Files.createTempDirectory("omni-android-rules").toFile()
        try {
            File(tmpRules, "custom-direct.srs").writeBytes(byteArrayOf(1, 2, 3, 4))
            val out = AndroidCoreEngine.sanitizeAndroidSingBoxConfig(
                rawConfig = sampleSingBoxConfig(),
                mixedPort = 7890,
                rulesDir = tmpRules,
            )
            val root = JSONObject(out)
            val route = root.getJSONObject("route")
            assertFalse(route.getBoolean("auto_detect_interface"))
            assertEquals("local-dns", route.getString("default_domain_resolver"))

            val ruleSets = route.getJSONArray("rule_set")
            val customRule = ruleSets.getJSONObject(0)
            assertEquals("local", customRule.getString("type"))
            assertEquals("binary", customRule.getString("format"))
            assertTrue(customRule.getString("path").endsWith("custom-direct.srs"))
            assertFalse(customRule.has("url"))
            assertFalse(customRule.has("download_detour"))
        } finally {
            tmpRules.deleteRecursively()
        }
    }

    @Test
    fun removesDeprecatedIndependentCacheAndSplitsDns() {
        val out = AndroidCoreEngine.sanitizeAndroidSingBoxConfig(sampleSingBoxConfig(), mixedPort = 7890)
        val root = JSONObject(out)
        val dns = root.getJSONObject("dns")
        assertFalse("independent_cache 在 sing-box 1.14 已废弃，不应出现", dns.has("independent_cache"))
        assertEquals("remote-dns", dns.getString("final"))
        assertEquals(2, dns.getJSONArray("servers").length())
        assertTrue(dns.getJSONArray("rules").length() >= 3)
    }

    @Test
    fun isolatesProbeCoreClashApiPort() {
        val out = AndroidCoreEngine.sanitizeAndroidSingBoxConfig(
            rawConfig = sampleSingBoxConfig(),
            mixedPort = 17890,
            clashApiPortOverride = 19099,
        )
        val root = JSONObject(out)
        val ctrl = root.getJSONObject("experimental").getJSONObject("clash_api").getString("external_controller")
        assertEquals("127.0.0.1:19099", ctrl)
    }

    @Test
    fun stripsAnsiEscapeSequencesFromLogs() {
        AndroidCoreEngine.clearLogs()
        AndroidCoreEngine.appendLog("\u001B[31mFATAL\u001B[0m[0000] test error \u001B[36mINFO\u001B[0m")
        val logs = AndroidCoreEngine.getLogs()
        assertTrue(logs.isNotEmpty())
        val last = logs.last()
        assertFalse("日志不应包含 ANSI 转义符: $last", last.contains("\u001B["))
        assertTrue(last.contains("FATAL[0000] test error INFO"))
    }
}
