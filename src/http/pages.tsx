import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import { createRoom, getRoom } from "../db/rooms.js";
import { listEvents } from "../db/events.js";
import { latestCards, latestEvidence } from "../db/cards.js";
import { latestVerdict } from "../db/verdicts.js";
import { CreatePage } from "../views/create.js";
import { RoomPage } from "../views/room.js";
import { Board } from "../views/board.js";
import { buildConsensus } from "../domain/consensus.js";
import type { Side } from "../domain/types.js";

const TERMINAL_STATES = ["agreed", "needs_human", "abandoned"];

function parseCursor(header: string | undefined, query: string | undefined): number {
  const raw = header && header.trim() !== "" ? header : query;
  if (raw == null || raw.trim() === "") return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && Number.isInteger(n) && n >= 0 ? n : 0;
}

export function pageRoutes(deps: { db: Database; config: Config }) {
  const app = new Hono();

  app.get("/", (c) => c.html(<CreatePage />));

  app.post("/rooms", async (c) => {
    const form = await c.req.parseBody();
    const { room, tokens, humanKey } = createRoom(deps.db, {
      topic: String(form.topic ?? "").trim() || "未命名议题",
      anchor: {
        repo: String(form.repo ?? ""), branch: String(form.branch ?? ""),
        commit: String(form.commit ?? ""), env: String(form.env ?? ""),
        client: form.client ? String(form.client) : undefined,
      },
      hint: form.hint ? String(form.hint) : undefined,
      maxRounds: deps.config.maxRounds,
      ttlMs: deps.config.roomTtlMs,
    });
    return c.redirect(`/room/${room.id}#p=${tokens.P}&r=${tokens.R}&h=${humanKey}`, 303);
  });

  function boardData(roomId: string) {
    const room = getRoom(deps.db, roomId)!;
    const events = listEvents(deps.db, roomId, 0);
    const cards = latestCards(deps.db, roomId);
    const status: Record<string, string> = {};
    for (const e of events) {
      if (e.type === "reconciled") {
        const payload = e.payload as { rows?: Array<{ kind: string; key: string; status: string }> };
        for (const r of payload.rows ?? []) status[`${r.kind}:${r.key}`] = r.status;
      }
    }
    // A human decision is per key: the chosen side's row settles, the other
    // side's row for that key is overruled, and untouched rows keep their last
    // reconcile status instead of being painted as agreement.
    const verdict = latestVerdict(deps.db, roomId);
    const rowStatus: Record<string, string> = {};
    if (verdict) {
      for (const choice of verdict.choices) {
        for (const side of ["P", "R"] as Side[]) {
          const row = cards[side].find((candidate) => candidate.key === choice.key);
          if (!row) continue;
          rowStatus[`${side}:${row.kind}:${choice.key}`] =
            side === choice.option.side ? "agree" : "overruled";
        }
      }
      // When the human consistently chose one side, that side's conclusion
      // follows from the decided norms; the other side's conclusion is overruled.
      const chosenSides = new Set(verdict.choices.map((choice) => choice.option.side));
      if (chosenSides.size === 1) {
        const settled = [...chosenSides][0]!;
        // Only settle conclusions when the adopted side actually stated one;
        // otherwise the only conclusion would be marked overruled by default.
        if (cards[settled].some((candidate) => candidate.kind === "C")) {
          for (const side of ["P", "R"] as Side[]) {
            const conclusion = cards[side].find((candidate) => candidate.kind === "C");
            if (!conclusion) continue;
            rowStatus[`${side}:${conclusion.kind}:${conclusion.key}`] =
              side === settled ? "agree" : "overruled";
          }
        }
      }
    }
    const presence = { P: false, R: false } as Record<Side, boolean>;
    for (const e of events) {
      if (e.type === "side_joined") presence[(e.payload as { side: Side }).side] = true;
    }
    const latestSeq = events.reduce((max, e) => Math.max(max, e.seq), 0);
    return {
      room,
      cards,
      evidence: latestEvidence(deps.db, roomId),
      status,
      rowStatus,
      presence,
      latestSeq,
      events,
      consensus: room.state === "agreed" ? buildConsensus(cards) : null,
    };
  }

  app.get("/room/:id", (c) => {
    const room = getRoom(deps.db, c.req.param("id"));
    if (!room) return c.notFound();
    const data = boardData(room.id);
    return c.html(<RoomPage {...data} verdict={null} demo={c.req.query("demo") === "1"} />);
  });

  app.get("/room/:id/board", (c) => {
    const room = getRoom(deps.db, c.req.param("id"));
    if (!room) return c.notFound();
    const data = boardData(room.id);
    return c.html(<Board {...data} />);
  });

  app.get("/room/:id/summary", (c) => {
    const roomId = c.req.param("id");
    const room = getRoom(deps.db, roomId);
    if (!room) return c.notFound();
    const consensus =
      room.state === "agreed" ? buildConsensus(latestCards(deps.db, roomId)) : null;
    return c.json({ consensus });
  });

  app.get("/room/:id/events", (c) => {
    const roomId = c.req.param("id");
    if (!getRoom(deps.db, roomId)) return c.notFound();
    const initialAfter = parseCursor(c.req.header("last-event-id"), c.req.query("after"));
    return streamSSE(c, async (stream) => {
      let after = initialAfter;
      let stopped = false;
      let wake: (() => void) | null = null;

      stream.onAbort(() => {
        stopped = true;
        wake?.();
      });

      const sleep = (ms: number) =>
        new Promise<void>((resolve) => {
          if (stopped || stream.aborted) return resolve();
          const timer = setTimeout(() => {
            wake = null;
            resolve();
          }, ms);
          wake = () => {
            clearTimeout(timer);
            wake = null;
            resolve();
          };
        });

      while (!stopped && !stream.aborted) {
        const events = listEvents(deps.db, roomId, after);
        for (const e of events) {
          after = e.seq;
          await stream.writeSSE({ id: String(e.seq), event: e.type, data: JSON.stringify(e) });
          if (stopped || stream.aborted) return;
        }
        const room = getRoom(deps.db, roomId);
        if (!room || TERMINAL_STATES.includes(room.state)) {
          await stream.writeSSE({ event: "closed", data: "{}" });
          break;
        }
        if (stopped || stream.aborted) break;
        await sleep(500);
      }
    });
  });

  return app;
}
