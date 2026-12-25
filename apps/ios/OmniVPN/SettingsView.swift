import SwiftUI
import UIKit

/// Tab 4：设置页（多端零知识加密云同步、网络端口参数、实时隧道日志与隐私政策，中英双语自适应）
struct SettingsView: View {
    @EnvironmentObject private var store: AppStoreState
    @State private var showQrScanner = false
    @State private var pairingQrValue: String? = nil
    @State private var showPastePairAlert = false
    @State private var pastePairInput = ""
    @State private var showPrivacyModal = false

    private var syncStatus: CloudSyncService.SyncStatusCheck {
        CloudSyncService.checkConfig(store.settings.sync)
    }

    var body: some View {
        NavigationStack {
            Form {
                syncSection
                networkSection
                diagnosticsSection
                aboutSection
            }
            .navigationTitle(L10n.t("设置", "Settings"))
            .sheet(isPresented: $showQrScanner) {
                QrScannerSheet { code in
                    store.handleIncomingText(code)
                }
            }
            .sheet(isPresented: Binding(
                get: { pairingQrValue != nil },
                set: { if !$0 { pairingQrValue = nil } }
            )) {
                if let val = pairingQrValue {
                    QrDisplaySheet(
                        title: L10n.t("跨端同步配对二维码", "Device Sync QR Code"),
                        subtitle: L10n.t(
                            "使用另一台设备的 OmniVPN 扫码或复制链接即可自动同步加密配置",
                            "Scan with OmniVPN on another device or copy the link to sync your encrypted vault."
                        ),
                        value: val
                    )
                }
            }
            .sheet(isPresented: $showPrivacyModal) {
                PrivacyDisclosureSheet(requireAcceptance: false)
            }
            .alert(L10n.t("粘贴跨端配对码", "Paste Sync Pairing URI"), isPresented: $showPastePairAlert) {
                TextField("omnivpn-sync://...", text: $pastePairInput)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                Button(L10n.t("取消", "Cancel"), role: .cancel) { pastePairInput = "" }
                Button(L10n.t("配对并拉取", "Pair & Pull")) {
                    let raw = pastePairInput
                    pastePairInput = ""
                    store.handleIncomingText(raw)
                }
            }
        }
    }

