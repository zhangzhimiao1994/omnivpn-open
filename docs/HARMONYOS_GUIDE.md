# HarmonyOS 工程说明

`apps/harmonyos/` 包含基于 ArkTS 的 HarmonyOS 工程骨架，共享 `@omnivpn/ui` 编译生成的静态 Web 资源：

- 运行 `npm run sync:platforms` 会将最新 `dist-ui/` 同步至 `apps/harmonyos/entry/src/main/resources/rawfile/web/`。
- 工程不包含任何内置节点、区域规则集或商业核心。
- 请在 DevEco Studio 中配置自有签名证书进行本地编译与调试。
