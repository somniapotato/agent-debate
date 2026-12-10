import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { advanceTurn, createRoom, getRoom, joinRoom, resolveHumanKey, resolveToken } from "../src/db/rooms.js";
import { listEvents } from "../src/db/events.js";

const anchor = { repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" };
let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

describe("rooms", () => {
  it("creates a room in lobby with two tokens", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    expect(room.state).toBe("lobby");
    expect(room.round).toBe(0);
    expect(resolveToken(db, room.id, tokens.P)).toBe("P");
    expect(resolveToken(db, room.id, tokens.R)).toBe("R");
    expect(resolveToken(db, room.id, "nope")).toBeNull();
  });

  it("issues a separate human key that no agent token can satisfy", () => {
    const { room, tokens, humanKey } = createRoom(db, {
      topic: "t",
      anchor,
      maxRounds: 4,
      ttlMs: 1000,
    });
    expect(resolveHumanKey(db, room.id, humanKey)).toBe(true);
    expect(resolveHumanKey(db, room.id, tokens.P)).toBe(false);
    expect(resolveHumanKey(db, room.id, tokens.R)).toBe(false);
    expect(resolveHumanKey(db, room.id, "")).toBe(false);
    expect(resolveToken(db, room.id, humanKey)).toBeNull();
  });

  it("starts the debate when the second side joins", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    expect(joinRoom(db, room.id, tokens.P)).not.toBeNull();
    expect(getRoom(db, room.id)?.state).toBe("lobby");
    expect(joinRoom(db, room.id, tokens.R)?.side).toBe("R");
    const started = getRoom(db, room.id)!;
    expect(started.state).toBe("turn_p");
    expect(started.currentTurn).toBe("P");
    expect(started.round).toBe(1);
    expect(listEvents(db, room.id, 0).map((e) => e.type)).toContain("room_started");
  });

  it("advances turn only for the side that holds it", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.R);
    expect(advanceTurn(db, room.id, "R")).toBe(false);
    expect(advanceTurn(db, room.id, "P")).toBe(true);
    expect(getRoom(db, room.id)?.currentTurn).toBe("R");
    expect(getRoom(db, room.id)?.state).toBe("turn_r");
    expect(advanceTurn(db, room.id, "P")).toBe(false);
    expect(advanceTurn(db, room.id, "R")).toBe(true);
    expect(getRoom(db, room.id)?.round).toBe(2);
    expect(getRoom(db, room.id)?.currentTurn).toBe("P");
  });

  it("goes to needs_human after the last round", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 1, ttlMs: 1000 });
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.R);
    expect(advanceTurn(db, room.id, "P")).toBe(true);
    expect(advanceTurn(db, room.id, "R")).toBe(true);
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
  });

  it("appends exactly one side_joined per side across repeated joins", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.P);
    const pJoins = listEvents(db, room.id, 0).filter(
      (e) => e.type === "side_joined" && (e.payload as { side: string }).side === "P",
    );
    expect(pJoins).toHaveLength(1);
  });

  it("appends exactly one room_started when both sides join twice", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.R);
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.R);
    const started = listEvents(db, room.id, 0).filter((e) => e.type === "room_started");
    expect(started).toHaveLength(1);
  });

  it("assigns strictly increasing event seq starting at 1", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.R);
    advanceTurn(db, room.id, "P");
    const events = listEvents(db, room.id, 0);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
  });
});
