import type { Database } from "better-sqlite3";
import type { Anchor, EvidenceInput, RowInput, Side } from "./types.js";
import { getRoom, advanceTurn, getSideAnchor, dismissedKeys } from "../db/rooms.js";
import { findReplay, latestCards, latestEvidence, opponentNewEvidenceCodes, recordResult, saveCard } from "../db/cards.js";
import { appendEvent } from "../db/events.js";
import { reconcile, type Outcome } from "./reconcile.js";
import { validateCard } from "./validate.js";

export interface SubmitOutcome {
  ok: boolean;
  outcome: Outcome | { kind: "wrong_turn" };
  text: string;
  evidenceMap: Record<string, string>;
}

export interface SubmitInput {
  rows?: RowInput[];
  evidence?: EvidenceInput[];
  anchor?: Anchor;
}

const TERMINAL = new Set(["agreed", "needs_human", "abandoned"]);

function anchorsDiffer(expected: Anchor, got: Anchor): boolean {
  if (
    expected.repo !== got.repo ||
    expected.branch !== got.branch ||
    expected.commit !== got.commit ||
    expected.env !== got.env
  ) {
    return true;
  }
  return (
    expected.client !== undefined &&
    got.client !== undefined &&
    expected.client !== got.client
  );
}

function isEmptyAnchor(anchor: Anchor | null | undefined): boolean {
  if (!anchor) return true;
  return !anchor.repo && !anchor.branch && !anchor.commit && !anchor.env;
}

function formatAnchor(anchor: Anchor): string {
  const base = `${anchor.repo}@${anchor.branch}@${anchor.commit}/${anchor.env}`;
  return anchor.client !== undefined ? `${base} client=${anchor.client}` : base;
}

function invalidText(errors: string[]): string {
  return `卡片未通过对账：\n${errors.join("\n")}\n请修正后用 debate_post 重提，本轮不换手。`;
}

export function submitCard(
  db: Database,
  roomId: string,
  side: Side,
  input: SubmitInput,
  now = Date.now(),
): SubmitOutcome {
  const room = getRoom(db, roomId);
  if (!room) return { ok: false, outcome: { kind: "wrong_turn" }, text: "房间不存在", evidenceMap: {} };

  const preview = validateCard(side, input);

  // 幂等重放必须在发话权检查之前：MCP 响应丢失后的重试常常发生在轮次已经换手之后。
  if (preview.ok) {
    const replay = findReplay(db, roomId, side, room.round, preview.value);
    if (replay?.result.detail) {
      return {
        ok: true,
        outcome: replay.result.detail as Outcome,
        text: "",
        evidenceMap: replay.evidenceMap,
      };
    }
  }

  if (room.currentTurn !== side || TERMINAL.has(room.state))
    return { ok: false, outcome: { kind: "wrong_turn" }, text: "现在不是你说话，请调用 debate_wait", evidenceMap: {} };

  if (input.anchor) {
    const other: Side = side === "P" ? "R" : "P";
    const otherAnchor = getSideAnchor(db, roomId, other);
    // The human no longer types the anchor: agents declare their own. Compare
    // against the opponent's declaration, falling back to a programmatic room anchor.
    const reference = !isEmptyAnchor(otherAnchor)
      ? otherAnchor
      : !isEmptyAnchor(room.anchor)
        ? room.anchor
        : null;

    db.prepare("update sides set anchor_json = ? where room_id = ? and side = ?").run(
      JSON.stringify(input.anchor),
      roomId,
      side,
    );

    if (reference && anchorsDiffer(reference, input.anchor)) {
      appendEvent(db, roomId, "anchor_mismatch", { side, expected: reference, got: input.anchor }, side, now);
      db.prepare(
        "update rooms set state = 'needs_human', current_turn = null where id = ? and state in ('turn_p', 'turn_r')",
      ).run(roomId);
      return {
        ok: true,
        outcome: { kind: "different_question" },
        text: `版本锚点不一致：你声明的是 ${formatAnchor(input.anchor)}，对方是 ${formatAnchor(reference)}。这不是同一道题，已转人工对齐锚点。`,
        evidenceMap: {},
      };
    }
  }

  const validated = preview;
  if (!validated.ok) {
    appendEvent(db, roomId, "card_rejected", { side, errors: validated.errors }, side, now);
    return {
      ok: true,
      outcome: { kind: "invalid", side, errors: validated.errors },
      text: invalidText(validated.errors),
      evidenceMap: {},
    };
  }

  const { evidenceMap } = saveCard(db, roomId, side, validated.value, room.round, now);
  appendEvent(db, roomId, "card_posted", { side, round: room.round, rows: validated.value.rows }, side, now);

  const cards = latestCards(db, roomId);
  const result = reconcile({
    anchorMismatch: false,
    cards,
    evidence: latestEvidence(db, roomId),
    ignoredKeys: dismissedKeys(db, roomId),
  });

  appendEvent(db, roomId, "reconciled", { side, outcome: result.outcome, rows: result.rows }, "system", now);
  recordResult(db, roomId, side, room.round, {
    outcomeKind: result.outcome.kind,
    terminal: ["aligned", "needs_human", "unreachable", "norm_gap", "different_question"].includes(result.outcome.kind),
    detail: result.outcome,
  });

  const terminal = ["aligned", "unreachable", "norm_gap", "different_question"].includes(result.outcome.kind);
  if (terminal) {
    const state = result.outcome.kind === "aligned" ? "agreed" : "needs_human";
    db.prepare("update rooms set state = ?, current_turn = null where id = ? and state in ('turn_p','turn_r')").run(state, roomId);
    appendEvent(db, roomId, state === "agreed" ? "agreed" : "needs_human", { outcome: result.outcome }, "system", now);
    return { ok: true, outcome: result.outcome, text: "", evidenceMap };
  }

  if (result.outcome.kind === "invalid") {
    return { ok: true, outcome: result.outcome, text: invalidText(result.outcome.errors), evidenceMap };
  }

  if (result.outcome.kind === "bad_derivation") {
    // 交出去的那一方修不了对方的 C 行，继续卡在这里只会让双方都动不了。
    if (result.outcome.side !== side) {
      advanceTurn(db, roomId, side, now);
      return {
        ok: true,
        outcome: result.outcome,
        text: "对方的结论行需要修正，已把发话权交回对方。",
        evidenceMap,
      };
    }
    return {
      ok: true,
      outcome: result.outcome,
      text: `结论行无法由已对齐的 F/N 推出：${result.outcome.keys.join("、")}。\n请重写结论或补齐缺失的行，本轮不换手。`,
      evidenceMap,
    };
  }

  advanceTurn(db, roomId, side, now);
  return { ok: true, outcome: result.outcome, text: "", evidenceMap };
}

