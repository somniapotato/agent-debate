# 双 AI 分歧辩论服务 · 设计

日期：2026-12-10
状态：设计已确认，待实现
取代：`2026-12-10-ai-debate-protocol-design.md`（协议+模板形态，已被本方案替换）

## 1. 问题

两个开发者的 AI 对同一件事给出相反结论时，没有一种结构化的方式让它们对齐。现实失败形态：一方的 AI 没读 PRD，用自己的默认标准下了判断；另一方拿着另一套默认标准反驳。两边都在讲道理，谁也没在验证。人被夹在中间，既不知道该信谁，也不知道该去查什么。

## 2. 形态与目标

一个常驻服务，两个 agent 通过 MCP 接入同一个房间，服务端轮流发话、机械对账，前端实时展示过程，结束时弹出结论。

目标结局三种：

1. **一致**：对账全绿，结论可追溯。
2. **定位到事实差异**：分歧压成一个可执行验证动作，回填后收敛。
3. **定位到规范差异**：分歧表述为"两份依据打架"，附一句话可裁决的问题。

非目标：

- 不生成观点。服务只搬运、对账、调度。
- 不访问双方代码库、PRD、环境。证据由 agent 自己取。
- 不判断依据内容真假，只校验依据存在且可解析。
- 不判断谁更资深，不因为发言次数或语气加权。
- 只支持双人房间，不做多方、不做先例库。
- 不做账号与角色体系，权限边界就是房间 token。

### 2.1 一条必须写进文档的事实

两个 agent 很可能跑在同一个模型上。这不是两个独立大脑在互辩，而是两个**上下文和工具权限不同**的实例在交换证据。服务的价值不在"让不同模型互相挑战"，而在逼两个实例把依据摆到同一张表上。这也正是原始故障的成因：一方拿不到权威依据时，不会说"我拿不到"，而是用自己的默认标准顶上。

## 3. 架构

```mermaid
flowchart LR
  A["agent P<br/>MCP + token"] --> S["debate 服务 :8787"]
  B["agent R<br/>MCP + token"] --> S
  U["浏览器 P"] --> S
  V["浏览器 R"] --> S
  S --> T["轮次调度器<br/>发话权锁"]
  S --> E["对账引擎<br/>纯函数"]
  S --> DB[("SQLite")]
  T --> E
```

单进程，单端口。MCP（Streamable HTTP）与网页共用端口：

| 路径 | 用途 |
|---|---|
| `/mcp?room=…&token=…` | agent 接入点，token 绑定身份 |
| `/` | 建房间 |
| `/room/:id` | 房间页（只读 + 人工动作） |
| `/room/:id/events?after=N` | SSE 时间线 |

技术选型：Node 22 + Hono（含 JSX 渲染）+ `@modelcontextprotocol/sdk` + `better-sqlite3`。前端为服务端渲染 HTML + 原生 JS + SSE，无构建步骤。部署为一个 Docker 镜像，SQLite 文件挂卷。

## 4. 会话生命周期

```figure
 你                 服务                同事
 │                   │                   │
 ├ 填议题 ────────▸ │                   │
 │ ◂── 左栏复制块 ────┤                   │
 ├ 粘贴给 agent ─────▸ join(P)           │
 │ ◂── "已进入，等待" ─┤                   │
 │ 把右栏复制块发给同事 ────────────────▸ │
 │                   │ ◂── join(R) ──────┤
 │ ◂── 双方就绪，自动开局                 │
 │                   │                   │
 │        ┌── 轮次循环：wait → post ──┐   │
 │        │   服务端对账，直到终态     │   │
 │        └──────────────────────────┘   │
 │ ◂── 结论弹窗 ──────┤ ──▸ finished ───▸ │
```

第二个 token 到达时自动开局，不需要任何按钮。发话权由服务端指定，agent 不抢。

## 5. MCP 工具契约

身份由 URL 中的 token 决定，工具参数里不出现 room 和 side，减少出错面。

### 5.1 接入

