import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, getRoom } from "../src/db/rooms.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { expireRooms } from "../src/domain/expiry.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

describe("expiry", () => {
  it("abandons rooms past their expiry", () => {
    const { room } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1 });
    expect(expireRooms(db, Date.now() + 10)).toBe(1);
    expect(getRoom(db, room.id)?.state).toBe("abandoned");
  });
});

describe("human routes", () => {
  it("rejects human actions without a room token", async () => {
    const { room } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    const app = createApp({ db, config: { ...loadConfig({}), dbPath: ":memory:" } });
    const res = await app.request(`/room/${room.id}/human`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "freeze" }),
    });
    expect(res.status).toBe(401);
  });
});
