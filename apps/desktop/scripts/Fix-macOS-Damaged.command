#!/bin/bash
echo "=== OmniVPN macOS 首次打开修复工具 ==="
APP_PATH="/Applications/OmniVPN.app"
if [ ! -d "$APP_PATH" ]; then
  echo "未在 /Applications 中找到 OmniVPN.app。"
  echo "请先将 OmniVPN 图标拖入「应用程序 (Applications)」文件夹，再重新运行本脚本。"
  read -r -p "按回车键退出..."
  exit 1
fi

echo "1/2 正在移除 macOS 下载隔离标记 (com.apple.quarantine)..."
if ! xattr -drs com.apple.quarantine "$APP_PATH" 2>/dev/null; then
  echo "需要管理员权限（请输入 Mac 开机密码，输入时屏幕不显示字符，输完按回车）："
  sudo xattr -drs com.apple.quarantine "$APP_PATH" || true
fi

echo "2/2 正在执行本地临时签名校验..."
if ! codesign --force --deep --sign - "$APP_PATH" 2>/dev/null; then
  sudo codesign --force --deep --sign - "$APP_PATH"
fi

echo "修复完成！正在启动 OmniVPN..."
open "$APP_PATH"
