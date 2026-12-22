# 「清岚轻纸 · Daylight Studio」全局界面重设计规格说明

**日期**：2026-12-22  
**适用范围**：`apps/web` 全局设计令牌与 Naive UI 主题、主框架（`App.vue` / `NavRail.vue` / `Sidebar.vue`）、对话主界面（`ChatPanel.vue` 及相关子组件）  
**确认基准**：视觉伴侣 `http://localhost:59028` 中的方案 **A · 清岚轻纸（Daylight Studio）**，用户已确认全部按 A 落地并全局统一升级。

---

## 1. 设计目标与原则

面向普通办公与创作用户，降低技术感与视觉噪音，让界面清爽、柔和、层次明确、上手即用：

1. **雾灰外壳 + 圆角白纸画布**：左侧导航与会话列表融入同一层浅雾底色，主对话区呈现为圆角白色工作画布（`border-radius: 14px`），把视线聚焦在内容本身。
2. **青黛绿升级品牌色**：延续 PI 原有的青绿基因，将刺眼的薄荷绿（`#18b89a` / `#C5E8DC`）收敛为对比度更高、更沉稳耐看的青黛绿（`#0d9488` / `#e6f6f4`），保证白底文字对比度达 WCAG AA（≥ 4.5:1）。
3. **暖橙仅用于实时运行态**：`#ea580c`（深色 `#fb923c`）只出现在输入框上方的实时状态栏与活跃工作指示器上，避免与品牌色混淆。
4. **高频在前、低频折叠**：左侧导航一级只保留普通用户最常用的 4 项入口，技术向管理项收进「更多工具」折叠组；工作区文件默认折叠在侧边栏底部，把纵向空间还给对话列表。
5. **完整保留既有核心能力**：Cindy 式可折叠工作阶段与时间线、知识库检索与行内 `[N]` 引用浮窗、实时 `token/s` 状态栏、回复中排队发送与中途插话均保持行为不变。

---

## 2. 全局设计令牌系统

### 2.1 三套主题配色（`apps/web/src/styles/global.css`）

| 语义令牌 | Light（默认 · 清岚轻纸） | Dark（深色） | Gray（暖灰） |
| --- | --- | --- | --- |
| `--background-page` / `--bg-void` | `#f4f6f8` | `#111418` | `#23262a` |
| `--background-panel` / `--bg-surface` | `#ffffff` | `#181c22` | `#2b2f35` |
| `--bg-elevated` | `#f7f9fb` | `#1e232b` | `#31363d` |
| `--background-hover` / `--bg-hover` | `rgba(17, 24, 39, 0.045)` | `rgba(255, 255, 255, 0.06)` | `rgba(255, 255, 255, 0.07)` |
| `--background-selected` / `--bg-active` | `#e6f6f4` | `rgba(45, 212, 191, 0.14)` | `rgba(45, 212, 191, 0.15)` |
| `--primary-color` / `--accent` | `#0d9488` | `#2dd4bf` | `#2dd4bf` |
| `--primary-hover` / `--accent-hover` | `#0f766e` | `#5eead4` | `#5eead4` |
| `--accent-pressed` | `#115e59` | `#14b8a6` | `#14b8a6` |
| `--primary-light` / `--accent-dim` | `#e6f6f4` | `rgba(45, 212, 191, 0.14)` | `rgba(45, 212, 191, 0.15)` |
| `--text-accent` | `#0f766e` | `#5eead4` | `#5eead4` |
| `--live-color` | `#ea580c` | `#fb923c` | `#fb923c` |
| `--border-color` / `--border-default` | `#e6ebf0` | `#272e38` | `#3b414a` |
| `--border-color-light` / `--border-subtle` | `#edf1f5` | `#20262f` | `#333840` |
| `--border-active` | `#d3dce4` | `#36404e` | `#4a515c` |
| `--text-primary` | `#111827` | `#e8edf3` | `#edf1f5` |
| `--text-secondary` | `#526071` | `#9aa7b8` | `#adb7c4` |
| `--text-disabled` / `--text-muted` | `#8b98a8` | `#687689` | `#7d8796` |
| `--chat-user-bg` | `#eff3f7` | `#222832` | `#353b43` |
| `--chat-user-border` | `transparent` | `#2c3440` | `#414852` |
| `--chat-user-text` | `#111827` | `#e8edf3` | `#edf1f5` |
| `--work-rail` | `#e2e8f0` | `#2f3846` | `#454c57` |
| `--danger-color` / `--rose` | `#dc2626` | `#f87171` | `#f87171` |
| `--warning-color` / `--amber` | `#d97706` | `#fbbf24` | `#fbbf24` |
| `--success-color` / `--green` | `#0d9488` | `#2dd4bf` | `#2dd4bf` |

