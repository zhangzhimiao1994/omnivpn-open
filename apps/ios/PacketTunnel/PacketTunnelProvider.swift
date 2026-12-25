import Foundation
import NetworkExtension
#if canImport(Libbox)
import Libbox
#endif

/// iOS NetworkExtension Packet Tunnel Provider
/// 驱动 sing-box 1.14.x Libbox.xcframework，内置 50MB 扩展内存保护、离线 .srs 规则重写与热重载能力
final class PacketTunnelProvider: NEPacketTunnelProvider {
    private let logLock = NSLock()
    private let serviceQueue = DispatchQueue(label: "com.omnivpn.packettunnel.service")

    #if canImport(Libbox)
    private var commandServer: LibboxCommandServer?
    private lazy var platformBridge = LibboxPlatformBridge(self)
    #endif

    private var appGroupId: String {
        (Bundle.main.object(forInfoDictionaryKey: "OmniAppGroupId") as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .isEmpty == false
            ? (Bundle.main.object(forInfoDictionaryKey: "OmniAppGroupId") as! String)
            : "group.com.omnivpn.shared"
    }

    private var sharedDirectory: URL {
        if let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroupId) {
            return url
        }
        return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
    }

    override func startTunnel(options: [String: NSObject]?, completionHandler: @escaping (Error?) -> Void) {
        appendLog("收到系统启动隧道请求 (options=\(options != nil ? "present" : "nil"))")
        serviceQueue.async { [weak self] in
            guard let self else {
                completionHandler(NSError(domain: "OmniVPN", code: -99, userInfo: [NSLocalizedDescriptionKey: "Provider 已释放"]))
                return
            }
            let baseDir = self.sharedDirectory
            let workingDir = baseDir.appendingPathComponent("working", isDirectory: true)
            let tempDir = baseDir.appendingPathComponent("temp", isDirectory: true)
            try? FileManager.default.createDirectory(at: workingDir, withIntermediateDirectories: true)
            try? FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)

            let rawConfig = (options?["configContent"] as? String) ?? self.loadSharedConfig()
            let preparedConfig = self.prepareIosConfig(rawConfig, workingPath: workingDir.path)
            self.appendLog("配置预处理完成 (length=\(preparedConfig.count))")

            #if canImport(Libbox)
            do {
                if self.commandServer != nil {
                    self.stopCoreOnly()
                    self.commandServer?.close()
                    self.commandServer = nil
                }

                let setupOptions = LibboxSetupOptions()
                setupOptions.basePath = baseDir.path
                setupOptions.workingPath = workingDir.path
                setupOptions.tempPath = tempDir.path
                setupOptions.logMaxLines = 500
                setupOptions.crashReportSource = "NetworkExtension"
                // 开启 sing-box 1.14 内置 iOS 50MB 内存保护与激进 GC
                setupOptions.oomKillerEnabled = true

                var setupErr: NSError?
                LibboxSetup(setupOptions, &setupErr)
                if let setupErr {
                    self.recordError("LibboxSetup 失败: \(setupErr.localizedDescription)")
                    completionHandler(setupErr)
                    return
                }
                self.appendLog("LibboxSetup 完成")

                var serverErr: NSError?
                guard let server = LibboxNewCommandServer(self.platformBridge, self.platformBridge, &serverErr) else {
                    let err = serverErr ?? NSError(domain: "OmniVPN", code: -10, userInfo: [NSLocalizedDescriptionKey: "创建 CommandServer 失败"])
                    self.recordError(err.localizedDescription)
                    completionHandler(err)
                    return
                }
                if let serverErr {
                    self.recordError("创建 CommandServer 失败: \(serverErr.localizedDescription)")
                    completionHandler(serverErr)
                    return
                }
                try server.start()
                self.commandServer = server
                self.appendLog("OmniVPN iOS 隧道核心已启动 (sing-box \(LibboxVersion()))")

                try server.startOrReloadService(preparedConfig, options: LibboxOverrideOptions())
                self.appendLog("startOrReloadService 启动成功")
                self.clearError()
                completionHandler(nil)
            } catch {
                self.recordError("启动 sing-box 内核失败: \(error.localizedDescription)")
                self.stopCoreOnly()
                self.commandServer?.close()
                self.commandServer = nil
                completionHandler(error)
            }
            #else
            self.recordError("当前构建未链接 Libbox.xcframework，仅建立占位隧道")
            let settings = NEPacketTunnelNetworkSettings(tunnelRemoteAddress: "127.0.0.1")
            let ipv4 = NEIPv4Settings(addresses: ["172.19.0.1"], subnetMasks: ["255.255.255.252"])
            ipv4.includedRoutes = [NEIPv4Route.default()]
            settings.ipv4Settings = ipv4
            settings.mtu = 4064
            settings.dnsSettings = NEDNSSettings(servers: ["1.1.1.1", "8.8.8.8"])
            self.setTunnelNetworkSettings(settings) { error in
                _ = preparedConfig
                completionHandler(error)
            }
            #endif
        }
    }

    override func stopTunnel(with reason: NEProviderStopReason, completionHandler: @escaping () -> Void) {
        appendLog("正在停止 iOS 隧道 (reason=\(reason.rawValue))")
        serviceQueue.async { [weak self] in
            guard let self else {
                completionHandler()
                return
            }
            self.stopCoreOnly()
            #if canImport(Libbox)
            self.commandServer?.close()
            self.commandServer = nil
            #endif
            completionHandler()
        }
    }

    override func handleAppMessage(_ messageData: Data, completionHandler: ((Data?) -> Void)?) {
        let cmd = String(data: messageData, encoding: .utf8) ?? ""
        if cmd == "reload" {
            serviceQueue.async { [weak self] in
                guard let self else {
                    completionHandler?(nil)
                    return
                }
                do {
                    try self.reloadFromSharedConfig()
                    completionHandler?(nil)
                } catch {
                    self.recordError("热重载失败: \(error.localizedDescription)")
                    completionHandler?(error.localizedDescription.data(using: .utf8))
                }
            }
            return
        }
        completionHandler?(nil)
    }

    override func sleep(completionHandler: @escaping () -> Void) {
        #if canImport(Libbox)
        commandServer?.pause()
        #endif
        completionHandler()
    }

    override func wake() {
        #if canImport(Libbox)
        commandServer?.wake()
        #endif
    }

    func stopCoreOnly() {
        #if canImport(Libbox)
        try? commandServer?.closeService()
        platformBridge.reset()
        #endif
    }

    func reloadFromSharedConfig() throws {
        #if canImport(Libbox)
        let workingDir = sharedDirectory.appendingPathComponent("working", isDirectory: true)
        let prepared = prepareIosConfig(loadSharedConfig(), workingPath: workingDir.path)
        appendLog("正在热重载 sing-box 配置...")
        try commandServer?.startOrReloadService(prepared, options: LibboxOverrideOptions())
        clearError()
        #endif
    }

    /// 针对 iOS NetworkExtension 50MB 内存硬上限与只读沙盒路径做安全预处理
    private func prepareIosConfig(_ rawJson: String, workingPath: String) -> String {
        let rulesDir = Bundle.main.resourceURL?.appendingPathComponent("Rules", isDirectory: true)
        return IosConfigSanitizer.prepare(rawJson, workingPath: workingPath, rulesDir: rulesDir)
    }

    private func loadSharedConfig() -> String {
        let cfgUrl = sharedDirectory.appendingPathComponent("active-config.json")
        return (try? String(contentsOf: cfgUrl, encoding: .utf8)) ?? "{}"
    }

    func appendLog(_ message: String) {
        logLock.lock()
        defer { logLock.unlock() }
        let formatter = DateFormatter()
        formatter.dateFormat = "HH:mm:ss"
        let clean = IosConfigSanitizer.stripAnsi(message)
        let line = "[\(formatter.string(from: Date()))] [sing-box] \(clean)"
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

    private func recordError(_ message: String) {
        appendLog("ERROR: \(message)")
        let errUrl = sharedDirectory.appendingPathComponent("last-error.txt")
        try? message.write(to: errUrl, atomically: true, encoding: .utf8)
    }

    private func clearError() {
        let errUrl = sharedDirectory.appendingPathComponent("last-error.txt")
        try? FileManager.default.removeItem(at: errUrl)
    }
}
