import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

let db: Database;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDatabase(":memory:");
  app = createApp({ db, config: { ...loadConfig({}), dbPath: ":memory:" } });
});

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
  });
});
