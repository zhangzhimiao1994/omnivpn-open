import Foundation
import Network
import SwiftUI
import UIKit

/// iOS 纯原生版全局状态管理器（持久化于 App Group，驱动 TunnelManager、原生测速、订阅与加密云同步）
@MainActor
final class AppStoreState: ObservableObject {
    @Published var nodes: [ProxyNode] = []
    @Published var activeNodeId: String? = nil
    @Published var subscriptions: [SubscriptionItem] = []
    @Published var rules: [RoutingRuleItem] = []
    @Published var settings: IosAppSettings = IosAppSettings()

    @Published var traffic: TrafficSnapshot = TrafficSnapshot()
    @Published var connecting: Bool = false
    @Published var connectionHint: String = ""
    @Published var testingAll: Bool = false
    @Published var syncing: Bool = false
    @Published var logs: [String] = []
    @Published var toastMessage: String? = nil
    @Published var showPrivacySheet: Bool = false
    @Published var selectedTab: Int = 0

    private var pollTimer: Timer?
    private var connectTimeoutTask: Task<Void, Never>?
    private var pendingConnectAfterPrivacy = false

    private var stateFileUrl: URL {
        TunnelManager.shared.sharedDirectory.appendingPathComponent("ios-native-state.json")
    }

    var activeNode: ProxyNode? {
        if let id = activeNodeId, let found = nodes.first(where: { $0.id == id }) {
            return found
        }
        return nodes.first
    }

