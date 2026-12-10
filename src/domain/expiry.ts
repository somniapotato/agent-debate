import type { Database } from "better-sqlite3";
import { appendEvent } from "../db/events.js";

export function expireRooms(db: Database, now = Date.now()): number {
  const rows = db
    .prepare("select id from rooms where expires_at <= ? and state in ('lobby','turn_p','turn_r')")
    .all(now) as Array<{ id: string }>;
  let expired = 0;
  const tx = db.transaction(() => {
    for (const r of rows) {
      const updated = db
        .prepare(
          "update rooms set state = 'abandoned', current_turn = null where id = ? and state in ('lobby','turn_p','turn_r')",
        )
        .run(r.id);
      if (updated.changes !== 1) continue;
      appendEvent(db, r.id, "expired", {}, "system", now);
      expired++;
    }
  });
  tx();
  return expired;
}
