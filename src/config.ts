export interface Config {
  port: number;
  dbPath: string;
  baseUrl: string;
  maxRounds: number;
  waitTimeoutMs: number;
  roomTtlMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8787);
  return {
    port,
    dbPath: env.DB_PATH ?? "./data/debate.db",
    baseUrl: env.BASE_URL ?? `http://localhost:${port}`,
    maxRounds: Number(env.MAX_ROUNDS ?? 4),
    waitTimeoutMs: Number(env.WAIT_TIMEOUT_MS ?? 60_000),
    roomTtlMs: Number(env.ROOM_TTL_MS ?? 24 * 60 * 60 * 1000),
  };
}
