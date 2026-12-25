# OmniVPN Open

**纯非商业、开源、跨平台的本地多协议网络调试与配置管理客户端。**

> [!IMPORTANT]
> 本项目仅作为通用网络协议调试、内网互联与弱网传输学习工具（参考 `sing-box` / `v2ray` 等中性开源工具边界）。
> **不内置任何服务器、节点、订阅或服务商推荐**。使用前请完整阅读 [COMPLIANCE.md](./COMPLIANCE.md)，并严格遵守《中华人民共和国刑法》《中华人民共和国网络安全法》《计算机信息网络国际联网管理暂行规定》及所在地全部法律法规。

## 核心能力

- **通用多协议配置解析**：支持 VMess / VLESS / Shadowsocks / Trojan / Hysteria2 / TUIC / AnyTLS / WireGuard / AmneziaWG / OpenVPN / NaiveProxy / SOCKS5 / HTTP 及 Clash YAML / sing-box JSON / Surge INI 导入导出。
- **可选桌面端 Tsubasa 本地桥接**：支持 `tsubasa://` 参数解析，并生成本地 `yamabiko` SOCKS5 侧车配置（`domestic = "none"`，自动写入防回环直连与 `route_exclude_address`）。**不内置 `yamabiko` 二进制**，仅限桌面端按需下载使用，遵循上游 **PolyForm Noncommercial License**（严禁商业用途）。
- **中性路由与规则管理**：默认仅保留 RFC 1918 局域网与本地回环地址直连，不内置区域绕过规则集或第三方应用包名清单；支持用户自定义域名、IP、进程/包名规则与 JS 覆写脚本。
- **多内核调度**：统一调度 `sing-box` / `Mihomo` / `Xray` / `AmneziaWG` / `OpenVPN` 及可选 `yamabiko` 本地桥接。
- **端到端加密配置同步**：支持 WebDAV / GitHub Gist / 自建 `sync-server`，本地采用 PBKDF2-SHA256 + AES-256-GCM 加密后存储。
- **实时监控与本地诊断**：提供活跃连接表、实时内核日志流、配置 JSON 预览、延迟/吞吐测试与离线诊断。
- **多端共享架构**：共享 `@omnivpn/core` 与 `@omnivpn/ui`，覆盖 Windows / macOS / Linux / Android / iOS / HarmonyOS（工程骨架）。

## 许可与合规

- 本仓库代码遵循开源协议（详见 [LICENSE](./LICENSE)），**不包含任何付费或闭源授权模块**。
- 可选组件 `yamabiko`（Tsubasa）受 **PolyForm Noncommercial License 1.0.0** 约束，严禁商业使用。
- 详细合规边界请查阅 [COMPLIANCE.md](./COMPLIANCE.md)。

## 开发与测试

```bash
npm install
npm run build:core
npm run build:ui
npm run sync:platforms
npm run test:all          # 包含单元测试、合规审计与多端配置检查
```

## 文档

- [COMPLIANCE.md](./COMPLIANCE.md) — 法律法规合规与非商业声明
- [docs/QUICKSTART.md](./docs/QUICKSTART.md) — 快速上手
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — 架构说明
- [docs/MULTI_DEVICE_SYNC.md](./docs/MULTI_DEVICE_SYNC.md) — 端到端加密同步说明
- [docs/FAQ.md](./docs/FAQ.md) — 常见问题
- [docs/IOS_GUIDE.md](./docs/IOS_GUIDE.md) — iOS 工程说明
- [docs/HARMONYOS_GUIDE.md](./docs/HARMONYOS_GUIDE.md) — HarmonyOS 工程说明
