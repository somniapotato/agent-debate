import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("uses defaults", () => {
    const cfg = loadConfig({});
    expect(cfg.port).toBe(8787);
    expect(cfg.maxRounds).toBe(4);
    expect(cfg.waitTimeoutMs).toBe(60000);
  });

  it("reads overrides", () => {
    const cfg = loadConfig({ PORT: "9000", MAX_ROUNDS: "2", DB_PATH: "/tmp/x.db" });
    expect(cfg.port).toBe(9000);
    expect(cfg.maxRounds).toBe(2);
    expect(cfg.dbPath).toBe("/tmp/x.db");
    expect(cfg.baseUrl).toBe("http://localhost:9000");
  });
});
