import SwiftUI

/// 纯原生 4-Tab 主界面（连接 / 节点 / 规则 / 设置，自动适配中英文系统语言）
struct MainTabView: View {
    @EnvironmentObject private var store: AppStoreState

    var body: some View {
        ZStack(alignment: .top) {
            TabView(selection: $store.selectedTab) {
                DashboardView()
                    .tabItem {
                        Label(L10n.t("连接", "Connect"), systemImage: "power.circle.fill")
                    }
                    .tag(0)

                NodesView()
                    .tabItem {
                        Label(L10n.t("节点", "Nodes"), systemImage: "server.rack")
                    }
                    .tag(1)

                RoutingView()
                    .tabItem {
                        Label(L10n.t("规则", "Routing"), systemImage: "arrow.triangle.branch")
                    }
                    .tag(2)

                SettingsView()
                    .tabItem {
                        Label(L10n.t("设置", "Settings"), systemImage: "gearshape.fill")
                    }
                    .tag(3)
            }
            .tint(.cyan)

            if let toast = store.toastMessage {
                Text(toast)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.ultraThinMaterial, in: Capsule())
                    .overlay(Capsule().stroke(Color.cyan.opacity(0.45), lineWidth: 1))
                    .shadow(radius: 10)
                    .padding(.top, 8)
                    .padding(.horizontal, 16)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .zIndex(99)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: store.toastMessage)
        .sheet(isPresented: $store.showPrivacySheet) {
            PrivacyDisclosureSheet(
                requireAcceptance: !store.settings.privacyAccepted,
                onAccept: { store.acceptPrivacyAndContinue() }
            )
        }
    }
}

/// 合规隐私与网络数据透明声明 Sheet（首次开启系统 VPN 前展示，满足 App Store Guideline 5.4）
struct PrivacyDisclosureSheet: View {
    let requireAcceptance: Bool
    var onAccept: (() -> Void)? = nil
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Label(L10n.t("隐私与网络数据说明", "Privacy & VPN Data Notice"), systemImage: "hand.raised.fill")
                        .font(.title3.bold())
                        .foregroundStyle(.cyan)

                    infoBlock(
                        title: L10n.t("1. 零日志与零追踪", "1. Zero Logging & Zero Tracking"),
                        body: L10n.t(
                            "OmniVPN 是纯本地网络代理与路由调试工具，不收集、不存储、不出售您的浏览历史、DNS 查询、IP 地址或个人身份信息，也不包含任何第三方广告或统计 SDK。",
                            "OmniVPN is a local network proxy and routing diagnostic utility. We do not collect, log, store, or sell your browsing history, DNS queries, IP addresses, or personal data, and we include zero third-party analytics or ad SDKs."
                        )
                    )
                    infoBlock(
                        title: L10n.t("2. 用户自主配置加密隧道", "2. User-Controlled Encrypted Tunnel"),
                        body: L10n.t(
                            "本应用不内置任何第三方代理服务。仅在您手动导入自有服务器配置并点击连接时，通过 iOS 系统 NetworkExtension (NEPacketTunnelProvider) 建立您指定的加密网络隧道。",
                            "This app does not bundle or sell any VPN servers. Only after you import your own server configuration and tap Connect will the app use Apple's NEPacketTunnelProvider to establish an encrypted tunnel to your designated endpoint."
                        )
                    )
                    infoBlock(
                        title: L10n.t("3. 可选端到端加密云同步", "3. Optional End-to-End Encrypted Sync"),
                        body: L10n.t(
                            "若您主动开启多端同步，配置数据会在本机使用 PBKDF2-SHA256 + AES-256-GCM 加密后再上传至您自己的 GitHub Gist、WebDAV 或自托管存储，服务端仅存密文。",
                            "If you enable multi-device sync, your configuration is encrypted locally using PBKDF2-HMAC-SHA256 and AES-256-GCM before uploading to your own storage (GitHub Gist, WebDAV, or self-hosted server)."
                        )
                    )
                    infoBlock(
                        title: L10n.t("4. 随时可撤回系统权限", "4. Full User Control"),
                        body: L10n.t(
                            "您可以随时在应用内断开连接，或在 iOS「设置 → 通用 → VPN 与设备管理」中删除 OmniVPN 隧道配置。",
                            "You can disconnect at any time inside the app or remove the VPN configuration in iOS Settings -> General -> VPN & Device Management."
                        )
                    )
                }
                .padding()
                .frame(maxWidth: 680)
                .frame(maxWidth: .infinity)
            }
            .navigationTitle(L10n.t("隐私政策", "Privacy Policy"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("关闭", "Close")) { dismiss() }
                }
                if requireAcceptance {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(L10n.t("同意并继续", "Agree & Continue")) {
                            onAccept?()
                        }
                        .bold()
                    }
                }
            }
        }
    }

    private func infoBlock(title: String, body: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.subheadline.bold())
            Text(body)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
    }
}
