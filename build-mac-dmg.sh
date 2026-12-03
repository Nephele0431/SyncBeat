#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=================================================="
echo "  音律直播台 · SyncBeat Live macOS 桌面端打包 (.dmg)"
echo "=================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 本机未检测到 Node.js，请先安装 Node.js 24 LTS：https://nodejs.org/"
  exit 1
fi

if [ ! -f "dist/index.html" ] || [ ! -f "dist-server/server.cjs" ]; then
  echo "[1/3] 正在编译前端与内嵌服务..."
  npm install --no-audit --no-fund
  npm run build
fi

echo "[2/3] 正在准备独立 Electron 打包工作区 (.desktop-build)..."
rm -rf .desktop-build
mkdir -p .desktop-build
cp -R dist .desktop-build/dist
cp -R dist-server .desktop-build/dist-server
cp -R electron .desktop-build/electron
cp -R skin-mods .desktop-build/skin-mods
cp package.local.json .desktop-build/package.json

echo "[3/3] 正在安装 Electron 并封装 macOS .dmg..."
(
  cd .desktop-build
  npm install --no-audit --no-fund
  npm run build:mac
)

mkdir -p release
cp -f .desktop-build/release/*.dmg release/

echo ""
echo "[完成] macOS 独立客户端已生成至 release/ 目录！"
