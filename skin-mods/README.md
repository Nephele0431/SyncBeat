# 音律直播台 · 自定义组件皮肤 Mod 目录 (`skin-mods/`)

将自定义皮肤文件夹放入本目录（或桌面客户端数据目录中的 `syncbeat-data/skin-mods/`），然后在「OBS 透明组件」页面点击 **刷新皮肤 Mod** 即可立即生效，无需重启软件。

## 目录结构规范

每个皮肤 Mod 为一个独立子文件夹（文件夹名仅允许字母、数字、`-`、`_`）：

```text
skin-mods/
  my-custom-skin/
    manifest.json   # 必填：皮肤元信息、基础布局与主题色板变量
    skin.css        # 可选：针对 [data-skin-mod="my-custom-skin"] 的自定义 CSS 样式
```

## `manifest.json` 示例

```json
{
  "id": "my-custom-skin",
  "name": "我的自定义皮肤",
  "version": "1.0.0",
  "author": "你的昵称",
  "description": "简短介绍皮肤视觉风格",
  "baseLayout": "glass",
  "previewSwatch": "#c084fc",
  "tokens": {
    "surfaceBg": "rgba(243, 232, 255, 0.72)",
    "borderColor": "rgba(255, 255, 255, 0.68)",
    "textPrimary": "#2e1065",
    "textSecondary": "rgba(76, 29, 149, 0.82)",
    "textMuted": "rgba(107, 33, 168, 0.68)",
    "dividerColor": "rgba(168, 85, 247, 0.24)",
    "progressTrackBg": "rgba(147, 51, 234, 0.16)",
    "accentColor": "#9333ea",
    "blurPx": 22,
    "borderRadiusPx": 20
  }
}
```

- `baseLayout` 支持：`glass`（卡片布局）、`minimal`（横条底栏）、`vinyl`（旋转黑胶）、`video`（MV 视听窗）。
- 为保障安全，皮肤 Mod 仅支持纯 JSON 变量与安全 CSS 样式，不执行任何外部脚本。
