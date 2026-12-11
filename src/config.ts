export interface Config {
  port: number;
  dbPath: string;
  baseUrl: string;
  maxRounds: number;
  waitTimeoutMs: number;
  roomTtlMs: number;
}

function readNumber(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max = Number.POSITIVE_INFINITY,
): number {
  const value = Number(raw ?? fallback);
  if (!Number.isFinite(value) || value < min || value > max) {
    const range = Number.isFinite(max) ? `${min} 到 ${max}` : `不小于 ${min}`;
    throw new Error(`${name} 必须是${range}的数字`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = readNumber("PORT", env.PORT, 8787, 1, 65535);
  if (!Number.isInteger(port)) throw new Error("PORT 必须是整数");
  const dbPath = env.DB_PATH ?? "./data/debate.db";
  if (!dbPath.trim()) throw new Error("DB_PATH 不能为空");
  const baseUrl = (env.BASE_URL ?? `http://localhost:${port}`).trim();
  if (!baseUrl) throw new Error("BASE_URL 不能为空");
  return {
    port,
    dbPath,
    baseUrl,
    maxRounds: readNumber("MAX_ROUNDS", env.MAX_ROUNDS, 20, 1),
    waitTimeoutMs: readNumber("WAIT_TIMEOUT_MS", env.WAIT_TIMEOUT_MS, 60_000, 1000),
    roomTtlMs: readNumber("ROOM_TTL_MS", env.ROOM_TTL_MS, 24 * 60 * 60 * 1000, 60_000),
  };
}
