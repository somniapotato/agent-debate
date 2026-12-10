import type { Database } from "better-sqlite3";
import type { VerdictGroup, VerdictOption } from "../domain/verdict.js";

export interface VerdictChoice {
  key: string;
  option: VerdictOption;
  reason: string | null;
}

export interface DecidedVerdict {
  groups: VerdictGroup[];
  choices: VerdictChoice[];
  decidedBy: string | null;
}

export function saveVerdict(
  db: Database,
  roomId: string,
  input: {
    kind: string;
    groups: VerdictGroup[];
    choices: VerdictChoice[];
    actor: string;
    now?: number;
  },
): void {
  const question = input.groups.map((group) => group.question).join("；");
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
    question,
    JSON.stringify({ groups: input.groups, choices: input.choices }),
    input.actor,
    input.now ?? Date.now(),
  );
}

export function latestVerdict(db: Database, roomId: string): DecidedVerdict | null {
  const row = db
    .prepare("select options_json, decided_by from verdicts where room_id = ?")
    .get(roomId) as { options_json: string; decided_by: string | null } | undefined;
  if (!row) return null;

  let parsed: { groups?: VerdictGroup[]; choices?: VerdictChoice[] };
  try {
    parsed = JSON.parse(row.options_json) as typeof parsed;
  } catch {
    return null;
  }

  return {
    groups: parsed.groups ?? [],
    choices: parsed.choices ?? [],
    decidedBy: row.decided_by,
  };
}
