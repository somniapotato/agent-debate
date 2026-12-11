import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { Anchor, Room, RoomState, Side } from "../domain/types.js";
import { hashToken, newToken } from "../domain/token.js";
import { appendEvent } from "./events.js";

export interface CreateRoomInput {
  topic: string;
  anchor: Anchor;
  hint?: string;
  maxRounds: number;
  ttlMs: number;
  now?: number;
}

function mapRoom(r: Record<string, unknown>): Room {
  return {
    id: r.id as string,
    topic: r.topic as string,
    anchor: JSON.parse(r.anchor_json as string) as Anchor,
    hint: (r.hint as string | null) ?? null,
    state: r.state as RoomState,
    currentTurn: (r.current_turn as Side | null) ?? null,
    round: r.round as number,
    maxRounds: r.max_rounds as number,
    createdAt: r.created_at as number,
    expiresAt: r.expires_at as number,
  };
}

export function createRoom(
  db: Database,
  input: CreateRoomInput,
): { room: Room; tokens: Record<Side, string>; humanKey: string } {
  const now = input.now ?? Date.now();
  const id = `room_${randomUUID().slice(0, 8)}`;
  const tokens = { P: newToken(), R: newToken() } as Record<Side, string>;
  // The human key is a third credential: it authorizes the browser's human
  // actions and is never minted into an MCP endpoint.
  const humanKey = newToken();

  const tx = db.transaction(() => {
    db.prepare(
      `insert into rooms (id, topic, anchor_json, hint, state, current_turn, round, max_rounds, created_at, expires_at)
       values (?, ?, ?, ?, 'lobby', null, 0, ?, ?, ?)`,
    ).run(id, input.topic, JSON.stringify(input.anchor), input.hint ?? null, input.maxRounds, now, now + input.ttlMs);

    for (const side of ["P", "R"] as Side[]) {
      db.prepare(
        "insert into sides (room_id, side, token_hash, cursor_seq) values (?, ?, ?, 0)",
      ).run(id, side, hashToken(tokens[side]));
    }
    db.prepare("insert into human_keys (room_id, key_hash) values (?, ?)").run(
      id,
      hashToken(humanKey),
    );
    appendEvent(db, id, "room_created", { topic: input.topic, anchor: input.anchor }, "system", now);
  });
  tx();

  return { room: getRoom(db, id)!, tokens, humanKey };
}

export function getRoom(db: Database, id: string): Room | null {
  const r = db.prepare("select * from rooms where id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? mapRoom(r) : null;
}

export function resolveToken(db: Database, roomId: string, token: string): Side | null {
  const r = db
    .prepare("select side from sides where room_id = ? and token_hash = ?")
    .get(roomId, hashToken(token)) as { side: Side } | undefined;
  return r?.side ?? null;
}

export function getSideAnchor(db: Database, roomId: string, side: Side): Anchor | null {
  const row = db
    .prepare("select anchor_json from sides where room_id = ? and side = ?")
    .get(roomId, side) as { anchor_json: string | null } | undefined;
  if (!row?.anchor_json) return null;
  return JSON.parse(row.anchor_json) as Anchor;
}

export function dismissedKeys(db: Database, roomId: string): Set<string> {
  const rows = db
    .prepare("select key from dismissed_rows where room_id = ?")
    .all(roomId) as Array<{ key: string }>;
  return new Set(rows.map((row) => row.key));
}

export function dismissKeys(db: Database, roomId: string, keys: string[]): void {
  const insert = db.prepare("insert or ignore into dismissed_rows (room_id, key) values (?, ?)");
  const tx = db.transaction(() => {
    for (const key of keys) insert.run(roomId, key);
  });
  tx();
}

export function resolveHumanKey(db: Database, roomId: string, key: string): boolean {
  if (!key) return false;
  const row = db
    .prepare("select 1 as ok from human_keys where room_id = ? and key_hash = ?")
    .get(roomId, hashToken(key)) as { ok: number } | undefined;
  return row?.ok === 1;
}

export function joinRoom(db: Database, roomId: string, token: string): { room: Room; side: Side } | null {
  const side = resolveToken(db, roomId, token);
  if (!side) return null;
  const now = Date.now();

  const tx = db.transaction(() => {
    const prev = db
      .prepare("select joined_at from sides where room_id = ? and side = ?")
      .get(roomId, side) as { joined_at: number | null } | undefined;
    const firstJoin = prev?.joined_at == null;

    db.prepare(
      "update sides set joined_at = coalesce(joined_at, ?), last_seen_at = ? where room_id = ? and side = ?",
    ).run(now, now, roomId, side);

    if (firstJoin) appendEvent(db, roomId, "side_joined", { side }, side, now);

    const before = getRoom(db, roomId);
    if (!before) return null;

    if (before.state === "lobby") {
      const joined = db
        .prepare("select count(*) as n from sides where room_id = ? and joined_at is not null")
        .get(roomId) as { n: number };
      if (joined.n === 2) {
        const started = db
          .prepare(
            "update rooms set state = 'turn_p', current_turn = 'P', round = 1 where id = ? and state = 'lobby'",
          )
          .run(roomId);
        if (started.changes === 1) {
          appendEvent(db, roomId, "room_started", { round: 1, turn: "P" }, "system", now);
        }
      }
    }
  });
  tx();

  return { room: getRoom(db, roomId)!, side };
}

export function advanceTurn(db: Database, roomId: string, side: Side, now = Date.now()): boolean {
  const room = getRoom(db, roomId);
  if (!room || room.currentTurn !== side) return false;

  if (side === "P") {
    const r = db
      .prepare(
        "update rooms set current_turn = 'R', state = 'turn_r' where id = ? and current_turn = 'P' and state = 'turn_p'",
      )
      .run(roomId);
    if (r.changes !== 1) return false;
    appendEvent(db, roomId, "turn_started", { turn: "R", round: room.round }, "system", now);
    return true;
  }

  if (room.round >= room.maxRounds) {
    const r = db
      .prepare(
        "update rooms set state = 'needs_human', current_turn = null where id = ? and current_turn = 'R' and state = 'turn_r'",
      )
      .run(roomId);
    if (r.changes !== 1) return false;
    appendEvent(db, roomId, "round_limit_reached", { round: room.round }, "system", now);
    return true;
  }

  const r = db
    .prepare(
      "update rooms set current_turn = 'P', state = 'turn_p', round = round + 1 where id = ? and current_turn = 'R' and state = 'turn_r'",
    )
    .run(roomId);
  if (r.changes !== 1) return false;
  appendEvent(db, roomId, "turn_started", { turn: "P", round: room.round + 1 }, "system", now);
  return true;
}
