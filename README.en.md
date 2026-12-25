# OmniVPN Open

**A pure non-commercial, open-source, cross-platform local multi-protocol network configuration and debugging client.**

> [!IMPORTANT]
> This repository is strictly a neutral local network utility (similar in scope to `sing-box` / `v2ray` clients).
> It bundles **NO servers, nodes, subscriptions, or commercial recommendations**. Please read [COMPLIANCE.md](./COMPLIANCE.md) and comply with all applicable local laws and regulations (including PRC laws where applicable).

## Key Features

- **Multi-Protocol Config Parsing**: Supports VMess, VLESS, Shadowsocks, Trojan, Hysteria2, TUIC, AnyTLS, WireGuard, AmneziaWG, OpenVPN, NaiveProxy, SOCKS5, HTTP, Clash YAML, sing-box JSON, and Surge INI.
- **Optional Desktop-Only Tsubasa Bridge**: Parses `tsubasa://` URIs and generates local `yamabiko` SOCKS5 sidecar configs (`domestic = "none"` with anti-loop `direct` rule and `tun.route_exclude_address`). No `yamabiko` binary is bundled. Upstream `yamabiko`/`tsubasa` is under **PolyForm Noncommercial License 1.0.0** (strictly non-commercial).
- **Neutral Routing**: Defaults strictly to RFC 1918 private LAN and localhost direct rules. No built-in region bypass rulesets or hardcoded third-party app lists.
- **Multi-Core Orchestration**: `sing-box`, `Mihomo`, `Xray`, `AmneziaWG`, `OpenVPN`, and optional `yamabiko` desktop bridge.
- **E2E Encrypted Sync**: WebDAV, GitHub Gist, or self-hosted `sync-server` encrypted client-side with PBKDF2-SHA256 + AES-256-GCM.
- **Local Monitoring & Diagnostics**: Active connections table, live core log stream, compiled config preview, latency/throughput tests, and offline diagnostics.

## Compliance & Automated Audit

Run `npm run test:compliance` (included in `npm run test:all` and CI) to verify no forbidden files or high-risk terms exist in the repository. See [COMPLIANCE.md](./COMPLIANCE.md) for full details.

## Quick Start

```bash
npm install
npm run build:core
npm run build:ui
npm run sync:platforms
npm run test:all
```
