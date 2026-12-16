# Claude Desktop Mods

**中文** | [English](README.en.md)

为 macOS 版 **Claude Desktop** 打造的侧边栏增强与模块化定制框架，附带轻量级菜单栏应用，支持**实时动态预览、免重启热重载、页面重载自动补注入**。不修改 `Claude.app` 本体，不破坏应用签名。

<p align="center">
  <img src="docs/sidebar-showcase.png" alt="深色与浅色模式下的侧边栏 6 状态着色、顶部胶囊汇总条与计时芯片效果" width="760">
</p>

> **非官方项目。** 与 Anthropic 无关；全部扩展均通过 Claude Desktop 自带的 Developer Mode 与 DevTools 运行，`Claude.app` 与对话数据本身不会被修改。

---

## 核心特性

### 1. 会话状态着色与动效（[Session Status Glow](mods/session-status-glow)）

给侧边栏里的**每一条会话行**按实时状态着不同颜色，并配独立动效，并发开十几个会话也能用余光一眼分清优先级：

<p align="center">
  <img src="docs/animations-demo.gif" alt="6 种实时动效演示：流光环绕、光带扫过、脉冲光晕、呼吸底色、底部流光条、星火微粒" width="680">
</p>

| 状态 | 默认配色 | 动效与标识 | 识别来源 |
| --- | --- | --- | --- |
| **运行中（Running）** | 天蓝 `#38BDF8` | 流光环绕 / 扫光 / 脉冲 / 呼吸 / 进度条 / 星火（7 选 1） | 原生 `.df-tab-dot-running`、`data-attention`、状态标签 |
| **后台命令运行中（Background）** | 紫罗兰 `#A855F7` | 独立柔和呼吸 + 右侧呼吸小圆点（弥补原生与空闲无区分的缺口） | 只读读取 React 状态 `hasBackgroundActivity` / `hasBackgroundWork` / `wakesSoon` / `loops` |
| **等你确认 / 审批（Waiting）** | 琥珀橙 `#F59E0B` | 可选柔和脉冲边框，防止权限卡与提问被淹没 | `data-attention="waiting"`、`aria-label`、警示色点 |
| **已完成未读（Unread）** | 完成绿 `#22C55E` | 静态柔光底色 / 左侧色条 | `data-attention="unread"`、未读色点 |
| **出错 / 失败（Failed）** | 警示红 `#EF4444` | 警示红条 + 柔红底色 | 错误类名与错误状态标识 |
| **空闲（Idle）** | 无着色 | 保持原厂清爽样式 | 默认态 |

