import { Hono } from "hono";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import { getRoom, resolveHumanKey, dismissKeys } from "../db/rooms.js";
import { appendEvent, latestOutcome } from "../db/events.js";
import { latestCards, latestEvidence } from "../db/cards.js";
import { latestVerdict, saveVerdict, type VerdictChoice } from "../db/verdicts.js";
import { exportMarkdown } from "../domain/export.js";
import { buildNormGroups, type VerdictGroup } from "../domain/verdict.js";
import type { Actor } from "../db/events.js";

const OPERABLE_STATES = new Set(["turn_p", "turn_r", "needs_human"]);
const CHOICE_ERROR = "每个未定的规范行都要选一项";

interface HumanBody {
  kind?: unknown;
  choices?: unknown;
  side?: unknown;
  reason?: unknown;
  option?: unknown;
  keys?: unknown;
}

type ParsedChoices =
  | { ok: true; choices: VerdictChoice[] }
  | { ok: false; error: string };

function parseChoices(
  raw: unknown,
  requiredKeys: string[],
  groups: VerdictGroup[],
): ParsedChoices {
  if (!Array.isArray(raw)) return { ok: false, error: CHOICE_ERROR };

  const entries: Array<{ key: string; option: string; reason: string | null }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item))
      return { ok: false, error: CHOICE_ERROR };
    const { key, option, reason } = item as Record<string, unknown>;
    if (typeof key !== "string" || typeof option !== "string")
      return { ok: false, error: CHOICE_ERROR };
    if (reason !== undefined && reason !== null && typeof reason !== "string")
      return { ok: false, error: "理由必须是文本" };
    entries.push({
      key,
      option,
      reason: typeof reason === "string" ? reason.trim() || null : null,
    });
  }

  const required = new Set(requiredKeys);
  const seen = new Set<string>();
  let invalid = entries.length !== requiredKeys.length;
  for (const entry of entries) {
    if (!required.has(entry.key) || seen.has(entry.key)) invalid = true;
    seen.add(entry.key);
  }
  if (invalid || requiredKeys.some((key) => !seen.has(key)))
    return { ok: false, error: CHOICE_ERROR };

  const choices: VerdictChoice[] = [];
  for (const entry of entries) {
    const group = groups.find((candidate) => candidate.key === entry.key);
    const option = group?.options.find((candidate) => candidate.id === entry.option);
    if (!option) return { ok: false, error: "选项不属于该行" };
    if (option.needsReason && !entry.reason)
      return { ok: false, error: "选择非最高等级主张时必须填写理由" };
    choices.push({ key: entry.key, option, reason: entry.reason });
  }

  return { ok: true, choices };
}

