# 快速上手（Quick Start）

> 使用前请阅读根目录 [COMPLIANCE.md](../COMPLIANCE.md)，确保仅在合法合规的本地调试、内网互联与协议研究场景下使用。

## 1. 环境准备

- Node.js 20+（推荐 Node 24 LTS）
- npm 10+

## 2. 安装与构建

```bash
npm install
npm run build:core
npm run build:ui
npm run sync:platforms
npm run build:desktop
npm run build:linux
npm run build:sync
```

## 3. 运行测试与合规审计

```bash
npm run test:all
```

该命令依次执行：
1. `test:compliance` — 自动化合规审计脚本
2. `@omnivpn/core` 单元测试（含 `tsubasa://` 解析与 `yamabiko` TOML 侧车编排）
3. `smoke-test` 与全平台契约检查（若本地存在 `sing-box` 二进制则同时执行 `sing-box check`）

## 4. 可选：桌面端 Tsubasa（`yamabiko`）本地桥接

- 本项目不内置 `yamabiko` 二进制文件，也不提供任何服务端部署脚本。
- 如需在桌面端进行非商业技术学习研究，可在「内核与同步」页面按需从官方仓库 `AFK-in-RL/yamabiko` 下载对应平台的二进制文件，或手动放入 `data/cores/` 目录。
- `yamabiko` 受 **PolyForm Noncommercial License 1.0.0** 约束，严格禁止任何商业用途。
