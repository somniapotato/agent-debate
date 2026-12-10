import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import { createRoom, getRoom } from "../db/rooms.js";
import { listEvents } from "../db/events.js";
import { latestCards, latestEvidence } from "../db/cards.js";
import { CreatePage } from "../views/create.js";
import { RoomPage } from "../views/room.js";
import { Board } from "../views/board.js";
import type { Side } from "../domain/types.js";

export function pageRoutes(deps: { db: Database; config: Config }) {
  const app = new Hono();

  app.get("/", (c) => c.html(<CreatePage />));

  app.post("/rooms", async (c) => {
    const form = await c.req.parseBody();
    const { room, tokens } = createRoom(deps.db, {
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
    return c.redirect(`/room/${room.id}#p=${tokens.P}&r=${tokens.R}`, 303);
  });

  function boardData(roomId: string) {
    const room = getRoom(deps.db, roomId)!;
    const events = listEvents(deps.db, roomId, 0);
    const status: Record<string, string> = {};
    for (const e of events) {
      if (e.type === "reconciled") {
        const payload = e.payload as { rows?: Array<{ key: string; status: string }> };
        for (const r of payload.rows ?? []) status[r.key] = r.status;
      }
    }
    const presence = { P: false, R: false } as Record<Side, boolean>;
    for (const e of events) {
      if (e.type === "side_joined") presence[(e.payload as { side: Side }).side] = true;
    }
    return { room, cards: latestCards(deps.db, roomId), evidence: latestEvidence(deps.db, roomId), status, presence };
  }

  app.get("/room/:id", (c) => {
    const room = getRoom(deps.db, c.req.param("id"));
    if (!room) return c.notFound();
    const data = boardData(room.id);
    return c.html(<RoomPage {...data} verdict={null} />);
  });

  app.get("/room/:id/board", (c) => {
    const room = getRoom(deps.db, c.req.param("id"));
    if (!room) return c.notFound();
    const data = boardData(room.id);
    return c.html(<Board {...data} />);
  });

  app.get("/room/:id/events", (c) => {
    const roomId = c.req.param("id");
    if (!getRoom(deps.db, roomId)) return c.notFound();
    const header = c.req.header("last-event-id");
    let after = Number(header ?? c.req.query("after") ?? 0);
    return streamSSE(c, async (stream) => {
      while (true) {
        const events = listEvents(deps.db, roomId, after);
        for (const e of events) {
          after = e.seq;
          await stream.writeSSE({ id: String(e.seq), event: e.type, data: JSON.stringify(e) });
        }
        const room = getRoom(deps.db, roomId);
        if (!room || ["agreed", "needs_human", "abandoned"].includes(room.state)) {
          await stream.writeSSE({ event: "closed", data: "{}" });
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    });
  });

  return app;
}
