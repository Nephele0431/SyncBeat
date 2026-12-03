@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 打包音律直播台独立桌面客户端 (Windows EXE)

echo ==================================================
echo   音律直播台 · SyncBeat Live 独立桌面客户端打包
echo ==================================================
echo   生成目标：
echo     - release\SyncBeat-Live-Portable.exe (免安装便携单文件)
echo     - release\SyncBeat-Live-Setup.exe    (标准安装版)
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 本机未检测到 Node.js，请先安装 Node.js 24 LTS：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "dist\index.html" goto :build_core
if not exist "dist-server\server.cjs" goto :build_core
goto :stage_desktop

:build_core
echo [1/3] 检测到尚未编译前端与内嵌服务，正在编译...
call npm install --no-audit --no-fund --registry=https://registry.npmmirror.com
if %errorlevel% neq 0 (
  echo [错误] 构建依赖安装失败，请检查网络连接或使用 GitHub Actions 云端打包。
  pause
  exit /b 1
)
call npm run build
if %errorlevel% neq 0 (
  echo [错误] 前端与内嵌服务编译失败。
  pause
  exit /b 1
)

:stage_desktop
echo [2/3] 正在准备独立 Electron 打包工作区 (.desktop-build)...
if exist ".desktop-build" rmdir /s /q ".desktop-build"
mkdir ".desktop-build"
xcopy /e /i /y /q "dist" ".desktop-build\dist" >nul
xcopy /e /i /y /q "dist-server" ".desktop-build\dist-server" >nul
xcopy /e /i /y /q "electron" ".desktop-build\electron" >nul
xcopy /e /i /y /q "skin-mods" ".desktop-build\skin-mods" >nul
copy /y "package.local.json" ".desktop-build\package.json" >nul

set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/

echo [3/3] 正在安装 Electron 并封装 Windows 独立客户端...
pushd ".desktop-build"
call npm install --no-audit --no-fund --registry=https://registry.npmmirror.com
if %errorlevel% neq 0 (
  popd
  echo [错误] Electron 依赖安装失败，请检查网络。
  pause
  exit /b 1
)
call npm run build:win
if %errorlevel% neq 0 (
  popd
  echo [错误] Windows EXE 打包失败。
  pause
  exit /b 1
)
popd

if not exist "release" mkdir "release"
copy /y ".desktop-build\release\*.exe" "release\" >nul

echo.
echo [完成] 独立桌面客户端已生成至 release\ 目录！
echo        双击 SyncBeat-Live-Portable.exe 即可直接运行（无需浏览器，无需 Node.js）。
explorer release
pause
