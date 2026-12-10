import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom, getRoom } from "../src/db/rooms.js";
import { submitCard, waitForTurn } from "../src/domain/turn.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
let db: Database;
let roomId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  joinRoom(db, roomId, created.tokens.P);
  joinRoom(db, roomId, created.tokens.R);
});

const card = (text: string) => ({
  evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" }],
  rows: [
    { kind: "F" as const, key: "F1", text, evidenceRefs: ["e1"] },
    { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1"] },
  ],
});

describe("turn orchestration", () => {
  it("rejects submission out of turn", () => {
    const r = submitCard(db, roomId, "R", card("点击无提示"), 1);
    expect(r.ok).toBe(false);
    expect(r.text).toContain("现在不是你说话");
  });

  it("records the card and passes the turn", () => {
    const r = submitCard(db, roomId, "P", card("点击无提示"), 1);
    expect(r.ok).toBe(true);
    expect(r.outcome.kind).toBe("single_sided");
    expect(getRoom(db, roomId)?.currentTurn).toBe("R");
  });

  it("reaches aligned when both sides submit the same card", () => {
    submitCard(db, roomId, "P", card("点击无提示"), 1);
    const r = submitCard(db, roomId, "R", card("点击无提示"), 1);
    expect(r.outcome.kind).toBe("aligned");
    expect(getRoom(db, roomId)?.state).toBe("agreed");
  });

  it("keeps the turn when the card is invalid", () => {
    const r = submitCard(db, roomId, "P", { rows: [], evidence: [] });
    expect(r.ok).toBe(true);
    expect(r.outcome.kind).toBe("invalid");
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");
  });

  it("times out and returns idle", async () => {
    const res = await waitForTurn(db, roomId, "R", 150);
    expect(res).toBe("idle");
  });

  it("returns immediately when it is my turn", async () => {
    const res = await waitForTurn(db, roomId, "P", 1000);
    expect(res).toBe("turn");
  });
});
