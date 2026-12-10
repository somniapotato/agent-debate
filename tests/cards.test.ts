import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { latestCards, latestEvidence, opponentLatestEvidenceCodes, saveCard } from "../src/db/cards.js";
import { validateCard } from "../src/domain/validate.js";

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

function card(text: string) {
  const v = validateCard("P", {
    evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
    rows: [
      { kind: "F", key: "F1", text, evidenceRefs: ["e1"] },
      { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
    ],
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
    const second = saveCard(db, roomId, "R", card("点击无提示"), 1);
    expect(second.evidenceMap.e1).toBe("E1");
  });

  it("is idempotent for the same payload", () => {
    const first = saveCard(db, roomId, "P", card("点击无提示"), 1);
    const again = saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(again.result).toEqual(first.result);
    const n = db.prepare("select count(*) as n from cards where room_id = ?").get(roomId) as { n: number };
    expect(n.n).toBe(1);
  });

  it("lists opponent evidence codes from the latest card", () => {
    saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(opponentLatestEvidenceCodes(db, roomId, "R")).toEqual(["E1"]);
  });
});
