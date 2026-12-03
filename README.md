# 音律直播台 · SyncBeat Live（独立桌面客户端）

整合网易云音乐与 B 站音视频（`BV` / `av` / `au`）、B 站实时弹幕点歌、账号扫码/Cookie 登录、OBS 透明组件与多设备实时同步的独立直播点歌客户端。

## 独立桌面客户端特性

- **原生独立窗口**：基于 Electron 原生运行，无需打开浏览器标签页；无边框自定义标题栏支持窗口置顶（Pin），方便挂在游戏或直播画面旁。
- **系统托盘 & 后台常驻播放**：支持关闭窗口最小化到托盘继续播放音乐，并启用防休眠保护，托盘右键可直接切歌、暂停与静音。
- **游戏内全局快捷键**（可在「多端同步与配置」中一键开关）：
  - `Ctrl + Alt + →`：切下一首
  - `Ctrl + Alt + P`：播放 / 暂停
  - `Ctrl + Alt + M`：静音切换
- **便携数据目录**：便携版 `.exe` 会自动在程序同级目录创建 `syncbeat-data/` 保存歌单、规则、登录会话与主题偏好，拷贝到任意电脑即拷即用。
- **内嵌固定端口服务（默认 `13880`）**：启动后自动在本地提供 OBS 透明浏览器源与局域网手机遥控服务：
  - OBS 透明源：`http://127.0.0.1:13880/?mode=overlay&room=STUDIO-01`
  - 手机副屏遥控：打开客户端内「多端同步与配置」扫码即可同步切歌。

---

## 打包独立桌面版（Windows `.exe` / macOS `.dmg`）

### 方式一：GitHub Actions 云端自动打包（推荐，免本地环境配置）

1. 将本仓库推送至 GitHub。
2. 在 GitHub 仓库的 **Actions → Build Standalone Desktop Client** 中点击 **Run workflow**（或推送 `v1.0.0` 版本标签）。
3. 构建完成后直接下载安装包：
   - **Windows 便携单文件**：`SyncBeat-Live-Portable.exe`（免安装，任意 Windows 电脑双击即用）
   - **Windows 标准安装版**：`SyncBeat-Live-Setup.exe`
   - **macOS 磁盘镜像**：`SyncBeat-Live-arm64.dmg` / `SyncBeat-Live-x64.dmg`

### 方式二：本地一键打包

需要本机已安装 Node.js 20 LTS：

- **Windows**：双击运行 `build-windows-exe.bat`，成品输出在 `release/` 目录。
- **macOS**：终端执行 `chmod +x build-mac-dmg.sh && ./build-mac-dmg.sh`，成品输出在 `release/` 目录。