export async function waitForTurn(
  db: Database,
  roomId: string,
  side: Side,
  timeoutMs: number,
  pollMs = 100,
): Promise<"turn" | "terminal" | "idle"> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const room = getRoom(db, roomId);
    if (!room) return "terminal";
    if (TERMINAL.has(room.state)) return "terminal";
    if (room.currentTurn === side) return "turn";
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return "idle";
}

export function concede(
  db: Database,
  roomId: string,
  side: Side,
  citedIds: string[],
  input: SubmitInput,
  now = Date.now(),
): SubmitOutcome {
  const allowed = new Set(opponentNewEvidenceCodes(db, roomId, side));
  if (citedIds.length === 0) {
    return {
      ok: false,
      outcome: { kind: "wrong_turn" },
      text: "拒绝：concede 必须引用对方本轮新增的依据编号。若只是补充信息，请用 debate_post。",
      evidenceMap: {},
    };
  }
  const invalid = citedIds.filter((id) => !allowed.has(id));
  if (invalid.length) {
    return {
      ok: false,
      outcome: { kind: "wrong_turn" },
      text: `拒绝：concede 引用的 ${invalid.join("、")} 不是对方本轮新增的依据。可用编号：${[...allowed].join(" ") || "（无）"}`,
      evidenceMap: {},
    };
  }

  // 只报编号不够：卡片里必须带上同样的事实记录，否则对方无法核对你在接受什么。
  const recorded = latestEvidence(db, roomId);
  const submitted = input.evidence ?? [];
  const missing = citedIds.filter((id) => {
    const record = recorded.get(id);
    if (!record) return true;
    return !submitted.some(
      (e) =>
        e.type === record.type &&
        e.locator === record.locator &&
        e.content === record.content &&
        (e.level ?? undefined) === (record.level ?? undefined),
    );
  });
  if (missing.length) {
    return {
      ok: false,
      outcome: { kind: "wrong_turn" },
      text: `concede 引用的编号必须出现在你提交的卡片依据中：${missing.join("、")}`,
      evidenceMap: {},
    };
  }

  return submitCard(db, roomId, side, input, now);
}
