import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { renderBrief, renderOutcome, renderStatusText } from "../src/mcp/text.js";
import { buildMcpServer } from "../src/mcp/server.js";
import { submitCard } from "../src/domain/turn.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
const config = {
  port: 0,
  dbPath: ":memory:",
  baseUrl: "http://localhost",
  maxRounds: 4,
  waitTimeoutMs: 10,
  roomTtlMs: 1000,
};
let db: Database;
let roomId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "无反馈点击是否算 bug", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  joinRoom(db, roomId, created.tokens.P);
  joinRoom(db, roomId, created.tokens.R);
});

describe("mcp text", () => {
  it("renders a brief with the topic and anchor", () => {
    const text = renderBrief(db, roomId, "P");
    expect(text).toContain("无反馈点击是否算 bug");
    expect(text).toContain("commit c");
    expect(text).toContain("L1");
  });

  it("tells a lone side to wait in the lobby, not that a human is deciding", () => {
    const created = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    const text = renderBrief(db, created.room.id, "P");
    expect(text).toContain("还在等双方接入");
    expect(text).toContain("debate_wait");
    expect(text).not.toContain("人工阶段");
  });

  it("renders an aligned outcome", () => {
    const card = {
      evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" }],
      rows: [
        { kind: "F" as const, key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1"] },
      ],
    };
    submitCard(db, roomId, "P", card);
    const r = submitCard(db, roomId, "R", card);
    const text = renderOutcome(db, roomId, "R", r.outcome, r.evidenceMap);
    expect(text).toContain("已达成一致");
  });

  it("renders evidence content, locator, level, derives and the latest reconcile", () => {
    submitCard(db, roomId, "P", {
      evidence: [
        { ref: "e1", type: "repro", locator: "录屏 00:12", content: "点击提交后页面无任何变化" },
        { ref: "d1", type: "doc", locator: "PRD §3.2", content: "表单提交须在 1s 内给出可见反馈", level: "L1" },
      ],
      rows: [
        { kind: "F", key: "F1", text: "点击提交后无任何提示", evidenceRefs: ["e1"] },
        { kind: "N", key: "N1", text: "表单提交须在 1s 内给出可见反馈", evidenceRefs: ["d1"], level: "L1" },
        { kind: "C", key: "C1", text: "是 bug", derives: ["F1", "N1"] },
      ],
    });
    submitCard(db, roomId, "R", {
      evidence: [
        { ref: "e2", type: "repro", locator: "录屏 00:13", content: "点击提交后 1s 内出现 loading" },
        { ref: "d1", type: "doc", locator: "PRD §3.2", content: "表单提交须在 1s 内给出可见反馈", level: "L1" },
      ],
      rows: [
        { kind: "F", key: "F1", text: "点击提交后有 loading", evidenceRefs: ["e2"] },
        { kind: "N", key: "N1", text: "表单提交须在 1s 内给出可见反馈", evidenceRefs: ["d1"], level: "L1" },
      ],
    });

    const text = renderStatusText(db, roomId, "P");
    expect(text).toContain("E1 · repro · 录屏 00:12 — 点击提交后页面无任何变化");
    expect(text).toContain("E2 · doc · PRD §3.2 · L1 — 表单提交须在 1s 内给出可见反馈");
    expect(text).toContain("E3 · repro · 录屏 00:13 — 点击提交后 1s 内出现 loading（对方本轮新增）");
    expect(text).toContain("C1 是 bug ← F1 N1");
    expect(text).toContain("对账：fact_gap");
    expect(text).toContain("F1 [conflict]");
    expect(text).toContain("N1 [agree]");
    expect(text).toContain("C1 [single]");
  });

  it("renders the row level for a norm row", () => {
    const r = submitCard(db, roomId, "P", {
      evidence: [{ ref: "e1", type: "doc", locator: "团队约定", content: "统一使用 pnpm" }],
      rows: [
        { kind: "N" as const, key: "N1", text: "使用 pnpm", evidenceRefs: ["e1"], level: "L3" as const },
      ],
    });
    expect(r.ok).toBe(true);
    const text = renderStatusText(db, roomId, "P");
    expect(text).toContain("E1 · doc · 团队约定 · L3 — 统一使用 pnpm");
    expect(text).not.toContain("E1(doc)");
  });

  it("includes the creator hint for the P side only", () => {
    const created = createRoom(db, {
      topic: "t",
      anchor,
      hint: "怀疑是缓存未刷新",
      maxRounds: 4,
      ttlMs: 1000,
    });
    expect(renderBrief(db, created.room.id, "P")).toContain(
      "发起方方向提示（不参与对账）：怀疑是缓存未刷新",
    );
    expect(renderBrief(db, created.room.id, "R")).not.toContain("怀疑是缓存未刷新");
  });

  it("reports contradictory conclusions with both C texts and the reason", () => {
    submitCard(db, roomId, "P", {
      evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无提示" }],
      rows: [
        { kind: "F", key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
      ],
    });
    const r = submitCard(db, roomId, "R", {
      evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无提示" }],
      rows: [
        { kind: "F", key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "C", key: "C1", text: "不是 bug", derives: ["F1"] },
      ],
    });

    expect(r.outcome).toMatchObject({
      kind: "bad_derivation",
      reason: "contradictory_conclusions",
    });

    const status = renderStatusText(db, roomId, "P");
    expect(status).toContain("C1 是 bug ← F1");
    expect(status).toContain("C1 不是 bug ← F1");

    const text = renderOutcome(db, roomId, "P", r.outcome, r.evidenceMap);
    expect(text).toContain("你方结论：C1 是 bug");
    expect(text).toContain("对方结论：C1 不是 bug");
  });

  it("ignores a partial version anchor instead of rejecting the card", async () => {
    const server = buildMcpServer({ db, config, roomId, side: "P" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({
        name: "debate_post",
        arguments: {
          rows: [{ kind: "F", key: "F1", text: "点击无提示", evidenceRefs: ["e1"] }],
          evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
          anchor: { repo: "r" },
        },
      });
      expect(result.isError).toBe(false);
      const content = result.content as Array<{ type: string; text?: string }>;
      expect(content[0]?.text).toContain("以下行只有一方提交");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("accepts a submission without a version anchor", async () => {
    const server = buildMcpServer({ db, config, roomId, side: "P" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({
        name: "debate_post",
        arguments: {
          rows: [{ kind: "F", key: "F1", text: "点击无提示", evidenceRefs: ["e1"] }],
          evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
        },
      });
      expect(result.isError).toBe(false);
      const content = result.content as Array<{ type: string; text?: string }>;
      expect(content[0]?.text).toContain("以下行只有一方提交");
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("marks an invalid submission as a tool error with the domain text", async () => {
    const server = buildMcpServer({ db, config, roomId, side: "P" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({
        name: "debate_post",
        arguments: { rows: [], anchor },
      });
      expect(result.isError).toBe(true);
      const content = result.content as Array<{ type: string; text?: string }>;
      expect(content[0]?.text).toContain("卡片未通过对账");
      expect(content[0]?.text).toContain("卡片不能为空");
      expect(content[0]?.text).not.toContain("卡片被拒绝");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
