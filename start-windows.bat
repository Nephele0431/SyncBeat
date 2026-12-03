@echo off
chcp 65001 >nul
title SyncBeat Live - 音律直播台

echo ==================================================
echo   音律直播台 (SyncBeat Live) 本地便携启动器
echo ==================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 20 或以上版本：
  echo        https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] 首次运行，正在安装运行依赖...
  call npm install
  if %errorlevel% neq 0 (
    echo [错误] 依赖安装失败，请检查网络连接后重试。
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [2/3] 正在构建前端生产资源...
  call npm run build
  if %errorlevel% neq 0 (
    echo [错误] 前端构建失败。
    pause
    exit /b 1
  )
)

echo [3/3] 正在启动本地直播点歌服务 (端口 3000)...
echo       浏览器将自动打开 http://localhost:3000
echo       按 Ctrl+C 可停止服务
echo.

start "" "http://localhost:3000"
call npx tsx server.ts --prod
pause
