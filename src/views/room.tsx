import type { EvidenceRecord, Room, Side, StoredRow } from "../domain/types.js";
import type { Consensus } from "../domain/consensus.js";
import type { EventRecord } from "../db/events.js";
import { Layout } from "./layout.js";
import { Board } from "./board.js";

const TERMINAL_STATES = new Set(["agreed", "needs_human", "abandoned"]);
const OPERABLE_STATES = new Set(["turn_p", "turn_r", "needs_human"]);
const TIMELINE_WINDOW = 50;

const OUTCOME_LABELS: Record<string, string> = {
  aligned: "已对齐",
  fact_gap: "事实缺口",
  norm_gap: "规范分歧",
  unreachable: "无法继续",
  invalid: "卡片无效",
  bad_derivation: "结论推导不成立",
  single_sided: "单边行",
  no_conclusion: "缺少结论行",
  different_question: "锚点不一致",
};

function outcomeLabel(value: unknown): string {
  if (!value || typeof value !== "object") return "未知结果";
  const outcome = value as { kind?: unknown; keys?: unknown };
  const kind = typeof outcome.kind === "string" ? outcome.kind : "";
  const base = OUTCOME_LABELS[kind] ?? (kind || "未知结果");
  const keys = Array.isArray(outcome.keys)
    ? outcome.keys.filter((key): key is string => typeof key === "string")
    : [];
  return keys.length ? `${base}（${keys.join("、")}）` : base;
}

// Chinese timeline label for every event type the service emits. The payload is
// whatever the writer stored, so read fields defensively.
export function describeEvent(type: string, payload: unknown): string {
  const data = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const side = typeof data.side === "string" ? data.side : "";
  switch (type) {
    case "room_created":
      return `创建房间「${typeof data.topic === "string" ? data.topic : ""}」`;
    case "side_joined":
      return `${side} 侧已接入`;
    case "room_started":
      return `辩论开始：第 ${String(data.round ?? "")} 轮，${String(data.turn ?? "")} 侧先发言`;
    case "turn_started":
      return `轮到 ${String(data.turn ?? "")} 侧（第 ${String(data.round ?? "")} 轮）`;
    case "card_posted": {
      const rows = Array.isArray(data.rows) ? data.rows : [];
      const keys = rows
        .map((row) =>
          row && typeof row === "object" ? (row as { key?: unknown }).key : undefined,
        )
        .filter((key): key is string => typeof key === "string");
      return `${side} 侧提交第 ${String(data.round ?? "")} 轮卡片${keys.length ? `：${keys.join(" ")}` : ""}`;
    }
    case "card_rejected":
      return `${side} 侧卡片被拒`;
    case "reconciled":
      return `对账：${outcomeLabel(data.outcome)}`;
    case "agreed":
      return "双方达成一致";
    case "needs_human":
      return `转人工：${outcomeLabel(data.outcome)}`;
    case "round_limit_reached":
      return `达到轮次上限（第 ${String(data.round ?? "")} 轮）`;
    case "anchor_mismatch":
      return `锚点不一致（${side} 侧）`;
    case "human_verdict": {
      const choices = Array.isArray(data.choices) ? data.choices : [];
      if (choices.length) {
        const parts = choices.map((choice) => {
          const item = (choice && typeof choice === "object" ? choice : {}) as Record<string, unknown>;
          const key = typeof item.key === "string" ? item.key : "";
          const label = typeof item.label === "string" ? item.label : "";
          return `${key} ${label}`.trim();
        });
        return `人工裁决：${parts.join("；")}`;
      }
      const label =
        typeof data.label === "string" ? data.label : typeof data.option === "string" ? data.option : "";
      return `人工裁决：${label || "已提交"}`;
    }
    case "human_freeze":
      return "人工冻结，转人工处理";
    case "human_end":
      return "人工结束房间";
    case "human_substituted":
      return `人工代答 ${side} 侧`;
    case "expired":
      return "房间过期，转只读";
    default:
      return type;
  }
}

