import Foundation

/// 代理路由模式（中性网络工程术语）
enum ProxyMode: String, Codable, CaseIterable, Identifiable {
    case rule
    case global
    case direct

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .rule: return L10n.t("规则分流", "Rule")
        case .global: return L10n.t("全局隧道", "Global")
        case .direct: return L10n.t("全直连", "Direct")
        }
    }
}

/// 支持的主流代理与加密隧道协议
enum ProxyProtocol: String, Codable, CaseIterable, Identifiable {
    case vless
    case vmess
    case trojan
    case shadowsocks
    case hysteria2
    case tuic
    case anytls
    case wireguard
    case socks5
    case http

    var id: String { rawValue }

    var shortBadge: String {
        switch self {
        case .vless: return "VLESS"
        case .vmess: return "VMess"
        case .trojan: return "Trojan"
        case .shadowsocks: return "SS"
        case .hysteria2: return "Hy2"
        case .tuic: return "TUIC"
        case .anytls: return "AnyTLS"
        case .wireguard: return "WG"
        case .socks5: return "SOCKS5"
        case .http: return "HTTP"
        }
    }
}

/// 统一代理节点配置模型
struct ProxyNode: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var `protocol`: ProxyProtocol
    var server: String
    var port: Int

    var uuid: String?
    var password: String?
    var username: String?
    var method: String?
    var flow: String?
    var alterId: Int?

    // TLS / Reality
    var tlsEnabled: Bool
    var sni: String?
    var allowInsecure: Bool
    var alpn: [String]?
    var fingerprint: String?
    var realityPublicKey: String?
    var realityShortId: String?

    // 传输层
    var transport: String?       // tcp / ws / grpc / http
    var transportPath: String?
    var transportHost: String?
    var serviceName: String?

    // Hysteria2 / TUIC / WireGuard 扩展字段
    var obfsType: String?
    var obfsPassword: String?
    var congestionControl: String?
    var wgPrivateKey: String?
    var wgPublicKey: String?
    var wgAddress: String?
    var wgMtu: Int?

    // 元数据
    var subscriptionId: String?
    var latencyMs: Int?

    init(
        id: String = UUID().uuidString,
        name: String,
        protocol: ProxyProtocol,
        server: String,
        port: Int,
        uuid: String? = nil,
        password: String? = nil,
        username: String? = nil,
        method: String? = nil,
        flow: String? = nil,
        alterId: Int? = nil,
        tlsEnabled: Bool = false,
        sni: String? = nil,
        allowInsecure: Bool = false,
        alpn: [String]? = nil,
        fingerprint: String? = nil,
        realityPublicKey: String? = nil,
        realityShortId: String? = nil,
        transport: String? = nil,
        transportPath: String? = nil,
        transportHost: String? = nil,
        serviceName: String? = nil,
        obfsType: String? = nil,
        obfsPassword: String? = nil,
        congestionControl: String? = nil,
        wgPrivateKey: String? = nil,
        wgPublicKey: String? = nil,
        wgAddress: String? = nil,
        wgMtu: Int? = nil,
        subscriptionId: String? = nil,
        latencyMs: Int? = nil
    ) {
        self.id = id
        self.name = name
        self.protocol = `protocol`
        self.server = server
        self.port = port
        self.uuid = uuid
        self.password = password
        self.username = username
        self.method = method
        self.flow = flow
        self.alterId = alterId
        self.tlsEnabled = tlsEnabled
        self.sni = sni
        self.allowInsecure = allowInsecure
        self.alpn = alpn
        self.fingerprint = fingerprint
        self.realityPublicKey = realityPublicKey
        self.realityShortId = realityShortId
        self.transport = transport
        self.transportPath = transportPath
        self.transportHost = transportHost
        self.serviceName = serviceName
        self.obfsType = obfsType
        self.obfsPassword = obfsPassword
        self.congestionControl = congestionControl
        self.wgPrivateKey = wgPrivateKey
        self.wgPublicKey = wgPublicKey
        self.wgAddress = wgAddress
        self.wgMtu = wgMtu
        self.subscriptionId = subscriptionId
        self.latencyMs = latencyMs
    }

    /// 节点去重指纹（与多端同步去重逻辑保持一致）
    var fingerprintKey: String {
        "\(`protocol`.rawValue)|\(server.lowercased())|\(port)|\(uuid ?? password ?? wgPublicKey ?? "")"
    }
}

