# Claude Desktop Mods (Personal Fork)

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 的个人 Fork（`origin` 指向 `imfangs/claude-desktop-mods`，`upstream` 指向原作者）。

## 目标与改造点

- 保留上游 `color-tabs`（项目分组彩色块）与 macOS 菜单栏自动重注入机制。
- 扩展 `runtime/runtime.js`：增加 `sidebar.rows()`、`sidebar.rowState(row)`（兼容 Claude 5 `.df-tab-dot-*`、`data-attention`、中英文 `aria-label` 与圆点色相兜底），并扩展 `MutationObserver` 的 `attributeFilter` 监听 `class` / `data-attention` / `data-selected`。
- 新增 `mods/session-status-glow/`：按单条会话状态（`running` / `waiting` / `unread` / `failed`）着行级色，并为运行中会话提供流光环绕（`orbit`）、扫光（`shimmer`）、脉冲（`pulse`）、呼吸（`breathe`）、进度条（`bar`）、星火（`sparks`）动画，且提供 DevTools 排查入口 `window.__cdmStatusDebug()`。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-11）

- 已完成：`session-status-glow@1.0.0` 开发、`runtime.js` 状态识别增强、`check_mods.py` 与 `app/build.py` 本地构建。
- 待真机实测：在 Claude Desktop 重启并完成首次注入后，确认当前版（`19.9903.0`）各状态行的 DOM 命中与视觉强度；如某状态未命中，在 DevTools Console 执行 `__cdmStatusDebug()` 回读原始属性微调。
