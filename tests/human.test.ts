import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, getRoom, joinRoom } from "../src/db/rooms.js";
import { submitCard } from "../src/domain/turn.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { expireRooms } from "../src/domain/expiry.js";
import { latestVerdict } from "../src/db/verdicts.js";
import { listEvents } from "../src/db/events.js";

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

function makeTwoKeyNormGapRoom() {
  const created = makeJoinedRoom();
  submitCard(db, created.room.id, "P", {
    evidence: [
      { ref: "d1", type: "doc", locator: "规范 A", content: "无反馈点击算 bug", level: "L1" },
      { ref: "d2", type: "doc", locator: "团队约定 A", content: "失败必须提示", level: "L2" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击算 bug", evidenceRefs: ["d1"], level: "L1" },
      { kind: "N", key: "N2", text: "失败必须提示", evidenceRefs: ["d2"], level: "L2" },
    ],
  });
  submitCard(db, created.room.id, "R", {
    evidence: [
      { ref: "d1", type: "doc", locator: "规范 B", content: "无反馈点击不算 bug", level: "L2" },
      { ref: "d2", type: "doc", locator: "团队约定 B", content: "失败可静默重试", level: "L4" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击不算 bug", evidenceRefs: ["d1"], level: "L2" },
      { kind: "N", key: "N2", text: "失败可静默重试", evidenceRefs: ["d2"], level: "L4" },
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
  humanKey: string,
  body: unknown,
) {
  return app.request(`/room/${roomId}/human`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-debate-human-key": humanKey },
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
  it("rejects human actions without the human key", async () => {
    const { room } = makeJoinedRoom();
    const app = makeApp();
    const res = await app.request(`/room/${room.id}/human`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "freeze", side: "P" }),
    });
    expect(res.status).toBe(401);
  });

  it("rejects an agent token on the human endpoint", async () => {
    const { room, tokens } = makeJoinedRoom();
    const app = makeApp();
    const res = await app.request(`/room/${room.id}/human`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-debate-token": tokens.P },
      body: JSON.stringify({ kind: "freeze", side: "P" }),
    });
    expect(res.status).toBe(401);
  });

  it("builds one verdict group per disputed norm key from that key's rows", async () => {
    const { room } = makeNormGapRoom();
    const app = makeApp();
    const res = await app.request(`/room/${room.id}/verdict`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      kind: string;
      question: string;
      groups: Array<{
        key: string;
        question: string;
        options: Array<{
          id: string;
          rowKey: string;
          label: string;
          level: string;
          needsReason: boolean;
        }>;
      }>;
    };
    expect(data.kind).toBe("norm_gap");
    expect(data.groups.map((group) => group.key)).toEqual(["N1"]);
    expect(data.groups[0]!.question).toBe("N1 应采用哪一份主张？");
    expect(data.groups[0]!.options.map((option) => option.id)).toEqual(["P:N1", "R:N1"]);
    expect(data.groups[0]!.options.map((option) => option.level)).toEqual(["L1", "L2"]);
    expect(data.groups[0]!.options[0]!.label).toContain("无反馈点击算 bug（L1 PRD · 规范 A）");
    expect(data.groups[0]!.options[1]!.label).toContain(
      "无反馈点击不算 bug（L2 技术方案 · 规范 B）",
    );
    expect(data.groups[0]!.options[0]!.needsReason).toBe(false);
    expect(data.groups[0]!.options[1]!.needsReason).toBe(true);
  });

  it("requires exactly one choice for every undecided key", async () => {
    const { room, humanKey } = makeTwoKeyNormGapRoom();
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    const app = makeApp();

    const partial = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [{ key: "N1", option: "P:N1" }],
    });
    expect(partial.status).toBe(400);
    expect(await partial.json()).toEqual({ error: "每个未定的规范行都要选一项" });
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    expect(latestVerdict(db, room.id)).toBeNull();

    const extra = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [
        { key: "N1", option: "P:N1" },
        { key: "N2", option: "P:N2" },
        { key: "N3", option: "P:N3" },
      ],
    });
    expect(extra.status).toBe(400);

    const duplicate = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [
        { key: "N1", option: "P:N1" },
        { key: "N1", option: "R:N1" },
      ],
    });
    expect(duplicate.status).toBe(400);

    const accepted = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [
        { key: "N1", option: "P:N1" },
        { key: "N2", option: "P:N2" },
      ],
    });
    expect(accepted.status).toBe(200);
    expect(getRoom(db, room.id)?.state).toBe("agreed");
  });

  it("accepts the highest-level option without a reason and persists the decision", async () => {
    const { room, humanKey } = makeNormGapRoom();
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [{ key: "N1", option: "P:N1" }],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      choices: [{ key: "N1", label: "无反馈点击算 bug（L1 PRD · 规范 A）", reason: null }],
    });
    expect(getRoom(db, room.id)?.state).toBe("agreed");

    const verdict = latestVerdict(db, room.id);
    expect(verdict?.groups.map((group) => group.key)).toEqual(["N1"]);
    expect(verdict?.choices.map((choice) => choice.option.id)).toEqual(["P:N1"]);
    expect(verdict?.decidedBy).toBe("human:P");

    const decided = await app.request(`/room/${room.id}/verdict`);
    const payload = (await decided.json()) as {
      kind: string;
      groups: Array<{ key: string }>;
      choices: Array<{ key: string; option: { id: string; label: string }; reason: string | null }>;
      decidedBy: string;
    };
    expect(payload.kind).toBe("decided");
    expect(payload.groups.map((group) => group.key)).toEqual(["N1"]);
    expect(payload.choices[0]!.option.id).toBe("P:N1");
    expect(payload.choices[0]!.reason).toBeNull();
    expect(payload.decidedBy).toBe("human:P");
  });

  it("paints only the decided rows and leaves an unrelated single-sided row alone", async () => {
    const { room, humanKey } = makeNormGapRoom();
    const app = makeApp();
    const decided = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [{ key: "N1", option: "P:N1" }],
    });
    expect(decided.status).toBe(200);

    const board = await app.request(`/room/${room.id}/board`);
    const html = await board.text();
    // The adopted row agrees; the other side's row for the same key is overruled.
    expect(html).toContain('data-key="N1" data-status="agree"');
    expect(html).toContain('data-key="N1" data-status="overruled"');
    // N2 was never part of the dispute and keeps its reconcile status.
    expect(html).toContain('data-key="N2" data-status="single_sided"');
    expect(html).not.toContain('data-key="N2" data-status="agree"');
  });

  it("requires a reason for a lower-level option", async () => {
    const { room, humanKey } = makeNormGapRoom();
    const app = makeApp();
    const rejected = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [{ key: "N1", option: "R:N1" }],
    });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: "选择非最高等级主张时必须填写理由" });
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    expect(latestVerdict(db, room.id)).toBeNull();

    const accepted = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "R",
      choices: [{ key: "N1", option: "R:N1", reason: "L2 规范更贴近当前业务约定" }],
    });
    expect(accepted.status).toBe(200);
    expect(getRoom(db, room.id)?.state).toBe("agreed");

    const verdict = latestVerdict(db, room.id);
    expect(verdict?.choices[0]!.option.id).toBe("R:N1");
    expect(verdict?.choices[0]!.reason).toBe("L2 规范更贴近当前业务约定");
    expect(verdict?.decidedBy).toBe("human:R");
  });

  it("rejects a choice whose option belongs to another key", async () => {
    const { room, humanKey } = makeTwoKeyNormGapRoom();
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [
        { key: "N1", option: "P:N2" },
        { key: "N2", option: "P:N2" },
      ],
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "选项不属于该行" });
  });

  it("rejects a non-string reason as a bad request", async () => {
    const { room, humanKey } = makeNormGapRoom();
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [{ key: "N1", option: "R:N1", reason: 42 }],
    });
    expect(res.status).toBe(400);
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
  });

  it("rejects a body without a valid side", async () => {
    const { room, humanKey } = makeJoinedRoom();
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, { kind: "freeze" });
    expect(res.status).toBe(400);
  });

  it("rejects verdicts on a fact_gap room", async () => {
    const { room, humanKey } = makeFactGapRoom();
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [{ key: "F1", option: "E1" }],
    });
    expect(res.status).toBe(400);
  });

  it("rejects verdicts on an already agreed room", async () => {
    const { room, humanKey } = makeNormGapRoom();
    db.prepare("update rooms set state = 'agreed', current_turn = null where id = ?").run(room.id);
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, {
      kind: "verdict",
      side: "P",
      choices: [{ key: "N1", option: "P:N1" }],
    });
    expect(res.status).toBe(409);
  });

  it("treats repeated end as a no-op", async () => {
    const { room, humanKey } = makeJoinedRoom();
    const app = makeApp();
    const first = await postHuman(app, room.id, humanKey, { kind: "end", side: "P" });
    expect(first.status).toBe(200);
    const second = await postHuman(app, room.id, humanKey, { kind: "end", side: "P" });
    expect(second.status).toBe(200);
    const ends = listEvents(db, room.id, 0).filter((event) => event.type === "human_end");
    expect(ends).toHaveLength(1);
  });

  it("dismisses undecidable rows and hands the turn back", async () => {
    const { room, humanKey } = makeJoinedRoom();
    const app = makeApp();
    db.prepare("update rooms set state = 'needs_human', current_turn = null where id = ?").run(room.id);
    const res = await postHuman(app, room.id, humanKey, {
      kind: "dismiss",
      keys: ["F5"],
      side: "P",
    });
    expect(res.status).toBe(200);
    expect(getRoom(db, room.id)?.state).toBe("turn_p");
    expect(getRoom(db, room.id)?.currentTurn).toBe("P");
  });

  it("rejects freeze on an abandoned room", async () => {
    const { room, humanKey } = makeJoinedRoom();
    db.prepare("update rooms set state = 'abandoned', current_turn = null where id = ?").run(room.id);
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, { kind: "freeze", side: "P" });
    expect(res.status).toBe(409);
  });

  it("rejects malformed JSON bodies", async () => {
    const { room, humanKey } = makeJoinedRoom();
    const app = makeApp();
    const res = await app.request(`/room/${room.id}/human`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-debate-human-key": humanKey },
      body: "{",
    });
    expect(res.status).toBe(400);
  });

  it("rejects substitute with an invalid side", async () => {
    const { room, humanKey } = makeJoinedRoom();
    const app = makeApp();
    const res = await postHuman(app, room.id, humanKey, { kind: "substitute", side: "X" });
    expect(res.status).toBe(400);
  });

  it("lets the human key act for either side and records the acting side", async () => {
    const { room, humanKey } = makeJoinedRoom();
    const app = makeApp();

    const pSide = await postHuman(app, room.id, humanKey, { kind: "substitute", side: "P" });
    expect(pSide.status).toBe(200);
    const rSide = await postHuman(app, room.id, humanKey, { kind: "substitute", side: "R" });
    expect(rSide.status).toBe(200);

    const events = db
      .prepare("select payload_json from events where room_id = ? and type = 'human_substituted'")
      .all(room.id) as Array<{ payload_json: string }>;
    expect(events.map((event) => JSON.parse(event.payload_json))).toEqual([
      { side: "P" },
      { side: "R" },
    ]);
  });
});
