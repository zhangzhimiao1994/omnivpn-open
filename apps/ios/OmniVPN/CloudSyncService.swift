import CryptoKit
import Foundation

/// 六端端到端零知识加密云同步服务（与 @omnivpn/core 的 omnivpn-vault-v1 协议 100% 互通）
/// 采用 PBKDF2-HMAC-SHA256 (100,000 次迭代) + AES-256-GCM
enum CloudSyncService {
    struct SyncStatusCheck {
        let configured: Bool
        let canPush: Bool
        let canPull: Bool
        let reason: String?
    }

    struct EncryptedVaultEnvelope: Codable {
        var format: String
        var salt: String
        var iv: String
        var ciphertext: String
        var updatedAt: Int64
        var deviceId: String
        var devicePlatform: String
    }

    enum SyncError: LocalizedError {
        case message(String)
        var errorDescription: String? {
            if case .message(let m) = self { return m }
            return nil
        }
    }

    // MARK: - 配置就绪状态检查

    static func checkConfig(_ sync: SyncSettings) -> SyncStatusCheck {
        if sync.encryptionPassphrase.trimmingCharacters(in: .whitespacesAndNewlines).count < 4 {
            return SyncStatusCheck(
                configured: false,
                canPush: false,
                canPull: false,
                reason: L10n.t("请先设置至少 4 位的端到端加密口令", "Set an encryption passphrase (at least 4 characters)")
            )
        }
        switch sync.provider {
        case .gist:
            if sync.token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return SyncStatusCheck(
                    configured: false,
                    canPush: false,
                    canPull: false,
                    reason: L10n.t("请填写具有 gist 权限的 GitHub Token", "Enter a GitHub token with 'gist' scope")
                )
            }
            let gid = sync.vaultId.trimmingCharacters(in: .whitespacesAndNewlines)
            if gid.isEmpty || gid == "default" {
                return SyncStatusCheck(
                    configured: true,
                    canPush: true,
                    canPull: false,
                    reason: L10n.t("尚未生成 Gist ID，请先点「加密推送」或扫码导入配对码", "Tap Push first to create a Gist, or scan a pairing QR")
                )
            }
            return SyncStatusCheck(configured: true, canPush: true, canPull: true, reason: nil)

        case .webdav:
            if sync.endpoint.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return SyncStatusCheck(
                    configured: false,
                    canPush: false,
                    canPull: false,
                    reason: L10n.t("请填写 WebDAV 目录地址", "Enter your WebDAV folder URL")
                )
            }
            if sync.username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                sync.token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return SyncStatusCheck(
                    configured: false,
                    canPush: false,
                    canPull: false,
                    reason: L10n.t("请填写 WebDAV 用户名与应用密码", "Enter WebDAV username and app password")
                )
            }
            return SyncStatusCheck(configured: true, canPush: true, canPull: true, reason: nil)

        case .omnisync:
            let ep = sync.endpoint.trimmingCharacters(in: .whitespacesAndNewlines)
            if ep.isEmpty {
                return SyncStatusCheck(
                    configured: false,
                    canPush: false,
                    canPull: false,
                    reason: L10n.t("请填写 OmniSync 服务端地址", "Enter your OmniSync server URL")
                )
            }
            if ep.contains("127.0.0.1") || ep.lowercased().contains("localhost") {
                return SyncStatusCheck(
                    configured: false,
                    canPush: false,
                    canPull: false,
                    reason: L10n.t("手机端无法连接 127.0.0.1，请改用 GitHub Gist / WebDAV 或填写局域网/公网地址", "127.0.0.1 is unreachable on mobile; use GitHub Gist, WebDAV, or a LAN/public host")
                )
            }
            return SyncStatusCheck(configured: true, canPush: true, canPull: true, reason: nil)
        }
    }

    // MARK: - PBKDF2-HMAC-SHA256 + AES-256-GCM 零知识加解密

    static func deriveAesKey(passphrase: String, salt: Data) throws -> SymmetricKey {
        guard let passData = passphrase.data(using: .utf8) else {
            throw SyncError.message("加密口令编码失败")
        }
        // RFC 8018 PBKDF2-HMAC-SHA256 (dkLen = 32 == hLen, 仅需 Block #1)
        let prfKey = SymmetricKey(data: passData)
        var initial = Data(salt)
        initial.append(contentsOf: [0x00, 0x00, 0x00, 0x01])
        var u = Data(HMAC<SHA256>.authenticationCode(for: initial, using: prfKey))
        var derived = [UInt8](u)
        for _ in 1..<100_000 {
            u = Data(HMAC<SHA256>.authenticationCode(for: u, using: prfKey))
            u.withUnsafeBytes { rawBuf in
                let ptr = rawBuf.bindMemory(to: UInt8.self)
                for idx in 0..<32 {
                    derived[idx] ^= ptr[idx]
                }
            }
        }
        return SymmetricKey(data: Data(derived))
    }

    static func encryptData(_ plaintext: Data, passphrase: String, deviceId: String) throws -> EncryptedVaultEnvelope {
        guard passphrase.count >= 4 else {
            throw SyncError.message("同步加密口令至少需要 4 个字符")
        }
        let salt = randomBytes(count: 16)
        let iv = randomBytes(count: 12)
        let key = try deriveAesKey(passphrase: passphrase, salt: salt)
        let nonce = try AES.GCM.Nonce(data: iv)
        let sealed = try AES.GCM.seal(plaintext, using: key, nonce: nonce)
        // Web Crypto AES-GCM 输出为 ciphertext || 16-byte tag
        var combinedCipher = Data()
        combinedCipher.append(sealed.ciphertext)
        combinedCipher.append(sealed.tag)

        return EncryptedVaultEnvelope(
            format: "omnivpn-vault-v1",
            salt: salt.base64EncodedString(),
            iv: iv.base64EncodedString(),
            ciphertext: combinedCipher.base64EncodedString(),
            updatedAt: Int64(Date().timeIntervalSince1970 * 1000),
            deviceId: deviceId,
            devicePlatform: "ios"
        )
    }

    static func decryptEnvelope(_ envelope: EncryptedVaultEnvelope, passphrase: String) throws -> Data {
        guard envelope.format == "omnivpn-vault-v1" else {
            throw SyncError.message("不支持的同步密文版本")
        }
        guard let salt = Data(base64Encoded: envelope.salt),
              let iv = Data(base64Encoded: envelope.iv),
              let combined = Data(base64Encoded: envelope.ciphertext),
              combined.count > 16 else {
            throw SyncError.message("云端同步数据格式损坏")
        }
        do {
            let key = try deriveAesKey(passphrase: passphrase, salt: salt)
            let nonce = try AES.GCM.Nonce(data: iv)
            let cipher = combined.prefix(combined.count - 16)
            let tag = combined.suffix(16)
            let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: cipher, tag: tag)
            return try AES.GCM.open(box, using: key)
        } catch {
            throw SyncError.message("解密失败：端到端加密口令不匹配，或云端同步数据已损坏")
        }
    }

    // MARK: - 推送与拉取（兼容多端 SyncPayload JSON）

    static func pushVault(
        sync: SyncSettings,
        nodes: [ProxyNode],
        subscriptions: [SubscriptionItem],
        rules: [RoutingRuleItem]
    ) async throws -> (vaultId: String, message: String) {
        let check = checkConfig(sync)
        guard check.canPush else {
            throw SyncError.message(check.reason ?? "请先完善云同步配置")
        }

        let payloadObj: [String: Any] = [
            "schemaVersion": 1,
            "updatedAt": Int64(Date().timeIntervalSince1970 * 1000),
            "deviceId": sync.deviceId,
            "devicePlatform": "ios",
            "subscriptions": subscriptions.map { [
                "id": $0.id,
                "name": $0.name,
                "url": $0.url,
                "updatedAt": Int64($0.updatedAt * 1000),
                "nodeCount": $0.nodeCount,
            ] },
            "nodes": nodes.map(nodeToCrossPlatformDict),
            "proxyGroups": [],
            "chains": [],
            "hostedServers": [],
            "rules": rules.map { [
                "id": $0.id,
                "type": $0.type.rawValue,
                "value": $0.value,
                "target": $0.target.rawValue,
                "enabled": $0.enabled,
            ] },
            "rewrites": [],
            "overrideScripts": [],
            "scenarios": [],
        ]
        let plaintext = try JSONSerialization.data(withJSONObject: payloadObj)
        let passphrase = sync.encryptionPassphrase
        let deviceId = sync.deviceId
        let envelope = try await Task.detached(priority: .userInitiated) {
            try CloudSyncService.encryptData(plaintext, passphrase: passphrase, deviceId: deviceId)
        }.value
        let envelopeData = try JSONEncoder().encode(envelope)
        let envelopeStr = String(data: envelopeData, encoding: .utf8) ?? "{}"

        switch sync.provider {
        case .omnisync:
            let base = sync.endpoint.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            let vid = sync.vaultId.isEmpty ? "default" : sync.vaultId
            guard let url = URL(string: "\(base)/api/vault/\(vid)") else { throw SyncError.message("OmniSync 地址格式无效") }
            var headers = ["Content-Type": "application/json"]
            if !sync.token.isEmpty { headers["Authorization"] = "Bearer \(sync.token)" }
            let res = try await performHttp(url: url, method: "PUT", headers: headers, body: envelopeData)
            guard (200...299).contains(res.status) else {
                throw SyncError.message(formatHttpError(provider: "OmniSync", action: "推送", status: res.status))
            }
            return (vid, "已加密推送到 OmniSync 中枢")

        case .webdav:
            let base = sync.endpoint.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            guard let url = URL(string: "\(base)/omnivpn-vault.json") else { throw SyncError.message("WebDAV 地址格式无效") }
            let auth = Data("\(sync.username):\(sync.token)".utf8).base64EncodedString()
            let headers = ["Content-Type": "application/json", "Authorization": "Basic \(auth)"]
            let res = try await performHttp(url: url, method: "PUT", headers: headers, body: envelopeData)
            guard (200...299).contains(res.status) else {
                throw SyncError.message(formatHttpError(provider: "WebDAV", action: "推送", status: res.status))
            }
            return (sync.vaultId, "已加密推送到 WebDAV 网盘")

        case .gist:
            let existingId = sync.vaultId.trimmingCharacters(in: .whitespacesAndNewlines)
            let isCreate = existingId.isEmpty || existingId == "default"
            let urlStr = isCreate ? "https://api.github.com/gists" : "https://api.github.com/gists/\(existingId)"
            guard let url = URL(string: urlStr) else { throw SyncError.message("GitHub Gist 地址无效") }
            var bodyObj: [String: Any] = [
                "files": ["omnivpn-vault.json": ["content": envelopeStr]],
            ]
            if isCreate {
                bodyObj["description"] = "OmniVPN Encrypted Multi-Device Sync Vault"
                bodyObj["public"] = false
            }
            let bodyData = try JSONSerialization.data(withJSONObject: bodyObj)
            let headers = [
                "Content-Type": "application/json",
                "Accept": "application/vnd.github+json",
                "Authorization": "Bearer \(sync.token.trimmingCharacters(in: .whitespacesAndNewlines))",
            ]
            let res = try await performHttp(url: url, method: isCreate ? "POST" : "PATCH", headers: headers, body: bodyData)
            guard (200...299).contains(res.status) else {
                throw SyncError.message(formatHttpError(provider: "GitHub Gist", action: "推送", status: res.status))
            }
            var outId = existingId
            if let parsed = (try? JSONSerialization.jsonObject(with: res.data)) as? [String: Any],
               let created = parsed["id"] as? String, !created.isEmpty {
                outId = created
            }
            return (outId, isCreate ? "已自动创建私有 Gist (\(outId)) 并加密推送" : "已加密推送到 GitHub Gist")
        }
    }

    static func pullVault(sync: SyncSettings) async throws -> (nodes: [ProxyNode], subscriptions: [SubscriptionItem], rules: [RoutingRuleItem]) {
        let check = checkConfig(sync)
        guard check.canPull else {
            throw SyncError.message(check.reason ?? "请先完善云同步配置")
        }

        let envelopeData: Data
        switch sync.provider {
        case .omnisync:
            let base = sync.endpoint.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            let vid = sync.vaultId.isEmpty ? "default" : sync.vaultId
            guard let url = URL(string: "\(base)/api/vault/\(vid)") else { throw SyncError.message("OmniSync 地址格式无效") }
            var headers: [String: String] = [:]
            if !sync.token.isEmpty { headers["Authorization"] = "Bearer \(sync.token)" }
            let res = try await performHttp(url: url, method: "GET", headers: headers, body: nil)
            guard (200...299).contains(res.status) else {
                throw SyncError.message(formatHttpError(provider: "OmniSync", action: "拉取", status: res.status))
            }
            envelopeData = res.data

        case .webdav:
            let base = sync.endpoint.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            guard let url = URL(string: "\(base)/omnivpn-vault.json") else { throw SyncError.message("WebDAV 地址格式无效") }
            let auth = Data("\(sync.username):\(sync.token)".utf8).base64EncodedString()
            let res = try await performHttp(url: url, method: "GET", headers: ["Authorization": "Basic \(auth)"], body: nil)
            guard (200...299).contains(res.status) else {
                throw SyncError.message(formatHttpError(provider: "WebDAV", action: "拉取", status: res.status))
            }
            envelopeData = res.data

        case .gist:
            let gid = sync.vaultId.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let url = URL(string: "https://api.github.com/gists/\(gid)") else { throw SyncError.message("Gist ID 无效") }
            let headers = [
                "Accept": "application/vnd.github+json",
                "Authorization": "Bearer \(sync.token.trimmingCharacters(in: .whitespacesAndNewlines))",
            ]
            let res = try await performHttp(url: url, method: "GET", headers: headers, body: nil)
            guard (200...299).contains(res.status) else {
                throw SyncError.message(formatHttpError(provider: "GitHub Gist", action: "拉取", status: res.status))
            }
            guard let gist = (try? JSONSerialization.jsonObject(with: res.data)) as? [String: Any],
                  let files = gist["files"] as? [String: Any],
                  let vaultFile = files["omnivpn-vault.json"] as? [String: Any],
                  let content = vaultFile["content"] as? String,
                  let data = content.data(using: .utf8) else {
                throw SyncError.message("Gist 中未找到 omnivpn-vault.json")
            }
            envelopeData = data
        }

        let envelope = try JSONDecoder().decode(EncryptedVaultEnvelope.self, from: envelopeData)
        let passphrase = sync.encryptionPassphrase
        let plainData = try await Task.detached(priority: .userInitiated) {
            try CloudSyncService.decryptEnvelope(envelope, passphrase: passphrase)
        }.value
        guard let root = (try? JSONSerialization.jsonObject(with: plainData)) as? [String: Any] else {
            throw SyncError.message(L10n.t("同步明文 JSON 解析失败", "Failed to parse decrypted vault JSON"))
        }

        let rawNodes = (root["nodes"] as? [[String: Any]]) ?? []
        let parsedNodes = rawNodes.compactMap(crossPlatformDictToNode)

        let rawSubs = (root["subscriptions"] as? [[String: Any]]) ?? []
        let parsedSubs: [SubscriptionItem] = rawSubs.compactMap { s in
            guard let id = s["id"] as? String, let url = s["url"] as? String else { return nil }
            let name = (s["name"] as? String) ?? "云端订阅"
            let count = (s["nodeCount"] as? Int) ?? 0
            return SubscriptionItem(id: id, name: name, url: url, nodeCount: count)
        }

        let rawRules = (root["rules"] as? [[String: Any]]) ?? []
        let parsedRules: [RoutingRuleItem] = rawRules.compactMap { r in
            guard let typeStr = r["type"] as? String,
                  let type = RoutingRuleType(rawValue: typeStr),
                  let val = r["value"] as? String,
                  let targetStr = r["target"] as? String,
                  let target = RoutingRuleTarget(rawValue: targetStr) else { return nil }
            return RoutingRuleItem(
                id: (r["id"] as? String) ?? UUID().uuidString,
                type: type,
                value: val,
                target: target,
                enabled: (r["enabled"] as? Bool) ?? true
            )
        }

        return (parsedNodes, parsedSubs, parsedRules)
    }

    // MARK: - 多端节点字典映射

    private static func nodeToCrossPlatformDict(_ n: ProxyNode) -> [String: Any] {
        var d: [String: Any] = [
            "id": n.id,
            "name": n.name,
            "protocol": n.protocol.rawValue,
            "server": n.server,
            "port": n.port,
        ]
        if let v = n.uuid { d["uuid"] = v }
        if let v = n.password { d["password"] = v }
        if let v = n.username { d["username"] = v }
        if let v = n.method { d["method"] = v }
        if let v = n.flow { d["flow"] = v }
        if n.tlsEnabled || n.realityPublicKey != nil {
            var tls: [String: Any] = ["enabled": true, "allowInsecure": n.allowInsecure]
            if let sni = n.sni { tls["sni"] = sni }
            if let fp = n.fingerprint { tls["fingerprint"] = fp }
            if let pbk = n.realityPublicKey {
                tls["reality"] = ["publicKey": pbk, "shortId": n.realityShortId ?? ""]
            }
            d["tls"] = tls
        }
        if let t = n.transport {
            var trans: [String: Any] = ["type": t]
            if let p = n.transportPath { trans["path"] = p }
            if let h = n.transportHost { trans["host"] = h }
            if let s = n.serviceName { trans["serviceName"] = s }
            d["transport"] = trans
        }
        if let obfs = n.obfsType {
            d["hysteria2"] = ["obfs": obfs, "obfsPassword": n.obfsPassword ?? ""]
        }
        if let priv = n.wgPrivateKey {
            d["wireguard"] = [
                "privateKey": priv,
                "publicKey": n.wgPublicKey ?? "",
                "address": [n.wgAddress ?? "10.0.0.2/32"],
                "mtu": n.wgMtu ?? 1280,
            ]
        }
        return d
    }

    private static func crossPlatformDictToNode(_ d: [String: Any]) -> ProxyNode? {
        guard let protoStr = d["protocol"] as? String,
              let proto = ProxyProtocol(rawValue: protoStr),
              let server = d["server"] as? String, !server.isEmpty,
              let port = (d["port"] as? NSNumber)?.intValue else { return nil }
        let tls = d["tls"] as? [String: Any]
        let reality = tls?["reality"] as? [String: Any]
        let trans = d["transport"] as? [String: Any]
        let hy2 = d["hysteria2"] as? [String: Any]
        let wg = d["wireguard"] as? [String: Any]
        let wgAddrs = wg?["address"] as? [String]

        return ProxyNode(
            id: (d["id"] as? String) ?? UUID().uuidString,
            name: (d["name"] as? String) ?? "\(proto.shortBadge)-\(server)",
            protocol: proto,
            server: server,
            port: port,
            uuid: d["uuid"] as? String,
            password: d["password"] as? String,
            username: d["username"] as? String,
            method: d["method"] as? String,
            flow: d["flow"] as? String,
            tlsEnabled: (tls?["enabled"] as? Bool) ?? false,
            sni: tls?["sni"] as? String,
            allowInsecure: (tls?["allowInsecure"] as? Bool) ?? false,
            alpn: tls?["alpn"] as? [String],
            fingerprint: tls?["fingerprint"] as? String,
            realityPublicKey: reality?["publicKey"] as? String,
            realityShortId: reality?["shortId"] as? String,
            transport: trans?["type"] as? String,
            transportPath: trans?["path"] as? String,
            transportHost: trans?["host"] as? String,
            serviceName: trans?["serviceName"] as? String,
            obfsType: hy2?["obfs"] as? String,
            obfsPassword: hy2?["obfsPassword"] as? String,
            wgPrivateKey: wg?["privateKey"] as? String,
            wgPublicKey: wg?["publicKey"] as? String,
            wgAddress: wgAddrs?.first,
            wgMtu: (wg?["mtu"] as? NSNumber)?.intValue
        )
    }

    private static func performHttp(
        url: URL,
        method: String,
        headers: [String: String],
        body: Data?
    ) async throws -> (status: Int, data: Data) {
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = method
        for (k, v) in headers { req.setValue(v, forHTTPHeaderField: k) }
        req.httpBody = body
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            return (code, data)
        } catch {
            throw SyncError.message("无法连接同步服务器（请检查网络或服务端地址：\(error.localizedDescription)）")
        }
    }

    private static func formatHttpError(provider: String, action: String, status: Int) -> String {
        switch status {
        case 0: return L10n.t("\(provider)\(action)失败：无法连接服务器，请检查网络与地址", "\(provider) sync failed: server unreachable")
        case 401, 403: return L10n.t("\(provider)\(action)失败：认证失败（HTTP \(status)），请检查 Token 或账号应用密码", "\(provider) auth failed (HTTP \(status)): check token or credentials")
        case 404: return L10n.t("\(provider)\(action)失败：云端尚未找到同步文件（HTTP 404），请先点「加密推送」", "\(provider) vault not found (HTTP 404): push from a configured device first")
        case 409: return L10n.t("\(provider)\(action)失败：目标目录不存在（HTTP 409），请先在网盘新建目录", "\(provider) folder missing (HTTP 409): create target folder first")
        default: return L10n.t("\(provider)\(action)失败：HTTP \(status)", "\(provider) sync failed: HTTP \(status)")
        }
    }

    private static func randomBytes(count: Int) -> Data {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return Data(bytes)
    }
}
