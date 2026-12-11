import type { EvidenceRecord, Room, Side, StoredRow } from "../domain/types.js";
import type { Consensus } from "../domain/consensus.js";

const MARK: Record<string, string> = {
  agree: "■", conflict: "▲", unreachable: "!", single_sided: "○", pending: "○",
  overruled: "—",
};

const FALLBACK_MARK = "○";

const KIND_RANK: Record<string, number> = { F: 0, N: 1, C: 2 };

function rowRank(row: StoredRow): { kind: number; num: number; key: string } {
  const match = /^[FNC](\d+)$/.exec(row.key);
  return {
    kind: KIND_RANK[row.kind] ?? Number.MAX_SAFE_INTEGER,
    num: match ? Number.parseInt(match[1]!, 10) : Number.MAX_SAFE_INTEGER,
    key: row.key,
  };
}

// Both columns share one order so same-keyed rows sit opposite each other.
function unifiedOrder(cards: Record<Side, StoredRow[]>): string[] {
  const first = new Map<string, StoredRow>();
  for (const side of ["P", "R"] as Side[]) {
    for (const row of cards[side]) {
      if (!first.has(row.key)) first.set(row.key, row);
    }
  }
  return [...first.values()]
    .sort((a, b) => {
      const ra = rowRank(a);
      const rb = rowRank(b);
      return ra.kind - rb.kind || ra.num - rb.num || ra.key.localeCompare(rb.key);
    })
    .map((row) => row.key);
}

export function Board(props: {
  room: Room;
  cards: Record<Side, StoredRow[]>;
  evidence: Map<string, EvidenceRecord>;
  status: Record<string, string>;
  // Per-side overrides for a human decision: `agree` on the adopted row and
  // `overruled` on the other side's row for the same key.
  rowStatus?: Record<string, string>;
  presence: Record<Side, boolean>;
  consensus?: Consensus | null;
}) {
  const sides: Side[] = ["P", "R"];
  const order = unifiedOrder(props.cards);
  return (
    <>
      {props.consensus ? <ConsensusPanel consensus={props.consensus} /> : null}
      <div class="board">
      {sides.map((side) => {
        const rows = new Map(props.cards[side].map((row) => [row.key, row]));
        return (
          <section class={`column ${side === "P" ? "p" : "r"}`} data-side={side}>
            <header class="colhead">
              <span class="role">{side === "P" ? "P · 我方" : "R · 对方"}</span>
              <span class="colhead-actions">
                {props.presence[side] && (
                  <button
                    type="button"
                    class="join-toggle"
                    data-join-toggle={side.toLowerCase()}
                    aria-expanded="false"
                    aria-controls={`join-${side.toLowerCase()}`}
                  >
                    接入命令
                  </button>
                )}
                <span class={`presence ${props.presence[side] ? "on" : "off"}`}>
                  {props.presence[side] ? "✓ 已接入" : "○ 等待接入"}
                </span>
              </span>
            </header>
            {/* The command stays in the DOM after joining so it can be re-opened
                from the colhead; the visible preview is always redacted. */}
            <div
              class={`join-card${props.presence[side] ? " collapsed" : ""}`}
              id={`join-${side.toLowerCase()}`}
              data-join-card={side.toLowerCase()}
              hidden={props.presence[side]}
            >
              <p>把下面整段交给这一侧的 AI，它会自己循环到结束</p>
              <div class="agent-switch" role="group" aria-label="这一侧的 AI">
                <button type="button" data-agent="claude" aria-pressed="true">Claude Code</button>
                <button type="button" data-agent="codex" aria-pressed="false">Codex</button>
                <button type="button" data-agent="pi" aria-pressed="false">Pi</button>
              </div>
              <pre class="copy" data-copy={`${side.toLowerCase()}`}>等待读取本机凭据…</pre>
              <button type="button" data-copy-btn={side.toLowerCase()}>复制</button>
            </div>
            <ol class="rows">
              {order.map((key) => {
                const row = rows.get(key);
                if (!row) return <li class="row empty" aria-hidden="true" />;
                const st =
                  props.rowStatus?.[`${side}:${row.kind}:${row.key}`] ??
                  props.status[`${row.kind}:${row.key}`] ??
                  "pending";
                return (
                  <li class={`row ${st}`} data-key={row.key} data-status={st}>
                    <span class="mark">{MARK[st] ?? FALLBACK_MARK}</span>
                    <span class="kind">{row.kind}</span>
                    <span class="key">{row.key}</span>
                    <span class="text">{row.text}</span>
                    {row.evidence.map((code) => (
                      <span class="ev" title={props.evidence.get(code)?.locator}>
                        ⌗ {code}
                      </span>
                    ))}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      <div class="spine" aria-hidden="true" />
      </div>
    </>
  );
}

function ConsensusPanel(props: { consensus: Consensus }) {
  return (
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
  );
}
