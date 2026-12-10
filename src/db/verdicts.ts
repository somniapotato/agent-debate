import type { Database } from "better-sqlite3";
import type { VerdictOption } from "../domain/verdict.js";

export interface DecidedVerdict {
  question: string;
  options: VerdictOption[];
  choice: VerdictOption | null;
  reason: string | null;
  decidedBy: string | null;
}

export function saveVerdict(
  db: Database,
  roomId: string,
  input: {
    kind: string;
    question: string;
    options: VerdictOption[];
    choice: VerdictOption;
    reason: string | null;
    actor: string;
    now?: number;
  },
): void {
  db.prepare(
    `insert into verdicts (room_id, kind, question, options_json, decided_by, decided_at)
     values (?, ?, ?, ?, ?, ?)
     on conflict(room_id) do update set
       kind = excluded.kind,
       question = excluded.question,
       options_json = excluded.options_json,
       decided_by = excluded.decided_by,
       decided_at = excluded.decided_at`,
  ).run(
    roomId,
    input.kind,
    input.question,
    JSON.stringify({ options: input.options, choice: input.choice, reason: input.reason }),
    input.actor,
    input.now ?? Date.now(),
  );
}

export function latestVerdict(db: Database, roomId: string): DecidedVerdict | null {
  const row = db
    .prepare("select question, options_json, decided_by from verdicts where room_id = ?")
    .get(roomId) as { question: string; options_json: string; decided_by: string | null } | undefined;
  if (!row) return null;

  let parsed: { options?: VerdictOption[]; choice?: VerdictOption | null; reason?: string | null };
  try {
    parsed = JSON.parse(row.options_json) as typeof parsed;
  } catch {
    return null;
  }

  return {
    question: row.question,
    options: parsed.options ?? [],
    choice: parsed.choice ?? null,
    reason: parsed.reason ?? null,
    decidedBy: row.decided_by,
  };
}
