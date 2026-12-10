import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { submitCard } from "../src/domain/turn.js";
import { exportMarkdown } from "../src/domain/export.js";
import { appendEvent } from "../src/db/events.js";

const anchor = { repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" };
let db: Database;
let roomId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "无反馈点击是否算 bug", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  joinRoom(db, roomId, created.tokens.P);
  joinRoom(db, roomId, created.tokens.R);
});

describe("export", () => {
  it("contains topic, anchor, rows, evidence and events", () => {
    const card = {
      evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" }],
      rows: [
        { kind: "F" as const, key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1"] },
      ],
    };
    submitCard(db, roomId, "P", card);
    submitCard(db, roomId, "R", { ...card, rows: [{ ...card.rows[0]!, kind: "F", key: "F2" }] });
    const md = exportMarkdown(db, roomId);
    expect(md).toContain("无反馈点击是否算 bug");
    expect(md).toContain("feat/login");
    expect(md).toContain("E1");
    expect(md).toContain("时间线");
  });

  it("marks a side substituted by a human", () => {
    appendEvent(db, roomId, "human_substituted", { side: "P" }, "human:P");
    const md = exportMarkdown(db, roomId);
    expect(md).toContain("（由人代填，非该侧 AI 签署）");
  });
});