export function humanRoutes(deps: { db: Database; config: Config }) {
  const app = new Hono();

  app.post("/room/:id/human", async (c) => {
    const roomId = c.req.param("id");
    const room = getRoom(deps.db, roomId);
    if (!room) return c.notFound();

    // Human actions use their own credential. An agent token must never be able
    // to sign a verdict, freeze, or substitution.
    if (!resolveHumanKey(deps.db, roomId, c.req.header("x-debate-human-key") ?? ""))
      return c.json({ error: "缺少或无效的人工凭据" }, 401);

    let body: HumanBody;
    try {
      body = (await c.req.json()) as HumanBody;
    } catch {
      return c.json({ error: "请求体不是合法 JSON" }, 400);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body))
      return c.json({ error: "请求体不是合法 JSON" }, 400);

    // One human key acts for a side; the side is a claim, not an identity.
    if (body.side !== "P" && body.side !== "R")
      return c.json({ error: "side 必须是 P 或 R" }, 400);
    const actor: Actor = `human:${body.side}`;

    if (body.kind === "verdict") {
      if (room.state !== "needs_human")
        return c.json({ error: "房间当前状态不允许裁决" }, 409);
      const outcome = latestOutcome(deps.db, roomId);
      if (!outcome || outcome.kind !== "norm_gap" || !outcome.keys || outcome.keys.length === 0)
        return c.json({ error: "当前不是规范分歧，无法用选项裁决" }, 400);

      const keys = [...new Set(outcome.keys)];
      const { groups } = buildNormGroups(
        keys,
        latestCards(deps.db, roomId),
        latestEvidence(deps.db, roomId),
      );
      const parsed = parseChoices(body.choices, keys, groups);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);

      const updated = deps.db
        .prepare("update rooms set state = 'agreed', current_turn = null where id = ? and state = 'needs_human'")
        .run(roomId);
      if (updated.changes !== 1) return c.json({ error: "房间当前状态不允许裁决" }, 409);

      saveVerdict(deps.db, roomId, {
        kind: "norm_gap",
        groups,
        choices: parsed.choices,
        actor,
      });
      appendEvent(
        deps.db,
        roomId,
        "human_verdict",
        {
          choices: parsed.choices.map((choice) => ({
            key: choice.key,
            option: choice.option.id,
            label: choice.option.label,
            reason: choice.reason,
          })),
        },
        actor,
      );
      return c.json({
        ok: true,
        choices: parsed.choices.map((choice) => ({
          key: choice.key,
          label: choice.option.label,
          reason: choice.reason,
        })),
      });
    }

    if (body.kind === "freeze" || body.kind === "end") {
      if (!OPERABLE_STATES.has(room.state))
        return c.json({ error: "房间已结束，不能再操作" }, 409);
      // Repeated clicks on 结束 while already waiting for a human are a no-op.
      if (room.state === "needs_human") return c.json({ ok: true, already: true });
      const updated = deps.db
        .prepare(
          "update rooms set state = 'needs_human', current_turn = null where id = ? and state in ('turn_p','turn_r','needs_human')",
        )
        .run(roomId);
      if (updated.changes !== 1) return c.json({ error: "房间已结束，不能再操作" }, 409);
      appendEvent(deps.db, roomId, `human_${body.kind}`, {}, actor);
      return c.json({ ok: true });
    }

    if (body.kind === "dismiss") {
      if (room.state !== "needs_human")
        return c.json({ error: "只有等待裁决的房间可以忽略未决行" }, 409);
      const keys = Array.isArray(body.keys)
        ? body.keys.filter((key): key is string => typeof key === "string")
        : [];
      if (keys.length === 0) return c.json({ error: "缺少要忽略的行" }, 400);
      dismissKeys(deps.db, roomId, keys);
      const side = body.side === "R" ? "R" : "P";
      const updated = deps.db
        .prepare("update rooms set state = ?, current_turn = ? where id = ? and state = 'needs_human'")
        .run(side === "P" ? "turn_p" : "turn_r", side, roomId);
      if (updated.changes !== 1) return c.json({ error: "房间已结束，不能再操作" }, 409);
      appendEvent(deps.db, roomId, "human_dismiss", { keys, side }, actor);
      return c.json({ ok: true, side });
    }

    if (body.kind === "substitute") {
      if (!OPERABLE_STATES.has(room.state))
        return c.json({ error: "房间已结束，不能再操作" }, 409);
      appendEvent(deps.db, roomId, "human_substituted", { side: body.side }, actor);
      return c.json({ ok: true });
    }

    return c.json({ error: "未知动作" }, 400);
  });

  app.get("/room/:id/verdict", (c) => {
    const roomId = c.req.param("id");
    const decided = latestVerdict(deps.db, roomId);
    if (decided) {
      return c.json({
        kind: "decided",
        groups: decided.groups,
        choices: decided.choices,
        decidedBy: decided.decidedBy,
      });
    }
    const outcome = latestOutcome(deps.db, roomId);
    if (!outcome || !outcome.keys) return c.json({ kind: "none" });
    if (outcome.kind === "unreachable") {
      const cards = latestCards(deps.db, roomId);
      const rows = outcome.keys.map((key) => {
        const p = cards.P.find((row) => row.key === key);
        const r = cards.R.find((row) => row.key === key);
        return {
          key,
          text: (p ?? r)?.text ?? "",
          sides: [p ? "P" : null, r ? "R" : null].filter(Boolean),
        };
      });
      return c.json({ kind: "unreachable", keys: outcome.keys, rows });
    }
    if (outcome.kind !== "norm_gap") return c.json({ kind: "none", outcome });
    const { question, groups } = buildNormGroups(
      outcome.keys,
      latestCards(deps.db, roomId),
      latestEvidence(deps.db, roomId),
    );
    return c.json({ kind: "norm_gap", question, groups });
  });

  app.get("/room/:id/export", (c) => {
    const md = exportMarkdown(deps.db, c.req.param("id"));
    c.header("content-type", "text/markdown; charset=utf-8");
    c.header("content-disposition", `attachment; filename="${c.req.param("id")}.md"`);
    return c.body(md);
  });

  return app;
}
