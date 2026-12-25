import SwiftUI

/// Tab 3：自定义路由分流规则页（中英双语自适应）
struct RoutingView: View {
    @EnvironmentObject private var store: AppStoreState
    @State private var showAddRule = false

    var body: some View {
        NavigationStack {
            List {
                Section(L10n.t("路由策略", "Routing Policy")) {
                    Picker(L10n.t("分流模式", "Routing Mode"), selection: Binding(
                        get: { store.settings.proxyMode },
                        set: { store.setProxyMode($0) }
                    )) {
                        ForEach(ProxyMode.allCases) { mode in
                            Text(mode.displayName).tag(mode)
                        }
                    }

                    Toggle(isOn: Binding(
                        get: { store.settings.bypassLocalAndCnRules },
                        set: {
                            store.settings.bypassLocalAndCnRules = $0
                            store.reloadTunnelIfConnected()
                        }
                    )) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(L10n.t("启用随包本地区域分流规则", "Bundled Regional Direct Rules"))
                            Text(L10n.t("仅使用随包离线规则集直连本地流量，不联网下载", "Uses bundled offline rule-sets only; private LANs are always direct"))
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .tint(.cyan)
                }

                Section(L10n.t("自定义分流规则 (\(store.rules.count))", "Custom Rules (\(store.rules.count))")) {
                    if store.rules.isEmpty {
                        Text(L10n.t("暂无自定义规则，点击右上角「+」可添加域名或 IP 段分流规则", "No custom rules yet. Tap '+' above to add domain or IP-CIDR rules."))
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 8)
                    } else {
                        ForEach($store.rules) { $rule in
                            HStack {
                                Toggle("", isOn: $rule.enabled)
                                    .labelsHidden()
                                    .tint(.cyan)
                                    .onChange(of: rule.enabled) { _ in
                                        store.savePersistedState()
                                    }

                                VStack(alignment: .leading, spacing: 3) {
                                    Text(rule.value)
                                        .font(.subheadline.monospaced())
                                    Text(rule.type.rawValue)
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }

                                Spacer()

                                Text(rule.target.displayName)
                                    .font(.caption.bold())
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(targetColor(rule.target).opacity(0.18), in: Capsule())
                                    .foregroundStyle(targetColor(rule.target))
                            }
                        }
                        .onDelete { offsets in
                            store.rules.remove(atOffsets: offsets)
                            store.savePersistedState()
                        }
                    }
                }

                if store.traffic.connected {
                    Section {
                        Button {
                            store.reloadTunnelIfConnected()
                        } label: {
                            Label(L10n.t("立即重载隧道使规则生效", "Reload Tunnel to Apply Rules"), systemImage: "arrow.clockwise.circle.fill")
                                .frame(maxWidth: .infinity)
                        }
                    }
                }
            }
            .navigationTitle(L10n.t("分流规则", "Routing"))
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        showAddRule = true
                    } label: {
                        Image(systemName: "plus")
                    }
                }
            }
            .sheet(isPresented: $showAddRule) {
                AddRuleSheet { newRule in
                    store.rules.insert(newRule, at: 0)
                    store.savePersistedState()
                }
            }
        }
    }

    private func targetColor(_ target: RoutingRuleTarget) -> Color {
        switch target {
        case .direct: return .green
        case .proxy: return .cyan
        case .reject: return .red
        }
    }
}

private struct AddRuleSheet: View {
    var onAdd: (RoutingRuleItem) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var type: RoutingRuleType = .domainSuffix
    @State private var value = ""
    @State private var target: RoutingRuleTarget = .direct

    var body: some View {
        NavigationStack {
            Form {
                Picker(L10n.t("匹配类型", "Match Type"), selection: $type) {
                    ForEach(RoutingRuleType.allCases) { t in
                        Text(t.rawValue).tag(t)
                    }
                }
                TextField(
                    type == .ipCidr
                        ? L10n.t("例如：192.168.1.0/24", "e.g. 192.168.1.0/24")
                        : L10n.t("例如：example.com", "e.g. example.com"),
                    text: $value
                )
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                Picker(L10n.t("路由动作", "Action"), selection: $target) {
                    ForEach(RoutingRuleTarget.allCases) { act in
                        Text(act.displayName).tag(act)
                    }
                }
            }
            .navigationTitle(L10n.t("新增分流规则", "Add Routing Rule"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L10n.t("取消", "Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L10n.t("添加", "Add")) {
                        onAdd(RoutingRuleItem(type: type, value: value.trimmingCharacters(in: .whitespacesAndNewlines), target: target))
                        dismiss()
                    }
                    .disabled(value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}
