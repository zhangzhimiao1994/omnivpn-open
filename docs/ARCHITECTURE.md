# 架构说明（Architecture）

OmniVPN Open 采用 Monorepo 架构，将核心配置解析/编译逻辑与共享 UI 解耦，适配多端宿主壳。

## 目录结构

```
omnivpn-open/
├── packages/
│   ├── core/          # @omnivpn/core：类型、协议解析、sing-box/Mihomo 编译、加密同步、安全工具
│   └── ui/            # @omnivpn/ui：React + Tailwind 共享界面（含首启合规声明弹窗）
├── apps/
│   ├── desktop/       # Electron 桌面端（Windows / macOS / Linux），支持可选 yamabiko 侧车
│   ├── linux-daemon/  # Linux 守护进程与 Web 控制面板
│   ├── android/       # Android Kotlin + VpnService 工程
│   ├── ios/           # iOS SwiftUI + NEPacketTunnelProvider 工程
│   └── harmonyos/     # HarmonyOS ArkTS 工程骨架
├── sync-server/       # 自托管零知识密文同步服务端（可选）
├── scripts/           # 构建、图标生成、合规审计与多平台校验脚本
└── docs/              # 文档
```

## Tsubasa 桌面桥接数据流

当用户配置 `tsubasa://` 节点并在桌面端启动时：

1. `@omnivpn/core` 生成本地 `yamabiko` TOML 配置，固定 `domestic = "none"` 与 `socks-listen = "127.0.0.1:20810"`。
2. 主核 `sing-box` 出站改写为指向 `127.0.0.1:20810` 的 `socks` 出站。
3. 自动追加针对 `tsubasa` 服务器 IPv4 的 `direct` 路由规则与 `tun.route_exclude_address`，避免流量回环。
4. 移动端不启动 `yamabiko` 侧车，UI 会标注「仅桌面端可用」。