- **多快捷键严格优先级清队列 + 最新提问阅读锚点（默认 ``⌥` ``，最多 3 键同时生效）**：按快捷键（或点侧边栏顶部 `⚡ 下一条`）严格按 **`出错 → 待输入 → 未读 → 运行中 → 后台`** 顺序整轮切换活跃会话（5 分钟整轮防回弹，状态变化自动抢占；自动过滤折叠父会话的子会话未读汇总点）。在 **Claude Desktop Mods** 设置页可点击 `+ 添加快捷键` 同时绑定最多 **3 个快捷键**，自由混搭组合键、单按左/右修饰键或双击修饰键。切入待输入/未读会话时，默认将你**最新一条提问**顶在视口上方并施加 **2.6 秒柔和上浮 + 状态底色呼吸 + 扫光**（附防自动滚底复校，也可切换为最新回复锚点），一眼唤回上下文直接顺着读 AI 回复。
- **顶部吸顶状态胶囊汇总条 + 悬停预览弹窗**：仅在有活跃会话时出现于侧边栏顶部（含 `⚡ 下一条` 与 `出错 → 等你 → 运行 → 后台 → 未读` 胶囊），悬停可预览各状态下的会话列表与所属项目，点击直达并自动展开折叠分组。
- **动态避让的 `在看` / 耗时 / 最后活跃标**：在当前在看行显示干净单层聚焦框与 `在看` 标，在活跃行显示耗时芯片（如 `45s`、`3m`、`18m!`）或最后活跃时间；动态测量右侧所有原生圆点与子会话数字胶囊并留出 `6px` 零重叠间距，悬停时自动淡出不遮挡原生菜单。
- **4 套配色 × 4 种行样式 × 3 档强度 + 自定义「在看 / 后台」柔和亮度**：支持 Classic / Warm Claude / Vivid / Soft pastel 配色，色条+底色 / 纯底色 / 仅左侧色条 / 轮廓描边自由组合。

<p align="center">
  <img src="docs/palettes-styles.png" alt="4 套状态配色方案与 4 种行高亮样式对比" width="700">
</p>

### 2. 增强搜索与消息历史时间线（[Smart Search](mods/smart-search)）

接管原生 **`⌘K`**（或按 **`⌥K`** / **`⌥H`**），专为海量历史会话与定时任务设计的快速找回工具：

- **真后端时间窗 + 增量缓存**：直接把 `sinceMs` 推给搜索后端，支持 `近1天 / 近2天 / 近3天 / 近7天 / 近30天 / 全部`；
- **降噪检索**：默认 **`仅用户消息`** 过滤 AI 长回复与工具日志，也支持 `全部消息`、`仅标题与项目` 与定时任务独立筛选；
- **跨会话「我的消息历史时间线」（`⌥H`）**：倒序浏览你在所有会话里发过的提问，支持项目筛选、一键复制与点选后高亮直达原消息。

### 3. Codex 风格最近对话、项目标签与我的消息缩略图

- **[Recent Sessions](mods/recent-sessions)（`⌥R`）**：侧边栏顶部闹铃入口，按真实活跃时间把跨项目会话扁平列出（`今天 / 近3天 / 近7天 / 全部`），附彩色项目小标签与相对时间。
- **[Session Project Tag](mods/session-project-tag)**：在对话顶栏标题前挂出彩色所属项目标签，点击可一键定位回侧边栏对应行并慢闪 2 秒。
- **[User Message Minimap](mods/user-message-minimap)（`⌥M`）**：在对话边缘渲染「我的消息」刻线缩略图与提纲抽屉，支持左右边缘拖拽吸附、悬停预览、视口同步与琥珀/靛蓝配色切换。
- **[Tab 汉化](mods/tab-zh-cn)**：React 安全的原地叶节点文本汉化，仅翻译 Tab 与侧边栏界面词，严格隔离对话正文、代码与项目/会话名称。

### 4. Bubble 风格 Topic 关注工作面板（[Topic Board](mods/topic-board)）

在侧边栏顶部新增原生入口 **`Topics`**（默认快捷键 `⌥T`），一键展开整页关注空间，按“正在关注的事情”而不只是文件夹来组织并发会话：

- **上半区 · Bubble 方形面积铺满（支持一键切规整网格）**：采用 9 种温润莫兰迪性质色（工作 / 创作 / 工具 / 探索 / 学习 / 表达 / 关系 / 照顾 / 综合），面积随关注权重与归属会话数动态变化；每个 Topic 支持手动新建、编辑名称与一句话焦点、调整权重（`−` / `+`）及删除，并实时汇总内部会话的活跃状态。
- **下半区 · 未归类会话池 + 完整双向拖拽**：自动同步所有尚未归类的会话（带实时搜索与 `全部 / 仅活跃` 筛选）；支持将下方会话**拖进任意 Topic**、**跨 Topic 互拖**、**拖回下方移出**，也支持点击 `+` 一键快速归类；点击左侧任意会话或按快捷键切会话时面板自动切走，无 Esc 锁定感。
- **三种表面风格**：`自动跟随系统`、`纸上花园（温润浅色）`、`静夜（深蓝灰）`，在面板顶栏一键切换。

### 5. 项目彩色卡片（[Color Tabs](mods/color-tabs)）

像 Arc 浏览器标签组一样，把侧边栏的每个项目分组、Recents 区块与定时任务变成带自定义图标和颜色的彩色卡片：

- 点击分组图标即可从 **2,000+ Lucide 图标** 与工作区调色板中自由挑选；
- 支持设置每个项目块默认展示的最近会话条数，其余收进“Show more”；
- 支持状态同步运行/完成标与 8 种项目块级运行动效（流光环绕、脉冲边框、扫光、呼吸底色、底部进度条、图标转圈、星火、角标圆点）。

### 6. 菜单栏 App 内置实时动态预览（Live Preview）

展开 `Session Status Glow`、`Color Tabs` 或 `Topic Board` 的设置后，无需先点 **Apply**、也不用等真实会话触发各种状态，顶部会 60fps 实时渲染，右上角支持一键切换**深色底 / 浅色底**。

<p align="center">
  <img src="docs/app-live-preview.png" alt="菜单栏应用内置实时预览卡片与免重启热重载入口" width="720">
</p>

### 7. Runtime v3 免重启增量热重载 + 性能遥测闭环

- **Hot reload（不重启 Claude）**：支持全量热重载与**单 Mod 增量热重载**，直接将最新代码热注入正在运行的 Claude Desktop，**不中断进行中的会话与后台跑批任务**。
  - **CSP 安全与资产复用**：大型静态 JSON 资产通过锁步 `copy()` 回执与 `JSON.parse` 缓存至 `window.__cdmAssets`（零 `eval`，不触碰页面 `unsafe-eval` CSP）；后续增量更新秒级完成。
  - **剪贴板无痕保护与退出自动持久化**：热重载前完整快照剪贴板并在结束后还原；严格校验焦点位于独立 DevTools 窗口；下次自然退出 Claude 时静默持久化进 `Preferences`。
- **CLI 闭环驱动（`dev_loop.py`）**：

```bash
python3 dev_loop.py all [mod-id]    # 热重载（全量或单 Mod），随后回读真机 DOM/状态 JSON
python3 dev_loop.py reload [mod-id] # 仅触发免重启热重载
python3 dev_loop.py verify          # 仅回读当前运行中的 Mod 与各会话行状态
python3 dev_loop.py stats           # 输出宿主机 RSS 与 Runtime v3 单 Mod CPU/DOM/内存遥测
```

### 8. 自动兼容标准版 `Claude` 与 `Claude-3p`

自动识别当前活跃的 Claude Desktop 配置与日志目录（标准版 `~/Library/Application Support/Claude` + `https://claude.ai`，或第三方网关版 `~/Library/Application Support/Claude-3p` + `app://localhost`），开箱即用。

