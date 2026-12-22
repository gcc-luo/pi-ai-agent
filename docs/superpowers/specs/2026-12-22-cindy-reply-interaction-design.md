# 参考 Cindy 的回复交互重构设计

- **日期**：2026-12-22
- **状态**：设计已确认，待规格评审
- **范围**：纯前端 `apps/web`（不改动后端 WebSocket 协议与数据库表结构）
- **参考项目**：[`makecindy/cindy`](https://github.com/makecindy/cindy)（桌面端渲染器 `apps/desktop/src/renderer/components/chat/` 与 `packages/maker-shared/src/`）

## 1. 背景与目标

当前项目的助手回复交互集中在 3584 行的 `ChatPanel.vue` 与单文件 `AgentActivity.vue` 中，过程步骤展示较平铺、工具行缺乏语义化分类与重复合并、KB 检索卡片（`ChatKbCallCard.vue`）独立挂在用户消息下方、缺少多阶段节奏概览。

本次改造以 `makecindy/cindy` 的回复主链路为蓝本，对 `apps/web` 的回复交互进行模块化解耦重构，同时完整保留并深度融合现有的知识库检索（`kb_search`）与引用能力：

1. **过程工作区（`WorkGroupBlock`）**：轨道动画图标、标题状态与纯探索聚合计数、实时秒表、按会话与轮次记忆的展开/折叠状态、运行中自动展开实时预览窗口并在结束后收拢。
2. **四级节奏节拍条（`WorkRhythmBar`）**：按阶段展示 4 级柱状节拍簇，支持阶段悬停概览卡、键盘方向键导航、类型计数悬停刷亮以及点击直达对应阶段或失败步骤。
3. **时间线步骤行（`WorkStepRow` + `WorkStepSheen`）**：1px 竖轨 + 4 态圆点、当前 live 步骤横向流光扫光动效、悬停/聚焦显隐箭头。
4. **知识库检索融合**：将 `kb_search` 融入对应轮次助手 `WorkGroup` 的首条步骤，保留展开命中列表、检索模式与索引降级诊断；保留正文 `[N]` 引用 chip 与 `KbCitationViewer` 点击查看链路。
5. **常驻底栏（`MessageActionBar`）**：保持常驻可见，升级为 Cindy 轻量图标风格，包含复制（点击变勾 2 秒）、相对/绝对时间以及本轮 Token 用量悬浮明细 Popover。
6. **解耦瘦身**：新增纯 TS 投影层与聚焦 Vue 组件族，为 `ChatPanel.vue` 减负并提升单测覆盖率。

## 2. 架构与模块拆分

### 2.1 数据流总览

```text
persistedMessages + live streams (agent.ts) + kbSearchByMessage
                            │
                            ▼
┌──────────────────────────────────────────────────────────┐
│ 纯 TS 投影层（apps/web/src/utils/）                       │
│ - chat-tool-descriptor.ts  语义化工具描述与重复读取合并   │
│ - chat-work-projection.ts  轮次聚合、KB 注入、阶段切分、  │
│                            Rhythm 节拍与时间线节点投影    │
│ - chat-run-presentation.ts 保留 mergeChatMessageSources  │
│                            / formatProcessingDuration    │
└──────────────────────────────────────────────────────────┘
                            │
                            ▼
┌──────────────────────────────────────────────────────────┐
│ 回复组件族（apps/web/src/components/chat/）               │
│ - WorkGroupBlock.vue   过程工作区容器（含 WorkOverviewLine）│
│ - WorkRhythmBar.vue    四级柱状节拍条与阶段悬停卡         │
│ - WorkStepRow.vue      时间线步骤行与流光扫光动效         │
│ - MessageActionBar.vue 常驻复制 / 时间 / 用量明细底栏     │
└──────────────────────────────────────────────────────────┘
                            │
                            ▼
  ChatPanel.vue（移除旧 AgentActivity 与用户消息下方 ChatKbCallCard，
                 渲染 WorkGroupBlock + 正文 + ArtifactCard + MessageActionBar）
```

### 2.2 纯 TS 投影层（`apps/web/src/utils/`）

#### `chat-tool-descriptor.ts`

负责把原始 `tool_call`（`name` / `args` / `result` / `status`）转换为前端可直接展示与统计的语义化描述符，不依赖 Vue 或 DOM：

- **分类与节拍级别（`WorkBeatLevel`）**：
  - `1`（`thinking`）：思考步骤。
  - `2`（`looking`）：知识库检索、读文件（`read`）、搜索（`search`）、列目录（`list`）。
  - `3`（`acting`）：执行命令（`bash`/`shell`/`exec`）、浏览器操作（`browser_*`）、桌面操作（`computer_*`）及其他通用工具。
  - `4`（`editing`）：写入、编辑、补丁、创建/删除文件等变更类工具。
- **动词映射（`ToolVerb`）**：`read` / `search` / `list` / `edit` / `create` / `delete` / `run` / `verify` / `browser` / `computer` / `use`，并同步输出用于 i18n 查找的语义键。
- **目标提取**：提取单行人类可读目标（文件路径、命令文本、检索 query/pattern、URL 等），折叠多余空白并截断至 120 字符；对于文件编辑工具额外提取规范化 `{ path, fileName }` 供阶段概览卡汇总已编辑文件。
- **失败与空结果判定**：
  - `result.isError === true` 判定为 `error`。
  - 工具已完成但结果为空或仅空白文本判定为 `empty`。
- **连续重复读取合并**：在同一工作阶段内，对连续且归一路径相同的 `read` 操作合并为单行并累加 `repeatCount`（非探索步骤或编辑步骤会重置去重上下文）。

#### `chat-work-projection.ts`

负责把会话消息流投影为以轮次（run）和阶段（phase）组织的视图模型：

- **输入**：
  - 经 `mergeChatMessageSources` 合并后的 `user` + `assistant` 消息列表。
  - `kbSearchByMessage: Record<string, KbCallState>`（实时 `kb_search` 事件状态，优先于历史 `metadata.kbSearch`）。
  - 运行态参数：`isBusy`、`activeElapsedMs`、`outcome`（`"interrupted" | "failed" | null`）、`waitingForPermission`。
- **轮次聚合与 KB 注入**：
  - 以每条 `user` 消息为轮次边界（孤立助手消息归入 `run:orphan:<id>`）。
  - 若该轮 `user` 消息存在 `kbSearch`（先查实时 `kbSearchByMessage[user.id]`，再回退历史 `user.metadata.kbSearch`），构造为 `kind: "kb_search"` 步骤并置于该轮 `WorkGroup` 的**首条位置**，同时归类为节拍级别 `2` 与探索类型 `search`。
  - 若用户消息刚发出且 `kbSearch.phase === "searching"` 尚未收到任何 `assistant` 事件，由现有的 `pending-assistant` 占位消息承接该轮 `WorkGroup`，立即渲染运行中的 KB 检索步骤。
  - `chunkMap` 构建规则保持不变：仍基于本轮对应的 `user` 消息 `kbSearch.hits` 生成，确保历史回答中的 `[N]` 引用始终指向自身来源文件。
- **多阶段切分（`WorkPhase[]`）**：
  - 确定最终回复消息 `responseIndex`（包含可见正文、图片或交付物 `artifacts` 且位于最后一个过程 part 之后的消息）。
  - 在非最终回复的过程流中，以工具/思考之间的**中间叙述文本（`narration`）**作为阶段分界，提取首句作为阶段标题 `narrationHeadline`（无叙述文本时回退为该阶段首条思考的首句）。
  - 每个 `WorkPhase` 汇总：
    - `beats`：该阶段每一步的 `{ level, error, stepId }`。
    - `counts`：各级别 `1 | 2 | 3 | 4` 的步数统计。
    - `failedCount` 与 `firstFailure`（包含 `stepId` 与工具描述符）。
    - `editedFiles`：按路径去重后的 `{ path, fileName }` 列表。
    - `durationMs` 与 `running` 状态。
- **纯探索计数**：
  - 当该轮全部工具与 KB 步骤均属于 `read` / `search` / `list` 时，`isPureExploration` 为 `true`，输出 `{ read, search, list }` 聚合计数用于标题行附加摘要。
- **时间线节点投影（`projectWorkTimeline`）**：
  - 为当前可见步骤序列生成 `Map<stepId, { state: "running" | "completed" | "empty" | "error", live: boolean, last: boolean }>`。
  - `live` 仅在轮次处于活跃态时授予最后一个 `running` 工具/KB 步骤（若无运行中工具，则授予最后一条活动步骤）。
- **实时预览窗口（`pickLiveWorkPreview`）**：
  - 运行中且用户未手动展开时，展示最近 `5` 条步骤；若更早的步骤仍处于 `running`，额外保留这些步骤，保证不丢失正在执行的动作。
- **展开状态记忆**：
  - 以模块级 `Map<sessionId, Set<blockId>>` 在内存中记住用户手动展开/折叠的 `WorkGroup`；切换会话互不干扰。运行结束时，仅未手动展开的轮次自动收拢，手动展开的轮次保持展开。

#### `chat-run-presentation.ts`

保持 `mergeChatMessageSources` 与 `formatProcessingDuration` 作为通用工具导出（同时兼容现有测试与调用方）；原先仅服务于旧 `AgentActivity.vue` 的内部拼装逻辑迁移至 `chat-work-projection.ts` 并移除重复实现。

### 2.3 Vue 回复组件族（`apps/web/src/components/chat/`）

#### `WorkGroupBlock.vue`

助手过程工作区主容器，职责清晰且不耦合消息发送/编辑逻辑：

- **Props**：`sessionId`、`runId`、`group`（投影后的工作组模型）、`expanded`、`canToggle`、`highlightStepId`。
- **Emits**：`toggle`、`locate-step(stepId)`。
- **标题行**：
  - 左侧 `work-group-glyph`：运行中展示旋转圆环轨道（`work-group-orbit`），完成后平滑过渡为实心圆点。
  - 状态文案：支持运行中、等待授权、已中断、失败、已完成（`已耗时 Xm Ys`）；若 `isPureExploration` 成立且存在计数，追加 `· 查阅 N · 搜索 M · 列表 K`。
  - 实时秒表：运行中显示等宽数字计时。
  - 右侧 `WorkRhythmBar`：当总节拍数 `≥ 2` 时显示。
  - 折叠箭头：`ChevronRight`，展开时旋转 90°。
- **实时预览区**：运行中且未手动展开时显示 `livePreview` 对应的 `WorkStepRow` 列表；完成后自动收拢（除非用户已手动展开）。
- **展开详情区**：
  - 顶部 `WorkOverviewLine`：展示总步数与四类节拍计数；悬停某类计数时向 `WorkRhythmBar` 传入 `brush` 状态高亮所有同类节拍；存在失败步骤时提供可点击的失败计数按钮，一键定位并高亮首个失败步骤。
  - 按阶段渲染 `WorkStepRow` 列表；通过点击节拍簇或失败计数触发的定位会设置 `data-located` 高亮过渡态并执行 `scrollIntoView({ block: "nearest" })`。
- **滚动约束**：手动切换 `WorkGroup` 展开/折叠**绝不调用 `scrollToBottom`**。

#### `WorkRhythmBar.vue`

参考 Cindy `WorkRhythmBar` 的四级柱状节拍条：

- 按 `WorkPhase[]` 分组渲染 `.work-rhythm-cluster`，每个节拍是一条 `2px` 宽的竖条：
  - Level `1`（思考）：高 `2px`，浅色。
  - Level `2`（查阅/搜索/KB）：高 `5px`，次级色。
  - Level `3`（执行/工具）：高 `9px`，中性强调色。
  - Level `4`（编辑/写入）：高 `13px`，主文字色。
  - `error`：红色（`var(--rose)`）。
- 交互：
  - 悬停节拍簇延迟 `200ms` 弹出阶段概览浮卡：阶段标题、四类计数、已编辑文件名（超过 3 个显示剩余数量）、首个失败步骤摘要、阶段序号（如 `2/4`）与耗时/运行态。
  - 点击节拍簇触发 `open-phase` 事件，自动展开工作区并定位至首个失败步骤（若无失败则定位该阶段首步）。
  - 支持键盘 `ArrowLeft` / `ArrowRight` 在节拍簇间移动焦点。
  - 支持外部 `brush`（`1 | 2 | 3 | 4 | "error"`）刷亮过滤。

#### `WorkStepRow.vue`

参考 Cindy `WorkStepFrame` + `ToolActivityRow` + `ThinkingActivityRow`：

- **时间线骨架**：左侧 `1px` 竖轨（末项无下延线），状态标记 4 态：
  - `completed`：柔和圆点。
  - `empty`：空心圆环。
  - `running`：高亮实心点。
  - `error`：红色方块（`border-radius: 0`）。
- **流光扫光动效（`WorkStepSheen`）**：仅当 `node.live === true` 时在单行标签层叠加横向光束扫描效果；在 `@media (prefers-reduced-motion: reduce)` 与 `@media (forced-colors: active)` 下自动禁用动画。
- **展开箭头**：桌面指针设备上默认隐藏（`opacity: 0`），悬停/键盘聚焦/已展开时显现；触控设备上常显。
- **四类步骤体**：
  1. **`kb_search`**：
     - 折叠行：`searching` 显示「正在检索知识库…」；`done` 显示「检索知识库 · 命中 X 个片段（Y 个文件）· Zms」；`empty` 显示「检索知识库 · 未命中相关片段」；`failed` 显示「检索知识库 · 检索失败」。
     - 展开区：复用紧凑卡片风格完整展示 `[localId] fileName · titlePath · p.X–Y` 命中列表，以及诊断信息（检索模式 + 索引缺失/部分索引/Embedding 失败警告）。
  2. **`thinking`**：
     - 斜体单行截断显示摘要；仅当含换行符或文本溢出单行宽度时允许点击展开完整思考正文，支持流式追加。
  3. **`tool`**：
     - 展示语义化动词 + 关键目标 + 可选 `×N` 重复合并徽标。
     - 展开区：精简 `ToolActivityDetails` 卡片，依次呈现工具名、输入参数（JSON/纯文本）、可选进度及输出结果；无输出时显示空结果提示。
  4. **`narration`**：
     - 中间叙述文本在展开视图中以柔和引导文本呈现，并在阶段切分中作为 `WorkRhythmBar` 的阶段标题来源。

#### `MessageActionBar.vue`

参考 Cindy 的轻量底栏视觉，按用户要求保持**常驻显示**：

- 渲染位置：每条完成的最终助手回复（`!m.statusOnly && m.showMessageActions && !m.streaming`）底部；用户消息继续保留既有复制与时间（失败时保留重试/编辑重发）。
- 操作项：
  1. **复制按钮**：复制纯文本回复，成功后切换对勾图标 2 秒。
  2. **时间标签**：默认展示简洁相对或绝对时间，悬停 `title` 显示完整时区时间戳。
  3. **本轮 Token 用量指示器**（当 `usage.modelCalls > 0` 时展示）：紧凑显示输入/输出 Token 总量；悬停或点击弹出悬浮明细 Popover（输入 Token、输出 Token、总计 Token、模型调用次数、本轮总耗时）。

### 2.4 `ChatPanel.vue` 集成与瘦身

- 移除 `AgentActivity.vue` 引入与渲染，替换为 `<WorkGroupBlock>`。
- 移除用户消息下方的 `<ChatKbCallCard v-if="m.role === 'user' && m.kbSearch" />`。
- 将消息流渲染数据切换至 `chat-work-projection.ts` 输出的轮次与 `WorkGroup` 视图模型。
- 将最终助手消息底部的内联操作区替换为 `<MessageActionBar>`。
- **严格保留以下既有能力**：
  - 无头像文档流排版与宽度约束（`width: min(880px, 100%)`）。
  - Markdown 渲染、代码块语法高亮与一键复制、原生表格网格、图片灯箱。
  - `renderKbCitations` 正文 `[N]` 引用 chip 与点击触发 `select-kb-citation` 打开 `KbCitationViewer`。
  - `ArtifactCard` 文件交付卡片与无效声明提示。
  - 用户失败消息的「重试」与「编辑并重发」。
  - `ConfirmDialog` 授权弹窗、`showOutline` 会话大纲、`scrollToBottom` 智能跟随（仅跟随正文增长，不跟随展开/折叠和工具步骤抖动）。
- 在确认仓库内无其他引用后，清理旧的 `AgentActivity.vue` 与 `ChatKbCallCard.vue`（或先在实施计划中 grep 确认）。

## 3. 边界条件与状态矩阵

| 场景 | 预期行为 |
| --- | --- |
| KB 检索已进入 `searching`，尚无 assistant 事件 | `pending-assistant` 占位消息承接该轮 `WorkGroupBlock`，立即展示运行中的 KB 检索步骤与扫光动效 |
| 等待工具授权（`waiting_permission`） | `WorkGroupBlock` 标题行显示等待授权状态，现有 `ConfirmDialog` 正常弹出 |
| 用户中断（`interrupted`） | `WorkGroupBlock` 标题行显示已中断，停止旋转轨道并保留已完成步骤供查看 |
| 工具或模型失败（`failed`） | 失败步骤显示红方块并标红标题；`WorkOverviewLine` 提供一键跳转首个失败步骤 |
| 纯文本单轮回复（无 KB、无思考、无工具） | 不渲染空 `WorkGroupBlock`，仅渲染正文与常驻 `MessageActionBar` |
| 历史会话加载 | 兼容旧数据库 `user.metadata.kbSearch`、`assistant.metadata.messageParts`、`toolCalls`、`usage`、`durationMs` |
| 历史 KB 检索与实时流重复 | 以实时 `kbSearchByMessage[userId]` 覆盖回退的 `user.metadata.kbSearch`，避免出现两条 KB 步骤 |
| 连续多次读取同一文件 | 同一阶段内合并为单行并展示 `×N`，不破坏其他阶段或编辑后的重新读取 |
| 切换会话 | 各会话的 `expandedBlockIds` 独立隔离，互不污染 |
| 极长工具输入/输出或无输出 | 展开详情卡片内部支持换行与最大高度滚动；无输出时呈现 `empty` 空心圆环与提示文案 |

## 4. i18n 与样式规范

- **主题兼容**：复用现有设计令牌（`--text-primary`、`--text-secondary`、`--text-muted`、`--border-subtle`、`--bg-elevated`、`--bg-hover`、`--accent`、`--rose`、`--amber`、`--green`），新增少量语义变量（如 `--work-rail`、`--work-step-beam`）通过 `color-mix` 推导，同时适配浅色与深色主题。
- **可访问性**：
  - 所有折叠按钮提供准确的 `aria-expanded` 与 `aria-controls`。
  - 当前活动步骤设置 `aria-current="step"`。
  - 尊重 `@media (prefers-reduced-motion: reduce)` 与 `@media (forced-colors: active)`。
  - `WorkRhythmBar` 支持键盘左右方向键移动焦点。
- **国际化**：在 `apps/web/src/i18n/messages.ts` 中同步补齐中英文文案键，覆盖工作区标题、四类节奏类型、悬停概览卡、KB 检索融合行、工具动作动词与 `MessageActionBar` 用量明细。

## 5. 验证与测试策略

1. **新增单元测试**：
   - `apps/web/src/utils/chat-tool-descriptor.test.ts`：覆盖分类与节拍级别映射、目标提取与截断、失败/空结果判定、连续同路径读取合并与重置逻辑。
   - `apps/web/src/utils/chat-work-projection.test.ts`：覆盖 KB 检索注入首条（实时与历史回退、`pending-assistant` 占位）、多阶段切分与标题提取、4 级节拍聚合与编辑文件汇总、纯探索计数、时间线 4 态与 `live` 指针、实时预览 5 条窗口与运行中保留、中断/失败/等待授权状态。
2. **更新既有测试**：
   - `apps/web/src/components/ChatPanel.test.ts`：将对 `AgentActivity` 的断言更新为 `WorkGroupBlock` 与 `MessageActionBar`，并补充 KB 检索不再挂在用户消息下方、展开不强制滚动、保持文档流样式等校验。
   - 同步确认 `chat-run-presentation.test.ts` 与 `chat-content-responsive.test.ts` 全部通过。
3. **工程验证命令**：
   - `pnpm --filter @pi-web-ui/web test`
   - `pnpm --filter @pi-web-ui/web build`
