import SwiftUI

/// Tab 2：节点与订阅管理页（搜索、一键延迟诊断、订阅更新、剪贴板/扫码/手动表单导入，中英双语自适应）
struct NodesView: View {
    @EnvironmentObject private var store: AppStoreState
    @State private var searchText = ""
    @State private var showImportSheet = false
    @State private var showManualSheet = false
    @State private var showQrScanner = false

    private var filteredNodes: [ProxyNode] {
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return store.nodes }
        return store.nodes.filter {
            $0.name.lowercased().contains(q) ||
            $0.server.lowercased().contains(q) ||
            $0.protocol.shortBadge.lowercased().contains(q)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if !store.subscriptions.isEmpty {
                    Section(L10n.t("远程配置订阅", "Remote Profiles")) {
                        ForEach(store.subscriptions) { sub in
                            HStack {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(sub.name)
                                        .font(.subheadline.weight(.medium))
                                    Text(L10n.t("\(sub.nodeCount) 个节点 · \(sub.url)", "\(sub.nodeCount) nodes · \(sub.url)"))
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                Spacer()
                                Button {
                                    Task { await store.importSubscription(url: sub.url, name: sub.name) }
                                } label: {
                                    Image(systemName: "arrow.clockwise")
                                }
                                .buttonStyle(.borderless)
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    store.deleteSubscription(sub)
                                } label: {
                                    Label(L10n.t("删除", "Delete"), systemImage: "trash")
                                }
                            }
                        }
                    }
                }

                Section(L10n.t("服务器节点 (\(filteredNodes.count))", "Server Nodes (\(filteredNodes.count))")) {
                    if filteredNodes.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "tray")
                                .font(.title2)
                                .foregroundStyle(.secondary)
                            Text(L10n.t("暂无节点，点击右上角「+」导入或手动添加", "No nodes yet. Tap '+' above to import or add a server."))
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                    } else {
                        ForEach(filteredNodes) { node in
                            nodeRow(node)
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    store.selectNode(node)
                                }
                                .swipeActions {
                                    Button(role: .destructive) {
                                        store.deleteNode(node)
                                    } label: {
                                        Label(L10n.t("删除", "Delete"), systemImage: "trash")
                                    }
                                }
                        }
                    }
                }
            }
            .searchable(text: $searchText, prompt: L10n.t("搜索节点名称、地址或协议", "Search name, host, or protocol"))
            .navigationTitle(L10n.t("节点与订阅", "Nodes"))
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        Task { await store.testAllNodesLatency() }
                    } label: {
                        if store.testingAll {
                            ProgressView()
                        } else {
                            Label(L10n.t("测速", "Ping"), systemImage: "speedometer")
                        }
                    }
                    .disabled(store.nodes.isEmpty || store.testingAll)
                }

                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button {
                            showImportSheet = true
                        } label: {
                            Label(L10n.t("粘贴配置或订阅链接", "Paste URI / Profile URL"), systemImage: "doc.on.clipboard")
                        }
                        Button {
                            showQrScanner = true
                        } label: {
                            Label(L10n.t("扫描二维码", "Scan QR Code"), systemImage: "qrcode.viewfinder")
                        }
                        Button {
                            showManualSheet = true
                        } label: {
                            Label(L10n.t("手动添加服务器", "Add Server Manually"), systemImage: "plus.square")
                        }
                    } label: {
                        Image(systemName: "plus")
                    }
                }
            }
            .sheet(isPresented: $showImportSheet) {
                ImportConfigSheet { text, subName in
                    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    if (trimmed.lowercased().hasPrefix("https://") || trimmed.lowercased().hasPrefix("http://")) && !trimmed.contains("\n") {
                        Task { await store.importSubscription(url: trimmed, name: subName) }
                    } else {
                        store.handleIncomingText(trimmed)
                    }
                }
            }
            .sheet(isPresented: $showManualSheet) {
                ManualNodeSheet { node in
                    store.addManualNode(node)
                }
            }
            .sheet(isPresented: $showQrScanner) {
                QrScannerSheet { code in
                    store.handleIncomingText(code)
                }
            }
        }
    }

    private func nodeRow(_ node: ProxyNode) -> some View {
        HStack(spacing: 12) {
            Image(systemName: node.id == store.activeNode?.id ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(node.id == store.activeNode?.id ? Color.cyan : Color.secondary)

            VStack(alignment: .leading, spacing: 4) {
                Text(node.name)
                    .font(.subheadline.weight(.medium))
                    .lineLimit(1)
                HStack(spacing: 6) {
                    Text(node.protocol.shortBadge)
                        .font(.caption2.bold())
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.cyan.opacity(0.16), in: Capsule())
                        .foregroundStyle(.cyan)
                    Text("\(node.server):\(node.port)")
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }

            Spacer()

            if let ms = node.latencyMs {
                Text(ms > 0 ? "\(ms) ms" : L10n.t("超时", "Timeout"))
                    .font(.caption.monospacedDigit().weight(.semibold))
                    .foregroundStyle(ms <= 0 ? .red : (ms < 180 ? .green : .orange))
            }
        }
        .padding(.vertical, 4)
    }
}

