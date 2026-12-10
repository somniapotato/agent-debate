import type { EvidenceRecord, Room, Side, StoredRow } from "../domain/types.js";

const MARK: Record<string, string> = {
  agree: "■", conflict: "▲", unreachable: "!", single_sided: "○", pending: "○",
};

const FALLBACK_MARK = "○";

export function Board(props: {
  room: Room;
  cards: Record<Side, StoredRow[]>;
  evidence: Map<string, EvidenceRecord>;
  status: Record<string, string>;
  presence: Record<Side, boolean>;
}) {
  const sides: Side[] = ["P", "R"];
  return (
    <div class="board">
      {sides.map((side) => (
        <section class={`column ${side === "P" ? "p" : "r"}`} data-side={side}>
          <header class="colhead">
            <span class="role">{side === "P" ? "P · 我方" : "R · 对方"}</span>
            <span class={`presence ${props.presence[side] ? "on" : "off"}`}>
              {props.presence[side] ? "✓ 已接入" : "○ 等待接入"}
            </span>
          </header>
          {!props.presence[side] && (
            <div class="join-card">
              <p>把接入命令交给这一侧的 AI</p>
              <pre class="copy" data-copy={`${side.toLowerCase()}`}>等待读取本机凭据…</pre>
              <button type="button" data-copy-btn={side.toLowerCase()}>复制</button>
            </div>
          )}
          <ol class="rows">
            {props.cards[side].map((row) => {
              const st = props.status[`${row.kind}:${row.key}`] ?? "pending";
              return (
                <li class={`row ${st}`} data-key={row.key} data-status={st}>
                  <span class="mark">{MARK[st] ?? FALLBACK_MARK}</span>
                  <span class="kind">{row.kind}</span>
                  <span class="key">{row.key}</span>
                  <span class="text">{row.text}</span>
                  {row.evidence.map((code) => (
                    <button type="button" class="ev" data-ev={code} title={props.evidence.get(code)?.locator}>
                      ⌗ {code}
                    </button>
                  ))}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <div class="spine" aria-hidden="true" />
    </div>
  );
}
