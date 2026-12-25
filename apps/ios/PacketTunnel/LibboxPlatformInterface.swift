import Foundation
import Network
import NetworkExtension

#if canImport(Libbox)
import Libbox

/// iOS Libbox.xcframework (sing-box 1.14.x) 平台接口与 CommandServerHandler 桥接实现
final class LibboxPlatformBridge: NSObject, LibboxPlatformInterfaceProtocol, LibboxCommandServerHandlerProtocol {
    private weak var tunnel: PacketTunnelProvider?
    private var networkSettings: NEPacketTunnelNetworkSettings?
    private var nwMonitor: NWPathMonitor?
    private var lastNetworkPath: String?

    init(_ tunnel: PacketTunnelProvider) {
        self.tunnel = tunnel
    }

    func reset() {
        networkSettings = nil
        nwMonitor?.cancel()
        nwMonitor = nil
        lastNetworkPath = nil
    }

    // MARK: - TUN 网卡打开与系统路由下发

    func openTun(_ options: LibboxTunOptionsProtocol?, ret0_: UnsafeMutablePointer<Int32>?) throws {
        guard let tunnel, let options, let ret0_ else {
            throw NSError(domain: "OmniVPN", code: -1, userInfo: [NSLocalizedDescriptionKey: "TunnelProvider 或 TunOptions 不可用"])
        }

        let settings = NEPacketTunnelNetworkSettings(tunnelRemoteAddress: "127.0.0.1")
        let mtu = options.getMTU()
        settings.mtu = NSNumber(value: mtu > 0 ? mtu : 4064)

        // DNS 设置（sing-box 1.14 返回 LibboxStringIteratorProtocol）
        var resolvedDnsServers: [String] = []
        if let dnsIter = try? options.getDNSServerAddress() {
            while dnsIter.hasNext() {
                resolvedDnsServers.append(dnsIter.next())
            }
            if !resolvedDnsServers.isEmpty {
                let dnsSettings = NEDNSSettings(servers: resolvedDnsServers)
                dnsSettings.matchDomains = [""]
                dnsSettings.matchDomainsNoSearch = true
                settings.dnsSettings = dnsSettings
            }
        }
        if settings.dnsSettings == nil {
            resolvedDnsServers = ["1.1.1.1", "8.8.8.8"]
            let dnsSettings = NEDNSSettings(servers: resolvedDnsServers)
            dnsSettings.matchDomains = [""]
            dnsSettings.matchDomainsNoSearch = true
            settings.dnsSettings = dnsSettings
        }
        tunnel.appendLog("openTun: 配置系统 TUN 网络参数 (mtu=\(settings.mtu?.intValue ?? 4064), dns=\(resolvedDnsServers.joined(separator: ",")))")

        if options.getAutoRoute() {
            var ipv4Addresses: [String] = []
            var ipv4Masks: [String] = []
            if let iter = options.getInet4Address() {
                while iter.hasNext() {
                    if let prefix = iter.next() {
                        ipv4Addresses.append(prefix.address())
                        ipv4Masks.append(prefix.mask())
                    }
                }
            }
            if ipv4Addresses.isEmpty {
                ipv4Addresses = ["172.19.0.1"]
                ipv4Masks = ["255.255.255.252"]
            }

            let ipv4Settings = NEIPv4Settings(addresses: ipv4Addresses, subnetMasks: ipv4Masks)
            var includedV4: [NEIPv4Route] = []
            if let routeIter = options.getInet4RouteAddress() {
                while routeIter.hasNext() {
                    if let p = routeIter.next() {
                        includedV4.append(NEIPv4Route(destinationAddress: p.address(), subnetMask: p.mask()))
                    }
                }
            }
            if includedV4.isEmpty {
                includedV4.append(NEIPv4Route.default())
            }
            var excludedV4: [NEIPv4Route] = []
            if let exclIter = options.getInet4RouteExcludeAddress() {
                while exclIter.hasNext() {
                    if let p = exclIter.next() {
                        excludedV4.append(NEIPv4Route(destinationAddress: p.address(), subnetMask: p.mask()))
                    }
                }
            }
            ipv4Settings.includedRoutes = includedV4
            ipv4Settings.excludedRoutes = excludedV4
            settings.ipv4Settings = ipv4Settings

            var ipv6Addresses: [String] = []
            var ipv6Prefixes: [NSNumber] = []
            if let iter6 = options.getInet6Address() {
                while iter6.hasNext() {
                    if let prefix = iter6.next() {
                        ipv6Addresses.append(prefix.address())
                        ipv6Prefixes.append(NSNumber(value: prefix.prefix()))
                    }
                }
            }
            if !ipv6Addresses.isEmpty {
                let ipv6Settings = NEIPv6Settings(addresses: ipv6Addresses, networkPrefixLengths: ipv6Prefixes)
                var includedV6: [NEIPv6Route] = []
                if let routeIter6 = options.getInet6RouteAddress() {
                    while routeIter6.hasNext() {
                        if let p = routeIter6.next() {
                            includedV6.append(NEIPv6Route(destinationAddress: p.address(), networkPrefixLength: NSNumber(value: p.prefix())))
                        }
                    }
                }
                if includedV6.isEmpty {
                    includedV6.append(NEIPv6Route.default())
                }
                var excludedV6: [NEIPv6Route] = []
                if let exclIter6 = options.getInet6RouteExcludeAddress() {
                    while exclIter6.hasNext() {
                        if let p = exclIter6.next() {
                            excludedV6.append(NEIPv6Route(destinationAddress: p.address(), networkPrefixLength: NSNumber(value: p.prefix())))
                        }
                    }
                }
                ipv6Settings.includedRoutes = includedV6
                ipv6Settings.excludedRoutes = excludedV6
                settings.ipv6Settings = ipv6Settings
            }
        }

        if options.isHTTPProxyEnabled() {
            let proxySettings = NEProxySettings()
            let server = NEProxyServer(address: options.getHTTPProxyServer(), port: Int(options.getHTTPProxyServerPort()))
            proxySettings.httpServer = server
            proxySettings.httpsServer = server
            proxySettings.httpEnabled = true
            proxySettings.httpsEnabled = true
            settings.proxySettings = proxySettings
        }

        networkSettings = settings
        let sem = DispatchSemaphore(value: 0)
        var setupErr: Error?
        tunnel.setTunnelNetworkSettings(settings) { err in
            setupErr = err
            sem.signal()
        }
        sem.wait()
        if let setupErr { throw setupErr }

        for attempt in 0..<5 {
            let utunFd = LibboxGetTunnelFileDescriptor()
            if utunFd != -1 {
                tunnel.appendLog("openTun: 成功获取 utun fd=\(utunFd) (attempt=\(attempt + 1))")
                ret0_.pointee = utunFd
                return
            }
            Thread.sleep(forTimeInterval: 0.04)
        }
        throw NSError(domain: "OmniVPN", code: -2, userInfo: [NSLocalizedDescriptionKey: "Failed to acquire utun file descriptor"])
    }