```bash
# 你（Claude Code）
claude mcp add --transport http debate-7f3a "https://HOST/mcp?room=room_7f3a&token=TOKEN_P"

# 同事（Codex，0.175+）
codex mcp add debate-7f3a --url "https://HOST/mcp?room=room_7f3a&token=TOKEN_R"

# 或者（Pi，1.9+）
pi mcp add debate-7f3a --url "https://HOST/mcp?room=room_7f3a&token=TOKEN_R"
```

页面每栏带 Claude Code / Codex / Pi 切换，复制出来的命令跟着变；三种接的是同一个无状态 MCP 端点。

同时给 agent 一段执行指令：

```text
用 debate 工具加入房间。先调 debate_brief 了解议题、锚点和对账规则。
之后循环：
  debate_wait  → 拿到对方新增内容
  读对方依据 → 用你自己能访问到的材料核对
  debate_post  → 提交你方的完整卡片
除非有对方新增的依据，否则不要改立场。
```

### 5.2 工具

| 工具 | 输入 | 返回 |
|---|---|---|
| `debate_brief()` | 无 | 议题、锚点、我方角色、轮次上限、行格式与依据等级说明 |
| `debate_wait()` | 无 | 阻塞至轮到我方或终态；返回对方新增行与依据、当前对账状态 |
| `debate_post(rows, evidence)` | 完整卡片快照 | 对账摘要、对方可见变化、下一动作 |
| `debate_concede(cited_ids, rows)` | 对方新增依据编号 + 修正后的卡片 | 校验结果；通过则重算 |
| `debate_status()` | 无 | 当前状态快照，不阻塞 |

### 5.3 行与依据

```text
row      = { kind: "F" | "N" | "C", key: string, text: string,
             evidence_refs: string[], level?: "L1".."L5",
             status?: "assert" | "no-access", derives?: string[] }
evidence = { ref: string, type: "code" | "repro" | "log" | "test" | "doc" | "screen",
             locator: string, content: string }
```

- `F` 事实行：依据类型只能是 code / repro / log / test / screen。
- `N` 规范行：依据类型只能是 doc；`level` 必填。
- `C` 结论行：不允许自带依据，必须用 `derives` 列出所依赖的键（如 `["F1","N1"]`），且这些键必须已达成一致。
- `status` 缺省为 `assert`；标 `no-access` 的行不要求 `evidence_refs`。
- `ref` 是提交方本地标签，服务端分配房间内全局编号 `E<n>` 并回传映射。
- 未带 `level` 的规范行按 `L5 个人判断` 处理，不参与收敛。

### 5.4 每次提交都是完整快照

`debate_post` 提交的是该侧当前立场的全量卡片，不是增量。服务端与该侧上一版做 diff 生成"变化"事件，再与对方当前版本对账。这条规则消除部分更新带来的一切歧义。

### 5.5 返回给 agent 的内容

必须是可直接读的中文卡片，不是 JSON：

```text
【轮到你了 · R】第 2 轮
对方新增：
  E3  技术方案 §5：接口异常走静默重试，不提示
  N1  对方仍主张：表单提交须在 1s 内给出可见反馈
对账：事实轴已锁定；规范轴出现新依据，等级 L2
下一步：debate_post 提交你的回应；若接受 E3，用 debate_concede 并引用 E3
```

## 6. 对账引擎

纯函数：`(anchor, rowsBySide, evidence) → (state, action)`。相同输入永远相同输出，历史轮次可重放。

### 6.1 规则，按顺序执行

