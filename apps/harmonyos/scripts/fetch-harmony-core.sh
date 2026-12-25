#!/usr/bin/env bash
set -euo pipefail

# 一键拉取 sing-box arm64 二进制并放置到 HarmonyOS NEXT entry/libs/arm64-v8a/
SING_BOX_VER="${1:-1.14.9}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HM_DIR="$(dirname "$SCRIPT_DIR")"
LIBS_DIR="${HM_DIR}/entry/libs/arm64-v8a"

mkdir -p "$LIBS_DIR"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "正在下载 sing-box ${SING_BOX_VER} linux-arm64 二进制..."
curl -fSL "https://github.com/SagerNet/sing-box/releases/download/v${SING_BOX_VER}/sing-box-${SING_BOX_VER}-linux-arm64.tar.gz" -o "${TMP_DIR}/sb.tar.gz"
tar -xzf "${TMP_DIR}/sb.tar.gz" -C "$TMP_DIR"
FOUND="$(find "$TMP_DIR" -name 'sing-box' -type f | head -n 1)"
cp "$FOUND" "${LIBS_DIR}/libsingbox.so"
chmod +x "${LIBS_DIR}/libsingbox.so"
echo "已就绪：${LIBS_DIR}/libsingbox.so，请使用 DevEco Studio 打开 apps/harmonyos 签名构建 HAP。"
