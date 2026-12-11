# Claude Desktop Mods (Personal Fork)

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 的个人 Fork（`origin` 指向 `imfangs/claude-desktop-mods`，`upstream` 指向原作者）。

## 目标与改造点

- 保留上游 `color-tabs`（项目分组彩色块）与 macOS 菜单栏自动重注入机制。
- 适配 custom-3p 构建的 Claude Desktop（`install.py` + `app/ClaudeDesktopMods.swift` `1.3.2`）：自动检测 `Claude-3p` 与 `Claude` 中最近活跃的 profile 目录与 `main.log`，同时匹配 `app://localhost` 与 `https://claude.ai` 页面。
- 扩展 `runtime/runtime.js`：增加 `sidebar.rows()`、`sidebar.rowState(row)`（基于本机 `ion-dist.asar` 核实的 `.df-tab-dot-running`、`data-attention`、中英文 `aria-label`、`cds-fill-warning`/`cds-fill-accent`/`.text-warning`/`.text-git-removed` 与色相兜底），并扩展 `MutationObserver` 的 `attributeFilter` 监听 `class` / `data-attention` / `data-selected`。
- 新增 `mods/session-status-glow/`：按单条会话状态（`running` / `waiting` / `unread` / `failed`）着行级色，并为运行中会话提供流光环绕（`orbit`）、扫光（`shimmer`）、脉冲（`pulse`）、呼吸（`breathe`）、进度条（`bar`）、星火（`sparks`）动画，且提供 DevTools 排查入口 `window.__cdmStatusDebug()`。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-11）

- 已完成：`session-status-glow@1.0.0` 开发、`runtime.js` 状态识别加固、`Claude-3p` + `app://localhost` 适配、`check_mods.py` 校验、`app/build.py` 重编 `1.3.2` 并启动菜单栏应用，已清理上次误写的旧 `Claude` 目录。
- 待真机实测：在 `Claude Desktop Mods 1.3.2` 点击 Restart Claude 完成向 `Claude-3p` 的首次注入，核验各状态行颜色与动效。
