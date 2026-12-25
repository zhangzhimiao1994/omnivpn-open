import Foundation
import NetworkExtension

/// iOS 端 VPN 隧道管理器（通过 App Group 与 PacketTunnelProvider 共享编译后的全协议配置与实时日志）
final class TunnelManager {
    static let shared = TunnelManager()

    var onStatusChange: ((Bool, String) -> Void)?
    var onConnectionStateChange: ((NEVPNStatus, String) -> Void)?
    var onError: ((String) -> Void)?

    private var activeManager: NETunnelProviderManager?
    private var lastNodeName: String = "OmniVPN"
    private var lastUpTotal: Int64 = 0
    private var lastDownTotal: Int64 = 0
    private var lastSampleAt: TimeInterval = 0
    private var userInitiatedDisconnect = false
    private let logLock = NSLock()
    private let onDemandDefaultsKey = "omnivpn_ios_on_demand"

    var isOnDemandPreferred: Bool {
        UserDefaults.standard.bool(forKey: onDemandDefaultsKey)
    }

    func setOnDemandPreferred(_ enabled: Bool) {
        UserDefaults.standard.set(enabled, forKey: onDemandDefaultsKey)
        refreshManager { manager in
            guard let manager else { return }
            let connected = manager.connection.status == .connected || manager.connection.status == .reasserting
            if connected {
                if enabled {
                    let rule = NEOnDemandRuleConnect()
                    rule.interfaceTypeMatch = .any
                    rule.probeURL = URL(string: "http://captive.apple.com")
                    manager.onDemandRules = [rule]
                    manager.isOnDemandEnabled = true
                } else {
                    manager.isOnDemandEnabled = false
                    manager.onDemandRules = nil
                }
                manager.saveToPreferences { _ in }
            }
        }
    }

    private func applyOnDemandIfNeeded() {
        guard isOnDemandPreferred else { return }
        refreshManager { manager in
            guard let manager, !manager.isOnDemandEnabled else { return }
            let rule = NEOnDemandRuleConnect()
            rule.interfaceTypeMatch = .any
            rule.probeURL = URL(string: "http://captive.apple.com")
            manager.onDemandRules = [rule]
            manager.isOnDemandEnabled = true
            manager.saveToPreferences { [weak self] err in
                if let err {
                    self?.appendAppLog("开启 On-Demand 失败: \(err.localizedDescription)")
                } else {
                    self?.appendAppLog("已启用锁屏/切网自动重连 (On-Demand)")
                }
            }
        }
    }

    func fetchLastDisconnectError(completion: @escaping (String?) -> Void) {
        let conn = activeManager?.connection
        if let conn {
            conn.fetchLastDisconnectError { error in
                completion(error?.localizedDescription)
            }
            return
        }
        refreshManager { manager in
            guard let connection = manager?.connection else {
                completion(nil)
                return
            }
            connection.fetchLastDisconnectError { error in
                completion(error?.localizedDescription)
            }
        }
    }

    var appGroupId: String {
        (Bundle.main.object(forInfoDictionaryKey: "OmniAppGroupId") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .isEmpty == false
            ? (Bundle.main.object(forInfoDictionaryKey: "OmniAppGroupId") as! String)
            : "group.com.omnivpn.shared"
    }

    var tunnelBundleId: String {
        let mainId = Bundle.main.bundleIdentifier ?? "com.omnivpn.ios"
        return "\(mainId).PacketTunnel"
    }

    var sharedDirectory: URL {
        if let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId) {
            return url
        }
        return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
    }

    var isConnected: Bool {
        guard let status = activeManager?.connection.status else { return false }
        return status == .connected || status == .reasserting
    }

