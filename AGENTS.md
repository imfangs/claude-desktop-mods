# Claude Desktop Mods (Personal Fork)

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 的个人 Fork（`origin` 指向 `imfangs/claude-desktop-mods`，`upstream` 指向原作者）。

## 目标与改造点

- 保留上游 `color-tabs`（项目分组彩色块）与 macOS 菜单栏自动重注入机制。
- 适配 custom-3p 构建的 Claude Desktop（`install.py` + `app/ClaudeDesktopMods.swift`）：自动检测 `Claude-3p` 与 `Claude` 中最近活跃的 profile 目录与 `main.log`，同时匹配 `app://localhost` 与 `https://claude.ai` 页面。
- 菜单栏应用 `1.4.2` 支持 **免重启热重载（Hot Reload without Restart）** 与 **Live preview 实时预览卡片**：
  - `install.py` 新增 `--bundle-only`（大资产按顶层 key 折行防 CodeMirror 卡顿）、`--hot-bundle`（复用 `window.__cdmAssets` 将热重载包从 ~720KB 瘦身至 ~57KB）与 `--write-only`（静默落盘不拉起 Claude），并自动写入 `disable-self-xss-warning`。
  - `ClaudeDesktopMods.app` 新增 `hotReloadMods()`：完整备份/还原剪贴板、支持 Console 已聚焦快速路径与自动解锁首次 `allow pasting`、分步诊断日志写入 `~/Library/Logs/Claude Desktop Mods.log`；底部蓝条、Settings 页和菜单栏均提供一键 `Hot reload` 入口；并监听 `didTerminateApplicationNotification`，在 Claude 下次自然退出时静默持久化最新 snippet。
  - `ModPreviewCard` 在 `Session Status Glow` 设置页同屏预览顶部状态胶囊条、6 种状态行（运行中 / 后台命令 / 等你 / 未读 / 出错 / 空闲）、轻量耗时标尺与超时提醒及全部动效、配色与深/浅底切换；在 `Color Tabs` 设置页预览项目块全部运行动效。
- 扩展 `runtime/runtime.js`：缓存 mod 静态资产至 `window.__cdmAssets` 支持瘦身热重载；增加 `sidebar.rows()`、`sidebar.rowBackground(row)`（通过只读扫描侧边栏行的 React Fiber props / hooks 识别 `hasBackgroundActivity` / `hasBackgroundWork` / `wakesSoon` / `backgroundTasks` / `loops`）与 `sidebar.rowState(row)`。
- 新增 `mods/session-status-glow/`（`1.2.0`）：按单条会话状态（`running` / `background` / `waiting` / `unread` / `failed`）着行级色，为运行中与后台命令提供独立动效，内置**侧边栏顶部吸顶状态胶囊汇总条 + 一键循环跳转**（自动展开折叠分组与 Color Tabs Show more）及**轻量耗时标尺 + 超时提醒**（持久化起始时间、hover 自动隐藏不遮挡行按钮）；提供 DevTools 排查入口 `window.__cdmStatusDebug()`。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 仅重新打包完整 / 瘦身热重载包：`python3 install.py --bundle-only` / `python3 install.py --hot-bundle`
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-11）

- 已完成并真机验证：`Claude-3p` + `app://localhost` 自动注入、`session-status-glow` 侧边栏状态着色与实时预览已跑通。
- 已完成开发、文档同步与编译：`session-status-glow@1.2.0`（顶部状态胶囊汇总条+一键跳转、耗时标尺与超时提醒）+ `Claude Desktop Mods 1.4.2`（热重载 Console 快速路径/诊断日志 + 同步预览）+ 根目录与 Mod README 更新，已重启菜单栏应用并推送至 fork，待用户在菜单栏点一次 `Hot reload` 验证免重启刷入 1.2.0。
