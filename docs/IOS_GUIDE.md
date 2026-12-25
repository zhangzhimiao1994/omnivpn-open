# iOS 工程说明

`apps/ios/` 包含基于 SwiftUI 与 `NEPacketTunnelProvider` 的 iOS 客户端源码工程：

- 使用中性配置净化器 `IosConfigSanitizer.swift` 与 `SingBoxConfigBuilder.swift`，仅保留本地网络保留地址直连与用户自定义规则。
- 移动端不包含 `yamabiko` 侧车能力。
- 开发者须使用自有 Apple Developer 账号与描述文件在 macOS / Xcode 环境下编译与签名。
- 编译前可运行 `apps/ios/fetch-libbox.sh` 获取上游 `Libbox` 框架，或通过 `scripts/test-ios-config.swift` 验证配置生成逻辑。
