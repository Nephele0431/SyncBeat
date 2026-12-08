# 音律直播台 · OBS 组件皮肤 Mod 安装与制作指南 (`skin-mods/`)

欢迎使用自定义组件皮肤系统！本目录已自带参考模板 `_template-custom-skin/`，你可以直接安装他人分享的皮肤压缩包，也可以基于模板快速定制属于你直播间的专属外观与排版尺寸。

---

## 一、如何安装别人分享的皮肤 Mod

### 方法 A：客户端一键导入（最简单，推荐）
1. 打开 **音律直播台** → 左侧进入 **「OBS 透明组件」**。
2. 点击 **「导入 Mod (.zip)」**，选择下载好的 `.zip` 皮肤压缩包（包内需包含 `manifest.json`，可选 `skin.css`）。
3. 导入成功后软件会自动加载并选中该皮肤，**无需重启客户端或 OBS**。

### 方法 B：手动放入文件夹
1. 将皮肤文件夹解压复制到本目录（桌面端默认位于 `syncbeat-data/skin-mods/`）。
2. 确保目录结构如下（文件夹名**不能**以 `_` 开头，仅允许英文字母、数字、`-`、`_`）：
   ```text
   skin-mods/
     my-cool-skin/
       manifest.json   # 必填：皮肤配置、配色变量与排版尺寸约束
       skin.css        # 可选：自定义高级 CSS 样式
   ```
3. 回到客户端 **「OBS 透明组件」** 页面点击 **「刷新 Mod」** 即可生效。

---

## 二、如何制作自己的皮肤 Mod

### 方式 1：客户端一键生成（推荐）
在客户端 **「OBS 透明组件」** 页点击 **「生成模板」**，软件会自动在 `skin-mods/` 下创建一个可编辑的新皮肤文件夹（如 `custom-skin-1`）并立即加载，直接用记事本或 VS Code 修改其中的 `manifest.json` 和 `skin.css`，改完点 **「刷新 Mod」** 即可实时看效果。

### 方式 2：复制本目录中的 `_template-custom-skin`
> 注意：以下划线 `_` 开头的文件夹（如 `_template-custom-skin`）仅作为参考模板，不会被加载进正式皮肤列表。

1. 复制 `_template-custom-skin` 文件夹，重命名为你的皮肤 ID（例如 `sakura-glass`）。
2. 打开 `manifest.json`，把 `"id"` 改为 `"sakura-glass"`，并修改 `"name"`、配色与 `layout` 尺寸字段。
3. 打开 `skin.css`，把选择器里的 `my-custom-skin` 替换为 `sakura-glass`。
4. 在客户端点击 **「刷新 Mod」** 即可选中测试。

---

## 三、`manifest.json` 可修改字段完整说明

```json
{
  "id": "sakura-glass",
  "name": "樱花粉毛玻璃",
  "version": "1.1.0",
  "author": "你的昵称",
  "description": "柔和渐变樱花粉，支持纵向/横向排版与自定义尺寸",
  "baseLayout": "glass",
  "previewSwatch": "#f472b6",
  "tokens": {
    "surfaceBg": "linear-gradient(135deg, rgba(255,241,242,0.8), rgba(252,231,243,0.72))",
    "borderColor": "rgba(255, 255, 255, 0.75)",
    "textPrimary": "#4c0519",
    "textSecondary": "rgba(136, 19, 55, 0.85)",
    "textMuted": "rgba(159, 18, 57, 0.68)",
    "dividerColor": "rgba(244, 114, 182, 0.25)",
    "progressTrackBg": "rgba(244, 114, 182, 0.18)",
    "accentColor": "#ec4899",
    "blurPx": 20,
    "borderRadiusPx": 20,
    "boxShadow": "0 16px 40px rgba(236, 72, 153, 0.22)"
  },
  "layout": {
    "defaultMode": "vertical",
    "allowCustomSize": true,
    "paddingPx": 20,
    "queueRatio": 0.4,
    "vertical": { "width": 480, "height": 320 },
    "horizontal": { "width": 600, "height": 240 },
    "limits": {
      "vertical": { "minWidth": 360, "maxWidth": 720, "minHeight": 240, "maxHeight": 580 },
      "horizontal": { "minWidth": 480, "maxWidth": 900, "minHeight": 180, "maxHeight": 380 }
    }
  }
}
```

### 基础与配色字段（`tokens`）

