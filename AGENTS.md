# Claude Desktop Mods (Personal Fork)

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 的个人 Fork（`origin` 指向 `imfangs/claude-desktop-mods`，`upstream` 指向原作者）。

## 目标与改造点

- 保留上游 `color-tabs`（项目分组彩色块）与 macOS 菜单栏自动重注入机制。
- 适配 custom-3p 构建的 Claude Desktop（`install.py` + `app/ClaudeDesktopMods.swift`）：自动检测 `Claude-3p` 与 `Claude` 中最近活跃的 profile 目录与 `main.log`，同时匹配 `app://localhost` 与 `https://claude.ai` 页面。
- 菜单栏应用 `1.4.0` 支持 **免重启热重载（Hot Reload without Restart）**：
  - `install.py` 新增 `--bundle-only`（大资产按顶层 key 折行防 CodeMirror 卡顿）、`--hot-bundle`（复用 `window.__cdmAssets` 将热重载包从 ~720KB 瘦身至 ~57KB）与 `--write-only`（静默落盘不拉起 Claude），并自动写入 `disable-self-xss-warning`。
  - `ClaudeDesktopMods.app` 新增 `hotReloadMods()`：完整备份/还原剪贴板、自动解锁 DevTools Console 首次 `allow pasting` 限制、直接热注入最新代码到正在运行的 Claude（不打断会话与后台任务）；底部蓝条、Settings 页和菜单栏均提供一键 `Hot reload` 入口；同时监听 `didTerminateApplicationNotification`，在 Claude 下次自然退出时静默持久化最新 snippet。
- 菜单栏应用内置 **Live preview 实时预览卡片**（`ModPreviewCard`）：在 `Session Status Glow` 设置页同屏预览 6 种状态行（运行中 / 后台命令 / 等你 / 未读 / 出错 / 空闲）及全部运行/后台动效、4 种行样式、4 套配色、3 档强度与深/浅底切换；在 `Color Tabs` 设置页预览项目块全部运行动效。
- 扩展 `runtime/runtime.js`：缓存 mod 静态资产至 `window.__cdmAssets` 支持瘦身热重载；增加 `sidebar.rows()`、`sidebar.rowBackground(row)`（通过只读扫描侧边栏行的 React Fiber props / hooks 识别 `hasBackgroundActivity` / `hasBackgroundWork` / `wakesSoon` / `backgroundTasks` / `loops`）与 `sidebar.rowState(row)`。
- 新增 `mods/session-status-glow/`（`1.1.0`）：按单条会话状态（`running` / `background` / `waiting` / `unread` / `failed`）着行级色，为运行中与后台命令分别提供独立动画（含流光、扫光、脉冲、呼吸、进度条、星火及后台呼吸圆点），并以 2s 轻量轮询同步后台命令状态变化；提供 DevTools 排查入口 `window.__cdmStatusDebug()`。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 仅重新打包完整 / 瘦身热重载包：`python3 install.py --bundle-only` / `python3 install.py --hot-bundle`
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-11）

- 已完成并真机验证：`Claude-3p` + `app://localhost` 自动注入、`session-status-glow@1.1.0`（含后台命令独立状态）与 6 状态实时预览均已用起来。
- 已完成编译与启动：`Claude Desktop Mods 1.4.0`（新增免重启热重载 + 退出自动持久化），已推送至 fork，待用户在菜单栏或 Settings 点一次 `Hot reload` 实测真机热重载效果。
