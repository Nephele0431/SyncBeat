@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Build SyncBeat Live Windows EXE

echo ==================================================
echo   打包独立桌面版 SyncBeat-Live-Portable.exe
echo ==================================================
echo   说明：此步骤会将 Node.js + Chromium 打包进单个 .exe，
echo         生成后拷到任意未装 Node.js 的 Windows 电脑均可直接双击运行。
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 打包 EXE 需要本机先安装 Node.js 20+：https://nodejs.org/
  pause
  exit /b 1
)

set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/

echo [1/2] 正在安装 Electron 打包组件（已配置国内镜像加速）...
call npm install --registry=https://registry.npmmirror.com
if %errorlevel% neq 0 (
  echo [错误] 依赖安装失败，请检查网络连接。
  pause
  exit /b 1
)

echo [2/2] 正在封装 Windows 绿色单文件版 .exe...
call npm run build:exe
if %errorlevel% neq 0 (
  echo [错误] EXE 打包失败。
  pause
  exit /b 1
)

echo.
echo [完成] 已生成至 release\SyncBeat-Live-Portable.exe
explorer release
pause