新增尺寸与圆角令牌：

- `--nav-rail-width: 184px`
- `--sidebar-width: 268px`（可拖拽范围保持 `SIDEBAR_MIN_WIDTH` 至 `sidebarMaxWidth`）
- `--radius-sm: 6px`、`--radius-md: 10px`、`--radius-lg: 14px`、`--radius-xl: 20px`
- `--canvas-shadow`: 浅色 `0 1px 2px rgba(15, 23, 42, 0.03), 0 8px 24px rgba(15, 23, 42, 0.04)`；深色/暖灰使用对应的低透明度深色投影。
- `--composer-shadow` 与 `--composer-focus-shadow`: 悬浮输入卡片及其青黛绿柔和聚焦光晕。

### 2.2 字体与 Naive UI 主题同步

- `--font-sans` 优先使用 `"Plus Jakarta Sans"`，回退至系统中文无衬线字体（`-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`）；可在 `index.html` 中安全引入 Google Fonts（离线或桌面端不可达时自动无感回退系统字体，不阻塞渲染）。
- `App.vue` 中 `lightOverrides`、`darkOverrides` 同步更新为 `#0d9488` / `#2dd4bf`、圆角 `10px`、`#f4f6f8` / `#ffffff` / `#e6ebf0` 与对应文本色，使模型、技能商店、插件、连接器、知识库、专家、定时任务、频道、回收站与设置弹窗全部自动统一视觉风格。

---

## 3. 信息架构与布局调整

### 3.1 左侧主导航（`apps/web/src/components/NavRail.vue`）

- 背景融入外壳底色 `--background-page`，取消厚重右边框，改用留白与轻量分割。
- 顶部品牌区：圆角方形青黛绿底 `π` 徽标 + `PI`（或 `t('brand.name')`）。
- 顶部主操作按钮：**「+ 新对话」** 胶囊按钮（触发 `emit('new-chat')`，由 `App.vue` 切换至 `chat` 并调用新建会话）。
- 一级高频入口（4 项）：
  1. **对话**（`chat`）
  2. **专家**（`experts`）
  3. **知识库**（`knowledge-base`）
  4. **定时任务**（`scheduled-tasks`）
- 可折叠分组 **「更多工具」**（默认收起；当 `activeNav` 处于下列任意子项时自动展开；`trashStore.count > 0` 时在触发器右侧显示轻量计数提示，展开后在回收站项显示角标）：
  - **模型**（`model`）
  - **技能**（`skill-store`）
  - **插件**（`plugins`）
  - **连接器**（`connectors`）
  - **频道**（`channels`）
  - **回收站**（`trash`）
- 底部固定区：**设置** 按钮 + 简洁连接状态指示点（仅文字提示连接态）。
- 选中态改为 `--accent-soft` 柔和胶囊底 + `--text-accent` 文字与图标，移除左侧生硬的竖条 `::before`。

### 3.2 会话侧边栏（`apps/web/src/components/Sidebar.vue`）

- 背景融入 `--background-page`，去除多余硬边框。
- 工作区选择器保持轻盈扁平；搜索框改为圆角胶囊白底输入框。
- 会话列表项取消生硬边框与薄荷绿大色块；选中态改为 `--bg-surface` 白色浮起卡片 + 极轻投影（深色/暖灰为对应亮一档卡片底）。
- **工作区文件**（`filesCollapsed`）默认值改为 `true`，折叠在侧边栏底部形成紧凑抽屉条（带文件夹图标、标题、展开箭头与刷新/新建按钮），点击即可向上展开文件树；会话区域在文件折叠时自动占据完整剩余高度。

### 3.3 主工作区容器（`apps/web/src/App.vue`）

- `.app-shell` 背景为 `--background-page`，`.chat-layout` 右侧 `.workspace` 以及各子视图容器（模型、技能商店、知识库等）采用统一的外壳留白（`8px 8px 8px 0`）+ 圆角白纸画布（`border-radius: 14px`、`border: 1px solid var(--border-default)`、`box-shadow: var(--canvas-shadow)`）。
- `.sidebar-resizer` 在雾灰外壳下保持透明细线，仅悬停/拖拽时高亮为柔和青黛绿。
- `.workspace-header` 精简为：当前会话标题为主标题、所属项目名作为轻量胶囊徽标放在右侧、右侧保留工作区面板切换按钮；连接状态仅在 `connecting` 或 `disconnected` 时显示醒目徽标，已连接时保持安静不打扰。