function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("zh-CN", { hour12: false });
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function RoomPage(props: {
  room: Room;
  cards: Record<Side, StoredRow[]>;
  evidence: Map<string, EvidenceRecord>;
  status: Record<string, string>;
  rowStatus?: Record<string, string>;
  presence: Record<Side, boolean>;
  latestSeq: number;
  events: EventRecord[];
  verdict: { kind: string; question: string; options: unknown } | null;
  consensus?: Consensus | null;
  demo?: boolean;
}) {
  const { room } = props;
  const turn = room.currentTurn
    ? `${room.currentTurn} 该说话`
    : room.state === "agreed"
      ? "已锁定"
      : room.state === "needs_human"
        ? "需要裁决"
        : room.state === "abandoned"
          ? "已过期"
          : "等待";
  const terminal = TERMINAL_STATES.has(room.state);
  const operable = OPERABLE_STATES.has(room.state);
  const recent = props.events.slice(-TIMELINE_WINDOW);
  return (
    <Layout title={`${room.topic} · debate`}>
      <main class="room" data-room={room.id} data-state={room.state}>
        <header class="roomhead">
          <span class="roomid">{room.id}</span>
          <h1>{room.topic}</h1>
          {props.demo ? <span class="demo">示例数据</span> : null}
          <span class="turn"><i class={`dot${!terminal && room.currentTurn ? " live" : ""}`} /> {turn}</span>
          <span class="round">第 {room.round}/{room.maxRounds} 轮</span>
          <span class="elapsed" data-created={String(room.createdAt)}>
            已用 {formatElapsed(Date.now() - room.createdAt)}
          </span>
          <span class="roomhead-actions">
            {terminal && (
              <button type="button" class="ghost" data-record>记录</button>
            )}
            {operable && (
              <button type="button" class="ghost" data-end>结束</button>
            )}
            <a class="ghost" href="/">新开房间</a>
          </span>
        </header>
        {!terminal && room.currentTurn ? (
          <p class="next-step">
            轮到 {room.currentTurn}。
            {props.cards.P.length === 0 && props.cards.R.length === 0
              ? "把接入命令发一次，让它提交第一张主张卡。"
              : "如果它没有继续，复制催促指令发给它。"}
            <button type="button" class="ghost" data-nudge={room.currentTurn}>复制催促指令</button>
          </p>
        ) : null}
        {props.consensus ? (
          <section class="consensus" id="consensus" aria-label="达成的一致">
            <h2>达成的一致</h2>
            <p class="conclusion">{props.consensus.conclusion}</p>
            <dl>
              {props.consensus.facts.length > 0 ? (
                <div>
                  <dt>事实</dt>
                  <dd>{props.consensus.facts.join("；")}</dd>
                </div>
              ) : null}
              {props.consensus.norms.length > 0 ? (
                <div>
                  <dt>规范</dt>
                  <dd>{props.consensus.norms.join("；")}</dd>
                </div>
              ) : null}
            </dl>
          </section>
        ) : null}
        <div id="board" data-after={String(props.latestSeq)}>
          <Board
            room={props.room}
            cards={props.cards}
            evidence={props.evidence}
            status={props.status}
            rowStatus={props.rowStatus}
            presence={props.presence}
          />
        </div>
        <p class="legend">
          <span class="lg"><i class="mark agree" aria-hidden="true">■</i>一致</span>
          <span class="lg"><i class="mark conflict" aria-hidden="true">▲</i>冲突</span>
          <span class="lg"><i class="mark pending" aria-hidden="true">○</i>待定</span>
          <span class="lg"><i class="mark unreachable" aria-hidden="true">!</i>不可达</span>
          <span class="lg"><i class="mark overruled" aria-hidden="true">—</i>未采纳</span>
          <span class="lg"><i class="hatch" aria-hidden="true" />45° 斜纹 = 冲突</span>
        </p>
        <footer class="timeline" id="timeline">
          <span class="muted">时间线</span>
          {recent.map((event) => (
            <span
              class={`event${String(event.actor).startsWith("human:") ? " human" : ""}`}
              data-seq={String(event.seq)}
            >
              <span class="tick">▏</span>
              {clockTime(event.ts)} {describeEvent(event.type, event.payload)}
            </span>
          ))}
        </footer>
        <div class="modal" id="verdict" hidden>
          <div class="modal-body" id="verdict-body" />
        </div>
      </main>
    </Layout>
  );
}
