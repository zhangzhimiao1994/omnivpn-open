import Foundation

/// 轻量级中英双语本地化助手（自动跟随 iOS 系统首选语言：英文系统审核员看到完整地道英文，中文系统显示简体中文）
enum L10n {
    static var isChinese: Bool {
        guard let preferred = Locale.preferredLanguages.first?.lowercased() else {
            return false
        }
        return preferred.hasPrefix("zh")
    }

    static func t(_ zh: String, _ en: String) -> String {
        isChinese ? zh : en
    }
}
