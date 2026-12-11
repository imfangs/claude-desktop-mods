# Claude Desktop Mods (Personal Fork)

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 的个人 Fork（`origin` 指向 `imfangs/claude-desktop-mods`，`upstream` 指向原作者）。

## 目标与改造点

- 保留上游 `color-tabs`（项目分组彩色块）与 macOS 菜单栏自动重注入机制。
- 适配 custom-3p 构建的 Claude Desktop（`install.py` + `app/ClaudeDesktopMods.swift`）：自动检测 `Claude-3p` 与 `Claude` 中最近活跃的 profile 目录与 `main.log`，同时匹配 `app://localhost` 与 `https://claude.ai` 页面。
- 菜单栏应用 `1.3.3` 内置 **Live preview 实时预览卡片**（`ModPreviewCard`）：在 `Session Status Glow` 设置页同屏预览 5 种状态行（运行中 / 等你 / 未读 / 出错 / 空闲）及全部 7 种运行动效、4 种行样式、4 套配色、3 档强度与深/浅底切换；在 `Color Tabs` 设置页预览项目块全部运行动效，修改下拉项或开关即实时生效，无需先 Apply 或等真实会话触发。
- 扩展 `runtime/runtime.js`：增加 `sidebar.rows()`、`sidebar.rowState(row)`（基于本机 `ion-dist.asar` 核实的 `.df-tab-dot-running`、`data-attention`、中英文 `aria-label`、`cds-fill-warning`/`cds-fill-accent`/`.text-warning`/`.text-git-removed` 与色相兜底），并扩展 `MutationObserver` 的 `attributeFilter` 监听 `class` / `data-attention` / `data-selected`。
- 新增 `mods/session-status-glow/`：按单条会话状态（`running` / `waiting` / `unread` / `failed`）着行级色，并为运行中会话提供流光环绕（`orbit`）、扫光（`shimmer`）、脉冲（`pulse`）、呼吸（`breathe`）、进度条（`bar`）、星火（`sparks`）动画，且提供 DevTools 排查入口 `window.__cdmStatusDebug()`。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-11）

- 已完成并真机验证：`Claude-3p` + `app://localhost` 自动注入跑通（日志回读 `Ran mods: Mods running.`），用户确认侧边栏已生效。
- 已完成编译与启动：`Claude Desktop Mods 1.3.3`（新增 `Session Status Glow` 与 `Color Tabs` 设置页实时动态预览卡片），待用户打开应用展开设置核验预览体验。
