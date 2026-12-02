# Session Spotlight (`agy-session-spotlight`)

<p align="left">
  <a href="https://github.com/kittors/agy-session-spotlight/actions/workflows/ci.yml"><img src="https://github.com/kittors/agy-session-spotlight/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/kittors/agy-session-spotlight/releases"><img src="https://img.shields.io/github/v/release/kittors/agy-session-spotlight" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/dependencies-0-brightgreen.svg" alt="Zero Dependencies" />
</p>

[English](./README.md) | **简体中文**

一款轻量、零第三方依赖的 Antigravity 2.0 插件：让**正在执行的会话在侧边栏中一目了然**，并在 **Hover 悬停时展示 Token 用量、缓存命中率、估算费用、平均吞吐速度与任务执行耗时**，视觉与 Antigravity 原生浅/深色 UI 保持高度一致。

## 效果预览

| 浅色主题 · 运行中会话高亮与 Hover 2×2 遥测卡片 | 深色主题 · 后台任务（`>_`）识别与右侧设置面板 |
| :---: | :---: |
| ![浅色主题侧栏高亮与悬停遥测卡片](./docs/images/preview-light-hover.png) | ![深色主题后台任务与设置面板](./docs/images/preview-dark.png) |

## 核心特性

- **与 Antigravity 原生 UI 高度一致的运行高亮**
  - 完全使用宿主原生 CSS 变量（`--background`、`--sidebar`、`--popover`、`--border`、`--primary`、`--muted-foreground`），自动同步浅色与深色主题。
  - 内置 3 种克制耐看的高亮风格：**脉冲条（默认 `accent-bar`）**、**柔光边（`aurora`）**、**极简框（`minimal-pill`）**。
  - 运行中会话行尾右侧展示干净利落的等宽实时计时胶囊（如 `05:13`、`1:50:58`），不挤压左侧会话标题。
- **Hover 2×2 遥测卡片 + 轻量耗时行**
  - 悬停到任意运行中或已完成会话，弹出与 `agy-powertools` 同口径的 2×2 指标卡片：
    - **总 Token**（附新输入 / 输出明细）
    - **缓存命中率**（附缓存读取量）
    - **估算费用**（USD 参考标准价，如本地存在 `agy-powertools/pricing.json` 会自动复用）
    - **平均吞吐速度**（`tok/s`，附平均 TTFT）
  - 卡片下方以清爽紧凑的单行保留执行耗时（运行中每秒递增显示「已执行 …」，已完成显示「上次耗时 …」与多轮累计耗时）。
- **精准的活跃态追踪（含后台任务 `>_`）**
  - 融合官方本地 `ConversationService` 接口与按字节偏移的增量 `transcript.jsonl` 解析（4MB+ 大日志轮询亦为毫秒级）。
  - 同时识别主会话执行（四圆点）、**等待后台任务/子代理完成**（`>_` 终端图标 / `1 task running`）以及**待询问/待确认状态**（`ask_question` 提问或审批确认时自动切换为琥珀橙色高亮并暂停计时，用户回复继续后自动扣除等待发呆时长），同时自动过滤 `IsDaemon: true` 的常驻开发服务（如 Vite dev server）。
- **与 `agy-powertools` 友好协同**
  - 全部注入节点遵循 `data-agy-ext-root="agy-session-spotlight"` 隔离约定；检测到 Powertools 悬停预览卡打开时，自动紧贴其下方切换为紧凑模式，零重叠冲突。
- **双模式架构（附纯 CSS 零注入备选）**
  1. **官方标准 Sidecar 辅助面板**：挂载至 Antigravity 辅助面板，支持点击一键跳转会话与实时切换视觉配置。
  2. **原生左侧边栏同步增强（可选）**：当本地客户端已开启 `DevToolsActivePort` 时自动增强左侧边栏；未开启时静默降级为纯 Sidecar 面板，不修改系统快捷方式。
  3. **纯 CSS 备选预设**：提供 [`styles/powertools-custom.css`](./styles/powertools-custom.css)，可直接贴入 Powertools Custom CSS 使用。

## 运行环境

- **Antigravity 2.0**
- **Node.js `>= 20.0.0`**（推荐 `>= 22.5` 以启用内置 `node:sqlite` 读取精确吞吐速度与 TTFT；低于该版本时自动优雅降级为 `transcript.jsonl` Token 与费用统计）。

## 安装方式

### 方式一：Antigravity CLI 一键安装（推荐）

```bash
agy plugin install https://github.com/kittors/agy-session-spotlight
```

### 方式二：macOS / Linux 脚本安装

从 [Releases](https://github.com/kittors/agy-session-spotlight/releases) 下载最新压缩包解压（或克隆本仓库），在项目目录运行：

```bash
# 复制安装到 ~/.gemini/config/plugins/agy-session-spotlight
./install.sh

# 或软链开发模式（修改源码即时同步）
./install.sh --link
```

### 方式三：Windows（PowerShell）

```powershell
# 复制安装到 %USERPROFILE%\.gemini\config\plugins\agy-session-spotlight
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1

# 或软链开发模式
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -Link
```

Antigravity 会自动发现 `~/.gemini/config/plugins/` 下的插件，无需手动编辑 `config.json` 或重启客户端，可在 **自定义（Customizations）** 页面随时开关。

### 卸载

```bash
# macOS / Linux（加 --keep-settings 保留个人设置）
./uninstall.sh
```

```powershell
# Windows（加 -KeepSettings 保留个人设置）
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

## 本地预览与开发测试

```bash
# 启动高仿 Antigravity 三栏交互预览沙盒（http://127.0.0.1:4177）
npm run preview

# 校验清单、版本号同步与脚本语法
npm run check

# 运行全部单元测试
npm test

# 构建干净的发布包（dist/*.zip、dist/*.tar.gz 与 SHA256SUMS.txt）
npm run package
```

## 开源协议

[MIT](./LICENSE)
