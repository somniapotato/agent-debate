import type { Database } from "better-sqlite3";
import { createHash } from "node:crypto";
import type { EvidenceInput, EvidenceRecord, Side, StoredRow } from "../domain/types.js";

export interface SubmitResult {
  outcomeKind: string;
  terminal: boolean;
  detail: unknown;
}

function payloadHash(rows: StoredRow[], evidence: EvidenceInput[]): string {
  return createHash("sha256")
    .update(JSON.stringify({ rows, evidence }))
    .digest("hex");
}

function nextEvidenceCode(db: Database, roomId: string): string {
  const n = (
    db.prepare("select count(*) as n from evidence where room_id = ?").get(roomId) as { n: number }
  ).n;
  return `E${n + 1}`;
}

function findOrCreateEvidence(
  db: Database,
  roomId: string,
  side: Side,
  round: number,
  e: EvidenceInput,
): string {
  const existing = db
    .prepare(
      "select code from evidence where room_id = ? and type = ? and locator = ? and content = ? and coalesce(level,'') = coalesce(?,'')",
    )
    .get(roomId, e.type, e.locator, e.content, e.level ?? null) as { code: string } | undefined;
  if (existing) return existing.code;

  const code = nextEvidenceCode(db, roomId);
  db.prepare(
    "insert into evidence (room_id, code, type, locator, content, level, side, round_added) values (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(roomId, code, e.type, e.locator, e.content, e.level ?? null, side, round);
  return code;
}

export function saveCard(
  db: Database,
  roomId: string,
  side: Side,
  card: { rows: StoredRow[]; evidence: EvidenceInput[] },
  round: number,
  now = Date.now(),
): { evidenceMap: Record<string, string>; result: SubmitResult } {
  const hash = payloadHash(card.rows, card.evidence);
  const prior = db
    .prepare("select payload_hash, result_json from cards where room_id = ? and side = ? and round = ?")
    .get(roomId, side, round) as { payload_hash: string; result_json: string | null } | undefined;

  if (prior && prior.payload_hash === hash && prior.result_json) {
    return {
      evidenceMap: JSON.parse(prior.result_json).evidenceMap as Record<string, string>,
      result: JSON.parse(prior.result_json).result as SubmitResult,
    };
  }

  const evidenceMap: Record<string, string> = {};
  const result: SubmitResult = { outcomeKind: "pending", terminal: false, detail: null };
  const tx = db.transaction(() => {
    for (const e of card.evidence) {
      evidenceMap[e.ref] = findOrCreateEvidence(db, roomId, side, round, e);
    }
    const storedRows = card.rows.map((r) => ({
      ...r,
      evidence: r.evidence.map((ref) => evidenceMap[ref] ?? ref),
    }));
    db.prepare(
      `insert into cards (room_id, side, round, rows_json, evidence_json, payload_hash, result_json, submitted_at)
       values (?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(room_id, side, round) do update set
         rows_json = excluded.rows_json,
         evidence_json = excluded.evidence_json,
         payload_hash = excluded.payload_hash,
         result_json = excluded.result_json,
         submitted_at = excluded.submitted_at`,
    ).run(
      roomId,
      side,
      round,
      JSON.stringify(storedRows),
      JSON.stringify(card.evidence),
      hash,
      JSON.stringify({ evidenceMap, result }),
      now,
    );
  });
  tx();
  return { evidenceMap, result };
}

export function findReplay(
  db: Database,
  roomId: string,
  side: Side,
  round: number,
  card: { rows: StoredRow[]; evidence: EvidenceInput[] },
): { evidenceMap: Record<string, string>; result: SubmitResult } | null {
  const hash = payloadHash(card.rows, card.evidence);
  const prior = db
    .prepare(
      "select payload_hash, result_json from cards where room_id = ? and side = ? and round = ?",
    )
    .get(roomId, side, round) as { payload_hash: string; result_json: string | null } | undefined;
  if (!prior || prior.payload_hash !== hash || !prior.result_json) return null;
  const parsed = JSON.parse(prior.result_json) as {
    evidenceMap: Record<string, string>;
    result: SubmitResult;
  };
  return { evidenceMap: parsed.evidenceMap, result: parsed.result };
}

export function recordResult(
  db: Database,
  roomId: string,
  side: Side,
  round: number,
  result: SubmitResult,
): void {
  const row = db
    .prepare("select result_json from cards where room_id = ? and side = ? and round = ?")
    .get(roomId, side, round) as { result_json: string } | undefined;
  if (!row) return;
  const parsed = JSON.parse(row.result_json);
  parsed.result = result;
  db.prepare("update cards set result_json = ? where room_id = ? and side = ? and round = ?").run(
    JSON.stringify(parsed),
    roomId,
    side,
    round,
  );
}

export function latestCards(db: Database, roomId: string): Record<Side, StoredRow[]> {
  const out: Record<Side, StoredRow[]> = { P: [], R: [] };
  for (const side of ["P", "R"] as Side[]) {
    const row = db
      .prepare(
        "select rows_json from cards where room_id = ? and side = ? order by round desc limit 1",
      )
      .get(roomId, side) as { rows_json: string } | undefined;
    if (row) out[side] = JSON.parse(row.rows_json) as StoredRow[];
  }
  return out;
}

export function latestEvidence(db: Database, roomId: string): Map<string, EvidenceRecord> {
  const cards = latestCards(db, roomId);
  const referenced = new Set<string>();
  for (const side of ["P", "R"] as Side[]) {
    for (const row of cards[side]) {
      for (const code of row.evidence) referenced.add(code);
    }
  }
  const rows = db.prepare("select * from evidence where room_id = ?").all(roomId) as Array<{
    code: string;
    type: string;
    locator: string;
    content: string;
    level: string | null;
    side: Side;
    round_added: number;
  }>;
  return new Map(
    rows
      .filter((r) => referenced.has(r.code))
      .map((r) => [
        r.code,
        {
          code: r.code,
          type: r.type as EvidenceRecord["type"],
          locator: r.locator,
          content: r.content,
          level: (r.level as EvidenceRecord["level"]) ?? undefined,
          side: r.side,
          roundAdded: r.round_added,
        },
      ]),
  );
}

export function opponentLatestEvidenceCodes(db: Database, roomId: string, side: Side): string[] {
  const other: Side = side === "P" ? "R" : "P";
  const row = db
    .prepare(
      "select rows_json from cards where room_id = ? and side = ? order by round desc limit 1",
    )
    .get(roomId, other) as { rows_json: string } | undefined;
  if (!row) return [];
  const rows = JSON.parse(row.rows_json) as StoredRow[];
  return [...new Set(rows.flatMap((r) => r.evidence))];
}

export function opponentNewEvidenceCodes(db: Database, roomId: string, side: Side): string[] {
  const other: Side = side === "P" ? "R" : "P";
  const card = db
    .prepare(
      "select rows_json, round from cards where room_id = ? and side = ? order by round desc limit 1",
    )
    .get(roomId, other) as { rows_json: string; round: number } | undefined;
  if (!card) return [];

  const referenced = [
    ...new Set((JSON.parse(card.rows_json) as StoredRow[]).flatMap((r) => r.evidence)),
  ];
  const addedThisRound = new Set(
    (
      db
        .prepare("select code from evidence where room_id = ? and side = ? and round_added = ?")
        .all(roomId, other, card.round) as Array<{ code: string }>
    ).map((r) => r.code),
  );
  return referenced.filter((code) => addedThisRound.has(code));
}