/// 粘贴配置或订阅链接弹窗
private struct ImportConfigSheet: View {
    var onSubmit: (String, String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var rawText = ""
    @State private var subName = ""

    var body: some View {
        NavigationStack {
            Form {
                Section(L10n.t("订阅名称（仅导入链接时生效，可选）", "Profile Name (Optional for URL)")) {
                    TextField(L10n.t("例如：我的个人配置", "e.g. My Server Profile"), text: $subName)
                }
                Section(L10n.t("配置内容 / 节点 URI / 订阅 URL", "Config Text / Node URI / Profile URL")) {
                    TextEditor(text: $rawText)
                        .frame(minHeight: 160)
                        .font(.caption.monospaced())
                }
            }
            .navigationTitle(L10n.t("导入配置", "Import Config"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("导入", "Import")) {
                        onSubmit(rawText, subName)
                        dismiss()
                    }
                    .disabled(rawText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

/// 手动添加节点表单弹窗
private struct ManualNodeSheet: View {
    var onSave: (ProxyNode) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var proto: ProxyProtocol = .vless
    @State private var server = ""
    @State private var port = "443"
    @State private var credential = ""
    @State private var method = "aes-256-gcm"
    @State private var tlsEnabled = true
    @State private var sni = ""

    var body: some View {
        NavigationStack {
            Form {
                Section(L10n.t("基本参数", "Server Details")) {
                    TextField(L10n.t("节点备注", "Remark / Name"), text: $name)
                    Picker(L10n.t("协议", "Protocol"), selection: $proto) {
                        ForEach(ProxyProtocol.allCases) { p in
                            Text(p.shortBadge).tag(p)
                        }
                    }
                    TextField(L10n.t("服务器地址 (域名或 IP)", "Host (Domain or IP)"), text: $server)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    TextField(L10n.t("端口", "Port"), text: $port)
                        .keyboardType(.numberPad)
                }

                Section(L10n.t("认证与加密", "Authentication & TLS")) {
                    TextField(
                        proto == .vless || proto == .vmess || proto == .tuic
                            ? "UUID"
                            : L10n.t("密码 / Token", "Password / Token"),
                        text: $credential
                    )
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    if proto == .shadowsocks {
                        TextField(L10n.t("加密方式 (如 aes-256-gcm)", "Cipher (e.g. aes-256-gcm)"), text: $method)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                    }
                    Toggle(L10n.t("启用 TLS", "Enable TLS"), isOn: $tlsEnabled)
                    if tlsEnabled {
                        TextField(L10n.t("SNI 域名（可选）", "SNI Hostname (Optional)"), text: $sni)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                    }
                }
            }
            .navigationTitle(L10n.t("手动添加节点", "Add Server"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("保存", "Save")) {
                        let p = Int(port) ?? 443
                        let isUuidProto = proto == .vless || proto == .vmess || proto == .tuic
                        let node = ProxyNode(
                            name: name.isEmpty ? "\(proto.shortBadge)-\(server)" : name,
                            protocol: proto,
                            server: server.trimmingCharacters(in: .whitespacesAndNewlines),
                            port: p,
                            uuid: isUuidProto ? credential : nil,
                            password: isUuidProto ? nil : credential,
                            method: proto == .shadowsocks ? method : nil,
                            tlsEnabled: tlsEnabled,
                            sni: sni.isEmpty ? nil : sni
                        )
                        onSave(node)
                        dismiss()
                    }
                    .disabled(server.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
