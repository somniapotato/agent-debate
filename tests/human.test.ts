import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, getRoom, joinRoom } from "../src/db/rooms.js";
import { submitCard } from "../src/domain/turn.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { expireRooms } from "../src/domain/expiry.js";
import { latestVerdict } from "../src/db/verdicts.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
const config = { ...loadConfig({}), dbPath: ":memory:" };
let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

function makeApp() {
  return createApp({ db, config });
}

function makeJoinedRoom(maxRounds = 4) {
  const created = createRoom(db, { topic: "t", anchor, maxRounds, ttlMs: 60_000 });
  joinRoom(db, created.room.id, created.tokens.P);
  joinRoom(db, created.room.id, created.tokens.R);
  return created;
}

function makeNormGapRoom() {
  const created = makeJoinedRoom();
  submitCard(db, created.room.id, "P", {
    evidence: [
      { ref: "d1", type: "doc", locator: "规范 A", content: "无反馈点击算 bug", level: "L1" },
      { ref: "d2", type: "doc", locator: "团队约定", content: "无反馈也算完成", level: "L4" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击算 bug", evidenceRefs: ["d1"], level: "L1" },
      { kind: "N", key: "N2", text: "无反馈也算完成", evidenceRefs: ["d2"], level: "L4" },
    ],
  });
  submitCard(db, created.room.id, "R", {
    evidence: [
      { ref: "d1", type: "doc", locator: "规范 B", content: "无反馈点击不算 bug", level: "L2" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击不算 bug", evidenceRefs: ["d1"], level: "L2" },
    ],
  });
  return created;
}

function makeFactGapRoom() {
  // maxRounds = 1：R 提交后本轮即到上限，fact_gap 房间转入 needs_human。
  const created = makeJoinedRoom(1);
  submitCard(db, created.room.id, "P", {
    evidence: [{ ref: "r1", type: "repro", locator: "录屏 P", content: "点击后页面崩溃" }],
    rows: [{ kind: "F", key: "F1", text: "点击后页面崩溃", evidenceRefs: ["r1"] }],
  });
  submitCard(db, created.room.id, "R", {
    evidence: [{ ref: "r1", type: "repro", locator: "录屏 R", content: "点击后页面无变化" }],
    rows: [{ kind: "F", key: "F1", text: "点击后页面无变化", evidenceRefs: ["r1"] }],
  });
  return created;
}

async function postHuman(
  app: ReturnType<typeof makeApp>,
  roomId: string,
  token: string,
  body: unknown,
) {
  return app.request(`/room/${roomId}/human`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-debate-token": token },
    body: JSON.stringify(body),
  });
}

describe("expiry", () => {
  it("abandons rooms past their expiry", () => {
    const { room } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1 });
    expect(expireRooms(db, Date.now() + 10)).toBe(1);
    expect(getRoom(db, room.id)?.state).toBe("abandoned");
  });
});

