# 音律直播台 · SyncBeat Live（免安装本地便携版）

融合 **AwooMusicBot**（OBS 透明组件、网易云音乐、大航海与礼物规则）与 **BiliAudioBot**（B站音视频点歌、VIP 自动替补、B站扫码/Cookie 登录）的跨设备直播点歌系统。

## 为什么现在可以真正开箱即用？
压缩包内已预编译全部运行组件：
- **`dist-server/server.cjs`**：已将 Express、WebSocket、二维码、B站/网易云代理引擎打包为**单文件零依赖服务端**，运行**不需要 `npm install`**。
- **`dist/`**：已预编译的完整前端界面与 OBS 组件。
- **`electron/main.cjs` + `build-windows-exe.bat`**：如需像 AwooMusicBot / BiliAudioBot 一样生成免 Node.js 的独立单文件 Windows `.exe`，可一键封装。

---

## 方式一：零依赖直接启动（推荐，仅需 Node.js 20+）

### Windows
1. 完整解压本压缩包。
2. 双击 **`start-windows.bat`**。
3. 无需联网装依赖，脚本会直接运行 `node dist-server\server.cjs` 并以独立桌面窗口模式打开主控台（支持自动后台播放与自动避让被占用端口）。

### macOS / Linux
```bash
chmod +x start-mac-linux.sh
./start-mac-linux.sh
```

---

## 方式二：封装为独立 Windows 单文件 `.exe`（无需 Node.js 拷贝到任意电脑）
1. 在已安装 Node.js 20+ 的电脑上，双击 **`build-windows-exe.bat`**（内置国内 npmmirror 镜像加速）。
2. 打包完成后会在 `release\SyncBeat-Live-Portable.exe` 生成包含 Electron + Node.js 的独立绿色可执行程序。

---

## 多设备局域网同步与 OBS 接入
启动后，终端会打印本机的**局域网地址**（如 `http://192.168.1.105:3000`）：
- **OBS 透明浏览器源**：在 OBS Studio / B站直播姬中添加「浏览器源」，填入 `http://localhost:3000/?mode=overlay&room=STUDIO-01`（建议尺寸 `480 × 320`）。
- **手机/平板副屏遥控**：在同一 Wi-Fi 下打开「多端互联」扫码即可控制切歌、音量与插队。