/// 远程配置订阅源
struct SubscriptionItem: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var url: String
    var updatedAt: TimeInterval
    var nodeCount: Int

    init(
        id: String = UUID().uuidString,
        name: String,
        url: String,
        updatedAt: TimeInterval = Date().timeIntervalSince1970,
        nodeCount: Int = 0
    ) {
        self.id = id
        self.name = name
        self.url = url
        self.updatedAt = updatedAt
        self.nodeCount = nodeCount
    }
}

/// 自定义路由规则类型
enum RoutingRuleType: String, Codable, CaseIterable, Identifiable {
    case domainSuffix = "DOMAIN-SUFFIX"
    case domain = "DOMAIN"
    case domainKeyword = "DOMAIN-KEYWORD"
    case ipCidr = "IP-CIDR"

    var id: String { rawValue }
}

/// 路由目标动作
enum RoutingRuleTarget: String, Codable, CaseIterable, Identifiable {
    case direct = "DIRECT"
    case proxy = "PROXY"
    case reject = "REJECT"

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .direct: return L10n.t("直连", "Direct")
        case .proxy: return L10n.t("代理", "Proxy")
        case .reject: return L10n.t("拦截", "Reject")
        }
    }
}

/// 自定义分流规则条目
struct RoutingRuleItem: Codable, Identifiable, Equatable {
    var id: String
    var type: RoutingRuleType
    var value: String
    var target: RoutingRuleTarget
    var enabled: Bool
    var note: String?

    init(
        id: String = UUID().uuidString,
        type: RoutingRuleType,
        value: String,
        target: RoutingRuleTarget,
        enabled: Bool = true,
        note: String? = nil
    ) {
        self.id = id
        self.type = type
        self.value = value
        self.target = target
        self.enabled = enabled
        self.note = note
    }
}

/// 端到端加密云同步通道
enum SyncProvider: String, Codable, CaseIterable, Identifiable {
    case gist
    case webdav
    case omnisync

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .gist: return L10n.t("GitHub Gist（推荐，免费免自建）", "GitHub Gist (Free, No Server)")
        case .webdav: return L10n.t("WebDAV（坚果云 / Nextcloud / NAS）", "WebDAV (Nextcloud / Synology / Custom)")
        case .omnisync: return L10n.t("自建 OmniSync 中枢", "Self-Hosted OmniSync")
        }
    }

    var shortName: String {
        switch self {
        case .gist: return "GitHub Gist"
        case .webdav: return "WebDAV"
        case .omnisync: return "OmniSync"
        }
    }
}

/// 端到端加密云同步配置（与多端 @omnivpn/core 字段完全一致）
struct SyncSettings: Codable, Equatable {
    var enabled: Bool = false
    var provider: SyncProvider = .gist
    var endpoint: String = ""
    var username: String = ""
    var token: String = ""
    var vaultId: String = ""
    var encryptionPassphrase: String = ""
    var lastSyncedAt: TimeInterval? = nil
    var deviceId: String = "ios-\(UUID().uuidString.prefix(8))"
}

/// iOS 纯原生版应用设置
struct IosAppSettings: Codable, Equatable {
    var proxyMode: ProxyMode = .rule
    var onDemandEnabled: Bool = false
    var mixedPort: Int = 7890
    var apiPort: Int = 9090
    var bypassLocalAndCnRules: Bool = false
    var privacyAccepted: Bool = false
    var sync: SyncSettings = SyncSettings()
}

/// 持久化本地状态快照
struct PersistedAppState: Codable {
    var nodes: [ProxyNode] = []
    var activeNodeId: String? = nil
    var subscriptions: [SubscriptionItem] = []
    var rules: [RoutingRuleItem] = []
    var settings: IosAppSettings = IosAppSettings()
}

/// 实时隧道流量快照
struct TrafficSnapshot: Equatable {
    var connected: Bool = false
    var upBytesPerSec: Int64 = 0
    var downBytesPerSec: Int64 = 0
    var totalUpBytes: Int64 = 0
    var totalDownBytes: Int64 = 0
    var lastError: String = ""
}
