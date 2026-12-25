import Foundation

/// 纯 Swift 多协议节点、订阅与跨端同步配对码解析器（与 @omnivpn/core 协议格式保持互通）
enum NodeUriParser {
    // MARK: - 跨端同步配对码 (omnivpn-sync://)

    static func encodeSyncPairingUri(_ sync: SyncSettings) -> String {
        let payload: [String: Any] = [
            "v": 1,
            "provider": sync.provider.rawValue,
            "endpoint": sync.endpoint,
            "username": sync.username,
            "token": sync.token,
            "vaultId": sync.vaultId,
            "encryptionPassphrase": sync.encryptionPassphrase,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload) else {
            return ""
        }
        return "omnivpn-sync://\(data.base64EncodedString())"
    }

    static func decodeSyncPairingUri(_ raw: String) -> SyncSettings? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("omnivpn-sync://") else { return nil }
        let b64 = String(trimmed.dropFirst("omnivpn-sync://".count)).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = decodeBase64Flexible(b64),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let providerRaw = obj["provider"] as? String,
              let provider = SyncProvider(rawValue: providerRaw) else {
            return nil
        }
        var settings = SyncSettings()
        settings.enabled = true
        settings.provider = provider
        settings.endpoint = (obj["endpoint"] as? String) ?? ""
        settings.username = (obj["username"] as? String) ?? ""
        settings.token = (obj["token"] as? String) ?? ""
        settings.vaultId = (obj["vaultId"] as? String) ?? ""
        settings.encryptionPassphrase = (obj["encryptionPassphrase"] as? String) ?? ""
        return settings
    }

    // MARK: - 批量文本 / Base64 / JSON / YAML 节点解析

    static func parseContent(_ raw: String, subscriptionId: String? = nil) -> [ProxyNode] {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }

        // 1. 尝试 sing-box JSON (outbounds 数组)
        if trimmed.hasPrefix("{"), let jsonNodes = parseSingBoxJson(trimmed, subscriptionId: subscriptionId), !jsonNodes.isEmpty {
            return deduplicate(jsonNodes)
        }

        // 2. 尝试基础 Clash YAML (proxies: 块)
        if trimmed.contains("proxies:") {
            let yamlNodes = parseBasicClashYaml(trimmed, subscriptionId: subscriptionId)
            if !yamlNodes.isEmpty {
                return deduplicate(yamlNodes)
            }
        }

        // 3. 逐行解析 URI；若未解析出结果则尝试整段 Base64 解码后再逐行解析
        let directNodes = parseLines(trimmed, subscriptionId: subscriptionId)
        if !directNodes.isEmpty {
            return deduplicate(directNodes)
        }

        if let decodedData = decodeBase64Flexible(trimmed),
           let decodedStr = String(data: decodedData, encoding: .utf8) {
            let b64Nodes = parseLines(decodedStr, subscriptionId: subscriptionId)
            if !b64Nodes.isEmpty {
                return deduplicate(b64Nodes)
            }
        }

        return []
    }

    private static func parseLines(_ text: String, subscriptionId: String?) -> [ProxyNode] {
        var result: [ProxyNode] = []
        for line in text.components(separatedBy: .newlines) {
            let t = line.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !t.isEmpty, !t.hasPrefix("#") else { continue }
            if var node = parseSingleUri(t) {
                node.subscriptionId = subscriptionId
                result.append(node)
            }
        }
        return result
    }

    static func parseSingleUri(_ raw: String) -> ProxyNode? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = s.lowercased()
        if lower.hasPrefix("vless://") { return parseVless(s) }
        if lower.hasPrefix("vmess://") { return parseVmess(s) }
        if lower.hasPrefix("trojan://") { return parseTrojan(s) }
        if lower.hasPrefix("ss://") { return parseShadowsocks(s) }
        if lower.hasPrefix("hy2://") || lower.hasPrefix("hysteria2://") { return parseHysteria2(s) }
        if lower.hasPrefix("tuic://") { return parseTuic(s) }
        if lower.hasPrefix("anytls://") { return parseAnyTls(s) }
        if lower.hasPrefix("wireguard://") || lower.hasPrefix("wg://") { return parseWireGuard(s) }
        if lower.hasPrefix("socks5://") || lower.hasPrefix("socks://") { return parseSocks5(s) }
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") {
            // 仅当带认证或显式端口的代理 URI 时才作为 HTTP 代理（避免误把普通网页/订阅 URL 当节点）
            return parseHttpProxy(s)
        }
        return nil
    }

    // MARK: - 各协议解析实现

    private static func parseVless(_ uri: String) -> ProxyNode? {
        guard let comp = URLComponents(string: uri),
              let host = comp.host, !host.isEmpty else { return nil }
        let port = comp.port ?? 443
        let uuid = (comp.user ?? "").removingPercentEncoding ?? (comp.user ?? "")
        guard !uuid.isEmpty else { return nil }
        let q = queryMap(comp)
        let name = decodedFragment(comp) ?? "VLESS-\(host)"
        let security = (q["security"] ?? "").lowercased()
        let isTls = security == "tls" || security == "reality"
        let sni = nonEmpty(q["sni"]) ?? nonEmpty(q["peer"]) ?? nonEmpty(q["host"])
        let pbk = nonEmpty(q["pbk"])
        let sid = nonEmpty(q["sid"])
        let fp = nonEmpty(q["fp"])
        let transport = nonEmpty(q["type"])?.lowercased()
        return ProxyNode(
            name: name,
            protocol: .vless,
            server: host,
            port: port,
            uuid: uuid,
            flow: nonEmpty(q["flow"]),
            tlsEnabled: isTls,
            sni: sni,
            allowInsecure: q["allowInsecure"] == "1" || q["insecure"] == "1",
            alpn: splitCsv(q["alpn"]),
            fingerprint: fp,
            realityPublicKey: pbk,
            realityShortId: sid,
            transport: transport,
            transportPath: nonEmpty(q["path"]),
            transportHost: nonEmpty(q["host"]),
            serviceName: nonEmpty(q["serviceName"]) ?? nonEmpty(q["servicename"])
        )
    }

    private static func parseVmess(_ uri: String) -> ProxyNode? {
        let body = String(uri.dropFirst("vmess://".count)).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let data = decodeBase64Flexible(body),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let host = json["add"] as? String, !host.isEmpty,
              let uuid = json["id"] as? String, !uuid.isEmpty else { return nil }
        let port = intValue(json["port"]) ?? 443
        let name = nonEmpty(json["ps"] as? String) ?? "VMess-\(host)"
        let tls = ((json["tls"] as? String) ?? "").lowercased() == "tls"
        let net = nonEmpty((json["net"] as? String)?.lowercased())
        let aid = intValue(json["aid"]) ?? 0
        return ProxyNode(
            name: name,
            protocol: .vmess,
            server: host,
            port: port,
            uuid: uuid,
            method: nonEmpty(json["scy"] as? String) ?? "auto",
            alterId: aid,
            tlsEnabled: tls,
            sni: nonEmpty(json["sni"] as? String) ?? nonEmpty(json["host"] as? String),
            allowInsecure: (json["skip-cert-verify"] as? Bool) ?? false,
            alpn: splitCsv(json["alpn"] as? String),
            fingerprint: nonEmpty(json["fp"] as? String),
            transport: net,
            transportPath: nonEmpty(json["path"] as? String),
            transportHost: nonEmpty(json["host"] as? String),
            serviceName: nonEmpty(json["path"] as? String)
        )
    }

    private static func parseTrojan(_ uri: String) -> ProxyNode? {
        guard let comp = URLComponents(string: uri),
              let host = comp.host, !host.isEmpty else { return nil }
        let port = comp.port ?? 443
        let password = (comp.user ?? "").removingPercentEncoding ?? (comp.user ?? "")
        guard !password.isEmpty else { return nil }
        let q = queryMap(comp)
        let name = decodedFragment(comp) ?? "Trojan-\(host)"
        return ProxyNode(
            name: name,
            protocol: .trojan,
            server: host,
            port: port,
            password: password,
            tlsEnabled: true,
            sni: nonEmpty(q["sni"]) ?? nonEmpty(q["peer"]) ?? host,
            allowInsecure: q["allowInsecure"] == "1" || q["insecure"] == "1",
            alpn: splitCsv(q["alpn"]),
            fingerprint: nonEmpty(q["fp"]),
            transport: nonEmpty(q["type"])?.lowercased(),
            transportPath: nonEmpty(q["path"]),
            transportHost: nonEmpty(q["host"]),
            serviceName: nonEmpty(q["serviceName"])
        )
    }

    private static func parseShadowsocks(_ uri: String) -> ProxyNode? {
        var rawBody = String(uri.dropFirst("ss://".count))
        var remark: String? = nil
        if let hashIdx = rawBody.firstIndex(of: "#") {
            remark = String(rawBody[rawBody.index(after: hashIdx)...]).removingPercentEncoding
            rawBody = String(rawBody[..<hashIdx])
        }
        if let qIdx = rawBody.firstIndex(of: "?") {
            rawBody = String(rawBody[..<qIdx])
        }

        // SIP002: base64(method:password)@host:port 或 method:password@host:port
        if let atIdx = rawBody.lastIndex(of: "@") {
            let userPart = String(rawBody[..<atIdx])
            let hostPart = String(rawBody[rawBody.index(after: atIdx)...])
            let decodedUser: String
            if userPart.contains(":") {
                decodedUser = userPart.removingPercentEncoding ?? userPart
            } else if let d = decodeBase64Flexible(userPart), let s = String(data: d, encoding: .utf8) {
                decodedUser = s
            } else {
                return nil
            }
            guard let colon = decodedUser.firstIndex(of: ":"),
                  let (host, port) = splitHostPort(hostPart) else { return nil }
            let method = String(decodedUser[..<colon])
            let password = String(decodedUser[decodedUser.index(after: colon)...])
            return ProxyNode(
                name: nonEmpty(remark) ?? "SS-\(host)",
                protocol: .shadowsocks,
                server: host,
                port: port,
                password: password,
                method: method
            )
        }

        // Legacy: base64(method:password@host:port)
        if let d = decodeBase64Flexible(rawBody), let full = String(data: d, encoding: .utf8),
           let atIdx = full.lastIndex(of: "@") {
            let userPart = String(full[..<atIdx])
            let hostPart = String(full[full.index(after: atIdx)...])
            guard let colon = userPart.firstIndex(of: ":"),
                  let (host, port) = splitHostPort(hostPart) else { return nil }
            return ProxyNode(
                name: nonEmpty(remark) ?? "SS-\(host)",
                protocol: .shadowsocks,
                server: host,
                port: port,
                password: String(userPart[userPart.index(after: colon)...]),
                method: String(userPart[..<colon])
            )
        }
        return nil
    }

    private static func parseHysteria2(_ uri: String) -> ProxyNode? {
        let normalized = uri.lowercased().hasPrefix("hy2://")
            ? "hysteria2://" + uri.dropFirst("hy2://".count)
            : uri
        guard let comp = URLComponents(string: normalized),
              let host = comp.host, !host.isEmpty else { return nil }
        let port = comp.port ?? 443
        let password = (comp.user ?? "").removingPercentEncoding ?? (comp.user ?? "")
        guard !password.isEmpty else { return nil }
        let q = queryMap(comp)
        let name = decodedFragment(comp) ?? "Hy2-\(host)"
        return ProxyNode(
            name: name,
            protocol: .hysteria2,
            server: host,
            port: port,
            password: password,
            tlsEnabled: true,
            sni: nonEmpty(q["sni"]) ?? host,
            allowInsecure: q["insecure"] == "1" || q["allowInsecure"] == "1",
            obfsType: nonEmpty(q["obfs"]),
            obfsPassword: nonEmpty(q["obfs-password"])
        )
    }

    private static func parseTuic(_ uri: String) -> ProxyNode? {
        guard let comp = URLComponents(string: uri),
              let host = comp.host, !host.isEmpty else { return nil }
        let port = comp.port ?? 443
        let uuid = (comp.user ?? "").removingPercentEncoding ?? (comp.user ?? "")
        let password = (comp.password ?? "").removingPercentEncoding ?? (comp.password ?? "")
        guard !uuid.isEmpty else { return nil }
        let q = queryMap(comp)
        let name = decodedFragment(comp) ?? "TUIC-\(host)"
        return ProxyNode(
            name: name,
            protocol: .tuic,
            server: host,
            port: port,
            uuid: uuid,
            password: password,
            tlsEnabled: true,
            sni: nonEmpty(q["sni"]) ?? host,
            allowInsecure: q["allow_insecure"] == "1" || q["insecure"] == "1",
            alpn: splitCsv(q["alpn"]) ?? ["h3"],
            congestionControl: nonEmpty(q["congestion_control"]) ?? "bbr"
        )
    }

    private static func parseAnyTls(_ uri: String) -> ProxyNode? {
        guard let comp = URLComponents(string: uri),
              let host = comp.host, !host.isEmpty else { return nil }
        let port = comp.port ?? 443
        let password = (comp.user ?? "").removingPercentEncoding ?? (comp.user ?? "")
        guard !password.isEmpty else { return nil }
        let q = queryMap(comp)
        let name = decodedFragment(comp) ?? "AnyTLS-\(host)"
        return ProxyNode(
            name: name,
            protocol: .anytls,
            server: host,
            port: port,
            password: password,
            tlsEnabled: true,
            sni: nonEmpty(q["sni"]) ?? host,
            allowInsecure: q["insecure"] == "1"
        )
    }

    private static func parseWireGuard(_ uri: String) -> ProxyNode? {
        guard let comp = URLComponents(string: uri),
              let host = comp.host, !host.isEmpty else { return nil }
        let port = comp.port ?? 51820
        let privKey = (comp.user ?? "").removingPercentEncoding ?? (comp.user ?? "")
        let q = queryMap(comp)
        guard !privKey.isEmpty, let pubKey = nonEmpty(q["publickey"] ?? q["public_key"]) else { return nil }
        let name = decodedFragment(comp) ?? "WG-\(host)"
        return ProxyNode(
            name: name,
            protocol: .wireguard,
            server: host,
            port: port,
            wgPrivateKey: privKey,
            wgPublicKey: pubKey,
            wgAddress: nonEmpty(q["address"]) ?? "10.0.0.2/32",
            wgMtu: q["mtu"].flatMap(Int.init) ?? 1280
        )
    }

    private static func parseSocks5(_ uri: String) -> ProxyNode? {
        guard let comp = URLComponents(string: uri),
              let host = comp.host, !host.isEmpty else { return nil }
        let port = comp.port ?? 1080
        let name = decodedFragment(comp) ?? "SOCKS5-\(host)"
        return ProxyNode(
            name: name,
            protocol: .socks5,
            server: host,
            port: port,
            password: comp.password?.removingPercentEncoding,
            username: comp.user?.removingPercentEncoding
        )
    }

    private static func parseHttpProxy(_ uri: String) -> ProxyNode? {
        guard let comp = URLComponents(string: uri),
              let host = comp.host, !host.isEmpty,
              (comp.user != nil || comp.port != nil),
              comp.path.isEmpty || comp.path == "/" else { return nil }
        let isHttps = comp.scheme?.lowercased() == "https"
        let port = comp.port ?? (isHttps ? 443 : 8080)
        let name = decodedFragment(comp) ?? "HTTP-\(host)"
        return ProxyNode(
            name: name,
            protocol: .http,
            server: host,
            port: port,
            password: comp.password?.removingPercentEncoding,
            username: comp.user?.removingPercentEncoding,
            tlsEnabled: isHttps,
            sni: isHttps ? host : nil
        )
    }

    // MARK: - sing-box JSON / 基础 Clash YAML 解析

    private static func parseSingBoxJson(_ text: String, subscriptionId: String?) -> [ProxyNode]? {
        guard let data = text.data(using: .utf8),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let outbounds = root["outbounds"] as? [[String: Any]] else { return nil }
        var nodes: [ProxyNode] = []
        for ob in outbounds {
            guard let type = (ob["type"] as? String)?.lowercased(),
                  let proto = ProxyProtocol(rawValue: type),
                  let server = ob["server"] as? String, !server.isEmpty,
                  let port = intValue(ob["server_port"]) else { continue }
            let tag = nonEmpty(ob["tag"] as? String) ?? "\(proto.shortBadge)-\(server)"
            let tls = ob["tls"] as? [String: Any]
            let reality = tls?["reality"] as? [String: Any]
            let utls = tls?["utls"] as? [String: Any]
            let trans = ob["transport"] as? [String: Any]
            let obfs = ob["obfs"] as? [String: Any]
            nodes.append(ProxyNode(
                name: tag,
                protocol: proto,
                server: server,
                port: port,
                uuid: ob["uuid"] as? String,
                password: ob["password"] as? String,
                username: ob["username"] as? String,
                method: ob["method"] as? String,
                flow: ob["flow"] as? String,
                tlsEnabled: (tls?["enabled"] as? Bool) ?? false,
                sni: tls?["server_name"] as? String,
                allowInsecure: (tls?["insecure"] as? Bool) ?? false,
                alpn: tls?["alpn"] as? [String],
                fingerprint: utls?["fingerprint"] as? String,
                realityPublicKey: reality?["public_key"] as? String,
                realityShortId: reality?["short_id"] as? String,
                transport: trans?["type"] as? String,
                transportPath: trans?["path"] as? String,
                transportHost: (trans?["headers"] as? [String: String])?["Host"],
                serviceName: trans?["service_name"] as? String,
                obfsType: obfs?["type"] as? String,
                obfsPassword: obfs?["password"] as? String,
                congestionControl: ob["congestion_control"] as? String,
                subscriptionId: subscriptionId
            ))
        }
        return nodes
    }

    private static func parseBasicClashYaml(_ text: String, subscriptionId: String?) -> [ProxyNode] {
        var nodes: [ProxyNode] = []
        let lines = text.components(separatedBy: .newlines)
        var inProxies = false
        var current: [String: String] = [:]

        func flushCurrent() {
            guard let server = current["server"], !server.isEmpty,
                  let portStr = current["port"], let port = Int(portStr),
                  let rawType = current["type"]?.lowercased() else {
                current = [:]
                return
            }
            let proto: ProxyProtocol?
            switch rawType {
            case "vless": proto = .vless
            case "vmess": proto = .vmess
            case "trojan": proto = .trojan
            case "ss", "shadowsocks": proto = .shadowsocks
            case "hysteria2", "hy2": proto = .hysteria2
            case "tuic": proto = .tuic
            case "anytls": proto = .anytls
            case "wireguard": proto = .wireguard
            case "socks5": proto = .socks5
            case "http": proto = .http
            default: proto = nil
            }
            if let proto {
                nodes.append(ProxyNode(
                    name: nonEmpty(current["name"]) ?? "\(proto.shortBadge)-\(server)",
                    protocol: proto,
                    server: server,
                    port: port,
                    uuid: nonEmpty(current["uuid"]),
                    password: nonEmpty(current["password"]),
                    username: nonEmpty(current["username"]),
                    method: nonEmpty(current["cipher"]),
                    flow: nonEmpty(current["flow"]),
                    tlsEnabled: current["tls"] == "true" || proto == .trojan || proto == .hysteria2 || proto == .tuic || proto == .anytls,
                    sni: nonEmpty(current["servername"]) ?? nonEmpty(current["sni"]),
                    allowInsecure: current["skip-cert-verify"] == "true",
                    fingerprint: nonEmpty(current["client-fingerprint"]),
                    realityPublicKey: nonEmpty(current["public-key"]),
                    realityShortId: nonEmpty(current["short-id"]),
                    transport: nonEmpty(current["network"]),
                    transportPath: nonEmpty(current["path"]),
                    transportHost: nonEmpty(current["host"]),
                    serviceName: nonEmpty(current["grpc-service-name"]),
                    obfsType: nonEmpty(current["obfs"]),
                    obfsPassword: nonEmpty(current["obfs-password"]),
                    subscriptionId: subscriptionId
                ))
            }
            current = [:]
        }

        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed == "proxies:" {
                inProxies = true
                continue
            }
            if inProxies && !line.hasPrefix(" ") && !line.hasPrefix("\t") && !line.hasPrefix("-") && trimmed.hasSuffix(":") {
                flushCurrent()
                inProxies = false
                continue
            }
            guard inProxies else { continue }
            if trimmed.hasPrefix("- ") {
                flushCurrent()
                let rest = String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespaces)
                // 行内 JSON/Flow-style YAML: - {name: xx, type: ss, ...}
                if rest.hasPrefix("{") && rest.hasSuffix("}") {
                    let inner = String(rest.dropFirst().dropLast())
                    for pair in inner.split(separator: ",") {
                        let kv = pair.split(separator: ":", maxSplits: 1)
                        if kv.count == 2 {
                            let k = kv[0].trimmingCharacters(in: .whitespaces)
                            let v = stripYamlQuotes(String(kv[1]))
                            current[k] = v
                        }
                    }
                    flushCurrent()
                } else if let colon = rest.firstIndex(of: ":") {
                    let k = String(rest[..<colon]).trimmingCharacters(in: .whitespaces)
                    let v = stripYamlQuotes(String(rest[rest.index(after: colon)...]))
                    current[k] = v
                }
            } else if let colon = trimmed.firstIndex(of: ":") {
                let k = String(trimmed[..<colon]).trimmingCharacters(in: .whitespaces)
                let v = stripYamlQuotes(String(trimmed[trimmed.index(after: colon)...]))
                if !v.isEmpty { current[k] = v }
            }
        }
        flushCurrent()
        return nodes
    }

    // MARK: - 通用辅助

    private static func deduplicate(_ nodes: [ProxyNode]) -> [ProxyNode] {
        var seen = Set<String>()
        var out: [ProxyNode] = []
        for n in nodes {
            if seen.insert(n.fingerprintKey).inserted {
                out.append(n)
            }
        }
        return out
    }

    static func decodeBase64Flexible(_ raw: String) -> Data? {
        var s = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
            .replacingOccurrences(of: "\n", with: "")
            .replacingOccurrences(of: "\r", with: "")
        let rem = s.count % 4
        if rem != 0 {
            s += String(repeating: "=", count: 4 - rem)
        }
        return Data(base64Encoded: s)
    }

    private static func queryMap(_ comp: URLComponents) -> [String: String] {
        var map: [String: String] = [:]
        for item in comp.queryItems ?? [] {
            if let v = item.value {
                map[item.name] = v
            }
        }
        return map
    }

    private static func decodedFragment(_ comp: URLComponents) -> String? {
        nonEmpty(comp.fragment?.removingPercentEncoding ?? comp.fragment)
    }

    private static func nonEmpty(_ s: String?) -> String? {
        guard let t = s?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { return nil }
        return t
    }

    private static func splitCsv(_ s: String?) -> [String]? {
        guard let t = nonEmpty(s) else { return nil }
        let items = t.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return items.isEmpty ? nil : items
    }

    private static func intValue(_ any: Any?) -> Int? {
        if let i = any as? Int { return i }
        if let s = any as? String { return Int(s) }
        if let n = any as? NSNumber { return n.intValue }
        return nil
    }

    private static func stripYamlQuotes(_ raw: String) -> String {
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if (t.hasPrefix("\"") && t.hasSuffix("\"")) || (t.hasPrefix("'") && t.hasSuffix("'")) {
            return String(t.dropFirst().dropLast())
        }
        return t
    }

    private static func splitHostPort(_ hostPort: String) -> (String, Int)? {
        if hostPort.hasPrefix("["), let endBracket = hostPort.firstIndex(of: "]") {
            let host = String(hostPort[hostPort.index(after: hostPort.startIndex)..<endBracket])
            let rest = String(hostPort[hostPort.index(after: endBracket)...])
            if rest.hasPrefix(":"), let port = Int(rest.dropFirst()) {
                return (host, port)
            }
            return nil
        }
        guard let colon = hostPort.lastIndex(of: ":") else { return nil }
        let host = String(hostPort[..<colon])
        guard !host.isEmpty, let port = Int(hostPort[hostPort.index(after: colon)...]) else { return nil }
        return (host, port)
    }
}