    // MARK: - 网络接口监听（Wi-Fi / 蜂窝切换无缝保活）

    func startDefaultInterfaceMonitor(_ listener: LibboxInterfaceUpdateListenerProtocol?) throws {
        guard let listener else { return }
        let monitor = NWPathMonitor()
        nwMonitor = monitor
        let sem = DispatchSemaphore(value: 0)
        var signaled = false
        monitor.pathUpdateHandler = { [weak self] path in
            self?.notifyDefaultInterface(listener, path: path)
            if !signaled {
                signaled = true
                sem.signal()
            }
        }
        monitor.start(queue: DispatchQueue.global(qos: .utility))
        _ = sem.wait(timeout: .now() + 2.0)
    }

    private func notifyDefaultInterface(_ listener: LibboxInterfaceUpdateListenerProtocol, path: Network.NWPath) {
        let ifaceSummary = path.availableInterfaces.map { "\($0.name)#\($0.index)" }.joined(separator: ",")
        let desc = "\(path.status)|\(ifaceSummary)|v4=\(path.supportsIPv4)|v6=\(path.supportsIPv6)|exp=\(path.isExpensive)"
        listener.updateNetworkPath(desc)
        if desc == lastNetworkPath {
            return
        }
        lastNetworkPath = desc
        guard path.status != .unsatisfied, let iface = path.availableInterfaces.first else {
            listener.updateDefaultInterface("", interfaceIndex: -1, isExpensive: false, isConstrained: false)
            return
        }
        listener.updateDefaultInterface(
            iface.name,
            interfaceIndex: Int32(iface.index),
            isExpensive: path.isExpensive,
            isConstrained: path.isConstrained
        )
    }

    func closeDefaultInterfaceMonitor(_ listener: LibboxInterfaceUpdateListenerProtocol?) throws {
        nwMonitor?.cancel()
        nwMonitor = nil
        lastNetworkPath = nil
    }

    func getInterfaces() throws -> LibboxNetworkInterfaceIteratorProtocol {
        guard let nwMonitor else {
            return NetworkInterfaceArrayIterator([])
        }
        let path = nwMonitor.currentPath
        if path.status == .unsatisfied {
            return NetworkInterfaceArrayIterator([])
        }
        let list: [LibboxNetworkInterface] = path.availableInterfaces.map { it in
            let item = LibboxNetworkInterface()
            item.name = it.name
            item.index = Int32(it.index)
            switch it.type {
            case .wifi: item.type = LibboxInterfaceTypeWIFI
            case .cellular: item.type = LibboxInterfaceTypeCellular
            case .wiredEthernet: item.type = LibboxInterfaceTypeEthernet
            default: item.type = LibboxInterfaceTypeOther
            }
            return item
        }
        return NetworkInterfaceArrayIterator(list)
    }

    // MARK: - LibboxPlatformInterfaceProtocol 其余方法

