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

- 新增 `mods/topic-board/`（`1.0.0`）：在 Claude Desktop 左侧边栏顶部提供独立 **`Topics`** 入口（默认快捷键 `⌥T`），点击在主区展开 Bubble 风格整页 Topic 关注工作面板——上半区支持手写 Squarified Treemap（Bubble 方形面积铺满）与规整网格切换、9 种 Bubble 性质色、手动新建/编辑/调权重/删除 Topic 与实时活跃状态汇总；下半区展示所有未归类会话（搜索 + 仅活跃筛选），支持完整双向拖拽（拖入 Topic、跨 Topic 互拖、拖出回下方池）与点击快分；支持自动 / 纸上花园 / 静夜三种外观。

## 常用命令

- 校验所有 Mod 与 bundle 语法：`python3 check_mods.py`
- 端到端免重启热重载 + 真机 DOM 回读验证：`python3 dev_loop.py all`（或单独 `reload` / `verify`）
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，内含当前仓库路径 `CDMRepo`）
- 手动打包并写入 Claude DevTools snippet（需先退出 Claude Desktop）：`python3 install.py`

## 当前状态（2026-12-14）

- 已完成并全自动真机闭环验证：`Claude Desktop Mods 1.6.5` + `session-status-glow@1.3.5` + `topic-board@1.0.1`：
  - **优先级收件箱多快捷键清队列（`1.3.5`）**：默认 1 个主快捷键生效（``⌥` ``），通过原生 `MultiShortcutRecorder` 最多可同时配置 **3 个快捷键**（点 `+ 添加快捷键` 额外增加最多 2 个，组合键 / 左或右单按修饰键 / 双击修饰键可任意混搭同时生效）；按 **`failed → waiting → unread → running → background`** 顺序切换活跃会话；
  - **阅读定位锚点升级（`1.3.4`）**：新增 `readingAnchor` 设置（默认 `latest-query`，可选 `latest-reply`）；切入 `waiting` / `unread`（及同屏内 `failed`）会话时，默认将**最新一条用户提问（`UserMessage`）**精准顶在视口上方（`block: "start"` + `28px` 顶部留白）并施加 **2.6s 柔和上浮 + 底色呼吸 + 扫光**，一眼唤回上下文并直接顺着读 AI 回复；内置切会话 DOM 变更检测与用户可随时打断的防滚底复校（`+320ms` / `+720ms`），避免被 Claude 自身的自动滚底拉回最底部；
  - 实时预览卡、计时芯片零重叠与无隐私 README 展示图/GIF 均已完成真机核验。