    private var syncSection: some View {
        Section {
            HStack {
                Label(L10n.t("同步状态", "Sync Status"), systemImage: "lock.icloud.fill")
                Spacer()
                Text(
                    syncStatus.configured
                        ? L10n.t("已就绪 · \(store.settings.sync.provider.shortName)", "Ready · \(store.settings.sync.provider.shortName)")
                        : L10n.t("未配置", "Not Configured")
                )
                .font(.caption.bold())
                .foregroundStyle(syncStatus.configured ? .green : .orange)
            }

            Picker(L10n.t("同步通道", "Provider"), selection: $store.settings.sync.provider) {
                ForEach(SyncProvider.allCases) { p in
                    Text(p.displayName).tag(p)
                }
            }
            .onChange(of: store.settings.sync.provider) { _ in
                store.savePersistedState()
            }

            if store.settings.sync.provider != .gist {
                TextField(
                    store.settings.sync.provider == .webdav
                        ? L10n.t("WebDAV 目录地址", "WebDAV Folder URL")
                        : L10n.t("OmniSync 服务端地址", "OmniSync Server URL"),
                    text: $store.settings.sync.endpoint
                )
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .onChange(of: store.settings.sync.endpoint) { _ in store.savePersistedState() }
            }

            if store.settings.sync.provider == .webdav {
                if L10n.isChinese {
                    Button("一键填入坚果云 WebDAV 模板") {
                        store.settings.sync.endpoint = "https://dav.jianguoyun.com/dav/OmniVPN"
                        store.savePersistedState()
                    }
                    .font(.footnote)
                }

                TextField(L10n.t("WebDAV 用户名 / 邮箱", "WebDAV Username"), text: $store.settings.sync.username)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onChange(of: store.settings.sync.username) { _ in store.savePersistedState() }
            }

            SecureField(
                store.settings.sync.provider == .gist
                    ? L10n.t("GitHub Token (gist 权限)", "GitHub Token (gist scope)")
                    : (store.settings.sync.provider == .webdav
                        ? L10n.t("WebDAV 应用密码", "WebDAV App Password")
                        : L10n.t("访问 Token（可选）", "Access Token (Optional)")),
                text: $store.settings.sync.token
            )
            .onChange(of: store.settings.sync.token) { _ in store.savePersistedState() }

            if store.settings.sync.provider != .webdav {
                TextField(
                    store.settings.sync.provider == .gist
                        ? L10n.t("Gist ID（首次留空自动创建）", "Gist ID (Leave empty on first push)")
                        : L10n.t("保险库 ID", "Vault ID"),
                    text: $store.settings.sync.vaultId
                )
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .onChange(of: store.settings.sync.vaultId) { _ in store.savePersistedState() }
            }

            SecureField(L10n.t("端到端加密口令（至少 4 位）", "Encryption Passphrase (min 4 chars)"), text: $store.settings.sync.encryptionPassphrase)
                .onChange(of: store.settings.sync.encryptionPassphrase) { _ in store.savePersistedState() }

            HStack(spacing: 10) {
                Button {
                    Task { await store.syncPush() }
                } label: {
                    Label(
                        store.syncing ? L10n.t("同步中", "Syncing") : L10n.t("加密推送", "Push"),
                        systemImage: "icloud.and.arrow.up"
                    )
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.black)
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(.cyan)
                .disabled(store.syncing)

                Button {
                    Task { await store.syncPull() }
                } label: {
                    Label(L10n.t("拉取合并", "Pull"), systemImage: "icloud.and.arrow.down")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .disabled(store.syncing)
            }

            Button {
                if !syncStatus.configured {
                    store.showToast(syncStatus.reason ?? L10n.t("请先完善云同步参数", "Please complete sync settings first."))
                } else if store.settings.sync.provider == .gist && !syncStatus.canPull {
                    store.showToast(L10n.t(
                        "请先点「加密推送」自动创建私有 Gist 后再生成配对码",
                        "Tap Push first to create your private Gist before generating a pairing QR."
                    ))
                } else {
                    pairingQrValue = NodeUriParser.encodeSyncPairingUri(store.settings.sync)
                }
            } label: {
                Label(L10n.t("生成跨端配对二维码", "Generate Pairing QR Code"), systemImage: "qrcode")
            }

            Button {
                showQrScanner = true
            } label: {
                Label(L10n.t("扫码配对（同步其他设备）", "Scan Pairing QR Code"), systemImage: "qrcode.viewfinder")
            }

            Button {
                showPastePairAlert = true
            } label: {
                Label(L10n.t("粘贴配对码 (omnivpn-sync://)", "Paste Pairing URI"), systemImage: "doc.on.clipboard")
            }
        } header: {
            Text(L10n.t("多端端到端加密云同步 (AES-256-GCM)", "End-to-End Encrypted Sync (AES-256-GCM)"))
        } footer: {
            if let reason = syncStatus.reason, !syncStatus.configured {
                Text(L10n.t("提示：\(reason)", "Note: \(reason)"))
            } else if let ts = store.settings.sync.lastSyncedAt {
                Text(L10n.t(
                    "上次同步：\(Date(timeIntervalSince1970: ts).formatted(date: .abbreviated, time: .shortened))",
                    "Last synced: \(Date(timeIntervalSince1970: ts).formatted(date: .abbreviated, time: .shortened))"
                ))
            }
        }
    }

    private var networkSection: some View {
        Section(L10n.t("本地网络参数", "Local Network")) {
            Toggle(L10n.t("锁屏/切网自动保活 (On-Demand)", "Auto-Reconnect (On-Demand)"), isOn: Binding(
                get: { store.settings.onDemandEnabled },
                set: { store.setOnDemand($0) }
            ))
            .tint(.cyan)

            Stepper(
                L10n.t("本地代理端口：\(store.settings.mixedPort)", "Local Mixed Port: \(store.settings.mixedPort)"),
                value: $store.settings.mixedPort,
                in: 1025...65000
            )
            .onChange(of: store.settings.mixedPort) { _ in store.savePersistedState() }

            Stepper(
                L10n.t("本地控制端口：\(store.settings.apiPort)", "Local Status API Port: \(store.settings.apiPort)"),
                value: $store.settings.apiPort,
                in: 1025...65000
            )
            .onChange(of: store.settings.apiPort) { _ in store.savePersistedState() }
        }
    }

    private var diagnosticsSection: some View {
        Section(L10n.t("运行日志与诊断", "Diagnostics")) {
            NavigationLink {
                TunnelLogsView()
            } label: {
                Label(L10n.t("查看隧道运行日志", "View Tunnel Logs"), systemImage: "doc.text.magnifyingglass")
            }
        }
    }

    private var aboutSection: some View {
        Section(L10n.t("关于与隐私", "About & Privacy")) {
            HStack {
                Text(L10n.t("当前版本", "Version"))
                Spacer()
                Text(appVersionString)
                    .foregroundStyle(.secondary)
            }
            Button {
                showPrivacyModal = true
            } label: {
                Label(L10n.t("查看隐私与网络数据说明", "Privacy & VPN Data Notice"), systemImage: "hand.raised")
            }
            if let privacyUrl = URL(string: "https://zhangzhimiao1994.github.io/omnivpn/privacy.html") {
                Link(destination: privacyUrl) {
                    Label(L10n.t("在线隐私政策网页", "Online Privacy Policy"), systemImage: "safari")
                }
            }
        }
    }

    private var appVersionString: String {
        let ver = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.26"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "28"
        return "v\(ver) (\(build))"
    }
}

/// 隧道运行日志子页面
struct TunnelLogsView: View {
    @EnvironmentObject private var store: AppStoreState

    var body: some View {
        List {
            if store.logs.isEmpty {
                Text(L10n.t("暂无隧道日志，连接后将在此显示实时内核输出", "No logs yet. Tunnel output will appear here once connected."))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(Array(store.logs.enumerated()), id: \.offset) { _, line in
                    Text(line)
                        .font(.caption2.monospaced())
                        .textSelection(.enabled)
                }
            }
        }
        .navigationTitle(L10n.t("隧道日志", "Tunnel Logs"))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { store.refreshLogs() }
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    store.refreshLogs()
                } label: {
                    Image(systemName: "arrow.clockwise")
                }
                Button {
                    UIPasteboard.general.string = store.logs.joined(separator: "\n")
                    store.showToast(L10n.t("已复制日志", "Logs copied"))
                } label: {
                    Image(systemName: "doc.on.doc")
                }
                Button(role: .destructive) {
                    store.clearLogs()
                } label: {
                    Image(systemName: "trash")
                }
            }
        }
    }
}
