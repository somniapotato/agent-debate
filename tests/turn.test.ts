import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom, getRoom } from "../src/db/rooms.js";
import { listEvents } from "../src/db/events.js";
import { recordResult } from "../src/db/cards.js";
import { concede, submitCard, waitForTurn } from "../src/domain/turn.js";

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

const factCard = (text: string, content: string) => ({
  evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content }],
  rows: [{ kind: "F" as const, key: "F1", text, evidenceRefs: ["e1"] }],
});

const normCard = (text: string, content: string) => ({
  evidence: [{ ref: "e1", type: "doc" as const, locator: "规范", content }],
  rows: [{ kind: "N" as const, key: "N1", text, evidenceRefs: ["e1"] }],
});

const conclusionCard = (text: string, content: string) => ({
  evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content }],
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
    expect(r.text).toContain("卡片未通过对账");
    expect(r.text).toContain("本轮不换手");
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");
  });

  it("returns actionable text for a bad derivation and keeps the turn", () => {
    submitCard(db, roomId, "P", card("共同事实"), 1);
    const r = submitCard(
      db,
      roomId,
      "R",
      {
        evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
        rows: [
          { kind: "F", key: "F1", text: "共同事实", evidenceRefs: ["e1"] },
          { kind: "F", key: "F2", text: "只有 R 看到的现象", evidenceRefs: ["e1"] },
          { kind: "C", key: "C1", text: "不是 bug", derives: ["F2"] },
        ],
      },
      1,
    );
    expect(r.outcome.kind).toBe("bad_derivation");
    expect(r.text).toContain("结论行无法由已对齐的 F/N 推出：C1");
    expect(r.text).toContain("本轮不换手");
    expect(getRoom(db, roomId)?.currentTurn).toBe("R");
  });

  it("rejects concede without citations", () => {
    const r = concede(db, roomId, "P", [], card("点击无提示"), 1);
    expect(r.ok).toBe(false);
    expect(r.text).toContain("必须引用");
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");
  });

  it("rejects concede citing evidence from an earlier round", () => {
    submitCard(db, roomId, "P", factCard("点击无提示", "点击无变化"), 1); // E1, round 1
    submitCard(db, roomId, "R", factCard("点击有提示", "点击有变化"), 1); // E2, round 1
    submitCard(db, roomId, "P", factCard("点击无提示", "点击无变化"), 1); // reuses E1
    submitCard(
      db,
      roomId,
      "R",
      {
        evidence: [
          { ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" },
          { ref: "e2", type: "repro", locator: "录屏", content: "点击有变化" },
          { ref: "e3", type: "repro", locator: "录屏", content: "刷新后恢复" },
        ],
        rows: [
          { kind: "F", key: "F1", text: "点击有提示", evidenceRefs: ["e1", "e2", "e3"] },
        ],
      },
      1,
    ); // E3, round 2
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");

    const r = concede(db, roomId, "P", ["E1"], factCard("点击有提示", "点击有变化"), 1);
    expect(r.ok).toBe(false);
    expect(r.text).toContain("不是对方本轮新增的依据");
    expect(r.text).toContain("可用编号：E3");
  });

  it("accepts concede citing evidence newly introduced by the opponent", () => {
    submitCard(db, roomId, "P", conclusionCard("点击无提示", "点击无变化"), 1); // E1
    submitCard(db, roomId, "R", conclusionCard("点击有提示", "点击有变化"), 1); // E2, fact_gap

    const r = concede(
      db,
      roomId,
      "P",
      ["E2"],
      {
        evidence: [{ ref: "e2", type: "repro", locator: "录屏", content: "点击有变化" }],
        rows: [
          { kind: "F", key: "F1", text: "点击有提示", evidenceRefs: ["e2"] },
          { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
        ],
      },
      1,
    );
    expect(r.ok).toBe(true);
    expect(r.outcome.kind).toBe("aligned");
    expect(getRoom(db, roomId)?.state).toBe("agreed");
  });

  it("rejects concede whose submitted card omits the cited evidence record", () => {
    submitCard(db, roomId, "P", factCard("点击无提示", "点击无变化"), 1); // E1
    submitCard(db, roomId, "R", factCard("点击有提示", "点击有变化"), 1); // E2, fact_gap

    const r = concede(
      db,
      roomId,
      "P",
      ["E2"],
      {
        evidence: [{ ref: "e2", type: "repro", locator: "另一段录屏", content: "点击有变化" }],
        rows: [{ kind: "F", key: "F1", text: "点击有提示", evidenceRefs: ["e2"] }],
      },
      1,
    );
    expect(r.ok).toBe(false);
    expect(r.text).toContain("concede 引用的编号必须出现在你提交的卡片依据中：E2");
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");
  });

  it("passes the turn back when only the opponent's conclusion is broken", () => {
    const docs = (content: string) => [
      { ref: "d1", type: "doc" as const, locator: "规范", content, level: "L1" as const },
    ];
    submitCard(
      db,
      roomId,
      "P",
      {
        evidence: [
          { ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" },
          ...docs("规范 A"),
        ],
        rows: [
          { kind: "F", key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
          { kind: "N", key: "N1", text: "规范 A", evidenceRefs: ["d1"], level: "L1" },
          { kind: "C", key: "C1", text: "是 bug", derives: ["F1", "N1"] },
        ],
      },
      1,
    );
    submitCard(
      db,
      roomId,
      "R",
      {
        evidence: [
          { ref: "e2", type: "repro", locator: "录屏", content: "点击有变化" },
          ...docs("规范 A"),
        ],
        rows: [
          { kind: "F", key: "F1", text: "点击有提示", evidenceRefs: ["e2"] },
          { kind: "N", key: "N1", text: "规范 A", evidenceRefs: ["d1"], level: "L1" },
          { kind: "C", key: "C1", text: "是 bug", derives: ["F1", "N1"] },
        ],
      },
      1,
    );
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");

    // P 修正事实后撤回 N1，令 R 上一轮的 C1 指向了已不存在于本轮对账里的行。
    const r = submitCard(
      db,
      roomId,
      "P",
      {
        evidence: [
          { ref: "e1", type: "repro", locator: "录屏", content: "点击有变化" },
          ...docs("规范 A"),
        ],
        rows: [
          { kind: "F", key: "F1", text: "点击有提示", evidenceRefs: ["e1"] },
          { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
        ],
      },
      1,
    );
    expect(r.outcome).toEqual({
      kind: "bad_derivation",
      side: "R",
      keys: ["C1"],
      reason: "unresolved_derives",
    });
    expect(r.text).toBe("对方的结论行需要修正，已把发话权交回对方。");
    expect(getRoom(db, roomId)?.currentTurn).toBe("R");
    expect(getRoom(db, roomId)?.state).toBe("turn_r");
  });

  it("replays an identical submission after the turn moved", () => {
    const submitted = conclusionCard("点击无提示", "点击无变化");
    submitCard(db, roomId, "P", submitted, 1);
    recordResult(db, roomId, "P", 1, {
      outcomeKind: "aligned",
      terminal: true,
      detail: { kind: "aligned" },
    });
    expect(getRoom(db, roomId)?.currentTurn).toBe("R");

    const retry = submitCard(db, roomId, "P", submitted, 2);
    expect(retry.ok).toBe(true);
    expect(retry.outcome).toEqual({ kind: "aligned" });
    expect(retry.text).not.toContain("现在不是你说话");
  });

  it("rejects concede citing evidence the conceding side authored, even when the opponent reused it", () => {    // Round 1: neither side adds evidence, so E1 is still unallocated.
    const noEvidence = (text: string, key: string) => ({
      rows: [{ kind: "F" as const, key, text, status: "no-access" as const }],
    });
    submitCard(db, roomId, "P", noEvidence("点击无提示", "F1"), 1);
    submitCard(db, roomId, "R", noEvidence("点击有提示", "F2"), 1);
    expect(getRoom(db, roomId)?.round).toBe(2);

    // Round 2: P introduces E1, then R's latest card reuses that same evidence.
    submitCard(db, roomId, "P", factCard("点击无提示", "点击无变化"), 1); // E1 authored by P, round 2
    submitCard(db, roomId, "R", factCard("点击有提示", "点击无变化"), 1); // reuses E1
    expect(getRoom(db, roomId)?.currentTurn).toBe("P"); // P would otherwise be in-turn

    const r = concede(
      db,
      roomId,
      "P",
      ["E1"],
      {
        evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
        rows: [{ kind: "F", key: "F1", text: "点击有提示", evidenceRefs: ["e1"] }],
      },
      1,
    );
    expect(r.ok).toBe(false);
    expect(r.text).toContain("不是对方本轮新增的依据");
    expect(r.text).toContain("可用编号：（无）");
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");
  });

  it("moves to needs_human and clears the turn on a norm conflict", () => {
    submitCard(db, roomId, "P", normCard("应当阻止", "规范 A"), 1);
    const r = submitCard(db, roomId, "R", normCard("不应当阻止", "规范 B"), 1);
    expect(r.outcome.kind).toBe("norm_gap");
    const room = getRoom(db, roomId);
    expect(room?.state).toBe("needs_human");
    expect(room?.currentTurn).toBeNull();
  });

  it("reports terminal once the room is agreed", async () => {
    submitCard(db, roomId, "P", card("点击无提示"), 1);
    submitCard(db, roomId, "R", card("点击无提示"), 1);
    expect(getRoom(db, roomId)?.state).toBe("agreed");
    await expect(waitForTurn(db, roomId, "P", 1000)).resolves.toBe("terminal");
  });

  it("rejects a submission whose anchor differs from the room", () => {
    const r = submitCard(
      db,
      roomId,
      "P",
      { ...card("点击无提示"), anchor: { ...anchor, commit: "other" } },
      1,
    );
    expect(r.outcome.kind).toBe("different_question");
    expect(r.text).toContain("版本锚点不一致");

    const room = getRoom(db, roomId);
    expect(room?.state).toBe("needs_human");
    expect(room?.currentTurn).toBeNull();

    const events = listEvents(db, roomId, 0);
    expect(events.some((e) => e.type === "anchor_mismatch")).toBe(true);
    expect(events.some((e) => e.type === "reconciled")).toBe(false);

    const stored = db
      .prepare("select anchor_json from sides where room_id = ? and side = 'P'")
      .get(roomId) as { anchor_json: string };
    expect(JSON.parse(stored.anchor_json).commit).toBe("other");
  });

  it("compares the two sides' declared anchors when the room has none", () => {
    const created = createRoom(db, {
      topic: "t",
      anchor: { repo: "", branch: "", commit: "", env: "" },
      maxRounds: 4,
      ttlMs: 1000,
    });
    const id = created.room.id;
    joinRoom(db, id, created.tokens.P);
    joinRoom(db, id, created.tokens.R);

    expect(submitCard(db, id, "P", { ...card("点击无提示"), anchor }).outcome.kind).toBe(
      "single_sided",
    );
    const mismatch = submitCard(db, id, "R", {
      ...card("点击无提示"),
      anchor: { ...anchor, commit: "other" },
    });
    expect(mismatch.outcome.kind).toBe("different_question");
    expect(mismatch.text).toContain("对方");
    expect(getRoom(db, id)?.state).toBe("needs_human");
  });

  it("accepts matching anchors declared by both sides", () => {
    const created = createRoom(db, {
      topic: "t",
      anchor: { repo: "", branch: "", commit: "", env: "" },
      maxRounds: 4,
      ttlMs: 1000,
    });
    const id = created.room.id;
    joinRoom(db, id, created.tokens.P);
    joinRoom(db, id, created.tokens.R);

    submitCard(db, id, "P", { ...card("点击无提示"), anchor });
    const second = submitCard(db, id, "R", { ...card("点击无提示"), anchor });
    expect(second.outcome.kind).toBe("aligned");
    expect(getRoom(db, id)?.state).toBe("agreed");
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
