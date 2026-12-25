import SwiftUI

/// OmniVPN 全功能自用版入口（完整保留六端共享 React UI、AI 管家、解锁检测与全部高级功能）
@main
struct OmniVPNPersonalApp: App {
    var body: some Scene {
        WindowGroup {
            ZStack {
                Color(red: 2 / 255, green: 6 / 255, blue: 23 / 255)
                    .ignoresSafeArea()
                WebBridgeView()
            }
            .preferredColorScheme(.dark)
            .onOpenURL { url in
                DeepLinkRouter.shared.enqueue(url.absoluteString)
            }
        }
    }
}