---

## 内置 Mods 一览（8 个）

| Mod | 默认快捷键 | 说明 | 预览 |
| --- | --- | --- | --- |
| [Session Status Glow](mods/session-status-glow) | ``⌥` ``（最多 3 键） | 单条会话 6 状态着色（含后台命令检测）、严格优先级多键清队列与最新提问锚点、吸顶汇总条悬停弹窗、动态避让 `在看`/耗时/活跃标 | <img src="mods/session-status-glow/preview.png" alt="Session Status Glow 预览" width="180"> |
| [Smart Search](mods/smart-search) | `⌘K` / `⌥K`、`⌥H` | 真后端时间窗增强搜索（1d–30d/全部）、仅用户消息降噪、定时任务检索与跨会话消息历史时间线 | 面板内一键唤起 |
| [Recent Sessions](mods/recent-sessions) | `⌥R` | Codex 风格「最近对话」扁平时间线（今天/近3天/近7天/全部），带彩色项目标签与相对时间 | 侧边栏原地切换 |
| [Session Project Tag](mods/session-project-tag) | — | 对话顶栏标题前显示彩色所属项目标签，点击一键定位回侧边栏行并慢闪提示 | 顶栏原生融合 |
| [User Message Minimap](mods/user-message-minimap) | `⌥M` | 对话边缘「我的消息」刻线缩略图与提纲抽屉，支持左右拖拽吸附、悬停预览与一键跳转 | 对话边缘吸附 |
| [Topic Board](mods/topic-board) | `⌥T` | Claude 内置 Bubble 风格整页 Topic 关注工作面板：方形面积铺满、未归类会话池与完整双向拖拽 | 应用内实时预览 |
| [Color Tabs](mods/color-tabs) | — | 将侧边栏各项目、Recents 与定时任务变成带 Lucide 图标的彩色分组块，支持折叠条数与块级动效 | <img src="mods/color-tabs/preview.png" alt="Color Tabs 预览" width="180"> |
| [Tab 汉化](mods/tab-zh-cn) | — | Tab 与侧边栏界面安全汉化，严格隔离正文、代码、终端与项目名 | 原地文本替换 |

想写自己的 Mod？请参考 [CONTRIBUTING.md](CONTRIBUTING.md)。

---

## 环境要求

- macOS 14 或更高版本，已安装 Claude Desktop（标准版或 `Claude-3p` 均可）
- Python 3 与 Git
- Xcode Command Line Tools：`xcode-select --install`

## 快速安装

**1. 克隆仓库并编译菜单栏应用**

```bash
git clone https://github.com/imfangs/claude-desktop-mods ~/Documents/GitHub/claude-desktop-mods
python3 ~/Documents/GitHub/claude-desktop-mods/app/build.py
open ~/Applications/"Claude Desktop Mods.app"
```

**2. 授予「辅助功能（Accessibility）」权限**

首次打开应用会引导前往「系统设置 → 隐私与安全性 → 辅助功能」，勾选 `Claude Desktop Mods`（用于自动发送 DevTools 快捷键完成注入）。

<p align="center">
  <img src="docs/app-permission.png" alt="辅助功能权限引导" width="400">
</p>

**3. 启用 Mod 并完成首次初始化**

在 **Catalog** 或 **Installed** 中打开你需要的 Mod，展开滑块按钮在实时预览里挑好配色与动效，然后点击底部蓝条的 **Restart Claude** 完成首次 Developer Mode 初始化。

> 首次初始化后，以后日常调整设置（**Apply**）或修改/升级 Mod 代码（**Hot reload**）都不再需要重启 Claude。建议在 **Settings** 中打开 **Open at login**，这样每次启动 Claude 或页面重载都会自动补注入。

<p align="center">
  <img src="docs/app-catalog.png" alt="Catalog 页面" width="400">
  &nbsp;
  <img src="docs/app-settings.png" alt="Settings 页面" width="400">
</p>

---

## 工作原理

1. **开启 Developer Mode**：仅首次初始化时向活跃配置目录写入 `developer_settings.json`（等同于菜单 `Help → Enable Developer Mode…`）。
2. **打包为 DevTools Snippet**：`install.py` 将 `runtime/runtime.js` 与启用的 Mod 打包为名为 `cdm` 的 DevTools snippet 写入 `Preferences`（写入前自动备份为 `Preferences.cdm-backup`）。
3. **启动与重载自动注入**：菜单栏应用监听 Claude 启动及 `main.log` 中的页面加载日志，短暂打开藏在屏幕边角的 DevTools 运行 `!cdm` 后立即关闭。
4. **免重启热更新**：调整参数时走 `__cdm.configure(...)` 实时重启对应 Mod；更新代码或开关 Mod 时走 **Hot reload** 直接热替换内存中的 runtime 与 Mod，并在 Claude 下次退出时静默持久化。

## 命令行手动运行（不依赖菜单栏 App）

```bash
python3 install.py
```

脚本会等待你退出 Claude（`⌘Q`），写完配置后自动重新打开 Claude。启动后在侧边栏区域按 **⌥⌘I → ⌘P → 输入 `!cdm` → 回车** 即可运行。

## 卸载

1. 在菜单栏应用中点击 **Settings → Uninstall…**（或命令行运行 `python3 uninstall.py` 并删除 `~/Applications/Claude Desktop Mods.app`）。
2. 在「系统设置 → 隐私与安全性 → 辅助功能」中移除 `Claude Desktop Mods`。
3. 按需删除本地仓库目录。

卸载只会移除 `cdm` snippet 与备份文件，并把 Developer Mode 恢复到安装前状态，不会影响 `Claude.app` 本体与任何对话记录。

## 常见问题

- **辅助功能已勾选但应用仍提示未允许**：在系统设置中选中 `Claude Desktop Mods`，点 `−` 删除后再点 `+` 重新添加 `~/Applications/Claude Desktop Mods.app`，最后点应用内的 **Relaunch**。
- **顶部菜单栏找不到拼图图标**：可能是被刘海屏挤出显示区，按住 `⌘` 拖走其他图标或隐藏部分系统图标即可。
- **Claude 更新后某个状态未高亮**：在 Claude 窗口按 **⌥⌘I** 打开 DevTools Console，执行 `__cdmStatusDebug()` 即可查看每条会话行检测到的 `state`、耗时、React 后台标记及原始圆点 DOM；也可以运行 `python3 dev_loop.py verify` 直接输出完整 JSON 诊断报告。
- **页面刷新后样式消失**：应用会自动监听日志重新注入；如未触发，点击菜单栏里的 **Hot reload mods (no restart)** 或 **Run saved snippet** 即可秒恢复。

## 致谢与许可

- 基于 [thomasdqr/claude-desktop-mods](https://github.com/thomasdqr/claude-desktop-mods) 演进扩展，感谢协作者 [@hangvlog](https://github.com/hangvlog) 贡献 `Smart Search`、`Recent Sessions`、`Session Project Tag`、`User Message Minimap`、`Tab 汉化` 与 Runtime v3 性能遥测。
- 开源许可：MIT。Lucide 图标采用 ISC 许可，详见 [`mods/color-tabs/LUCIDE-LICENSE`](mods/color-tabs/LUCIDE-LICENSE)。