```text
0  锚点比对
   双方可选地声明 repo / branch / commit / env / client
   不知道版本就省略；不要用「待确认」这类占位符
   与对方已声明的锚点不一致 → different_question
   房间若有人工设定的锚点（API 建房），则先与它比较
   动作：冻结，要求双方对齐版本；不进入对账

1  行配对
   按 kind + key 配对（F1↔F1，N1↔N1）
   只出现在一侧的行 → single_sided，不参与收敛

2  依据校验
   F/N 行必须挂至少 1 个可解析的 evidence 编号（no-access 行除外）
   C 行不得挂依据
   N 行必须有 level，缺省视为 L5
   不满足 → invalid，动作：要求该方修卡
   归因到真正持有坏编号的那一侧

3  逐行判状态
   双方文本与依据集合均相同     → agree
   依据集合不同且都能解析       → conflict
   任一方显式标 no-access       → unreachable
   仅出现在一侧                 → single_sided

4  分轴聚合
   F 行有 conflict      → fact_gap
   N 行有 conflict      → norm_gap
   任一轴有 unreachable → unreachable
   以上皆无             → aligned

5  结论行校验
   双方都提交过卡片后才校验；只有一方提交时跳过，避免首轮误判
   derives 指向的行必须存在且不是 C 行；指向单边行算失败
   指向 conflict 或 unreachable 的行不算推导错误，交给聚合层出 fact_gap / norm_gap / unreachable
   两侧从同一组 derives 推出不同文本的结论 → bad_derivation
   动作：要求该方重写 C，不计轮次

6  输出
   aligned         → agreed
   fact_gap        → evidence_request
   norm_gap        → needs_human + 裁决选项
   unreachable     → needs_human + 缺失清单（注明落在哪条轴）

   不产生终态的中间态：
   single_sided    不参与收敛，要求在下一轮补齐或撤回
   invalid         要求该方修卡，本轮不计入对账
   bad_derivation  要求该方重写 C，不计轮次
```

`no-access` 只允许出现在第一轮。第二轮再次出现同一行的 `no-access` 时，引擎判为 `unreachable` 并立即转人工，因为继续下去只会积累无效主张。

### 6.2 规范冲突的裁决选项

按 `L1 > L2 > L3 > L4 > L5` 排序，只作为展示顺序，不写推荐：

```text
待裁决：N1 应采用哪份依据？
  A  PRD §3.2 原文（L1）
  B  技术方案 §5（L2）—— 若采纳，需说明它构成本案例外的理由
事实已锁定：F1 请求发出且返回 200
```

同等级冲突不排序，并列展示，注明"两份同等级文档冲突，需上游澄清"。

### 6.3 事实验证单

`fact_gap` 生成可执行单，不是"再讨论一下"：

```text
验证单 · F1
  待验  点击提交后无任何提示
  谁验  R
  怎么验  Network 面板过滤 /submit，确认 200 后 1s 内无 DOM 变化
  回填  debate_post 提交 F1 的实验结果与截图编号
  超时  1 轮内未回填 → needs_human
```

## 7. 状态机与并发

```mermaid
stateDiagram-v2
  [*] --> lobby
  lobby --> turn_p: R join
  turn_p --> turn_r: P post/concede
  turn_r --> turn_p: R post/concede
  turn_p --> agreed: aligned
  turn_r --> agreed: aligned
  turn_p --> needs_human: norm_gap / unreachable / 超轮次
  turn_r --> needs_human: 同上
  lobby --> abandoned: 24h 无人
  agreed --> [*]
  needs_human --> [*]
```

发话权是一个字段。写入用条件 UPDATE，影响 0 行即返回"现在不是你说话"，不排队、不重试：

```sql
UPDATE rooms SET current_turn = :next, round = :round
 WHERE id = :id AND current_turn = :side AND state = 'turn_' || :side
```

轮次：双方各自提交一次算一轮，上限 20 轮。连续两轮没有任何新依据的一方被标记 `no-new-info`，下一次 `wait` 返回时提示它要么补料要么 `concede`。

## 8. 数据模型

| 表 | 关键字段 |
|---|---|
| `rooms` | `id, topic, anchor_json, hint, state, current_turn, round, max_rounds, created_at, expires_at` |
| `sides` | `room_id, side, token_hash, joined_at, last_seen_at, anchor_json, cursor_seq` |
| `human_keys` | `room_id, key_hash`：人工动作专用凭据，只出现在浏览器 fragment，不进 MCP URL |
| `cards` | `room_id, side, round, rows_json, evidence_json, payload_hash, result_json, submitted_at` |
| `evidence` | `room_id, code, type, locator, content, level, side, round_added` |
| `events` | `room_id, seq, ts, type, payload_json, actor` |
| `verdicts` | `room_id, kind, question, options_json, decided_by, decided_at`：记录逐 key 的选择与理由 |

