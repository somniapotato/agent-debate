import type { EvidenceRecord, Room, Side, StoredRow } from "../domain/types.js";
import { Layout } from "./layout.js";
import { Board } from "./board.js";

export function RoomPage(props: {
  room: Room;
  cards: Record<Side, StoredRow[]>;
  evidence: Map<string, EvidenceRecord>;
  status: Record<string, string>;
  presence: Record<Side, boolean>;
  latestSeq: number;
  verdict: { kind: string; question: string; options: unknown } | null;
}) {
  const { room } = props;
  const turn = room.currentTurn ? `${room.currentTurn} 该说话` : "等待";
  return (
    <Layout title={`${room.topic} · debate`}>
      <main class="room" data-room={room.id} data-state={room.state}>
        <header class="roomhead">
          <span class="roomid">{room.id}</span>
          <h1>{room.topic}</h1>
          <span class="turn"><i class="dot live" /> {turn}</span>
          <span class="round">第 {room.round}/{room.maxRounds} 轮</span>
        </header>
        <div id="board" data-after={String(props.latestSeq)}>
          <Board
            room={props.room}
            cards={props.cards}
            evidence={props.evidence}
            status={props.status}
            presence={props.presence}
          />
        </div>
        <footer class="timeline" id="timeline">
          <span class="tick">▏</span><span class="muted">时间线</span>
        </footer>
        <div class="modal" id="verdict" hidden>
          <div class="modal-body" id="verdict-body" />
        </div>
      </main>
    </Layout>
  );
}
