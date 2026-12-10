import { Hono } from "hono";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import { getRoom, resolveToken } from "../db/rooms.js";
import { appendEvent, latestOutcome } from "../db/events.js";
import { latestEvidence } from "../db/cards.js";
import { exportMarkdown } from "../domain/export.js";
import { buildNormOptions } from "../domain/verdict.js";
import type { Actor } from "../db/events.js";
import type { Side } from "../domain/types.js";

const OPERABLE_STATES = new Set(["turn_p", "turn_r", "needs_human"]);

export function humanRoutes(deps: { db: Database; config: Config }) {
  const app = new Hono();

  const actorOf = (c: { req: { param: (k: string) => string; header: (k: string) => string | undefined } }): Actor | null => {
    const side = resolveToken(deps.db, c.req.param("id"), c.req.header("x-debate-token") ?? "");
    return side ? `human:${side}` : null;
  };

  app.post("/room/:id/human", async (c) => {
    const roomId = c.req.param("id");
    const room = getRoom(deps.db, roomId);
    if (!room) return c.notFound();
    const actor = actorOf(c);
    if (!actor) return c.json({ error: "缺少或无效的房间凭据" }, 401);

    let body: { kind: string; option?: string; reason?: string; side?: Side };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "请求体不是合法 JSON" }, 400);
    }
    if (body === null || typeof body !== "object") {
      return c.json({ error: "请求体不是合法 JSON" }, 400);
    }

    if (body.kind === "verdict") {
      if (room.state !== "needs_human")
        return c.json({ error: "房间当前状态不允许裁决" }, 409);
      if (!body.option) return c.json({ error: "缺少 option" }, 400);
      const outcome = latestOutcome(deps.db, roomId);
      if (!outcome || outcome.kind !== "norm_gap" || !outcome.keys)
        return c.json({ error: "当前不是规范分歧，无法用选项裁决" }, 400);
      const options = buildNormOptions(outcome.keys, latestEvidence(deps.db, roomId)).options;
      const chosen = options.find((o) => o.key === body.option);
      if (!chosen) return c.json({ error: "选项不存在" }, 400);
      if (chosen.needsReason && !body.reason?.trim())
        return c.json({ error: "选择非最高等级依据时必须填写理由" }, 400);
      const updated = deps.db
        .prepare("update rooms set state = 'agreed', current_turn = null where id = ? and state = 'needs_human'")
        .run(roomId);
      if (updated.changes !== 1) return c.json({ error: "房间当前状态不允许裁决" }, 409);
      appendEvent(deps.db, roomId, "human_verdict", body, actor);
      return c.json({ ok: true });
    }

    if (body.kind === "freeze" || body.kind === "end") {
      if (!OPERABLE_STATES.has(room.state))
        return c.json({ error: "房间已结束，不能再操作" }, 409);
      const updated = deps.db
        .prepare(
          "update rooms set state = 'needs_human', current_turn = null where id = ? and state in ('turn_p','turn_r','needs_human')",
        )
        .run(roomId);
      if (updated.changes !== 1) return c.json({ error: "房间已结束，不能再操作" }, 409);
      appendEvent(deps.db, roomId, `human_${body.kind}`, {}, actor);
      return c.json({ ok: true });
    }

    if (body.kind === "substitute") {
      if (!OPERABLE_STATES.has(room.state))
        return c.json({ error: "房间已结束，不能再操作" }, 409);
      if (body.side !== "P" && body.side !== "R")
        return c.json({ error: "side 必须是 P 或 R" }, 400);
      appendEvent(deps.db, roomId, "human_substituted", { side: body.side }, actor);
      return c.json({ ok: true });
    }

    return c.json({ error: "未知动作" }, 400);
  });

  app.get("/room/:id/verdict", (c) => {
    const roomId = c.req.param("id");
    const outcome = latestOutcome(deps.db, roomId);
    if (!outcome || outcome.kind !== "norm_gap" || !outcome.keys) return c.json({ kind: "none" });
    return c.json({
      kind: "norm_gap",
      ...buildNormOptions(outcome.keys, latestEvidence(deps.db, roomId)),
    });
  });

  app.get("/room/:id/export", (c) => {
    const md = exportMarkdown(deps.db, c.req.param("id"));
    c.header("content-type", "text/markdown; charset=utf-8");
    c.header("content-disposition", `attachment; filename="${c.req.param("id")}.md"`);
    return c.body(md);
  });

  return app;
}