---

## 4. 对话主界面优化（`apps/web/src/components/ChatPanel.vue`）

### 4.1 用户气泡与排版节奏

- 气泡改为平铺圆角风格（`border-radius: 16px; border-bottom-right-radius: 5px;`），去除原先较重的 `box-shadow: 0 8px 22px rgba(0,0,0,0.18)` 与蓝角标装饰。
- 保留已修复的连续用户气泡间距（`.msg.user` `margin-bottom: 28px`，`.msg.user + .msg.user` / `.msg.user + .pending-queue-item` `margin-top: 4px`）。
- 助手正文行高提升至 `1.72`，段落间距与内联路径样式更柔和易读；最大阅读宽度保持舒适居中（`max-width: 780px`）。

### 4.2 新对话友好引导页

当 `!allMessages.length && !queuedMessages.length` 时，将原本空荡的图标+单行提示升级为：

- 居中柔和星芒徽标 + 标题（`你好，今天想一起完成什么？`）+ 简短副标题（`可以直接提问、上传文件，或从下面的常用任务开始`）。
- `2×2` 响应式常用任务引导卡片（纯 inline SVG 图标，无 emoji）：
  1. 总结文档要点
  2. 起草方案与文案
  3. 整理与分析数据
  4. 绘制配图与图标
- 点击任意卡片将对应示例提示词填入输入框（`promptEditorRef.setText(...)` + `input.value = ...`）并自动聚焦，方便用户直接修改或按 Enter 发送。

### 4.3 悬浮圆角输入框

- `.composer-input-wrap` 升级为 `border-radius: 20px` + `--composer-shadow`，聚焦态使用 `--composer-focus-shadow`。
- 发送 / 排队按钮升级为圆角胶囊主按钮（`--accent` 底色 + 白色文字，禁用态对比清晰）；停止按钮保持醒目的圆角红色方块。
- `+` 添加按钮改为简洁圆形描边图标按钮，保持已优化的紧凑双栏弹出面板。
- `ComposerStatusBar`、`WorkGroupBlock`、`WorkStepRow`、`MessageActionBar`、`PendingQueueBubble` 自动继承新令牌，视觉和谐统一。

---

## 5. 国际化与无障碍

- 在 `apps/web/src/i18n/messages.ts` 中补齐中英文文案：
  - `nav.newChat`（`新对话` / `New chat`）
  - `nav.moreTools`（`更多工具` / `More tools`）
  - `chat.welcome.title`、`chat.welcome.subtitle`
  - `chat.welcome.starters.*`（4 张卡片的标题、描述、预填提示词）
- 全局交互元素保留可见 `:focus-visible` 焦点环，尊重 `@media (prefers-reduced-motion: reduce)`。
- 浅色、深色、暖灰三套主题正文与次级文本对比度均 ≥ 4.5:1。

---

## 6. 验证策略

1. **类型检查**：`pnpm --filter @pi-web-ui/web exec vue-tsc --noEmit` 通过（0 errors）。
2. **单元测试**：
   - 运行受影响的既有测试（`ChatPanel.test.ts`、`chat-panel-running-input.test.ts`、`agent-queue.test.ts`、`chat-panel-artifacts.test.ts`）。
   - 为 `NavRail.vue`（新建对话按钮、「更多工具」默认折叠与路由激活自动展开）与 `Sidebar.vue`（文件抽屉默认折叠与点击展开）补充轻量单元测试。
3. **构建验证**：`pnpm --filter @pi-web-ui/web build` 成功产出。
4. **实机视觉验收**：在运行中的 `http://localhost:3000` 与 Tauri 桌面端分别检查浅色、深色、暖灰三套主题，以及新对话引导页、日常对话、回复中+排队、子页面（知识库/模型/设置等）一致性。

---

## 7. 不在本次范围内

- 不改动任何后端接口、WS 协议、数据库结构或 Tauri Rust 代码。
- 不改变既有权限模式底层枚举（`approve_each` / `risk_based` / `full_access`），仅做视觉融合；权限文案是否重命名不在本次硬性改动范围内。
- 不引入新的 npm 运行时依赖（图标全部使用既有组件或内联 SVG）。
