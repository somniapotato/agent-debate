import type { Database } from "better-sqlite3";
import type { Side } from "../domain/types.js";
import type { Outcome, RowVerdict } from "../domain/reconcile.js";

export type Actor = Side | "system" | "human:P" | "human:R";

export interface EventRecord {
  roomId: string;
  seq: number;
  ts: number;
  type: string;
  payload: unknown;
  actor: Actor;
}

export function appendEvent(
  db: Database,
  roomId: string,
  type: string,
  payload: unknown,
  actor: Actor,
  now = Date.now(),
): EventRecord {
  const seq = (
    db.prepare("select coalesce(max(seq), 0) + 1 as next from events where room_id = ?").get(roomId) as {
      next: number;
    }
  ).next;
  db.prepare(
    "insert into events (room_id, seq, ts, type, payload_json, actor) values (?, ?, ?, ?, ?, ?)",
  ).run(roomId, seq, now, type, JSON.stringify(payload), actor);
  return { roomId, seq, ts: now, type, payload, actor };
}

export interface LatestOutcome {
  kind: string;
  keys?: string[];
}

export function latestOutcome(db: Database, roomId: string): LatestOutcome | null {
  const row = db
    .prepare(
      "select payload_json from events where room_id = ? and type = 'reconciled' order by seq desc limit 1",
    )
    .get(roomId) as { payload_json: string } | undefined;
  if (!row) return null;
  return (JSON.parse(row.payload_json).outcome as LatestOutcome) ?? null;
}

export function latestReconciled(
  db: Database,
  roomId: string,
): { outcome: Outcome; rows: RowVerdict[] } | null {
  const row = db
    .prepare(
      "select payload_json from events where room_id = ? and type = 'reconciled' order by seq desc limit 1",
    )
    .get(roomId) as { payload_json: string } | undefined;
  if (!row) return null;
  const payload = JSON.parse(row.payload_json) as {
    outcome?: Outcome;
    rows?: RowVerdict[];
  };
  if (!payload.outcome) return null;
  return { outcome: payload.outcome, rows: payload.rows ?? [] };
}

export function listEvents(db: Database, roomId: string, after: number): EventRecord[] {
  const rows = db
    .prepare("select * from events where room_id = ? and seq > ? order by seq asc")
    .all(roomId, after) as Array<{
    room_id: string;
    seq: number;
    ts: number;
    type: string;
    payload_json: string;
    actor: string;
  }>;
  return rows.map((r) => ({
    roomId: r.room_id,
    seq: r.seq,
    ts: r.ts,
    type: r.type,
    payload: JSON.parse(r.payload_json),
    actor: r.actor as Actor,
  }));
}
