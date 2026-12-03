#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

echo "=================================================="
echo "  音律直播台 (SyncBeat Live) 零依赖本地启动器"
echo "=================================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[提示] 未检测到 Node.js，请先安装 Node.js 20+：https://nodejs.org/"
  exit 1
fi

if [ ! -f "dist-server/server.cjs" ] || [ ! -f "dist/index.html" ]; then
  echo "[错误] 缺少 dist-server/server.cjs 或 dist/index.html，请确认完整解压。"
  exit 1
fi

echo "[启动] 无需 npm install，正在直接启动本地服务..."
echo "       按 Ctrl+C 可停止服务"
echo ""

if command -v open >/dev/null 2>&1; then
  (sleep 1.5 && open "http://localhost:3000") &
elif command -v xdg-open >/dev/null 2>&1; then
  (sleep 1.5 && xdg-open "http://localhost:3000") &
fi

exec node dist-server/server.cjs
