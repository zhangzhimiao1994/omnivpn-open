import SwiftUI

/// OmniVPN App Store 纯原生 SwiftUI 客户端入口（零 WebKit / 零动态脚本）
@main
struct OmniVPNApp: App {
    @StateObject private var store = AppStoreState()

    var body: some Scene {
        WindowGroup {
            MainTabView()
                .environmentObject(store)
                .preferredColorScheme(.dark)
                .onOpenURL { url in
                    store.handleIncomingUrl(url)
                }
        }
    }
}