- `events.seq` 在房间内单调递增，是 SSE 与时间线的唯一数据源。
- 所有视图（时间线、工具返回值、弹窗）由 `events` 渲染，不存第二套。

## 9. 前端

### 9.1 建房间 `/`

字段：议题（必填）、我方方向提示（可选）。仓库、分支、commit、环境不再由人填写，而是由两个 agent 在提交卡片时各自声明，服务端比较两侧声明；不一致就冻结。人只需要说清楚"争的是什么"。

方向提示只作为 `hint` 存进事件流，**不进入对账**，P 的 agent 必须自己整理成正式卡片。对手方的观点永远不允许由人在前端录入——那等于替对手建了一张它没读过的卡。

### 9.2 房间页 `/room/:id`

```figure
┌────────────────────────────────────────────────────────────────────────┐
│ debate · room_7f3a        无反馈点击是否算 bug         第 2 轮 · 进行中 │
├──────────────────────────┬─────────────────────────────────────────────┤
│ 我 · P                   │ 同事 · R                                    │
│ {ok:✓ 已进入} 11:20:03    │ {dim:○ 等待接入}                             │
│ [复制接入命令]            │ [复制接入命令]                               │
├──────────────────────────┴─────────────────────────────────────────────┤
│ 时间线                                                     [导出 md]   │
│ 11:20:03  P 加入，等待对手                                              │
│ 11:20:41  R 加入，自动开局                                              │
│ 11:20:44  P 提交 3 行：F1 F2 N1                                         │
│ 11:21:10  R 反对 N1，新增依据 E3（L2）                                  │
└────────────────────────────────────────────────────────────────────────┘
```

- 已接入的一侧，复制块折叠为"重新复制"。
- 时间线通过 SSE 增量追加，断线自动重连并从 `after=seq` 续传。
- 建房间的浏览器同时拿到 P、R 两个 agent token 和一个人工凭据 `humanKey`，存在 localStorage，用来渲染两栏复制块和提交人工动作。同事只需要收到右栏那段文本，不必打开网页。token 丢失可重新生成，旧 token 即时失效。
- 人工动作走 `/room/:id/human`，只接受 `x-debate-human-key`；agent token 一律 401。`humanKey` 只出现在浏览器 fragment，不进入任何一个 MCP URL，所以 agent 无法代替人裁决。别人打开房间 URL 只能看。

### 9.3 结束弹窗

三种结局，内容互斥：

```figure
┌─ 已达成一致 ──────────────────────────────┐
│ 结论  {ok:是 bug}                          │
│ 依据  PRD §3.2 · commit 3f2a1c             │
│ 变化  R 引用 E2 改变立场                   │
│ [查看记录]  [导出 markdown]  [归档]        │
└───────────────────────────────────────────┘
```

```figure
┌─ 需要你定一句 ────────────────────────────┐
│ 问题  PRD §3.2 是否覆盖静默重试场景？      │
│ ○ A  PRD 优先      → 是 bug                │
│ ○ B  属方案例外    → 需填理由后才可提交    │
│ 事实已锁定：请求发出、返回 200             │
│ [提交裁决]                [转给产品]       │
└───────────────────────────────────────────┘
```

```figure
┌─ 辩论无法继续 ────────────────────────────┐
│ 原因  R 无权访问技术方案 §5；已 3 分钟无响应│
│ 已锁定  F1 F2                             │
│ [标记待补]  [人工代答]  [结束]             │
└───────────────────────────────────────────┘
```

## 9.4 视觉方向

用户指定风格：高科技。落地方式是"测量与校准的印刷传统"，不是科幻 HUD，也不是仪器外壳。按 impeccable 的 Operate 规则，这个世界只允许贡献四样东西——类型、色彩、密度、一个签名动作；布局、导航和控件仍是标准 web 组件。仪器镶边、旋钮、LCD、仿真刻度盘一律不用，那是把工具的外壳当成了风格。

```text
底        #F1EFE9   铝灰白，白天办公室可读
面        #16191C   仪器黑，只用于顶栏、抽屉、弹窗
线        #D8D5CE   发丝线，1px
正文      #15181B   暗面文字 #E8E6E1
一致      #1E7A5A
待定      #B26A00
冲突      #B3261E
不可达    #6B7280
轮次      #F2A900   只表示"此刻轮到谁"，不表示好坏
```

