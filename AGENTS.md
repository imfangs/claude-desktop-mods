# Claude Desktop Mods (Personal Fork)

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 的个人 Fork（`origin` 指向 `imfangs/claude-desktop-mods`，`upstream` 指向原作者）。

## 目标与改造点

- 保留上游 `color-tabs`（项目分组彩色块）与 macOS 菜单栏自动重注入机制。
- 适配 custom-3p 构建的 Claude Desktop（`install.py` + `app/ClaudeDesktopMods.swift`）：自动检测 `Claude-3p` 与 `Claude` 中最近活跃的 profile 目录与 `main.log`，同时匹配 `app://localhost` 与 `https://claude.ai` 页面。
- 菜单栏应用 `1.5.0` 支持 **CSP 安全的免重启热重载（Hot Reload）+ 真机 DOM 回读闭环 + Live preview 实时预览卡片**：
  - `install.py` 新增 `--hot-bundle`（拆出 `dist/cdm-assets.json` 与仅 ~68 KB 的 `dist/cdm-hot.js`）、`--bundle-only`（大资产折行）与 `--write-only`（静默落盘不拉起 Claude）。
  - `ClaudeDesktopMods.app` 新增 `hotReloadMods()`：首次热重载通过锁步 `copy()` 回执 + `clear()` + `JSON.parse` 将大资产写入 `window.__cdmAssets`（零 `eval`、100% 不触碰页面 `unsafe-eval` CSP），随后把 ~68 KB 的 `cdm-hot.js` 直接在 DevTools Console 顶层粘贴执行并用 `copy()` 确认 `window.__cdm.mods`；二次起直接走 `fast` 模式仅 1 次粘贴。全程严格 `CFEqual(focused, devTools)` 锁窗口防漏字、完整备份/还原剪贴板，并在 Claude 自然退出时静默持久化进 `Preferences`。
  - 新增 `dev_loop.py`（`reload` / `verify` / `all`）通过 macOS `DistributedNotificationCenter` 驱动常驻菜单栏应用完成全自动「免重启热重载 + 真机 DOM/Fiber 状态 JSON 回读验证」闭环。
  - `ModPreviewCard` 在 `Session Status Glow` 设置页同屏预览顶部状态胶囊条、6 种状态行（运行中 / 后台命令 / 等你 / 未读 / 出错 / 空闲）、轻量耗时标尺与超时提醒及全部动效、配色与深/浅底切换；在 `Color Tabs` 设置页预览项目块全部运行动效。
- 扩展 `runtime/runtime.js`：缓存 mod 静态资产至 `window.__cdmAssets` 支持瘦身热重载；增加 `sidebar.rows()`、`sidebar.rowBackground(row)` 与 `sidebar.rowState(row)`。
- 新增 `mods/session-status-glow/`（`1.2.0`）：按单条会话状态（`running` / `background` / `waiting` / `unread` / `failed`）着行级色，为运行中与后台命令提供独立动效，内置**侧边栏顶部吸顶状态胶囊汇总条 + 一键循环跳转**及**轻量耗时标尺 + 超时提醒**（持久化起始时间、hover 自动隐藏不遮挡行按钮）；提供 DevTools 排查入口 `window.__cdmStatusDebug()`。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 端到端免重启热重载 + 真机 DOM 回读验证：`python3 dev_loop.py all`（或单独 `reload` / `verify`）
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-11）

- 已完成并全自动真机闭环验证：`Claude Desktop Mods 1.5.1` + `session-status-glow@1.2.1` + `dev_loop.py all` 实测通过——
  - 修复计时芯片与原生浮动状态点重叠问题：当行含 `[data-row-decoration]` / `running` / `waiting` 时 `[data-ssg-meta]` 右移至 `right: 30px` 且主标题预留 `padding-right: 72px`，真机像素坐标回读验证 `metaRect [272..296]` 与 `decRect [298..322]` / `dotRect [307..313]` **零像素重叠**。
  - 已生成全套无隐私 2x 展示图与 6 动效循环 GIF（`docs/sidebar-showcase.png`、`docs/animations-demo.gif`、`docs/palettes-styles.png`、`docs/app-live-preview.png`、`mods/session-status-glow/preview.png`）并完成视觉验收，嵌入中文默认 `README.md`、英文 `README.en.md` 与 Mod README。
- 注：`background`（后台命令）状态检测已随 `1.2.1` 上线，待下次实际有非当前会话挂后台 Bash 命令时可通过 `python3 dev_loop.py verify` 直接核实其 React Fiber `bg` 字段命中情况。
