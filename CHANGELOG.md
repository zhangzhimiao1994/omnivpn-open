# 更新日志（CHANGELOG）

## v1.0.26（OmniVPN Open 初始开源发布）

- 建立纯非商业、开源、中性的跨平台网络协议客户端仓库 **OmniVPN Open**。
- 彻底移除所有商业核心、服务器部署/推荐、平台解锁探测、区域规则集与绕过清单。
- 新增启动前必读的「法律法规合规与合法用途声明」弹窗及 [COMPLIANCE.md](./COMPLIANCE.md)。
- 新增自动化合规审计脚本 `scripts/compliance-audit.mjs`，并接入 `npm run test:all` 与 CI 工作流。
- 新增可选桌面端 **Tsubasa**（`yamabiko`）非商业本地 SOCKS5 桥接支持（不内置二进制、不提供服务端脚本，标注 PolyForm Noncommercial License）。
- 保留通用多协议配置解析、Sub-Store 本地清洗管道、自定义分流规则、链式代理、Tailscale 端点集成、WebDAV / Gist / 自托管加密同步、本地日志与活跃连接监控。
