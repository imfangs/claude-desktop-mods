# Claude Desktop Mods

基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 持续演进的个人协作仓库（`origin` → `imfangs/claude-desktop-mods`，协作者 fork `hangvlog` → `hangvlog/claude-desktop-mods`，`upstream` → `thomasdqr/claude-desktop-mods`）。

## 架构与核心能力

- **宿主与运行时（`runtime/runtime.js` Runtime v3 + `app/ClaudeDesktopMods.swift` `1.6.15`）**：
  - 自动适配标准 `Claude`（`https://claude.ai`）与 custom-3p `Claude-3p`（`app://localhost`）配置与日志目录。
  - **CSP 安全免重启热重载 + 单 Mod 增量热重载**：大静态资产经 `copy()` 回执 + `JSON.parse` 预热缓存至 `window.__cdmAssets`（零 `eval`），日常改动支持全量 `fast` 或单 Mod `incremental` 注入，全程校验 `CFEqual(focusedWindow, devTools)` 防漏字并无痕备份/还原剪贴板，Claude 退出时静默落盘 `Preferences`。
  - **Runtime v3 性能与稳定度**：帧级缓存 `sidebar.rows()` / `rowState()`，过滤折叠父会话右侧子会话未读汇总点（`isChildRollupDot`），提供每 Mod 的 CPU/DOM/CSS/LocalStorage/Heap 遥测与错误熔断。
  - **内置原生 Live Preview 与多键录制器**：支持在设置页 60fps 实时预览状态动效，原生 `MultiShortcutRecorder` 支持任意组合键、左/右单按修饰键及双击修饰键。

## 内置 Mods 一览（8 个）

| Mod | 版本 | 作者 | 默认快捷键 | 作用 |
| --- | --- | --- | --- | --- |
| [`session-status-glow`](mods/session-status-glow) | `1.4.2` | `imfangs` | ``⌥` ``（最多 3 键并发） | 6 状态行着色（含后台命令）、严格优先级轮询队列 + 最新提问阅读锚点 + 浮动高亮、吸顶汇总条与悬停弹窗、动态零重叠 `在看`/耗时/活跃时间标、单层聚焦边框 |
| [`smart-search`](mods/smart-search) | `1.2.4` | `hangvlog` | `⌘K` / `⌥K`、`⌥H` | 真后端时间窗增强搜索（1d/2d/3d/7d/30d/All）、仅用户消息模式、定时任务检索、跨会话消息历史时间线、点击高亮直达 |
| [`recent-sessions`](mods/recent-sessions) | `1.3.2` | `hangvlog` | `⌥R` | Codex 风格扁平「最近对话」视图，按真实 Fiber 活跃时间戳分组（今天/近3天/近7天/全部），带彩色项目标签与快速定位 |
| [`session-project-tag`](mods/session-project-tag) | `1.1.0` | `hangvlog` | — | 对话顶栏标题前挂彩色项目标签，支持一键定位回侧边栏行并慢闪 2 秒 |
| [`user-message-minimap`](mods/user-message-minimap) | `1.1.0` | `hangvlog` | `⌥M` | 对话边缘「我的消息」刻线缩略图与提纲抽屉，支持左右拖拽吸附、悬停预览、视口同步与琥珀/靛蓝配色 |
| [`topic-board`](mods/topic-board) | `1.0.2` | `imfangs` | `⌥T` | Bubble 风格整页 Topic 关注工作面板（Squarified Treemap / 网格、双向拖拽、9 种自然色、点其他会话自动切走） |
| [`color-tabs`](mods/color-tabs) | `1.6.1` | `thomasdqr` / `hangvlog` | — | Arc 风格项目彩色分组块、2,000+ Lucide 图标、柔绿 Recents 区块、工作区配色与状态同步标记 |
| [`tab-zh-cn`](mods/tab-zh-cn) | `1.0.0` | `hangvlog` | — | Tab 与侧边栏界面安全汉化（仅原地改叶节点文本，严格排除对话正文、代码、终端与项目名） |

## 常用命令

- 校验所有 Mod、默认快捷键冲突与 bundle 语法：`python3 check_mods.py`
- 免重启热重载（全量或单 Mod 增量）：`python3 dev_loop.py reload [mod-id]`
- 真机 DOM / React 状态回读验证：`python3 dev_loop.py verify`（或 `python3 dev_loop.py all [mod-id]`）
- 查看宿主机 RSS 与 Runtime v3 单 Mod CPU/DOM/内存遥测：`python3 dev_loop.py stats`
- 重新编译菜单栏应用：`python3 app/build.py`（输出 `~/Applications/Claude Desktop Mods.app`，写入当前 `CDMRepo`）
- 手动打包并写入 DevTools snippet（需先退出 Claude）：`python3 install.py`

## 协作与隐私边界

- 本地私有配置（`settings.json`、`config.json`）与个人 Topic 数据（仅存浏览器 `localStorage`）严禁提交到公开仓库；公开文档与截图不出现个人会话名或内部业务词。
- 与协作者同步：`git fetch hangvlog` 查看新提交，合入时保留本仓在 `runtime.js`、`session-status-glow`、`topic-board` 上的回归修复并跑通 `check_mods.py` + `dev_loop.py verify`。

## 当前状态（2026-12-16）

- 已完成全量合入 `hangvlog/main` 与本仓全部回归修复并推送至 `origin/main`：
  - App `1.6.15` + Runtime v3 + 全部 8 个 Mod 真机运行验证通过（`dev_loop.py verify` `ok: True`）；
  - `dev_loop.py stats` 实测 8 个 Mod 同时开启合计 Watch 耗时 `2.34 ms/s`，`ClaudeDesktopMods` 宿主空闲 CPU `0.0%`，零默认快捷键冲突，零错误熔断。