| 字段名 | 说明 | 可选值 / 示例 |
| --- | --- | --- |
| `id` | 皮肤唯一标识，需与文件夹名一致 | 仅限字母、数字、`-`、`_`，2~48 字符 |
| `name` | 客户端里显示的中文/英文名称 | 最多 40 字 |
| `version` | 版本号 | `"1.1.0"` |
| `author` | 作者署名 | 最多 32 字 |
| `description` | 皮肤简介 | 最多 140 字 |
| `baseLayout` | 基础排版骨架（4 选 1） | `"glass"` 卡片 / `"minimal"` 极简底栏 / `"vinyl"` 旋转黑胶 / `"video"` MV 视听窗 |
| `previewSwatch` | 皮肤列表左侧的预览色块 | `"#f472b6"` |
| `tokens.surfaceBg` | 主卡片背景（支持纯色或 `linear-gradient` 渐变） | `"rgba(15, 23, 42, 0.82)"` |
| `tokens.borderColor` | 外边框颜色 | `"rgba(255, 255, 255, 0.6)"` |
| `tokens.textPrimary` | 主文字颜色（歌名、队列标题） | `"#ffffff"` / `"#2e1065"` |
| `tokens.textSecondary` | 次级文字颜色（歌手、点歌人） | `"rgba(255,255,255,0.8)"` |
| `tokens.textMuted` | 弱化辅助文字颜色（时长、序号、队列总数） | `"rgba(255,255,255,0.55)"` |
| `tokens.dividerColor` | 队列分割线颜色 | `"rgba(255,255,255,0.15)"` |
| `tokens.progressTrackBg` | 播放进度条底槽背景色 | `"rgba(255,255,255,0.15)"` |
| `tokens.accentColor` | 默认高亮强调色（进度条等） | `"#ec4899"` |
| `tokens.blurPx` | 背景毛玻璃模糊半径（像素） | `0` ~ `48` |
| `tokens.borderRadiusPx` | 卡片外圆角大小（像素） | `0` ~ `40` |
| `tokens.boxShadow` | 卡片投影样式 | `"0 16px 40px rgba(0,0,0,0.35)"` |

### 排版与自由尺寸字段（`layout`，可选，兼容旧版 Mod）

为保证直播画面展示效果，系统内置了全局安全尺寸范围，Mod 可在安全范围内定义推荐尺寸、队列占比或更严格的缩放上下限：

- **全局纵向（`vertical`）安全范围**：宽 `340 ~ 760 px`，高 `220 ~ 640 px`（默认 `480 × 320`）
- **全局横向（`horizontal`）安全范围**：宽 `460 ~ 960 px`，高 `160 ~ 420 px`（默认 `600 × 240`）

| 字段名 | 说明 | 有效范围 / 默认值 |
| --- | --- | --- |
| `layout.defaultMode` | 切换到该 Mod 时的默认排版方向 | `"vertical"`（队列在下）或 `"horizontal"`（队列在右） |
| `layout.allowCustomSize` | 是否允许用户在控制台自由调整画布宽高 | `true`（默认）或 `false`（锁定为推荐尺寸） |
| `layout.paddingPx` | 卡片内边距（像素） | `12` ~ `32`（默认 `20`） |
| `layout.queueRatio` | 待播队列区域占比（横向右侧栏宽度比 / MV 模式队列占比） | `0.25` ~ `0.55`（默认 `0.4`） |
| `layout.vertical` | 纵向模式推荐尺寸 `{ width, height }` | 自动限制在纵向安全范围内 |
| `layout.horizontal` | 横向模式推荐尺寸 `{ width, height }` | 自动限制在横向安全范围内 |
| `layout.limits.vertical` | 该 Mod 纵向模式允许用户自定义的最小/最大宽高 | `{ minWidth, maxWidth, minHeight, maxHeight }` |
| `layout.limits.horizontal` | 该 Mod 横向模式允许用户自定义的最小/最大宽高 | `{ minWidth, maxWidth, minHeight, maxHeight }` |

---

## 四、`skin.css` 可定制元素选择器一览

所有自定义样式请统一加上 `[data-skin-mod="你的ID"]` 前缀，避免影响其他皮肤。外层容器同时注入了 `--overlay-width`、`--overlay-height`、`--overlay-padding`、`--overlay-queue-ratio` 四个 CSS 变量，方便做精细适配：

| CSS 选择器 | 对应页面元素 |
| --- | --- |
| `[data-skin-mod="你的ID"]` | 最外层 OBS 组件卡片 |
| `[data-skin-mod="你的ID"][data-overlay-layout="vertical"]` | 纵向排版时的外层卡片 |
| `[data-skin-mod="你的ID"][data-overlay-layout="horizontal"]` | 横向宽屏排版时的外层卡片 |
| `[data-skin-mod="你的ID"] [data-skin-role="cover"]` | 专辑封面 / 黑胶盘容器 |
| `[data-skin-mod="你的ID"] [data-skin-role="meta"]` | 顶部音源来源、点歌人与时间信息 |
| `[data-skin-mod="你的ID"] [data-skin-role="title"]` | 当前正在播放的歌曲标题 |
| `[data-skin-mod="你的ID"] [data-skin-role="artist"]` | 歌手 / UP主名称 |
| `[data-skin-mod="你的ID"] [data-skin-role="progress-track"]` | 进度条底槽 |
| `[data-skin-mod="你的ID"] [data-skin-role="progress-fill"]` | 进度条高亮填充（自定义渐变时可加 `!important`） |
| `[data-skin-mod="你的ID"] [data-skin-role="queue"]` | 待播队列整体区块 |
| `[data-skin-mod="你的ID"] [data-skin-role="queue-item"]` | 待播队列中的每一行曲目 |

> **安全说明**：为保障直播环境安全，皮肤 Mod 仅支持纯 JSON 配置与安全 CSS 样式（单文件上限 64KB），不支持 `@import` 外链样式及任何 JavaScript 脚本。
