import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("uses defaults", () => {
    const cfg = loadConfig({});
    expect(cfg.port).toBe(8787);
    expect(cfg.maxRounds).toBe(20);
    expect(cfg.waitTimeoutMs).toBe(60000);
  });

  it("reads overrides", () => {
    const cfg = loadConfig({ PORT: "9000", MAX_ROUNDS: "2", DB_PATH: "/tmp/x.db" });
    expect(cfg.port).toBe(9000);
    expect(cfg.maxRounds).toBe(2);
    expect(cfg.dbPath).toBe("/tmp/x.db");
    expect(cfg.baseUrl).toBe("http://localhost:9000");
  });

  it("rejects a non-numeric port", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow(/PORT/);
  });

  it("requires PORT to be an integer", () => {
    expect(() => loadConfig({ PORT: "8787.5" })).toThrow(/PORT/);
  });

  it("rejects a port outside 1..65535", () => {
    expect(() => loadConfig({ PORT: "0" })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: "70000" })).toThrow(/PORT/);
  });

  it("rejects MAX_ROUNDS below 1", () => {
    expect(() => loadConfig({ MAX_ROUNDS: "0" })).toThrow(/MAX_ROUNDS/);
  });

  it("rejects a non-numeric room TTL", () => {
    expect(() => loadConfig({ ROOM_TTL_MS: "abc" })).toThrow(/ROOM_TTL_MS/);
  });

  it("rejects a room TTL below one minute", () => {
    expect(() => loadConfig({ ROOM_TTL_MS: "1000" })).toThrow(/ROOM_TTL_MS/);
  });

  it("rejects a non-numeric wait timeout and an empty DB path", () => {
    expect(() => loadConfig({ WAIT_TIMEOUT_MS: "abc" })).toThrow(/WAIT_TIMEOUT_MS/);
    expect(() => loadConfig({ DB_PATH: "  " })).toThrow(/DB_PATH/);
  });

  it("rejects an empty or whitespace BASE_URL", () => {
    expect(() => loadConfig({ BASE_URL: "" })).toThrow(/BASE_URL/);
    expect(() => loadConfig({ BASE_URL: "   " })).toThrow(/BASE_URL/);
  });
});
