import SwiftUI
import UIKit

/// Tab 1：连接总览页（大圆环一键启停、节点快选、分流模式、实时流量、iPad 居中自适应布局）
struct DashboardView: View {
    @EnvironmentObject private var store: AppStoreState
    @State private var showQrScanner = false
    @State private var showLogsSheet = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    connectionHeroCard
                    if !store.traffic.lastError.isEmpty {
                        errorBanner(store.traffic.lastError)
                    }
                    modeAndNodeCard
                    trafficMetricsGrid
                    if store.nodes.isEmpty {
                        emptyOnboardingCard
                    }
                }
                .padding()
                .frame(maxWidth: 680)
                .frame(maxWidth: .infinity)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("OmniVPN")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showQrScanner = true
                    } label: {
                        Image(systemName: "qrcode.viewfinder")
                    }
                    .accessibilityLabel(L10n.t("扫码导入", "Scan QR Code"))
                }
            }
            .sheet(isPresented: $showQrScanner) {
                QrScannerSheet { code in
                    store.handleIncomingText(code)
                }
            }
            .sheet(isPresented: $showLogsSheet) {
                NavigationStack {
                    TunnelLogsView()
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button(L10n.t("关闭", "Close")) {
                                    showLogsSheet = false
                                }
                            }
                        }
                }
            }
        }
    }

    private var connectionHeroCard: some View {
        VStack(spacing: 16) {
            Button {
                store.toggleConnection()
            } label: {
                ZStack {
                    Circle()
                        .fill(
                            store.traffic.connected
                                ? Color.cyan.opacity(0.18)
                                : Color.secondary.opacity(0.12)
                        )
                        .frame(width: 148, height: 148)

                    Circle()
                        .strokeBorder(
                            store.traffic.connected ? Color.cyan : Color.secondary.opacity(0.4),
                            lineWidth: 4
                        )
                        .frame(width: 132, height: 132)

                    VStack(spacing: 6) {
                        if store.connecting {
                            ProgressView()
                                .tint(.cyan)
                                .scaleEffect(1.2)
                        } else {
                            Image(systemName: "power")
                                .font(.system(size: 38, weight: .semibold))
                                .foregroundStyle(store.traffic.connected ? Color.cyan : Color.primary)
                        }
                        Text(
                            store.connecting
                                ? L10n.t("连接中", "Connecting")
                                : (store.traffic.connected ? L10n.t("已连接", "Connected") : L10n.t("点击连接", "Connect"))
                        )
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(store.traffic.connected ? Color.cyan : Color.primary)
                    }
                }
            }
            .buttonStyle(.plain)

            VStack(spacing: 4) {
                Text(store.activeNode?.name ?? L10n.t("未选择服务器节点", "No Server Selected"))
                    .font(.headline)
                    .lineLimit(1)
                if let node = store.activeNode {
                    Text("\(node.protocol.shortBadge) · \(node.server):\(node.port)")
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                } else {
                    Text(L10n.t("请先导入自定义配置或扫描配对二维码", "Import a custom server profile or scan a QR code"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if !store.connectionHint.isEmpty {
                    Text(store.connectionHint)
                        .font(.caption)
                        .foregroundStyle(.cyan)
                        .padding(.top, 2)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .padding(.horizontal, 16)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20))
    }

    private var modeAndNodeCard: some View {
        VStack(spacing: 14) {
            Picker(L10n.t("路由模式", "Routing Mode"), selection: Binding(
                get: { store.settings.proxyMode },
                set: { store.setProxyMode($0) }
            )) {
                ForEach(ProxyMode.allCases) { mode in
                    Text(mode.displayName).tag(mode)
                }
            }
            .pickerStyle(.segmented)

            if !store.nodes.isEmpty {
                HStack {
                    Label(L10n.t("当前节点", "Active Node"), systemImage: "network")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Menu {
                        ForEach(store.nodes) { node in
                            Button {
                                store.selectNode(node)
                            } label: {
                                let msText = node.latencyMs.map { $0 > 0 ? " (\($0) ms)" : L10n.t(" (超时)", " (Timeout)") } ?? ""
                                if node.id == store.activeNode?.id {
                                    Label("\(node.name)\(msText)", systemImage: "checkmark")
                                } else {
                                    Text("\(node.name)\(msText)")
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Text(store.activeNode?.name ?? L10n.t("选择节点", "Select Node"))
                                .lineLimit(1)
                            Image(systemName: "chevron.up.chevron.down")
                                .font(.caption2)
                        }
                        .font(.subheadline.weight(.medium))
                    }
                }
            }

            Divider()

            Toggle(isOn: Binding(
                get: { store.settings.onDemandEnabled },
                set: { store.setOnDemand($0) }
            )) {
                Label(L10n.t("锁屏/切网自动重连 (On-Demand)", "Auto-Reconnect (On-Demand)"), systemImage: "arrow.triangle.2.circlepath")
                    .font(.subheadline)
            }
            .tint(.cyan)
        }
        .padding(16)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
    }

    private var trafficMetricsGrid: some View {
        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
            metricTile(
                title: L10n.t("实时下载", "Download"),
                value: "\(ByteFormatter.format(store.traffic.downBytesPerSec))/s",
                icon: "arrow.down.circle.fill",
                color: .cyan
            )
            metricTile(
                title: L10n.t("实时上传", "Upload"),
                value: "\(ByteFormatter.format(store.traffic.upBytesPerSec))/s",
                icon: "arrow.up.circle.fill",
                color: .mint
            )
            metricTile(
                title: L10n.t("累计下行", "Total Down"),
                value: ByteFormatter.format(store.traffic.totalDownBytes),
                icon: "chart.bar.fill",
                color: .indigo
            )
            metricTile(
                title: L10n.t("累计上行", "Total Up"),
                value: ByteFormatter.format(store.traffic.totalUpBytes),
                icon: "waveform.path.ecg",
                color: .purple
            )
        }
    }

    private func metricTile(title: String, value: String, icon: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(title, systemImage: icon)
                .font(.caption)
                .foregroundStyle(color)
            Text(value)
                .font(.headline.monospacedDigit())
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
    }

    private var emptyOnboardingCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(L10n.t("快速开始", "Quick Start"), systemImage: "sparkles")
                .font(.subheadline.bold())
                .foregroundStyle(.cyan)
            Text(L10n.t(
                "OmniVPN 为纯本地网络工具，不内置服务器。您可以通过剪贴板粘贴配置、扫描二维码或在「设置」中开启多端加密云同步。",
                "OmniVPN is a local network utility with no built-in servers. Import your own profile from clipboard, scan a QR code, or configure encrypted sync in Settings."
            ))
            .font(.footnote)
            .foregroundStyle(.secondary)
            HStack(spacing: 10) {
                Button {
                    if let txt = UIPasteboard.general.string, !txt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        store.handleIncomingText(txt)
                    } else {
                        store.showToast(L10n.t("剪贴板为空，请先复制节点链接或订阅地址", "Clipboard is empty. Copy a node URI or profile URL first."))
                    }
                } label: {
                    Label(L10n.t("剪贴板导入", "From Clipboard"), systemImage: "doc.on.clipboard")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.black)
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(.cyan)

                Button {
                    showQrScanner = true
                } label: {
                    Label(L10n.t("扫码导入", "Scan QR"), systemImage: "qrcode.viewfinder")
                        .font(.footnote.weight(.medium))
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
            }
        }
        .padding(16)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(.orange)
            Text(message)
                .font(.footnote)
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 4)
            Button {
                showLogsSheet = true
            } label: {
                Text(L10n.t("查看日志", "Logs"))
                    .font(.caption.bold())
            }
            .buttonStyle(.bordered)
            .tint(.orange)
        }
        .padding(14)
        .background(Color.orange.opacity(0.15), in: RoundedRectangle(cornerRadius: 14))
    }
}
