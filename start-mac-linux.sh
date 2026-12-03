#!/usr/bin/env bash
set -e

echo "=================================================="
echo "  音律直播台 (SyncBeat Live) 本地便携启动器"
echo "=================================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 未检测到 Node.js，请先安装 Node.js 20+：https://nodejs.org/"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/3] 首次运行，正在安装运行依赖..."
  npm install
fi

if [ ! -f "dist/index.html" ]; then
  echo "[2/3] 正在构建前端生产资源..."
  npm run build
fi

echo "[3/3] 正在启动本地直播点歌服务 (http://localhost:3000)..."
echo "      按 Ctrl+C 可停止服务"
echo ""

if command -v open >/dev/null 2>&1; then
  (sleep 1.5 && open "http://localhost:3000") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 1.5 && xdg-open "http://localhost:3000") &
fi

exec npx tsx server.ts --prod