    private init() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleVpnStatusChanged(_:)),
            name: .NEVPNStatusDidChange,
            object: nil
        )
        refreshManager(completion: nil)
    }

    func refreshManager(completion: ((NETunnelProviderManager?) -> Void)?) {
        NETunnelProviderManager.loadAllFromPreferences { [weak self] managers, _ in
            guard let self else { return }
            let target = managers?.first(where: {
                ($0.protocolConfiguration as? NETunnelProviderProtocol)?.providerBundleIdentifier == self.tunnelBundleId
            }) ?? managers?.first
            self.activeManager = target
            completion?(target)
        }
    }

    @objc private func handleVpnStatusChanged(_ notification: Notification) {
        guard let connection = notification.object as? NEVPNConnection else { return }
        let status = connection.status
        let connected = status == .connected || status == .reasserting
        appendAppLog("系统 VPN 状态变更: \(Self.statusLabel(status))")
        if !connected {
            lastUpTotal = 0
            lastDownTotal = 0
            lastSampleAt = 0
        }
        if status == .connected {
            userInitiatedDisconnect = false
            applyOnDemandIfNeeded()
        } else if status == .disconnected {
            let wasUserStop = userInitiatedDisconnect
            userInitiatedDisconnect = false
            if !wasUserStop {
                connection.fetchLastDisconnectError { [weak self] err in
                    guard let self else { return }
                    let existing = self.readLastError()
                    if !existing.isEmpty {
                        self.onError?(existing)
                    } else if let desc = err?.localizedDescription, !desc.isEmpty {
                        let msg = "隧道启动/连接异常: \(desc)"
                        self.recordLastError(msg)
                        self.appendAppLog("fetchLastDisconnectError: \(desc)")
                        self.onError?(msg)
                    }
                }
            }
        }
        onStatusChange?(connected, lastNodeName)
        onConnectionStateChange?(status, lastNodeName)
    }

    func startTunnel(core: String, configContent: String, nodeName: String, mixedPort: Int, apiPort: Int) {
        userInitiatedDisconnect = false
        lastNodeName = nodeName.isEmpty ? core : nodeName
        let dir = sharedDirectory
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)

        let cfgUrl = dir.appendingPathComponent("active-config.json")
        try? configContent.write(to: cfgUrl, atomically: true, encoding: .utf8)

        let meta: [String: Any] = [
            "core": core,
            "nodeName": lastNodeName,
            "mixedPort": mixedPort,
            "apiPort": apiPort,
            "updatedAt": Date().timeIntervalSince1970,
        ]
        if let metaData = try? JSONSerialization.data(withJSONObject: meta) {
            try? metaData.write(to: dir.appendingPathComponent("active-meta.json"), options: .atomic)
        }
        try? FileManager.default.removeItem(at: dir.appendingPathComponent("last-error.txt"))
        appendAppLog("开始启动隧道: node=\(lastNodeName), bundle=\(tunnelBundleId), group=\(appGroupId)")

        NETunnelProviderManager.loadAllFromPreferences { [weak self] managers, loadErr in
            guard let self else { return }
            if let loadErr {
                let msg = "加载 VPN 配置失败: \(loadErr.localizedDescription)"
                self.failStart(msg)
                return
            }

            let manager = managers?.first(where: {
                ($0.protocolConfiguration as? NETunnelProviderProtocol)?.providerBundleIdentifier == self.tunnelBundleId
            }) ?? managers?.first ?? NETunnelProviderManager()
            self.activeManager = manager

            // 如果隧道已经处于连接态，直接通过 IPC 热重载配置（不断开系统 VPN 图标）
            if manager.connection.status == .connected,
               let session = manager.connection as? NETunnelProviderSession,
               let msg = "reload".data(using: .utf8) {
                do {
                    self.appendAppLog("隧道已连接，发送热重载消息...")
                    try session.sendProviderMessage(msg) { [weak self] resp in
                        if let resp, let errText = String(data: resp, encoding: .utf8), !errText.isEmpty {
                            self?.recordLastError(errText)
                            self?.onError?(errText)
                        }
                    }
                    return
                } catch {
                    self.appendAppLog("热重载失败，回退完整重启: \(error.localizedDescription)")
                }
            }

            let proto = NETunnelProviderProtocol()
            proto.providerBundleIdentifier = self.tunnelBundleId
            proto.serverAddress = "OmniVPN"
            proto.includeAllNetworks = false
            proto.excludeLocalNetworks = true
            proto.providerConfiguration = [
                "core": core,
                "nodeName": self.lastNodeName,
                "mixedPort": mixedPort,
                "apiPort": apiPort,
            ]
            manager.protocolConfiguration = proto
            manager.localizedDescription = "OmniVPN"
            manager.isEnabled = true
            // 先关闭 On-Demand 保存并拉起隧道，避免 saveToPreferences 刚完成就被系统 On-Demand 抢跑竞态；
            // 隧道成功进入 .connected 后会在 applyOnDemandIfNeeded() 中自动恢复 On-Demand。
            manager.isOnDemandEnabled = false
            manager.onDemandRules = nil

            self.appendAppLog("正在保存系统 VPN 配置 (saveToPreferences)...")
            manager.saveToPreferences { [weak self] saveErr in
                guard let self else { return }
                if let saveErr {
                    self.failStart("保存 VPN 配置失败: \(saveErr.localizedDescription)")
                    return
                }
                self.appendAppLog("VPN 配置已保存，正在刷新配置 (loadFromPreferences)...")
                manager.loadFromPreferences { [weak self] reloadErr in
                    guard let self else { return }
                    if let reloadErr {
                        self.failStart("刷新 VPN 配置失败: \(reloadErr.localizedDescription)")
                        return
                    }
                    do {
                        self.appendAppLog("调用 startVPNTunnel 拉起 PacketTunnel 扩展...")
                        try manager.connection.startVPNTunnel(options: [
                            "configContent": configContent as NSString,
                        ])
                    } catch {
                        self.failStart("启动 VPN 隧道失败: \(error.localizedDescription)")
                    }
                }
            }
        }
    }

    func stopTunnel() {
        userInitiatedDisconnect = true
        appendAppLog("用户请求断开 VPN 隧道")
        refreshManager { [weak self] manager in
            guard let manager else { return }
            let doStop = {
                manager.connection.stopVPNTunnel()
                self?.lastUpTotal = 0
                self?.lastDownTotal = 0
                self?.lastSampleAt = 0
            }
            if manager.isOnDemandEnabled {
                // 必须先关闭 On-Demand 再停止隧道，否则 iOS 会立即自动拉起
                manager.isOnDemandEnabled = false
                manager.onDemandRules = nil
                manager.saveToPreferences { _ in
                    doStop()
                }
            } else {
                doStop()
            }
        }
    }

    func getStatusAndTraffic(apiPort: Int, completion: @escaping ([String: Any]) -> Void) {
        refreshManager { [weak self] manager in
            guard let self else {
                completion(["ok": false])
                return
            }
            let status = manager?.connection.status ?? .disconnected
            let running = status == .connected || status == .reasserting
            let lastErr = self.readLastError()

            if !running {
                completion([
                    "ok": true,
                    "running": false,
                    "upBytesPerSec": 0,
                    "downBytesPerSec": 0,
                    "totalUpBytes": 0,
                    "totalDownBytes": 0,
                    "lastError": lastErr,
                    "nodeName": self.lastNodeName,
                    "timestamp": Int64(Date().timeIntervalSince1970 * 1000),
                ])
                return
            }

            guard let url = URL(string: "http://127.0.0.1:\(apiPort)/connections") else {
                completion([
                    "ok": true,
                    "running": true,
                    "lastError": lastErr,
                    "nodeName": self.lastNodeName,
                    "timestamp": Int64(Date().timeIntervalSince1970 * 1000),
                ])
                return
            }

            var req = URLRequest(url: url, timeoutInterval: 1.2)
            req.setValue("OmniVPN-iOS", forHTTPHeaderField: "User-Agent")
            URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
                guard let self else { return }
                var totalUp: Int64 = self.lastUpTotal
                var totalDown: Int64 = self.lastDownTotal
                var upRate: Int64 = 0
                var downRate: Int64 = 0

                if let data,
                   let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    let up = (json["uploadTotal"] as? NSNumber)?.int64Value ?? totalUp
                    let down = (json["downloadTotal"] as? NSNumber)?.int64Value ?? totalDown
                    let now = Date().timeIntervalSince1970
                    if self.lastSampleAt > 0 {
                        let dt = max(0.2, now - self.lastSampleAt)
                        upRate = max(0, Int64(Double(up - self.lastUpTotal) / dt))
                        downRate = max(0, Int64(Double(down - self.lastDownTotal) / dt))
                    }
                    self.lastUpTotal = up
                    self.lastDownTotal = down
                    self.lastSampleAt = now
                    totalUp = up
                    totalDown = down
                }

                completion([
                    "ok": true,
                    "running": true,
                    "upBytesPerSec": upRate,
                    "downBytesPerSec": downRate,
                    "totalUpBytes": totalUp,
                    "totalDownBytes": totalDown,
                    "lastError": lastErr,
                    "nodeName": self.lastNodeName,
                    "timestamp": Int64(Date().timeIntervalSince1970 * 1000),
                ])
            }.resume()
        }
    }

    func readLogs() -> [String] {
        let logUrl = sharedDirectory.appendingPathComponent("tunnel.log")
        guard let text = try? String(contentsOf: logUrl, encoding: .utf8) else { return [] }
        return text
            .split(separator: "\n", omittingEmptySubsequences: true)
            .suffix(250)
            .map(String.init)
    }

    func clearLogs() {
        let logUrl = sharedDirectory.appendingPathComponent("tunnel.log")
        try? "".write(to: logUrl, atomically: true, encoding: .utf8)
    }

    private func failStart(_ msg: String) {
        appendAppLog("ERROR: \(msg)")
        recordLastError(msg)
        onError?(msg)
        onConnectionStateChange?(.disconnected, lastNodeName)
    }

    func appendAppLog(_ message: String) {
        logLock.lock()
        defer { logLock.unlock() }
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        let line = "[\(formatter.string(from: Date()))] [app] \(message)"
        let logUrl = sharedDirectory.appendingPathComponent("tunnel.log")
        var lines = (try? String(contentsOf: logUrl, encoding: .utf8))?
            .split(separator: "\n", omittingEmptySubsequences: true)
            .map(String.init) ?? []
        lines.append(line)
        if lines.count > 300 {
            lines = Array(lines.suffix(300))
        }
        try? (lines.joined(separator: "\n") + "\n").write(to: logUrl, atomically: true, encoding: .utf8)
    }

    private static func statusLabel(_ status: NEVPNStatus) -> String {
        switch status {
        case .invalid: return "invalid"
        case .disconnected: return "disconnected"
        case .connecting: return "connecting"
        case .connected: return "connected"
        case .reasserting: return "reasserting"
        case .disconnecting: return "disconnecting"
        @unknown default: return "unknown(\(status.rawValue))"
        }
    }

    private func recordLastError(_ msg: String) {
        let errUrl = sharedDirectory.appendingPathComponent("last-error.txt")
        try? msg.write(to: errUrl, atomically: true, encoding: .utf8)
    }

    private func readLastError() -> String {
        let errUrl = sharedDirectory.appendingPathComponent("last-error.txt")
        return (try? String(contentsOf: errUrl, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    }
}
