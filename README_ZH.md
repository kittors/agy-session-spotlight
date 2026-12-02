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

- **与 Antigravity 原生 UI 高度一致的三色状态高亮**
  - 复用宿主原生 CSS 变量并实时解析真实不透明侧栏底色，浅/深色主题自动同步，悬停时通过零侵入变量重映射让原生操作栏（归档/置顶/更多）同色融合、绝不透字。
  - 内置 3 种克制耐看的高亮风格：**脉冲条（默认 `accent-bar`）**、**柔光边（`aurora`）**、**极简框（`minimal-pill`）**。
  - 清晰的三态生命周期：**品牌蓝**（执行中 / 后台任务，行尾展示 `05:13` 实时计时）、**琥珀橙**（待询问 / 待确认，计时自动冻结并在回复后扣除等待时长）、**翡翠绿**（刚完成待验收，展示 `✓ 02:14` 并静默让位原生相对时间防重叠，点开查看后立即消绿）。
- **侧栏顶部可折叠「活跃会话」聚焦区（一键直达）**
  - 1:1 复刻 Antigravity 原生顶部导航项对齐与 `32px` 行高，配极细 SVG 线性图标与平滑 Grid 展开/收起动效；子项采用极简原生素行（`6px` 状态小圆点 + 纯净等宽时间 + `1px` 树形引导线），绝不破坏原生视觉节奏。
  - 跨项目聚合全部活跃及刚完成会话（按 **待询问 → 执行中 → 刚完成** 自动排序），单击零刷新秒切对应会话页，折叠态悬停弹出快捷跳转浮层，全部空闲时自动隐藏零占位。
- **Hover 2×2 遥测卡片 + 轻量耗时行**
  - 悬停到任意运行中、待询问或已完成会话，弹出与 `agy-powertools` 同口径的 2×2 指标卡片：
    - **总 Token**（附新输入 / 输出明细）
    - **缓存命中率**（附缓存读取量）
    - **估算费用**（USD 参考标准价，如本地存在 `agy-powertools/pricing.json` 会自动复用）
    - **平均吞吐速度**（`tok/s`，附平均 TTFT）
  - 卡片下方以清爽紧凑的单行保留执行耗时（运行中每秒递增显示「已执行 …」，待询问显示「已暂停 …」，已完成显示「上次耗时 …」）。
- **精准的活跃态追踪（含后台任务 `>_` 与子代理核验）**
  - 融合官方本地 `ConversationService` 接口与按字节偏移的增量 `transcript.jsonl` 解析（4MB+ 大日志轮询亦为毫秒级）。
  - 同时识别主会话执行（四圆点）、**等待后台任务**（`>_` 终端图标）、**子代理**（自动清理正常回执/异常 `sender=system` 错误与重启通知，并对子代理自身日志做二次状态核验）以及**待询问/待确认状态**，同时自动过滤 `IsDaemon: true` 常驻开发服务与循环 cron。
- **零侵入且与 `agy-powertools` 友好协同**
  - 全部注入节点遵循 `data-agy-ext-root="agy-session-spotlight"` 隔离约定，不修改任何 Antigravity 客户端安装包文件（永不触发升级二次重启弹窗）。
  - 在原生侧栏行悬停弹出遥测浮卡时同步压制同位置重复 Tooltip 与竞争浮卡，离开行或移入操作按钮立即恢复，不影响 Powertools 自身分组功能。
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
