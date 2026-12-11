---
version: 1
slug: "room"
primary_target: "room"
related_targets: []
---

# Room surface brief

Scope: 房间页 `/room/:id`（含建房间页共用的外壳与状态语言）。
Visitor mode: Operate。

Audience / job: 两个开发者各自在电脑前，把接入命令交给自己的 agent，然后同时读同一场对账。成功是：接入前知道复制哪段，事后不读长文就能决定。

Constraints: 服务端渲染 HTML + 原生 JS + SSE；无前端构建；标准 web 控件（按钮、输入、标签页、表格、抽屉），世界只贡献类型、色彩、密度和一个签名动作。

## Direction contract

THESIS: 一屏之内把"两个主张对到同一张测量记录上"画出来；拒绝把分歧做成聊天流，也拒绝把它做成发光 HUD。

OWN-WORLD: 铝灰 `#F1EFE9` 底、仪器黑 `#16191C` 面、发丝线 `#D8D5CE`；状态四色 一致 `#1E7A5A`、待定 `#B26A00`（落地 `#8A5300`，12px 文本对比度 3.67:1 → 5.50:1）、冲突 `#B3261E`、不可达 `#6B7280`（落地 `#5B6167`，4.23:1 → 5.45:1）；琥珀 `#F2A900` 只表示"此刻轮到谁"。Archivo 用于界面，Commit Mono 用于编号与数值，本地 woff2。

STORY: 接入前，每栏空态给出可复制的接入命令；接入后，中央脊把两侧同号行对齐，读状态不读文章；结束时只出现一个锁定读数与两个动作。

FIRST VIEWPORT: 1440×900。顶栏 56px 为品牌与服务状态条；记录头紧随其下 64px，承载 room id、议题、轮次、轮次指示、已用时长与终态动作（记录 / 结束）。两段式是与建房间页共用外壳的有意取舍，不把记录元数据挤进服务条。主体两等栏，中间 1px 脊 + 两侧 12px 槽；栏头含角色、在场状态与接入命令开关。行高 28px，字段序为 类型徽标 / 键 / 断言 / 依据编号。图例紧贴行下；底部 48px 时间线单行横向滚动，事件带刻度，服务端渲染历史。主操作在未接入侧的空态卡内，接入后收进栏头。

FORM: 测量与校准印刷传统（用户指定"高科技"），按 Operate 规则只取类型、色彩、密度与签名动作：中央对账脊与行收拢动效；不使用仪器外壳、旋钮、LCD、仿真刻度盘。seed:c71e0bd36d895e8d（用户指定方向，覆盖 roll 的默认分配；此引用记录已执行的 direction roll）。

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Raises (declined challengers, named)

- exposure record zone sheets → 冲突行叠加 45° 细斜纹，冲突不只靠颜色。
- doujin event catalog → 窄屏按整行重排，字段不裁切。
- monochrome product marketing → 每个结论行同屏显示依据编号，不折叠进抽屉。
- botanical folio → 所有行固定同一字号与行高，不按"重要性"缩放。
- boarding pass gate board → 新事件原位插入，已锁定行不消失、不重绘。
- Saville catalog sleeve → 状态只标一次，同一事实不重复标注两次。

## Signature interaction

一行达成一致时，两侧片段各向脊收拢 2px，刻痕由空心变实心，140ms，`cubic-bezier(.2,.8,.2,1)`。只有状态变化有动效，无环境动画；`prefers-reduced-motion` 下改为刻痕直接切换。

## Unresolved

正式产品名未定（工作名 debate）；无真实截图素材，界面示例数据须标为示例。