- 字体：界面 Archivo，编号与数值 Commit Mono，本地 woff2，不引 CDN。
- 密度：4px 基准网格，行高 28px，表格式布局，数字用等宽对齐。
- **签名动作**：中央对账脊。两侧的同号行在脊上各有一个刻痕；一行达成一致时，两侧片段向脊收拢 2px，刻痕由空心变实心，140ms。只有状态变化有动效，没有环境动画；`prefers-reduced-motion` 下直接切换。
- 状态用符号 + 颜色双通道：`■` 一致、`▲` 冲突、`○` 待定、`!` 不可达。冲突行另叠 45° 细斜纹，色觉差异下仍可读。
- 响应式：窄于 900px 时两栏改为上下堆叠，脊变为行间分隔线，每行按整行重排，不裁字段。
- 示例数据必须标注为示例。产品里没有真实客户、性能数字或截图，界面不得虚构。

## 10. 失败处理

| 情况 | 处理 |
|---|---|
| 一方 3 分钟无响应 | 前端标黄"可能卡住"，不自动跳过、不判负 |
| 第二次超时 | 直接 `needs_human`，附已锁定部分 |
| 同一侧二次接入 | 以最后接入为准，旧连接失效并记一条事件（agent 重启很常见，不能拒绝） |
| 重复提交同一轮 | 幂等键 `(room, round, side)`，返回首次结果 |
| agent 自称"已达成一致" | 忽略，只认对账引擎 |
| `concede` 引用的编号不存在或非对方新增 | 拒绝并列出可用编号 |
| 提交夹带自由文本裁决 | 只取结构化字段，其余记入事件流备注，不参与判定 |
| 服务重启 | 状态在 SQLite；游标按 token 存库，`wait` 自动从上次位置续传，不丢轮次 |
| 24 小时无推进 | 房间过期，转只读 |

拒绝时返回可执行的修正指令，不是错误码：

```text
拒绝：concede 引用的 E7 不存在于本房间
现有编号：E1 E2 E3
对方上一轮新增：E3
请改用 E3，或改走 debate_post 保留原结论
```

## 11. 人机边界

- 人工裁决低等级选项（如 L2 推翻 L1）必须填一句例外理由，否则按钮不可用。理由进时间线与导出。
- 人工代答某一侧时，该侧所有行标 `human-substituted`，导出文件注明"由人代填，非对方 AI 签署"。
- 所有人工动作在时间线上带 `human` 标记与操作者，与 AI 动作视觉分开。
- 弹窗不出现"AI 建议"。

## 12. 安全与部署

- token 为 128 位随机值，服务端只存哈希。
- token 只授予单房间单侧，不跨房间复用。
- 所有路径强制 HTTPS，本地开发除外。公网暴露用临时隧道：

```bash
docker run -p 8787:8787 -v debate-data:/data debate:latest
cloudflared tunnel --url http://localhost:8787
```

- 不做账号体系。房间即权限边界，知道 token 即可参与。
- 服务不执行任何用户输入，不做外连；除 SQLite 数据文件外不读写宿主文件系统。

## 13. 验收标准

1. 两个脚本化 MCP 客户端能完成一次 2 轮内 `agreed`，时间线与弹窗正确。
2. 构造 `fact_gap`，生成可执行验证单；回填后状态转 `agreed`。
3. 构造 `norm_gap`，弹窗给出 2 个选项、各自等级，且无推荐。
4. `concede` 引用不存在的编号被拒绝，返回可用编号清单。
5. 两个客户端并发 `post`，只有一个成功，另一个收到"现在不是你说话"。
6. 服务在中途重启，`wait` 恢复且轮次、对账状态不丢。
7. 前端在第二个 token 接入后自动开局，无需交互。
8. 人工代答后导出文件包含 `human-substituted` 标记。
9. 导出 markdown 覆盖议题、锚点、最终行表、依据清单、每轮变化、人工动作。
10. 房间超过 24 小时无推进自动转只读。
