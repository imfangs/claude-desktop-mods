# Claude Desktop Mods (Personal Fork)

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 的个人 Fork（`origin` 指向 `imfangs/claude-desktop-mods`，`upstream` 指向原作者）。

## 目标与改造点

- 保留上游 `color-tabs`（项目分组彩色块）与 macOS 菜单栏自动重注入机制。
- 适配 custom-3p 构建的 Claude Desktop（`install.py` + `app/ClaudeDesktopMods.swift`）：自动检测 `Claude-3p` 与 `Claude` 中最近活跃的 profile 目录与 `main.log`，同时匹配 `app://localhost` 与 `https://claude.ai` 页面。
- 菜单栏应用 `1.3.4` 内置 **Live preview 实时预览卡片**（`ModPreviewCard`）：在 `Session Status Glow` 设置页同屏预览 6 种状态行（运行中 / 后台命令 / 等你 / 未读 / 出错 / 空闲）及全部运行/后台动效、4 种行样式、4 套配色、3 档强度与深/浅底切换；在 `Color Tabs` 设置页预览项目块全部运行动效。
- 扩展 `runtime/runtime.js`：增加 `sidebar.rows()`、`sidebar.rowBackground(row)`（通过只读扫描侧边栏行的 React Fiber props / hooks 识别 `hasBackgroundActivity` / `hasBackgroundWork` / `wakesSoon` / `backgroundTasks` / `loops`，弥补原生侧边栏不显示后台命令状态的缺口）与 `sidebar.rowState(row)`（兼容 `.df-tab-dot-running`、`data-attention`、中英文 `aria-label`、样式色相兜底及 `background` 态）。
- 新增 `mods/session-status-glow/`（`1.1.0`）：按单条会话状态（`running` / `background` / `waiting` / `unread` / `failed`）着行级色，为运行中与后台命令分别提供独立动画（含流光、扫光、脉冲、呼吸、进度条、星火及后台呼吸圆点），并以 2s 轻量轮询同步后台命令状态变化；提供 DevTools 排查入口 `window.__cdmStatusDebug()`。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-11）

- 已完成并真机验证：`Claude-3p` + `app://localhost` 自动注入跑通（日志回读 `Ran mods: Mods running.`）。
- 已完成开发与编译：`session-status-glow@1.1.0`（新增 `background` 后台命令状态检测与专属动效）+ `Claude Desktop Mods 1.3.4`（6 状态实时预览），已重启菜单栏应用并推送至 fork，待用户在 App 内点一次 Restart Claude 刷入 1.1.0 并在真机核验后台命令会话（如「低峰期 跑批」）高亮效果。
