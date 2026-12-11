import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { submitCard } from "../src/domain/turn.js";

let db: Database;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDatabase(":memory:");
  app = createApp({ db, config: { ...loadConfig({}), dbPath: ":memory:" } });
});

async function makeRoom(): Promise<string> {
  const created = await app.request("/rooms", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ topic: "t", repo: "r", branch: "b", commit: "c", env: "e" }),
  });
  const location = created.headers.get("location")!;
  return location.split("?")[0]!.split("#")[0]!.replace("/room/", "");
}

function markTerminal(roomId: string): void {
  db.prepare("update rooms set state = 'agreed' where id = ?").run(roomId);
}

describe("pages", () => {
  it("renders the create form", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("开房间");
    expect(html).toContain("议题");
  });

  it("creates a room and redirects with tokens in the fragment", async () => {
    const body = new URLSearchParams({
      topic: "无反馈点击是否算 bug",
      repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging",
    });
    const res = await app.request("/rooms", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    expect(res.status).toBe(303);
    const location = res.headers.get("location") ?? "";
    expect(location).toMatch(/\/room\/room_[a-f0-9]+\#p=/);
    expect(location).toContain("&r=");
    expect(location).toContain("&h=");
  });

  it("renders a room page", async () => {
    const created = await app.request("/rooms", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ topic: "t", repo: "r", branch: "b", commit: "c", env: "e" }),
    });
    const location = created.headers.get("location")!;
    const roomId = location.split("?")[0]!.split("#")[0]!.replace("/room/", "");
    const res = await app.request(`/room/${roomId}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("等待接入");
    expect(html).toContain("时间线");
    expect(html).toContain('data-agent="codex"');
    expect(html).toContain('data-agent="pi"');
    expect(html).toContain("Codex");
    expect(html).toContain('data-after="1"');
    expect(html).toContain("新开房间");
  });

  it("renders the elapsed time and the server-side timeline history", async () => {
    const roomId = await makeRoom();
    const res = await app.request(`/room/${roomId}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/已用 \d{2}:\d{2}/);
    expect(html).toMatch(/id="timeline"[\s\S]*data-seq="1"/);
    expect(html).toContain("创建房间");
  });

  it("renders the status legend under the board", async () => {
    const roomId = await makeRoom();
    const res = await app.request(`/room/${roomId}`);
    const html = await res.text();
    expect(html).toContain("■");
    expect(html).toContain("▲");
    expect(html).toContain("○");
    expect(html).toContain("不可达");
    expect(html).toContain("45° 斜纹 = 冲突");
  });

  it("renders the record button for a terminal room", async () => {
    const roomId = await makeRoom();
    markTerminal(roomId);
    const res = await app.request(`/room/${roomId}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("记录");
  });

  it("closes the SSE stream once the room is terminal", async () => {
    const roomId = await makeRoom();
    markTerminal(roomId);
    const res = await app.request(`/room/${roomId}/events`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("event: closed");
  });

  it("falls back to seq 0 when ?after is not numeric", async () => {
    const roomId = await makeRoom();
    markTerminal(roomId);
    const res = await app.request(`/room/${roomId}/events?after=abc`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("event: room_created");
    expect(body).toContain("event: closed");
  });

  it("renders the board fragment with both columns and the spine", async () => {
    const roomId = await makeRoom();
    const res = await app.request(`/room/${roomId}/board`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('data-side="P"');
    expect(html).toContain('data-side="R"');
    expect(html).toContain('class="spine"');
  });

  it("puts the consensus panel in the board fragment once agreed", async () => {
    const created = createRoom(db, {
      topic: "t",
      anchor: { repo: "", branch: "", commit: "", env: "" },
      maxRounds: 4,
      ttlMs: 60_000,
    });
    joinRoom(db, created.room.id, created.tokens.P);
    joinRoom(db, created.room.id, created.tokens.R);
    const card = {
      evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" }],
      rows: [
        { kind: "F" as const, key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1"] },
      ],
    };
    submitCard(db, created.room.id, "P", card);
    submitCard(db, created.room.id, "R", card);

    const res = await app.request(`/room/${created.room.id}/board`);
    const html = await res.text();
    expect(html).toContain("达成的一致");
    expect(html).toContain("是 bug");
  });
});