    init() {
        loadPersistedState()
        settings.onDemandEnabled = TunnelManager.shared.isOnDemandPreferred
        TunnelManager.shared.onError = { [weak self] msg in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.connectTimeoutTask?.cancel()
                self.connectTimeoutTask = nil
                self.connecting = false
                self.connectionHint = ""
                self.traffic.lastError = msg
                self.showToast(msg)
            }
        }
        TunnelManager.shared.onConnectionStateChange = { [weak self] status, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                switch status {
                case .connecting, .reasserting:
                    self.connecting = true
                    self.traffic.connected = false
                    self.connectionHint = L10n.t("正在建立加密隧道...", "Establishing encrypted tunnel...")
                case .connected:
                    self.connectTimeoutTask?.cancel()
                    self.connectTimeoutTask = nil
                    self.connecting = false
                    self.traffic.connected = true
                    self.traffic.lastError = ""
                    self.connectionHint = ""
                    self.startTrafficPolling()
                    self.showToast(L10n.t(
                        "已连接：\(self.activeNode?.name ?? "Direct")",
                        "Connected: \(self.activeNode?.name ?? "Direct")"
                    ))
                case .disconnecting:
                    self.connecting = true
                    self.connectionHint = L10n.t("正在断开隧道...", "Disconnecting...")
                default:
                    self.connectTimeoutTask?.cancel()
                    self.connectTimeoutTask = nil
                    self.connecting = false
                    self.traffic.connected = false
                    self.connectionHint = ""
                    self.refreshTunnelStatusOnce()
                }
            }
        }
        refreshTunnelStatusOnce()
        startTrafficPolling()
    }

    deinit {
        pollTimer?.invalidate()
    }

    // MARK: - 持久化

    func loadPersistedState() {
        guard let data = try? Data(contentsOf: stateFileUrl),
              let saved = try? JSONDecoder().decode(PersistedAppState.self, from: data) else {
            return
        }
        nodes = saved.nodes
        activeNodeId = saved.activeNodeId ?? saved.nodes.first?.id
        subscriptions = saved.subscriptions
        rules = saved.rules
        settings = saved.settings
    }

    func savePersistedState() {
        let snap = PersistedAppState(
            nodes: nodes,
            activeNodeId: activeNodeId,
            subscriptions: subscriptions,
            rules: rules,
            settings: settings
        )
        let dir = TunnelManager.shared.sharedDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(snap) {
            try? data.write(to: stateFileUrl, options: .atomic)
        }
    }

    func showToast(_ message: String) {
        toastMessage = message
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            if self?.toastMessage == message {
                self?.toastMessage = nil
            }
        }
    }

    // MARK: - 隧道控制（首次连接前强制展示隐私透明声明，满足 App Store Guideline 5.4）

    func toggleConnection() {
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        if traffic.connected || connecting {
            connectTimeoutTask?.cancel()
            connectTimeoutTask = nil
            connecting = false
            connectionHint = ""
            TunnelManager.shared.stopTunnel()
            showToast(L10n.t("正在断开代理隧道...", "Disconnecting tunnel..."))
            return
        }
        if !settings.privacyAccepted {
            pendingConnectAfterPrivacy = true
            showPrivacySheet = true
            return
        }
        startTunnelNow()
    }

    func acceptPrivacyAndContinue() {
        settings.privacyAccepted = true
        savePersistedState()
        showPrivacySheet = false
        if pendingConnectAfterPrivacy {
            pendingConnectAfterPrivacy = false
            startTunnelNow()
        }
    }

    func startTunnelNow() {
        guard settings.proxyMode == .direct || activeNode != nil else {
            showToast(L10n.t("请先在「节点」页导入或添加一个自定义服务器配置", "Please import or add a server node first."))
            selectedTab = 1
            return
        }
        traffic.lastError = ""
        connecting = true
        connectionHint = L10n.t("正在请求系统 VPN 权限并启动内核...", "Starting system VPN tunnel...")
        showToast(L10n.t(
            "正在连接 \(activeNode?.name ?? "Direct")...",
            "Connecting \(activeNode?.name ?? "Direct")..."
        ))
        let configJson = SingBoxConfigBuilder.buildConfig(
            activeNode: activeNode,
            settings: settings,
            rules: rules
        )
        TunnelManager.shared.startTunnel(
            core: "sing-box",
            configContent: configJson,
            nodeName: activeNode?.name ?? "Direct",
            mixedPort: settings.mixedPort,
            apiPort: settings.apiPort
        )

        connectTimeoutTask?.cancel()
        connectTimeoutTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 15_000_000_000)
            guard !Task.isCancelled, let self else { return }
            if self.connecting && !self.traffic.connected {
                self.connecting = false
                self.connectionHint = ""
                self.refreshTunnelStatusOnce()
                TunnelManager.shared.fetchLastDisconnectError { [weak self] sysErr in
                    Task { @MainActor [weak self] in
                        guard let self else { return }
                        if !self.traffic.connected && self.traffic.lastError.isEmpty {
                            let fallback = (sysErr?.isEmpty == false)
                                ? L10n.t("隧道连接失败：\(sysErr!)", "Tunnel failed: \(sysErr!)")
                                : L10n.t(
                                    "连接超时：请确认已允许系统 VPN 权限，或点击下方「查看日志」排查",
                                    "Connection timed out. Ensure VPN permission is granted or check Tunnel Logs."
                                )
                            self.traffic.lastError = fallback
                            self.showToast(fallback)
                        }
                    }
                }
            }
        }
    }

    func reloadTunnelIfConnected() {
        savePersistedState()
        guard traffic.connected else { return }
        startTunnelNow()
        showToast(L10n.t("已重载隧道配置", "Tunnel configuration reloaded"))
    }

    func selectNode(_ node: ProxyNode) {
        activeNodeId = node.id
        savePersistedState()
        if traffic.connected {
            startTunnelNow()
            showToast(L10n.t("已切换至 \(node.name)", "Switched to \(node.name)"))
        }
    }

    func setProxyMode(_ mode: ProxyMode) {
        settings.proxyMode = mode
        reloadTunnelIfConnected()
    }

    func setOnDemand(_ enabled: Bool) {
        settings.onDemandEnabled = enabled
        TunnelManager.shared.setOnDemandPreferred(enabled)
        savePersistedState()
    }

    private func startTrafficPolling() {
        pollTimer?.invalidate()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.refreshTunnelStatusOnce()
            }
        }
    }

    func refreshTunnelStatusOnce() {
        let apiPort = settings.apiPort
        TunnelManager.shared.getStatusAndTraffic(apiPort: apiPort) { [weak self] res in
            Task { @MainActor [weak self] in
                guard let self else { return }
                let running = (res["running"] as? Bool) ?? false
                self.traffic = TrafficSnapshot(
                    connected: running,
                    upBytesPerSec: (res["upBytesPerSec"] as? Int64) ?? 0,
                    downBytesPerSec: (res["downBytesPerSec"] as? Int64) ?? 0,
                    totalUpBytes: (res["totalUpBytes"] as? Int64) ?? 0,
                    totalDownBytes: (res["totalDownBytes"] as? Int64) ?? 0,
                    lastError: (res["lastError"] as? String) ?? ""
                )
            }
        }
    }

    // MARK: - 节点 / 订阅 / 深链导入

    func handleIncomingUrl(_ url: URL) {
        handleIncomingText(url.absoluteString)
    }

    func handleIncomingText(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }

        // 1. 跨端加密同步配对码 (omnivpn-sync://)
        if let paired = NodeUriParser.decodeSyncPairingUri(trimmed) {
            settings.sync = paired
            savePersistedState()
            selectedTab = 3
            showToast(L10n.t("已导入跨端同步配对码，正在拉取云端配置...", "Sync pairing code imported, pulling vault..."))
            Task { await syncPull() }
            return
        }

        // 2. omnivpn://import?url=...
        if trimmed.lowercased().hasPrefix("omnivpn://"),
           let comp = URLComponents(string: trimmed),
           let subUrl = comp.queryItems?.first(where: { $0.name == "url" })?.value,
           !subUrl.isEmpty {
            let subName = comp.queryItems?.first(where: { $0.name == "name" })?.value ?? L10n.t("远程订阅", "Remote Profile")
            Task { await importSubscription(url: subUrl, name: subName) }
            return
        }

        // 3. 普通多协议节点 / Base64 / Clash YAML / sing-box JSON
        let imported = NodeUriParser.parseContent(trimmed)
        if !imported.isEmpty {
            mergeNodes(imported)
            showToast(L10n.t("成功导入 \(imported.count) 个节点", "Imported \(imported.count) node(s)"))
            selectedTab = 1
            return
        }

        // 4. 若输入为 https:// 链接，按远程配置订阅拉取
        if trimmed.lowercased().hasPrefix("https://") || trimmed.lowercased().hasPrefix("http://") {
            Task { await importSubscription(url: trimmed, name: L10n.t("远程订阅", "Remote Profile")) }
            return
        }

        showToast(L10n.t("未识别到有效配置或配对码", "No valid server config or pairing URI found"))
    }

    func addManualNode(_ node: ProxyNode) {
        nodes.insert(node, at: 0)
        if activeNodeId == nil { activeNodeId = node.id }
        savePersistedState()
        showToast(L10n.t("已添加节点：\(node.name)", "Added server: \(node.name)"))
    }

    func deleteNode(_ node: ProxyNode) {
        nodes.removeAll { $0.id == node.id }
        if activeNodeId == node.id {
            activeNodeId = nodes.first?.id
        }
        savePersistedState()
    }

    func importSubscription(url rawUrl: String, name: String) async {
        let cleanUrl = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: cleanUrl) else {
            showToast(L10n.t("订阅链接格式无效", "Invalid profile URL"))
            return
        }
        do {
            var req = URLRequest(url: url, timeoutInterval: 15)
            req.setValue("OmniVPN-iOS/1.0", forHTTPHeaderField: "User-Agent")
            let (data, resp) = try await URLSession.shared.data(for: req)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard (200...399).contains(code), let text = String(data: data, encoding: .utf8) else {
                showToast(L10n.t("订阅拉取失败（HTTP \(code)）", "Failed to fetch profile (HTTP \(code))"))
                return
            }
            let subId = subscriptions.first(where: { $0.url == cleanUrl })?.id ?? UUID().uuidString
            let parsed = NodeUriParser.parseContent(text, subscriptionId: subId)
            guard !parsed.isEmpty else {
                showToast(L10n.t("订阅响应中未解析到支持的节点协议", "No supported server nodes found in profile"))
                return
            }
            // 移除该订阅旧节点后写入最新节点
            nodes.removeAll { $0.subscriptionId == subId }
            mergeNodes(parsed)
            if let idx = subscriptions.firstIndex(where: { $0.id == subId }) {
                subscriptions[idx].updatedAt = Date().timeIntervalSince1970
                subscriptions[idx].nodeCount = parsed.count
            } else {
                subscriptions.insert(
                    SubscriptionItem(id: subId, name: name.isEmpty ? (url.host ?? L10n.t("远程订阅", "Remote Profile")) : name, url: cleanUrl, nodeCount: parsed.count),
                    at: 0
                )
            }
            savePersistedState()
            showToast(L10n.t("订阅更新成功：共 \(parsed.count) 个节点", "Profile updated: \(parsed.count) node(s)"))
        } catch {
            showToast(L10n.t("订阅拉取失败：\(error.localizedDescription)", "Profile fetch failed: \(error.localizedDescription)"))
        }
    }

    func deleteSubscription(_ sub: SubscriptionItem) {
        subscriptions.removeAll { $0.id == sub.id }
        nodes.removeAll { $0.subscriptionId == sub.id }
        if let id = activeNodeId, !nodes.contains(where: { $0.id == id }) {
            activeNodeId = nodes.first?.id
        }
        savePersistedState()
    }

    private func mergeNodes(_ incoming: [ProxyNode]) {
        var existingByFp = Dictionary(uniqueKeysWithValues: nodes.enumerated().map { ($0.element.fingerprintKey, $0.offset) })
        for n in incoming {
            if let idx = existingByFp[n.fingerprintKey] {
                nodes[idx] = n
            } else {
                existingByFp[n.fingerprintKey] = nodes.count
                nodes.append(n)
            }
        }
        if activeNodeId == nil {
            activeNodeId = nodes.first?.id
        }
        savePersistedState()
    }

    // MARK: - 原生 NWConnection TCP 延迟诊断

    func testAllNodesLatency() async {
        guard !nodes.isEmpty else { return }
        testingAll = true
        defer { testingAll = false }
        let snapshot = nodes
        var results: [String: Int] = [:]
        await withTaskGroup(of: (String, Int).self) { group in
            for n in snapshot {
                group.addTask {
                    let ms = await Self.tcpPing(host: n.server, port: n.port, timeoutSec: 3.5)
                    return (n.id, ms)
                }
            }
            for await (id, ms) in group {
                results[id] = ms
            }
        }
        for i in 0..<nodes.count {
            if let ms = results[nodes[i].id] {
                nodes[i].latencyMs = ms
            }
        }
        savePersistedState()
        let okCount = results.values.filter { $0 > 0 }.count
        showToast(L10n.t("延迟诊断完成：\(okCount)/\(snapshot.count) 个节点可达", "Latency test done: \(okCount)/\(snapshot.count) reachable"))
    }

    nonisolated static func tcpPing(host: String, port: Int, timeoutSec: Double) async -> Int {
        guard !host.isEmpty, let nwPort = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else {
            return -1
        }
        return await withCheckedContinuation { continuation in
            let conn = NWConnection(host: NWEndpoint.Host(host), port: nwPort, using: .tcp)
            let start = Date()
            let lock = NSLock()
            var finished = false
            func finish(_ ms: Int) {
                lock.lock()
                if finished {
                    lock.unlock()
                    return
                }
                finished = true
                lock.unlock()
                conn.cancel()
                continuation.resume(returning: ms)
            }
            conn.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    let ms = max(1, Int(Date().timeIntervalSince(start) * 1000))
                    finish(ms)
                case .failed, .cancelled:
                    finish(-1)
                default:
                    break
                }
            }
            let queue = DispatchQueue(label: "com.omnivpn.tcpping.\(UUID().uuidString)")
            conn.start(queue: queue)
            queue.asyncAfter(deadline: .now() + timeoutSec) {
                finish(-1)
            }
        }
    }

    // MARK: - 端到端加密云同步

    func syncPush() async {
        syncing = true
        defer { syncing = false }
        do {
            let res = try await CloudSyncService.pushVault(
                sync: settings.sync,
                nodes: nodes,
                subscriptions: subscriptions,
                rules: rules
            )
            if !res.vaultId.isEmpty {
                settings.sync.vaultId = res.vaultId
            }
            settings.sync.lastSyncedAt = Date().timeIntervalSince1970
            savePersistedState()
            showToast(res.message)
        } catch {
            showToast(error.localizedDescription)
        }
    }

    func syncPull() async {
        syncing = true
        defer { syncing = false }
        do {
            let pulled = try await CloudSyncService.pullVault(sync: settings.sync)
            mergeNodes(pulled.nodes)
            for s in pulled.subscriptions where !subscriptions.contains(where: { $0.url == s.url }) {
                subscriptions.append(s)
            }
            for r in pulled.rules where !rules.contains(where: { $0.type == r.type && $0.value == r.value }) {
                rules.append(r)
            }
            settings.sync.lastSyncedAt = Date().timeIntervalSince1970
            savePersistedState()
            showToast(L10n.t("已解密拉取并合并 \(pulled.nodes.count) 个节点", "Decrypted and merged \(pulled.nodes.count) node(s)"))
        } catch {
            showToast(error.localizedDescription)
        }
    }

    // MARK: - 日志

    func refreshLogs() {
        logs = TunnelManager.shared.readLogs()
    }

    func clearLogs() {
        TunnelManager.shared.clearLogs()
        logs = []
        showToast(L10n.t("已清空隧道日志", "Tunnel logs cleared"))
    }
}

/// 流量字节格式化工具
enum ByteFormatter {
    static func format(_ bytes: Int64) -> String {
        let units = ["B", "KB", "MB", "GB", "TB"]
        var value = Double(max(0, bytes))
        var idx = 0
        while value >= 1024 && idx < units.count - 1 {
            value /= 1024
            idx += 1
        }
        return idx == 0 ? "\(Int(value)) B" : String(format: "%.1f %@", value, units[idx])
    }
}
