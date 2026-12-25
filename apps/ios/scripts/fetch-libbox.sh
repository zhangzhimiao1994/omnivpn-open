#!/usr/bin/env bash
set -euo pipefail

# 一键编译官方 sing-box Libbox.xcframework (iOS arm64) + 拉取离线精确规则集 + 生成 Xcode 工程
SING_BOX_VER="${SING_BOX_VER:-1.14.9}"
SKIP_XCODEGEN=0
FORCE_REBUILD=0
CUSTOM_BUNDLE_ID="${OMNI_IOS_BUNDLE_ID:-}"
CUSTOM_TEAM_ID="${OMNI_IOS_TEAM_ID:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-xcodegen) SKIP_XCODEGEN=1; shift ;;
    --force) FORCE_REBUILD=1; shift ;;
    --bundle-id) CUSTOM_BUNDLE_ID="$2"; shift 2 ;;
    --team-id) CUSTOM_TEAM_ID="$2"; shift 2 ;;
    --version) SING_BOX_VER="$2"; shift 2 ;;
    *) shift ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
IOS_DIR="$(dirname "$SCRIPT_DIR")"
FW_DIR="${IOS_DIR}/Frameworks"
RULES_DIR="${IOS_DIR}/PacketTunnel/Rules"

mkdir -p "$FW_DIR" "$RULES_DIR"

# 1. 创建离线规则目录（不预置区域定向规则集）
echo "已就绪 iOS 规则目录: $RULES_DIR"

# 2. 编译 Libbox.xcframework (iOS arm64, 内置 with_low_memory 标签)
if [[ "$FORCE_REBUILD" -eq 1 || ! -d "${FW_DIR}/Libbox.xcframework" ]]; then
  if ! command -v go >/dev/null 2>&1; then
    echo "错误：未检测到 Go 环境，请先安装 Go 1.26+ (brew install go)"
    exit 1
  fi

  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT

  GOPATH_BIN="$(go env GOPATH)/bin"
  export PATH="${GOPATH_BIN}:${PATH}"

  if ! command -v gomobile >/dev/null 2>&1; then
    echo "正在安装 sagernet/gomobile v0.1.13..."
    go install -v github.com/sagernet/gomobile/cmd/gomobile@v0.1.13
    go install -v github.com/sagernet/gomobile/cmd/gobind@v0.1.13
  fi
  gomobile init

  echo "正在拉取 SagerNet/sing-box v${SING_BOX_VER} 源码并编译 iOS Libbox.xcframework..."
  git clone --depth 1 --branch "v${SING_BOX_VER}" https://github.com/SagerNet/sing-box.git "${TMP_DIR}/sing-box"
  (
    cd "${TMP_DIR}/sing-box"
    go run ./cmd/internal/build_libbox -target apple -platform ios
  )

  if [[ ! -d "${TMP_DIR}/sing-box/Libbox.xcframework" ]]; then
    echo "错误：Libbox.xcframework 生成失败"
    exit 1
  fi

  rm -rf "${FW_DIR}/Libbox.xcframework"
  cp -R "${TMP_DIR}/sing-box/Libbox.xcframework" "${FW_DIR}/Libbox.xcframework"
  echo "Libbox.xcframework 编译完成：${FW_DIR}/Libbox.xcframework"
else
  echo "检测到已有 Libbox.xcframework，跳过编译（如需重编请传 --force）"
fi

# 3. 可选替换自定义 Bundle ID / App Group / Team ID（便于个人或公司 Apple 开发者账号直接签名）
if [[ -n "$CUSTOM_BUNDLE_ID" ]]; then
  APP_GROUP="group.${CUSTOM_BUNDLE_ID}"
  echo "正在配置 Bundle ID = ${CUSTOM_BUNDLE_ID}, App Group = ${APP_GROUP}"
  sed -i '' "s/PRODUCT_BUNDLE_IDENTIFIER: com.omnivpn.ios.PacketTunnel/PRODUCT_BUNDLE_IDENTIFIER: ${CUSTOM_BUNDLE_ID}.PacketTunnel/g" "${IOS_DIR}/project.yml"
  sed -i '' "s/PRODUCT_BUNDLE_IDENTIFIER: com.omnivpn.ios/PRODUCT_BUNDLE_IDENTIFIER: ${CUSTOM_BUNDLE_ID}/g" "${IOS_DIR}/project.yml"
  sed -i '' "s/group.com.omnivpn.shared/${APP_GROUP}/g" "${IOS_DIR}/project.yml"
fi

if [[ -n "$CUSTOM_TEAM_ID" ]]; then
  echo "正在配置 Apple Development Team = ${CUSTOM_TEAM_ID}"
  sed -i '' "s/DEVELOPMENT_TEAM: \"\"/DEVELOPMENT_TEAM: \"${CUSTOM_TEAM_ID}\"/g" "${IOS_DIR}/project.yml"
fi

# 4. 生成 OmniVPN.xcodeproj
if [[ "$SKIP_XCODEGEN" -eq 0 ]]; then
  if command -v xcodegen >/dev/null 2>&1; then
    (cd "$IOS_DIR" && xcodegen generate)
    echo "已生成 ${IOS_DIR}/OmniVPN.xcodeproj，可在 Xcode 中选择开发者团队直接编译装机或上传 TestFlight。"
  else
    echo "提示：请安装 xcodegen (brew install xcodegen) 后在 apps/ios 目录运行 xcodegen generate"
  fi
fi
