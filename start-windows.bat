@echo off
chcp 65001 >nul
cd /d "%~dp0"
title SyncBeat Live - 音律直播台

echo ==================================================
echo   音律直播台 (SyncBeat Live) 零依赖本地启动器
echo ==================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [提示] 未检测到 Node.js 运行环境。
  echo        本便携包已内置全部服务端与前端打包产物，无需 npm install，
  echo        只需安装一次 Node.js 20+ 即可离线启动：
  echo        https://nodejs.org/  或在终端执行: winget install OpenJS.NodeJS.LTS
  echo.
  pause
  exit /b 1
)

if not exist "dist-server\server.cjs" (
  echo [错误] 缺少 dist-server\server.cjs，请确认已完整解压压缩包。
  pause
  exit /b 1
)

if not exist "dist\index.html" (
  echo [错误] 缺少 dist\index.html，请确认已完整解压压缩包。
  pause
  exit /b 1
)

echo [启动] 无需安装依赖，正在直接启动本地点歌服务...
echo        按 Ctrl+C 可关闭服务
echo.

REM 优先以独立桌面窗口模式打开（类似桌面软件，无浏览器标签栏）
set "APP_URL=http://localhost:3000"
start "" /b cmd /c "timeout /t 2 /nobreak >nul && (start "" msedge --app=%APP_URL% --autoplay-policy=no-user-gesture-required 2>nul || start "" chrome --app=%APP_URL% --autoplay-policy=no-user-gesture-required 2>nul || start "" %APP_URL%)"

node dist-server\server.cjs
echo.
echo [已停止] 服务已退出。
pause
