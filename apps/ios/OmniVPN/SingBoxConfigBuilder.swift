import Foundation

/// 纯 Swift sing-box 1.14.x 配置编译器（零废弃字段、严格适配 iOS NetworkExtension 50MB 内存模型）
enum SingBoxConfigBuilder {
    static func buildConfig(
        activeNode: ProxyNode?,
        settings: IosAppSettings,
        rules: [RoutingRuleItem]
    ) -> String {
        let mixedPort = settings.mixedPort > 1024 ? settings.mixedPort : 7890
        let apiPort = settings.apiPort > 1024 ? settings.apiPort : 9090

        // 1. Inbounds：iOS TUN + 本地 Mixed 代理端口
        let inbounds: [[String: Any]] = [
            [
                "type": "tun",
                "tag": "tun-in",
                "address": ["172.19.0.1/30"],
                "mtu": 4064,
                "auto_route": true,
                "strict_route": false,
                "stack": "mixed",
            ],
            [
                "type": "mixed",
                "tag": "mixed-in",
                "listen": "127.0.0.1",
                "listen_port": mixedPort,
            ],
        ]

        // 2. Outbounds：direct + 节点出站 + PROXY selector
        var outbounds: [[String: Any]] = [
            ["type": "direct", "tag": "direct"],
        ]

        var proxyDefault = "direct"
        var proxyChoices = ["direct"]
        if let node = activeNode, settings.proxyMode != .direct,
           let nodeOutbound = buildNodeOutbound(node) {
            outbounds.append(nodeOutbound)
            proxyDefault = "node-active"
            proxyChoices = ["node-active", "direct"]
        }

        outbounds.append([
            "type": "selector",
            "tag": "PROXY",
            "outbounds": proxyChoices,
            "default": proxyDefault,
        ])

        // 3. DNS（符合 sing-box 1.14 新 schema，不使用已废弃的 independent_cache）
        var dnsServers: [[String: Any]] = [
            ["type": "udp", "tag": "local-dns", "server": "1.1.1.1"],
        ]
        var dnsFinal = "local-dns"
        if settings.proxyMode != .direct && activeNode != nil {
            dnsServers.append([
                "type": "udp",
                "tag": "remote-dns",
                "server": "8.8.8.8",
                "detour": "PROXY",
            ])
            dnsFinal = "remote-dns"
        }

        let dns: [String: Any] = [
            "strategy": "prefer_ipv4",
            "servers": dnsServers,
            "final": dnsFinal,
        ]

        // 4. Route 规则（sing-box 1.14 规则动作：sniff / hijack-dns / reject）
        var routeRules: [[String: Any]] = [
            ["action": "sniff", "timeout": "300ms"],
            ["protocol": "dns", "action": "hijack-dns"],
            ["ip_is_private": true, "outbound": "direct"],
        ]

        // 用户自定义规则优先
        for rule in rules where rule.enabled {
            let val = rule.value.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !val.isEmpty else { continue }
            var entry: [String: Any] = [:]
            switch rule.type {
            case .domainSuffix: entry["domain_suffix"] = [val]
            case .domain: entry["domain"] = [val]
            case .domainKeyword: entry["domain_keyword"] = [val]
            case .ipCidr:
                let cleanCidr = stripPortFromCidr(val)
                entry["ip_cidr"] = [cleanCidr]
            }
            switch rule.target {
            case .direct: entry["outbound"] = "direct"
            case .proxy: entry["outbound"] = "PROXY"
            case .reject: entry["action"] = "reject"
            }
            routeRules.append(entry)
        }

        var ruleSets: [[String: Any]] = []
        if settings.proxyMode == .rule && settings.bypassLocalAndCnRules {
            // Neutral placeholder: keep private LAN direct only (no built-in regional rule-set downloads)
            ruleSets = []
        }

        let routeFinal = (settings.proxyMode == .direct || activeNode == nil) ? "direct" : "PROXY"
        var route: [String: Any] = [
            "auto_detect_interface": true,
            "default_domain_resolver": "local-dns",
            "final": routeFinal,
            "rules": routeRules,
        ]
        if !ruleSets.isEmpty {
            route["rule_set"] = ruleSets
        }

        let root: [String: Any] = [
            "log": ["level": "info", "timestamp": true],
            "dns": dns,
            "inbounds": inbounds,
            "outbounds": outbounds,
            "route": route,
            "experimental": [
                "clash_api": [
                    "external_controller": "127.0.0.1:\(apiPort)",
                ],
            ],
        ]

        guard let data = try? JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted]),
              let json = String(data: data, encoding: .utf8) else {
            return "{}"
        }
        return json
    }

    private static func buildNodeOutbound(_ node: ProxyNode) -> [String: Any]? {
        var ob: [String: Any] = [
            "tag": "node-active",
            "server": node.server,
            "server_port": node.port,
        ]

        switch node.protocol {
        case .vless:
            ob["type"] = "vless"
            ob["uuid"] = node.uuid ?? ""
            if let flow = node.flow, !flow.isEmpty { ob["flow"] = flow }
            attachTls(to: &ob, node: node, isQuic: false)
            attachTransport(to: &ob, node: node)

        case .vmess:
            ob["type"] = "vmess"
            ob["uuid"] = node.uuid ?? ""
            ob["security"] = node.method ?? "auto"
            ob["alter_id"] = node.alterId ?? 0
            attachTls(to: &ob, node: node, isQuic: false)
            attachTransport(to: &ob, node: node)

        case .trojan:
            ob["type"] = "trojan"
            ob["password"] = node.password ?? ""
            attachTls(to: &ob, node: node, isQuic: false, forceTls: true)
            attachTransport(to: &ob, node: node)

        case .shadowsocks:
            ob["type"] = "shadowsocks"
            ob["method"] = node.method ?? "aes-256-gcm"
            ob["password"] = node.password ?? ""

        case .hysteria2:
            ob["type"] = "hysteria2"
            ob["password"] = node.password ?? ""
            if let obfsType = node.obfsType, !obfsType.isEmpty,
               let obfsPw = node.obfsPassword, !obfsPw.isEmpty {
                ob["obfs"] = ["type": obfsType, "password": obfsPw]
            }
            attachTls(to: &ob, node: node, isQuic: true, forceTls: true)

        case .tuic:
            ob["type"] = "tuic"
            ob["uuid"] = node.uuid ?? ""
            ob["password"] = node.password ?? ""
            ob["congestion_control"] = node.congestionControl ?? "bbr"
            attachTls(to: &ob, node: node, isQuic: true, forceTls: true)

        case .anytls:
            ob["type"] = "anytls"
            ob["password"] = node.password ?? ""
            attachTls(to: &ob, node: node, isQuic: false, forceTls: true)

        case .wireguard:
            // sing-box 1.14 兼容的 WireGuard outbound 字段
            ob["type"] = "wireguard"
            ob["private_key"] = node.wgPrivateKey ?? ""
            ob["peer_public_key"] = node.wgPublicKey ?? ""
            ob["local_address"] = [node.wgAddress ?? "10.0.0.2/32"]
            ob["mtu"] = node.wgMtu ?? 1280

        case .socks5:
            ob["type"] = "socks"
            ob["version"] = "5"
            if let u = node.username, !u.isEmpty { ob["username"] = u }
            if let p = node.password, !p.isEmpty { ob["password"] = p }

        case .http:
            ob["type"] = "http"
            if let u = node.username, !u.isEmpty { ob["username"] = u }
            if let p = node.password, !p.isEmpty { ob["password"] = p }
            attachTls(to: &ob, node: node, isQuic: false)
        }

        return ob
    }

    private static func attachTls(to ob: inout [String: Any], node: ProxyNode, isQuic: Bool, forceTls: Bool = false) {
        guard forceTls || node.tlsEnabled || node.realityPublicKey != nil else { return }
        var tls: [String: Any] = ["enabled": true]
        if let sni = node.sni, !sni.isEmpty {
            tls["server_name"] = sni
        }
        if node.allowInsecure {
            tls["insecure"] = true
        }
        if let alpn = node.alpn, !alpn.isEmpty {
            tls["alpn"] = alpn
        }
        if let pbk = node.realityPublicKey, !pbk.isEmpty {
            var reality: [String: Any] = ["enabled": true, "public_key": pbk]
            if let sid = node.realityShortId, !sid.isEmpty { reality["short_id"] = sid }
            tls["reality"] = reality
            tls["utls"] = ["enabled": true, "fingerprint": node.fingerprint ?? "chrome"]
        } else if !isQuic, let fp = node.fingerprint, !fp.isEmpty {
            tls["utls"] = ["enabled": true, "fingerprint": fp]
        }
        ob["tls"] = tls
    }

    private static func attachTransport(to ob: inout [String: Any], node: ProxyNode) {
        guard let t = node.transport?.lowercased(), !t.isEmpty, t != "tcp", t != "raw" else { return }
        if t == "ws" {
            var ws: [String: Any] = ["type": "ws", "path": node.transportPath ?? "/"]
            if let h = node.transportHost, !h.isEmpty {
                ws["headers"] = ["Host": h]
            }
            ob["transport"] = ws
        } else if t == "grpc" {
            ob["transport"] = ["type": "grpc", "service_name": node.serviceName ?? ""]
        } else if t == "http" || t == "h2" {
            var h: [String: Any] = ["type": "http", "path": node.transportPath ?? "/"]
            if let host = node.transportHost, !host.isEmpty {
                h["host"] = [host]
            }
            ob["transport"] = h
        }
    }

    private static func stripPortFromCidr(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.contains("/") { return trimmed }
        if let colon = trimmed.firstIndex(of: ":"), !trimmed.contains("::") {
            let ip = String(trimmed[..<colon])
            return "\(ip)/32"
        }
        return "\(trimmed)/32"
    }
}