describe("human routes", () => {
  it("rejects human actions without a room token", async () => {
    const { room } = makeJoinedRoom();
    const app = makeApp();
    const res = await app.request(`/room/${room.id}/human`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "freeze" }),
    });
    expect(res.status).toBe(401);
  });

  it("builds verdict options from the conflicting N rows, not all docs", async () => {
    const { room } = makeNormGapRoom();
    const app = makeApp();
    const res = await app.request(`/room/${room.id}/verdict`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      kind: string;
      question: string;
      options: Array<{
        id: string;
        rowKey: string;
        label: string;
        level: string;
        needsReason: boolean;
      }>;
    };
    expect(data.kind).toBe("norm_gap");
    expect(data.question).toBe("N1 应采用哪一份主张？");
    expect(data.options.map((option) => option.id)).toEqual(["P:N1", "R:N1"]);
    expect(data.options.map((option) => option.level)).toEqual(["L1", "L2"]);
    expect(data.options[0]!.label).toContain("无反馈点击算 bug（L1 PRD · 规范 A）");
    expect(data.options[1]!.label).toContain("无反馈点击不算 bug（L2 技术方案 · 规范 B）");
    expect(data.options[0]!.needsReason).toBe(false);
    expect(data.options[1]!.needsReason).toBe(true);
  });

  it("accepts the highest-level option without a reason and persists the decision", async () => {
    const { room, tokens } = makeNormGapRoom();
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    const app = makeApp();
    const res = await postHuman(app, room.id, tokens.P, { kind: "verdict", option: "P:N1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      choice: "无反馈点击算 bug（L1 PRD · 规范 A）",
    });
    expect(getRoom(db, room.id)?.state).toBe("agreed");

    const verdict = latestVerdict(db, room.id);
    expect(verdict?.question).toBe("N1 应采用哪一份主张？");
    expect(verdict?.options.map((option) => option.id)).toEqual(["P:N1", "R:N1"]);
    expect(verdict?.choice?.id).toBe("P:N1");
    expect(verdict?.decidedBy).toBe("human:P");

    const decided = await app.request(`/room/${room.id}/verdict`);
    expect(await decided.json()).toEqual({
      kind: "decided",
      question: "N1 应采用哪一份主张？",
      choice: "无反馈点击算 bug（L1 PRD · 规范 A）",
      reason: null,
    });
  });

  it("paints every row as agreed after a human decision", async () => {
    const { room, tokens } = makeNormGapRoom();
    const app = makeApp();
    expect((await postHuman(app, room.id, tokens.P, { kind: "verdict", option: "P:N1" })).status).toBe(
      200,
    );

    const board = await app.request(`/room/${room.id}/board`);
    const html = await board.text();
    expect(html).toContain('data-status="agree"');
    expect(html).not.toContain('data-status="conflict"');
  });

  it("requires a reason for a lower-level option", async () => {
    const { room, tokens } = makeNormGapRoom();
    const app = makeApp();
    const rejected = await postHuman(app, room.id, tokens.P, {
      kind: "verdict",
      option: "R:N1",
    });
    expect(rejected.status).toBe(400);
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    expect(latestVerdict(db, room.id)).toBeNull();

    const accepted = await postHuman(app, room.id, tokens.R, {
      kind: "verdict",
      option: "R:N1",
      reason: "L2 规范更贴近当前业务约定",
    });
    expect(accepted.status).toBe(200);
    expect(getRoom(db, room.id)?.state).toBe("agreed");

    const verdict = latestVerdict(db, room.id);
    expect(verdict?.choice?.id).toBe("R:N1");
    expect(verdict?.reason).toBe("L2 规范更贴近当前业务约定");
  });

  it("rejects verdicts on a fact_gap room", async () => {
    const { room, tokens } = makeFactGapRoom();
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    const app = makeApp();
    const res = await postHuman(app, room.id, tokens.P, { kind: "verdict", option: "E1" });
    expect(res.status).toBe(400);
  });

  it("rejects verdicts on an already agreed room", async () => {
    const { room, tokens } = makeNormGapRoom();
    db.prepare("update rooms set state = 'agreed', current_turn = null where id = ?").run(room.id);
    const app = makeApp();
    const res = await postHuman(app, room.id, tokens.P, { kind: "verdict", option: "E1" });
    expect(res.status).toBe(409);
  });

  it("rejects freeze on an abandoned room", async () => {
    const { room, tokens } = makeJoinedRoom();
    db.prepare("update rooms set state = 'abandoned', current_turn = null where id = ?").run(room.id);
    const app = makeApp();
    const res = await postHuman(app, room.id, tokens.P, { kind: "freeze" });
    expect(res.status).toBe(409);
  });

  it("rejects malformed JSON bodies", async () => {
    const { room, tokens } = makeJoinedRoom();
    const app = makeApp();
    const res = await app.request(`/room/${room.id}/human`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-debate-token": tokens.P },
      body: "{",
    });
    expect(res.status).toBe(400);
  });

  it("rejects substitute with an invalid side", async () => {
    const { room, tokens } = makeJoinedRoom();
    const app = makeApp();
    const res = await postHuman(app, room.id, tokens.P, { kind: "substitute", side: "X" });
    expect(res.status).toBe(400);
  });

  it("only lets a token substitute its own side", async () => {
    const { room, tokens } = makeJoinedRoom();
    const app = makeApp();

    const other = await postHuman(app, room.id, tokens.P, { kind: "substitute", side: "R" });
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({ error: "只能代答自己这一侧" });

    const own = await postHuman(app, room.id, tokens.P, { kind: "substitute", side: "P" });
    expect(own.status).toBe(200);

    const events = db
      .prepare("select payload_json from events where room_id = ? and type = 'human_substituted'")
      .all(room.id) as Array<{ payload_json: string }>;
    expect(events.map((event) => JSON.parse(event.payload_json))).toEqual([{ side: "P" }]);
  });
});
