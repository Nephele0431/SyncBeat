# 音律直播台 · SyncBeat Live（本地便携版）

融合 **AwooMusicBot**（高颜值 UI、网易云音乐、OBS 透明组件、大航海与礼物规则）与 **BiliAudioBot**（B站音视频点歌、VIP 自动替补、账号扫码登录）的跨设备直播点歌系统。

## 快速启动（本地运行）

### 前置环境
安装 **Node.js 20+**（官方下载：https://nodejs.org/ ）。

### Windows 用户（推荐）
1. 解压压缩包到任意文件夹（建议路径不含特殊符号）。
2. 双击运行 **`start-windows.bat`**。
3. 首次运行会自动安装依赖，随后自动启动本地服务并在浏览器打开 `http://localhost:3000`。

### macOS / Linux 用户
1. 在终端进入解压目录：
   ```bash
   chmod +x start-mac-linux.sh
   ./start-mac-linux.sh
   ```
2. 服务启动后打开 `http://localhost:3000`。

### 手动命令启动
```bash
npm install
npm run build
npx tsx server.ts --prod
```

## 多设备局域网互联与 OBS 接入

启动后，终端会自动打印本机的 **局域网访问地址**（例如 `http://192.168.1.105:3000`）：

- **主控台（直播电脑）**：`http://localhost:3000/?room=STUDIO-01`
- **副屏遥控（手机 / 平板）**：在主控台「多端互联」页扫码，或访问 `http://<本机局域网IP>:3000/?mode=remote&room=STUDIO-01`
- **OBS 透明浏览器源**：在 OBS Studio / B站直播姬中添加「浏览器源」，填入主控台「OBS 透明组件」页复制的地址，建议尺寸 `480 × 320`。
- **换电脑迁移**：在「多端互联」页点击「导出配置」保存 JSON 快照，新设备导入即可恢复全部点歌规则、OBS 皮肤与空闲歌单。