    func localDNSTransport() -> (any LibboxLocalDNSTransportProtocol)? { nil }
    func usePlatformAutoDetectInterfaceControl() -> Bool { false }
    func autoDetectInterfaceControl(_ fd: Int32) throws {}
    func usePlatformAutoDetectControl() -> Bool { false }
    func autoDetectControl(_ fd: Int32) throws {}

    func findConnectionOwner(
        _ ipProtocol: Int32,
        sourceAddress: String?,
        sourcePort: Int32,
        destinationAddress: String?,
        destinationPort: Int32
    ) throws -> LibboxConnectionOwner {
        throw NSError(domain: "OmniVPN", code: -1, userInfo: [NSLocalizedDescriptionKey: "Not implemented on iOS"])
    }

    func underNetworkExtension() -> Bool { true }
    // Keep local loopback status API available within extension sandbox
    func underAppStore() -> Bool { false }
    func includeAllNetworks() -> Bool { false }
    func readWIFIState() -> LibboxWIFIState? { nil }

    func clearDNSCache() {
        guard let tunnel, let networkSettings else { return }
        let sem = DispatchSemaphore(value: 0)
        tunnel.reasserting = true
        tunnel.setTunnelNetworkSettings(nil) { _ in
            tunnel.setTunnelNetworkSettings(networkSettings) { _ in
                tunnel.reasserting = false
                sem.signal()
            }
        }
        _ = sem.wait(timeout: .now() + 2.0)
    }

    func send(_ notification: LibboxNotification?) throws {}
    func cancelNotification(_ identifier: String?, typeID: Int32) throws {}
    func startNeighborMonitor(_ listener: LibboxNeighborUpdateListenerProtocol?) throws {}
    func closeNeighborMonitor(_ listener: LibboxNeighborUpdateListenerProtocol?) throws {}
    func registerMyInterface(_ name: String?) {}
    func usePlatformShell() -> Bool { false }
    func checkPlatformShell() throws {
        throw NSError(domain: "OmniVPN", code: -1, userInfo: [NSLocalizedDescriptionKey: "Shell unsupported on iOS"])
    }

    func openShellSession(
        _ user: LibboxPlatformUser?,
        command: String?,
        environ: (any LibboxStringIteratorProtocol)?,
        term: String?,
        rows: Int32,
        cols: Int32
    ) throws -> any LibboxShellSessionProtocol {
        throw NSError(domain: "OmniVPN", code: -1, userInfo: [NSLocalizedDescriptionKey: "Shell unsupported on iOS"])
    }

    func lookupUser(_ username: String?) throws -> LibboxPlatformUser {
        throw NSError(domain: "OmniVPN", code: -1, userInfo: [NSLocalizedDescriptionKey: "User lookup unsupported on iOS"])
    }

    func lookupSFTPServer(_ error: NSErrorPointer) -> String { "" }
    func readSystemSSHHostKey(_ error: NSErrorPointer) -> String { "" }
    func tailscaleHostname() -> String { "omnivpn-ios" }
    func usePlatformBridge() -> Bool { false }
    func createBridge(_ options: LibboxBridgeOptions?) throws -> any LibboxBridgeSessionProtocol {
        throw NSError(domain: "OmniVPN", code: -1, userInfo: [NSLocalizedDescriptionKey: "Bridge unsupported on iOS"])
    }

    func writeLog(_ message: String?) {
        if let message, !message.isEmpty {
            tunnel?.appendLog(message)
        }
    }

    // MARK: - LibboxCommandServerHandlerProtocol

    func serviceStop() throws {
        tunnel?.stopCoreOnly()
    }

    func serviceReload() throws {
        try tunnel?.reloadFromSharedConfig()
    }

    func getSystemProxyStatus() throws -> LibboxSystemProxyStatus {
        let status = LibboxSystemProxyStatus()
        if let proxy = networkSettings?.proxySettings, proxy.httpServer != nil {
            status.available = true
            status.enabled = proxy.httpEnabled
        }
        return status
    }

    func setSystemProxyEnabled(_ isEnabled: Bool) throws {}

    func triggerNativeCrash() throws {
        fatalError("Triggered native crash")
    }

    func writeDebugMessage(_ message: String?) {
        if let message, !message.isEmpty {
            tunnel?.appendLog(message)
        }
    }

    func connectSSHAgent(_ ret0_: UnsafeMutablePointer<Int32>?) throws {
        throw NSError(domain: "OmniVPN", code: -1, userInfo: [NSLocalizedDescriptionKey: "SSH agent unsupported on iOS"])
    }
}

private final class NetworkInterfaceArrayIterator: NSObject, LibboxNetworkInterfaceIteratorProtocol {
    private var iterator: IndexingIterator<[LibboxNetworkInterface]>
    private var current: LibboxNetworkInterface?

    init(_ array: [LibboxNetworkInterface]) {
        self.iterator = array.makeIterator()
    }

    func hasNext() -> Bool {
        current = iterator.next()
        return current != nil
    }

    func next() -> LibboxNetworkInterface? {
        current
    }
}
#endif
