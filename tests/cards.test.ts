import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import {
  latestCards,
  latestEvidence,
  opponentLatestEvidenceCodes,
  opponentNewEvidenceCodes,
  recordResult,
  saveCard,
} from "../src/db/cards.js";
import { validateCard } from "../src/domain/validate.js";
import type { Side } from "../src/domain/types.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
let db: Database;
let roomId: string;
let tokens: { P: string; R: string };

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  tokens = created.tokens;
  joinRoom(db, roomId, tokens.P);
  joinRoom(db, roomId, tokens.R);
});

function card(text: string, side: Side = "P") {
  const v = validateCard(side, {
    evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
    rows: [
      { kind: "F", key: "F1", text, evidenceRefs: ["e1"] },
      { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
    ],
  });
  if (!v.ok) throw new Error(v.errors.join(","));
  return v.value;
}

function evidenceCardWithoutEvidence() {
  const v = validateCard("P", {
    rows: [{ kind: "F", key: "F1", text: "无证据", status: "no-access" }],
  });
  if (!v.ok) throw new Error(v.errors.join(","));
  return v.value;
}

describe("cards", () => {
  it("assigns global evidence codes and stores the card", () => {
    const { evidenceMap, result } = saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(evidenceMap.e1).toBe("E1");
    expect(result.terminal).toBe(false);
    const cards = latestCards(db, roomId);
    expect(cards.P.map((r) => r.key)).toEqual(["F1", "C1"]);
    expect(latestEvidence(db, roomId).get("E1")?.content).toBe("点击无变化");
  });

  it("reuses the same code for identical evidence", () => {
    saveCard(db, roomId, "P", card("点击无提示"), 1);
    const second = saveCard(db, roomId, "R", card("点击无提示", "R"), 1);
    expect(second.evidenceMap.e1).toBe("E1");
  });

  it("is idempotent for the same payload", () => {
    const first = saveCard(db, roomId, "P", card("点击无提示"), 1);
    const again = saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(again.result).toEqual(first.result);
    const n = db.prepare("select count(*) as n from cards where room_id = ?").get(roomId) as { n: number };
    expect(n.n).toBe(1);
  });

  it("does not add evidence rows for a duplicate submission", () => {
    saveCard(db, roomId, "P", card("点击无提示"), 1);
    saveCard(db, roomId, "P", card("点击无提示"), 1);
    const n = db.prepare("select count(*) as n from evidence where room_id = ?").get(roomId) as {
      n: number;
    };
    expect(n.n).toBe(1);
  });

  it("overwrites a resubmitted card and resets the stored result", () => {
    saveCard(db, roomId, "P", card("第一版"), 1);
    recordResult(db, roomId, "P", 1, {
      outcomeKind: "needs_human",
      terminal: true,
      detail: { reason: "x" },
    });
    const before = db
      .prepare("select payload_hash from cards where room_id = ? and side = ? and round = ?")
      .get(roomId, "P", 1) as { payload_hash: string };

    saveCard(db, roomId, "P", card("第二版"), 1);

    const after = db
      .prepare(
        "select rows_json, payload_hash, result_json from cards where room_id = ? and side = ? and round = ?",
      )
      .get(roomId, "P", 1) as {
      rows_json: string;
      payload_hash: string;
      result_json: string;
    };
    const rows = JSON.parse(after.rows_json) as Array<{ key: string; text: string }>;
    expect(rows[0]?.text).toBe("第二版");
    expect(after.payload_hash).not.toBe(before.payload_hash);
    expect(JSON.parse(after.result_json).result.outcomeKind).toBe("pending");
    expect(JSON.parse(after.result_json).result.terminal).toBe(false);
  });

  it("drops evidence no longer referenced by the latest card", () => {
    const first = saveCard(db, roomId, "P", card("点击无提示"), 1);
    const e1 = first.evidenceMap.e1;
    expect(e1).toBeDefined();
    expect(latestEvidence(db, roomId).has(e1!)).toBe(true);

    saveCard(db, roomId, "P", evidenceCardWithoutEvidence(), 1);
    expect(latestEvidence(db, roomId).has(e1!)).toBe(false);
  });

  it("lists opponent evidence codes from the latest card", () => {
    saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(opponentLatestEvidenceCodes(db, roomId, "R")).toEqual(["E1"]);
  });

  it("lists only opponent evidence added in its latest round", () => {
    expect(opponentNewEvidenceCodes(db, roomId, "P")).toEqual([]);
    saveCard(db, roomId, "P", card("点击无提示"), 1); // E1, round 1

    const mixed = validateCard("R", {
      evidence: [
        { ref: "old", type: "repro", locator: "录屏", content: "点击无变化" },
        { ref: "new", type: "repro", locator: "日志", content: "报错 500" },
      ],
      rows: [{ kind: "F", key: "F1", text: "点击有提示", evidenceRefs: ["old", "new"] }],
    });
    if (!mixed.ok) throw new Error(mixed.errors.join(","));
    saveCard(db, roomId, "R", mixed.value, 2); // reuses E1, adds E2

    expect(opponentNewEvidenceCodes(db, roomId, "P")).toEqual(["E2"]);
  });
});
