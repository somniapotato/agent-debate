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

  it("renders the row level for a norm row", () => {
    const r = submitCard(db, roomId, "P", {
      evidence: [{ ref: "e1", type: "doc", locator: "团队约定", content: "统一使用 pnpm" }],
      rows: [
        { kind: "N" as const, key: "N1", text: "使用 pnpm", evidenceRefs: ["e1"], level: "L3" as const },
      ],
    });
    expect(r.ok).toBe(true);
    const text = renderStatusText(db, roomId, "P");
    expect(text).toContain("E1(团队约定)");
    expect(text).not.toContain("E1(doc)");
  });

  it("marks an invalid submission as a tool error with the domain text", async () => {
    const server = buildMcpServer({ db, config, roomId, side: "P" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: "debate_post", arguments: { rows: [] } });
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
