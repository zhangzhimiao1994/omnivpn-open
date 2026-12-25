import Foundation

/// iOS PacketTunnel 配置预处理与 50MB 防 OOM 单元测试（在 macOS CI 中由 swiftc 编译并执行）
@main
struct IosConfigSanitizerTests {
    static func fail(_ msg: String) -> Never {
        fputs("IOS_TEST_FAILED: \(msg)\n", stderr)
        exit(1)
    }

    static func assertTrue(_ cond: Bool, _ msg: String) {
        if !cond { fail(msg) }
    }

    static func main() throws {
        // 1. 验证 ANSI 清洗
        let ansiSample = "\u{001B}[31mFATAL\u{001B}[0m[0000] \u{001B}[36mINFO\u{001B}[0m test"
        let cleanedAnsi = IosConfigSanitizer.stripAnsi(ansiSample)
        assertTrue(!cleanedAnsi.contains("\u{001B}["), "stripAnsi 未清理转义符: \(cleanedAnsi)")
        assertTrue(cleanedAnsi == "FATAL[0000] INFO test", "stripAnsi 结果异常: \(cleanedAnsi)")

        // 2. 构造带 Android 字段、超大 MTU、超大广告规则集、cache_file 的原始 sing-box 1.14 配置
        let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("omni-ios-test-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tmpDir) }

        let rulesDir = tmpDir.appendingPathComponent("Rules", isDirectory: true)
        try FileManager.default.createDirectory(at: rulesDir, withIntermediateDirectories: true)
        let dummySrs = rulesDir.appendingPathComponent("custom-local.srs")
        try Data([0x01, 0x02, 0x03]).write(to: dummySrs)

        let rawConfig: [String: Any] = [
            "log": ["level": "info"],
            "dns": [
                "servers": [
                    ["type": "udp", "tag": "local-dns", "server": "223.5.5.5"],
                    ["type": "udp", "tag": "remote-dns", "server": "8.8.8.8", "detour": "PROXY"],
                ],
                "final": "remote-dns",
            ],
            "inbounds": [
                [
                    "type": "tun",
                    "tag": "tun-in",
                    "interface_name": "omnivpn-tun0",
                    "include_package": ["com.example.app"],
                    "exclude_package": ["com.tencent.mm"],
                    "address": ["172.19.0.1/30"],
                    "mtu": 9000,
                    "auto_route": true,
                    "strict_route": true,
                    "stack": "mixed",
                ],
                [
                    "type": "mixed",
                    "tag": "mixed-in",
                    "listen": "127.0.0.1",
                    "listen_port": 7890,
                ],
            ],
            "outbounds": [
                ["type": "direct", "tag": "direct"],
                ["type": "selector", "tag": "PROXY", "outbounds": ["direct"], "default": "direct"],
            ],
            "route": [
                "default_domain_resolver": "local-dns",
                "final": "PROXY",
                "rules": [
                    ["action": "sniff"],
                    ["rule_set": ["missing-local"], "action": "reject"],
                    ["rule_set": ["custom-local"], "outbound": "direct"],
                ],
                "rule_set": [
                    ["tag": "missing-local", "type": "local", "format": "binary", "path": "missing-local.srs"],
                    ["tag": "custom-local", "type": "local", "format": "binary", "path": "custom-local.srs"],
                ],
            ],
            "experimental": [
                "cache_file": ["enabled": true, "path": "cache.db"],
                "clash_api": ["external_controller": "127.0.0.1:9090"],
            ],
        ]

        let rawData = try JSONSerialization.data(withJSONObject: rawConfig)
        let rawStr = String(data: rawData, encoding: .utf8)!

        let workingDir = tmpDir.appendingPathComponent("working", isDirectory: true)
        let sanitized = IosConfigSanitizer.prepare(rawStr, workingPath: workingDir.path, rulesDir: rulesDir)

        guard let outData = sanitized.data(using: .utf8),
              let outObj = try JSONSerialization.jsonObject(with: outData) as? [String: Any] else {
            fail("预处理输出不是合法 JSON")
        }

        // 3. 断言 TUN 入站安全属性
        let inbounds = (outObj["inbounds"] as? [[String: Any]]) ?? []
        guard let tun = inbounds.first(where: { ($0["type"] as? String) == "tun" }) else {
            fail("缺少 tun 入站")
        }
        assertTrue(tun["interface_name"] == nil, "iOS TUN 不应包含 interface_name")
        assertTrue(tun["include_package"] == nil, "iOS TUN 不应包含 include_package")
        assertTrue(tun["exclude_package"] == nil, "iOS TUN 不应包含 exclude_package")
        assertTrue((tun["mtu"] as? Int ?? 9999) <= 4064, "iOS TUN MTU 应 <= 4064")
        assertTrue((tun["strict_route"] as? Bool) == false, "iOS TUN strict_route 应为 false")

        // 4. 断言缺失规则集安全过滤，并把存在的本地规则重写为绝对路径
        let route = (outObj["route"] as? [String: Any]) ?? [:]
        let ruleSets = (route["rule_set"] as? [[String: Any]]) ?? []
        assertTrue(!ruleSets.contains(where: { ($0["tag"] as? String) == "missing-local" }), "未剔除缺失的本地规则集")
        let localRs = ruleSets.first(where: { ($0["tag"] as? String) == "custom-local" })
        assertTrue((localRs?["type"] as? String) == "local", "custom-local 未保持 local .srs")
        assertTrue((localRs?["path"] as? String) == dummySrs.path, "custom-local 路径不正确")

        let rules = (route["rules"] as? [[String: Any]]) ?? []
        assertTrue(!rules.contains(where: { (($0["rule_set"] as? [String]) ?? []).contains("missing-local") }), "未剔除引用缺失规则集的路由规则")

        // 5. 断言 cache_file 路径重定向
        let exp = (outObj["experimental"] as? [String: Any]) ?? [:]
        let cacheFile = (exp["cache_file"] as? [String: Any]) ?? [:]
        assertTrue((cacheFile["path"] as? String) == "\(workingDir.path)/cache.db", "cache_file 路径未重定向至 App Group workingDir")

        // 6. 验证纯 Swift 多协议 URI 解析与跨端配对码编解码
        let sampleUris = [
            "vless://22222222-2222-2222-2222-222222222222@us.example.com:443?encryption=none&flow=xtls-rprx-vision&security=reality&sni=www.microsoft.com&fp=chrome&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=abcd#US-Reality",
            "trojan://pass123@jp.example.com:443?sni=jp.example.com#JP-Trojan",
            "hy2://hy2pass@sg.example.com:443?sni=sg.example.com&obfs=salamander&obfs-password=opw#SG-Hy2",
            "tuic://33333333-3333-3333-3333-333333333333:tuicpw@kr.example.com:443?sni=kr.example.com#KR-TUIC",
            "anytls://anypw@de.example.com:443?sni=de.example.com#DE-AnyTLS",
            "wireguard://PRIVKEY@wg.example.com:51820?publickey=PUBKEY&address=10.0.0.2/32&mtu=1280#US-WG",
        ].joined(separator: "\n")
        let parsedNodes = NodeUriParser.parseContent(sampleUris)
        assertTrue(parsedNodes.count == 6, "NodeUriParser 应解析出 6 个节点，实际: \(parsedNodes.count)")
        assertTrue(parsedNodes[0].protocol == .vless && parsedNodes[0].realityPublicKey == "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "VLESS Reality 解析异常")

        var sampleSync = SyncSettings()
        sampleSync.provider = .webdav
        sampleSync.endpoint = "https://dav.jianguoyun.com/dav/OmniVPN"
        sampleSync.username = "u@example.com"
        sampleSync.token = "app-pass"
        sampleSync.encryptionPassphrase = "StrongPass123"
        let pairUri = NodeUriParser.encodeSyncPairingUri(sampleSync)
        assertTrue(pairUri.hasPrefix("omnivpn-sync://"), "配对码前缀异常")
        let decodedSync = NodeUriParser.decodeSyncPairingUri(pairUri)
        assertTrue(decodedSync?.provider == .webdav && decodedSync?.username == "u@example.com", "配对码往返解码不一致")

        // 7. 验证纯 Swift PBKDF2-SHA256 + AES-256-GCM 零知识加解密闭环
        let plainBytes = Data("{\"nodes\":[{\"name\":\"test\"}]}".utf8)
        let envelope = try CloudSyncService.encryptData(plainBytes, passphrase: "StrongPass123", deviceId: "ios-test")
        assertTrue(envelope.format == "omnivpn-vault-v1", "密文格式版本异常")
        let decryptedBytes = try CloudSyncService.decryptEnvelope(envelope, passphrase: "StrongPass123")
        assertTrue(decryptedBytes == plainBytes, "AES-256-GCM 加解密往返明文不一致")
        var wrongPassFailed = false
        do {
            _ = try CloudSyncService.decryptEnvelope(envelope, passphrase: "WrongPass999")
        } catch {
            wrongPassFailed = true
        }
        assertTrue(wrongPassFailed, "错误口令应触发解密失败")

        // 8. 验证纯 Swift SingBoxConfigBuilder 编译 + IosConfigSanitizer 预处理产出合法 sing-box 1.14 JSON
        var iosSettings = IosAppSettings()
        assertTrue(iosSettings.bypassLocalAndCnRules == false, "App Store 版默认不应开启区域直连规则集")
        iosSettings.proxyMode = .rule
        iosSettings.bypassLocalAndCnRules = true
        let builtRaw = SingBoxConfigBuilder.buildConfig(
            activeNode: parsedNodes[0],
            settings: iosSettings,
            rules: [RoutingRuleItem(type: .domainSuffix, value: "example.org", target: .direct)]
        )
        assertTrue(!builtRaw.contains("raw.githubusercontent.com"), "纯原生配置不应包含远程规则集下载 URL")
        let builtSanitized = IosConfigSanitizer.prepare(builtRaw, workingPath: workingDir.path, rulesDir: rulesDir)
        assertTrue(!builtSanitized.contains("independent_cache"), "纯原生配置不应包含已废弃字段 independent_cache")

        // 可选：写出干净无占位 .srs 的标准配置供真实 sing-box check 校验
        if let outIdx = CommandLine.arguments.firstIndex(of: "--out"), outIdx + 1 < CommandLine.arguments.count {
            let outPath = CommandLine.arguments[outIdx + 1]
            if let builtData = builtSanitized.data(using: .utf8),
               var checkObj = (try? JSONSerialization.jsonObject(with: builtData)) as? [String: Any] {
                if var r = checkObj["route"] as? [String: Any] {
                    r.removeValue(forKey: "rule_set")
                    if let rl = r["rules"] as? [[String: Any]] {
                        r["rules"] = rl.filter { $0["rule_set"] == nil }
                    }
                    checkObj["route"] = r
                }
                let checkData = try JSONSerialization.data(withJSONObject: checkObj, options: [.prettyPrinted])
                try checkData.write(to: URL(fileURLWithPath: outPath))
            }
        }

        print("IOS_CONFIG_SANITIZER_TESTS_PASSED")
    }
}
