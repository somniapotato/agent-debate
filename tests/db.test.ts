import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/db.js";

describe("openDatabase", () => {
  it("creates all tables", () => {
    const db = openDatabase(":memory:");
    const names = db
      .prepare("select name from sqlite_master where type = 'table'")
      .all()
      .map((r) => (r as { name: string }).name);
    expect(names).toEqual(
      expect.arrayContaining(["rooms", "sides", "human_keys", "cards", "evidence", "events", "verdicts"]),
    );
    db.close();
  });
});
