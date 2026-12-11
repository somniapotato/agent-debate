# 双 AI 分歧辩论服务 MVP 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个可运行的双人辩论服务：两个 agent 通过 MCP 接入同一房间，服务端轮流发话、机械对账、实时展示，最后弹出一致结论或一句可裁决的问题。

**Architecture:** 单进程 Node 服务。`/mcp` 走 MCP Streamable HTTP，其余路径走 Hono（SSR 页面 + SSE）。SQLite 存房间、卡片、证据、事件。对账引擎是纯函数，可单独测试与重放。

**Tech Stack:** Node 22、TypeScript、Hono、@hono/node-server、@modelcontextprotocol/sdk、better-sqlite3、zod、vitest。

## Global Constraints

- 所有对外文本用中文，拒绝时给可执行动作，不给错误码。
- 服务不访问文件系统（SQLite 数据文件除外），不执行用户输入，不做外连。
- 轮次上限默认 20，`debate_wait` 超时默认 60s，房间 TTL 默认 24h。
- token 为 128 位随机值，服务端只存 SHA-256 哈希。
- 规范行缺 `level` 一律按 `L5` 处理。
- 每次 `debate_post` 是该侧当前立场的完整快照，不是增量。
- 对账结果只由 `reconcile()` 产生，任何 agent 都不能声明收敛。
- 前端只用标准 web 控件，视觉令牌见设计文档 §9.4。

---

### Task 1: 项目骨架、配置与数据库

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `src/config.ts`
- Create: `src/db/schema.sql`
- Create: `src/db/db.ts`
- Test: `tests/config.test.ts`
- Test: `tests/db.test.ts`

**Interfaces:**
- Produces: `loadConfig(env?): Config`；`Config { port, dbPath, baseUrl, maxRounds, waitTimeoutMs, roomTtlMs }`
- Produces: `openDatabase(path: string): Database.Database`，自动建表。

- [ ] **Step 1: 建 `package.json`**

```json
{
  "name": "ai-debate",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22" },
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "tsx src/index.ts",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@hono/node-server": "^1.13.7",
    "@modelcontextprotocol/sdk": "^1.12.0",
    "better-sqlite3": "^11.7.0",
    "hono": "^4.6.14",
    "zod": "^3.24.1"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.12",
    "@types/node": "^22.10.2",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vitest": "^2.1.8"
  }
}
```

- [ ] **Step 2: 建 `tsconfig.json` 与 `vitest.config.ts`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "jsx": "react-jsx",
    "jsxImportSource": "hono/jsx",
    "types": ["node"],
    "outDir": "dist",
    "skipLibCheck": true
  },
  "include": ["src", "tests", "scripts"]
}
```

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
```

- [ ] **Step 3: 写配置测试**

`tests/config.test.ts`
```ts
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
```

- [ ] **Step 4: 跑测试确认失败**

Run: `npx vitest run tests/config.test.ts`
Expected: FAIL，`Cannot find module '../src/config.js'`

- [ ] **Step 5: 写 `src/config.ts`**

```ts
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
```

- [ ] **Step 6: 跑测试确认通过**

Run: `npx vitest run tests/config.test.ts`
Expected: PASS

- [ ] **Step 7: 写 `src/db/schema.sql`**

```sql
CREATE TABLE IF NOT EXISTS rooms (
  id           TEXT PRIMARY KEY,
  topic        TEXT NOT NULL,
  anchor_json  TEXT NOT NULL,
  hint         TEXT,
  state        TEXT NOT NULL,
  current_turn TEXT,
  round        INTEGER NOT NULL DEFAULT 0,
  max_rounds   INTEGER NOT NULL DEFAULT 4,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sides (
  room_id       TEXT NOT NULL,
  side          TEXT NOT NULL,
  token_hash    TEXT NOT NULL,
  joined_at     INTEGER,
  last_seen_at  INTEGER,
  anchor_json   TEXT,
  cursor_seq    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, side)
);

CREATE TABLE IF NOT EXISTS cards (
  room_id       TEXT NOT NULL,
  side          TEXT NOT NULL,
  round         INTEGER NOT NULL,
  rows_json     TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  payload_hash  TEXT NOT NULL,
  result_json   TEXT,
  submitted_at  INTEGER NOT NULL,
  PRIMARY KEY (room_id, side, round)
);

CREATE TABLE IF NOT EXISTS evidence (
  room_id     TEXT NOT NULL,
  code        TEXT NOT NULL,
  type        TEXT NOT NULL,
  locator     TEXT NOT NULL,
  content     TEXT NOT NULL,
  level       TEXT,
  side        TEXT NOT NULL,
  round_added INTEGER NOT NULL,
  PRIMARY KEY (room_id, code)
);

CREATE TABLE IF NOT EXISTS events (
  room_id      TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  ts           INTEGER NOT NULL,
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  actor        TEXT NOT NULL,
  PRIMARY KEY (room_id, seq)
);

CREATE TABLE IF NOT EXISTS verdicts (
  room_id     TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  question    TEXT NOT NULL,
  options_json TEXT NOT NULL,
  decided_by  TEXT,
  decided_at  INTEGER
);
```

- [ ] **Step 8: 写数据库测试**

`tests/db.test.ts`
```ts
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
      expect.arrayContaining(["rooms", "sides", "cards", "evidence", "events", "verdicts"]),
    );
    db.close();
  });
});
```

- [ ] **Step 9: 写 `src/db/db.ts`**

```ts
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const schemaPath = join(dirname(fileURLToPath(import.meta.url)), "schema.sql");

export function openDatabase(path: string): Database.Database {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(readFileSync(schemaPath, "utf8"));
  return db;
}
```

- [ ] **Step 10: 跑全部测试**

Run: `npm test`
Expected: 3 passed

- [ ] **Step 11: 提交**

```bash
git add package.json tsconfig.json vitest.config.ts src/config.ts src/db/schema.sql src/db/db.ts tests/config.test.ts tests/db.test.ts
git commit -m "feat: scaffold service with config and sqlite schema"
```

---

### Task 2: 领域类型与卡片校验

**Files:**
- Create: `src/domain/types.ts`
- Create: `src/domain/validate.ts`
- Test: `tests/validate.test.ts`

**Interfaces:**
- Produces: `Side`, `RowKind`, `Level`, `EvidenceType`, `Anchor`, `RowInput`, `EvidenceInput`, `StoredRow`, `EvidenceRecord`, `RoomState`, `Room`（见下）
- Produces: `validateCard(side, input): { ok: true; value: { rows: StoredRow[]; evidence: EvidenceInput[] } } | { ok: false; errors: string[] }`

- [ ] **Step 1: 写 `src/domain/types.ts`**

```ts
export type Side = "P" | "R";
export type RowKind = "F" | "N" | "C";
export type Level = "L1" | "L2" | "L3" | "L4" | "L5";
export type EvidenceType = "code" | "repro" | "log" | "test" | "doc" | "screen";
export type RoomState = "lobby" | "turn_p" | "turn_r" | "agreed" | "needs_human" | "abandoned";

export interface Anchor {
  repo: string;
  branch: string;
  commit: string;
  env: string;
  client?: string;
}

export interface EvidenceInput {
  ref: string;
  type: EvidenceType;
  locator: string;
  content: string;
  level?: Level;
}

export interface RowInput {
  kind: RowKind;
  key: string;
  text: string;
  evidenceRefs?: string[];
  level?: Level;
  status?: "assert" | "no-access";
  derives?: string[];
}

export interface StoredRow {
  side: Side;
  kind: RowKind;
  key: string;
  text: string;
  evidence: string[];
  level?: Level;
  status: "assert" | "no-access";
  derives: string[];
}

export interface EvidenceRecord {
  code: string;
  type: EvidenceType;
  locator: string;
  content: string;
  level?: Level;
  side: Side;
  roundAdded: number;
}

export interface Room {
  id: string;
  topic: string;
  anchor: Anchor;
  hint: string | null;
  state: RoomState;
  currentTurn: Side | null;
  round: number;
  maxRounds: number;
  createdAt: number;
  expiresAt: number;
}
```

- [ ] **Step 2: 写校验测试**

`tests/validate.test.ts`
```ts
import { describe, expect, it } from "vitest";
import { validateCard } from "../src/domain/validate.js";

const doc = { ref: "e1", type: "doc" as const, locator: "PRD §3.2", content: "提交后 1s 内给出反馈" };
const repro = { ref: "e2", type: "repro" as const, locator: "录屏 00:12", content: "点击后无变化" };

describe("validateCard", () => {
  it("accepts a well-formed card and defaults N level to L5", () => {
    const r = validateCard("P", {
      evidence: [doc, repro],
      rows: [
        { kind: "F", key: "F1", text: "点击后无提示", evidenceRefs: ["e2"] },
        { kind: "N", key: "N1", text: "须 1s 内反馈", evidenceRefs: ["e1"] },
        { kind: "C", key: "C1", text: "是 bug", derives: ["F1", "N1"] },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.rows.find((x) => x.key === "N1")?.level).toBe("L5");
  });

  it("rejects evidence refs that do not exist", () => {
    const r = validateCard("P", {
      evidence: [doc],
      rows: [{ kind: "F", key: "F1", text: "x", evidenceRefs: ["e9"] }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("不存在的证据 e9");
  });

  it("rejects a fact row backed by a doc", () => {
    const r = validateCard("P", {
      evidence: [doc],
      rows: [{ kind: "F", key: "F1", text: "x", evidenceRefs: ["e1"] }],
    });
    expect(r.ok).toBe(false);
  });

  it("rejects a conclusion without derives", () => {
    const r = validateCard("P", {
      evidence: [],
      rows: [{ kind: "C", key: "C1", text: "是 bug" }],
    });
    expect(r.ok).toBe(false);
  });

  it("rejects key/kind mismatch", () => {
    const r = validateCard("P", {
      evidence: [repro],
      rows: [{ kind: "F", key: "N1", text: "x", evidenceRefs: ["e2"] }],
    });
    expect(r.ok).toBe(false);
  });
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `npx vitest run tests/validate.test.ts`
Expected: FAIL，`Cannot find module '../src/domain/validate.js'`

- [ ] **Step 4: 写 `src/domain/validate.ts`**

```ts
import type { EvidenceInput, Level, RowInput, Side, StoredRow } from "./types.js";

const KEY_RE = /^([FNC])\d+$/;
const LEVELS = new Set<Level>(["L1", "L2", "L3", "L4", "L5"]);
const FACT_TYPES = new Set(["code", "repro", "log", "test", "screen"]);

export type ValidateResult =
  | { ok: true; value: { rows: StoredRow[]; evidence: EvidenceInput[] } }
  | { ok: false; errors: string[] };

export function validateCard(
  side: Side,
  input: { rows?: RowInput[]; evidence?: EvidenceInput[] },
): ValidateResult {
  const errors: string[] = [];
  const evidence = input.evidence ?? [];
  if (!input.rows || input.rows.length === 0) errors.push("卡片不能为空");
  const refs = new Map(evidence.map((e) => [e.ref, e]));
  if (refs.size !== evidence.length) errors.push("证据 ref 有重复");
  for (const e of evidence) {
    if (!e.locator.trim()) errors.push(`证据 ${e.ref} 缺少 locator`);
    if (!e.content.trim()) errors.push(`证据 ${e.ref} 缺少 content`);
  }

  const rows: StoredRow[] = [];
  const seen = new Set<string>();
  for (const row of input.rows ?? []) {
    const m = KEY_RE.exec(row.key);
    if (!m) {
      errors.push(`键 ${row.key} 必须形如 F1 / N2 / C3`);
      continue;
    }
    if (m[1] !== row.kind) errors.push(`键 ${row.key} 与 kind ${row.kind} 不一致`);
    if (seen.has(row.key)) errors.push(`键 ${row.key} 重复`);
    seen.add(row.key);

    const status = row.status ?? "assert";
    const used = row.evidenceRefs ?? [];

    if (row.kind === "C") {
      if (used.length > 0) errors.push(`结论行 ${row.key} 不允许自带依据`);
      if (!row.derives || row.derives.length === 0)
        errors.push(`结论行 ${row.key} 必须声明 derives`);
    } else if (status !== "no-access") {
      if (used.length === 0) errors.push(`行 ${row.key} 缺少依据`);
      for (const ref of used) if (!refs.has(ref)) errors.push(`行 ${row.key} 引用了不存在的证据 ${ref}`);
    }

    for (const ref of used) {
      const e = refs.get(ref);
      if (!e) continue;
      if (row.kind === "F" && !FACT_TYPES.has(e.type))
        errors.push(`事实行 ${row.key} 的证据 ${ref} 必须是 code/repro/log/test/screen`);
      if (row.kind === "N" && e.type !== "doc")
        errors.push(`规范行 ${row.key} 的证据 ${ref} 必须是 doc`);
    }

    const level =
      row.kind === "N" ? (row.level && LEVELS.has(row.level) ? row.level : "L5") : undefined;

    rows.push({
      side,
      kind: row.kind,
      key: row.key,
      text: row.text.trim(),
      evidence: used,
      level,
      status,
      derives: row.derives ?? [],
    });
  }

  return errors.length ? { ok: false, errors } : { ok: true, value: { rows, evidence } };
}
```

- [ ] **Step 5: 跑测试确认通过**

Run: `npx vitest run tests/validate.test.ts`
Expected: 5 passed

- [ ] **Step 6: 提交**

```bash
git add src/domain/types.ts src/domain/validate.ts tests/validate.test.ts
git commit -m "feat: add domain types and card validation"
```

---

### Task 3: 对账引擎

**Files:**
- Create: `src/domain/reconcile.ts`
- Test: `tests/reconcile.test.ts`

**Interfaces:**
- Consumes: `StoredRow`, `EvidenceRecord`, `Side` from `src/domain/types.ts`
- Produces: `reconcile(input): ReconcileResult`
  - `ReconcileInput { anchorMismatch: boolean; cards: Record<Side, StoredRow[]>; evidence: Map<string, EvidenceRecord>; cardErrors?: Partial<Record<Side, string[]>> }`
  - `Outcome` 与 `RowVerdict` 见下

- [ ] **Step 1: 写测试**

`tests/reconcile.test.ts`
```ts
import { describe, expect, it } from "vitest";
import { reconcile } from "../src/domain/reconcile.js";
import type { EvidenceRecord, StoredRow } from "../src/domain/types.js";

const ev = (code: string, side: "P" | "R" = "P"): EvidenceRecord => ({
  code, type: "doc", locator: `${code} loc`, content: `${code} content`, level: "L1", side, roundAdded: 1,
});

const row = (over: Partial<StoredRow>): StoredRow => ({
  side: "P", kind: "F", key: "F1", text: "x", evidence: ["E1"], status: "assert", derives: [], ...over,
});

const evidence = new Map([["E1", ev("E1")], ["E2", ev("E2")]]);

describe("reconcile", () => {
  it("returns aligned when both sides agree", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({})], R: [row({ side: "R" })] },
    });
    expect(r.outcome.kind).toBe("aligned");
  });

  it("returns different_question when anchors differ", () => {
    const r = reconcile({ anchorMismatch: true, evidence, cards: { P: [row({})], R: [row({ side: "R" })] } });
    expect(r.outcome.kind).toBe("different_question");
  });

  it("returns fact_gap for conflicting fact rows", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({})], R: [row({ side: "R", text: "y" })] },
    });
    expect(r.outcome).toEqual({ kind: "fact_gap", keys: ["F1"] });
  });

  it("returns norm_gap for conflicting norm rows", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({ kind: "N", key: "N1", level: "L1" })],
        R: [row({ side: "R", kind: "N", key: "N1", level: "L1", text: "y" })],
      },
    });
    expect(r.outcome).toEqual({ kind: "norm_gap", keys: ["N1"] });
  });

  it("returns unreachable when either side marks no-access", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({})], R: [row({ side: "R", status: "no-access", evidence: [] })] },
    });
    expect(r.outcome).toEqual({ kind: "unreachable", keys: ["F1"], axis: "fact" });
  });

  it("returns invalid when an evidence code cannot be resolved", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({ evidence: ["E9"] })], R: [row({ side: "R" })] },
    });
    expect(r.outcome.kind).toBe("invalid");
  });

  it("returns bad_derivation when a conclusion depends on an unresolved row", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({}), row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1", "N1"] })],
        R: [row({ side: "R" })],
      },
    });
    expect(r.outcome.kind).toBe("bad_derivation");
  });

  it("returns bad_derivation when two sides derive opposite conclusions from the same rows", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({}), row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] })],
        R: [row({ side: "R" }), row({ side: "R", kind: "C", key: "C1", text: "不是 bug", evidence: [], derives: ["F1"] })],
      },
    });
    expect(r.outcome.kind).toBe("bad_derivation");
  });

  it("returns single_sided for a key only one side submitted", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({})], R: [row({ side: "R", key: "F2", evidence: ["E1"] })] },
    });
    expect(r.outcome.kind).toBe("single_sided");
  });

  it("reports invalid without consulting cards when cardErrors exist", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [], R: [] },
      cardErrors: { P: ["坏卡片"] },
    });
    expect(r.outcome).toEqual({ kind: "invalid", side: "P", errors: ["坏卡片"] });
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/reconcile.test.ts`
Expected: FAIL，`Cannot find module '../src/domain/reconcile.js'`

- [ ] **Step 3: 写 `src/domain/reconcile.ts`**

```ts
import type { EvidenceRecord, RowKind, Side, StoredRow } from "./types.js";

export type RowStatus =
  | "agree"
  | "conflict"
  | "unreachable"
  | "single_sided"
  | "invalid";

export type Outcome =
  | { kind: "aligned" }
  | { kind: "different_question" }
  | { kind: "fact_gap"; keys: string[] }
  | { kind: "norm_gap"; keys: string[] }
  | { kind: "unreachable"; keys: string[]; axis: "fact" | "norm" | "both" }
  | { kind: "invalid"; side: Side; errors: string[] }
  | { kind: "bad_derivation"; side: Side; keys: string[] }
  | { kind: "single_sided"; keys: string[] };

export interface RowVerdict {
  key: string;
  kind: RowKind;
  status: RowStatus;
  sides: Side[];
}

export interface ReconcileInput {
  anchorMismatch: boolean;
  cards: Record<Side, StoredRow[]>;
  evidence: Map<string, EvidenceRecord>;
  cardErrors?: Partial<Record<Side, string[]>>;
}

export interface ReconcileResult {
  outcome: Outcome;
  rows: RowVerdict[];
}

function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((x, i) => x === sb[i]);
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const { anchorMismatch, cards, evidence, cardErrors } = input;

  if (anchorMismatch) return { outcome: { kind: "different_question" }, rows: [] };

  for (const side of ["P", "R"] as Side[]) {
    const errors = cardErrors?.[side];
    if (errors?.length) return { outcome: { kind: "invalid", side, errors }, rows: [] };
  }

  const byKey = {
    P: new Map(cards.P.map((r) => [r.key, r])),
    R: new Map(cards.R.map((r) => [r.key, r])),
  };
  const keys = [...new Set([...byKey.P.keys(), ...byKey.R.keys()])];
  const verdicts: RowVerdict[] = [];

  for (const key of keys) {
    const p = byKey.P.get(key);
    const r = byKey.R.get(key);
    const sides = [p ? "P" : null, r ? "R" : null].filter(Boolean) as Side[];
    const kind = (p ?? r)!.kind;
    let status: RowStatus;

    if (!p || !r) status = "single_sided";
    else if (p.status === "no-access" || r.status === "no-access") status = "unreachable";
    else if (p.text === r.text && sameSet(p.evidence, r.evidence)) status = "agree";
    else status = "conflict";

    if (status !== "single_sided" && status !== "unreachable") {
      for (const side of [p, r]) {
        if (!side || side.status === "no-access") continue;
        if (side.evidence.some((code) => !evidence.has(code))) status = "invalid";
      }
    }

    verdicts.push({ key, kind, status, sides });
  }

  const invalidVerdicts = verdicts.filter((v) => v.status === "invalid");
  if (invalidVerdicts.length) {
    const side: Side = byKey.P.has(invalidVerdicts[0]!.key) ? "P" : "R";
    return {
      outcome: {
        kind: "invalid",
        side,
        errors: invalidVerdicts.map((v) => `行 ${v.key} 的依据编号无法解析`),
      },
      rows: verdicts,
    };
  }

  const bad: Array<{ side: Side; key: string }> = [];
  for (const side of ["P", "R"] as Side[]) {
    for (const row of cards[side]) {
      if (row.kind !== "C") continue;
      const unresolved = row.derives.some((k) => {
        const v = verdicts.find((x) => x.key === k);
        return !v || v.status === "conflict";
      });
      if (unresolved) bad.push({ side, key: row.key });
    }
  }
  for (const v of verdicts) {
    if (v.kind !== "C" || v.status !== "conflict") continue;
    bad.push({ side: "P", key: v.key }, { side: "R", key: v.key });
  }
  if (bad.length) {
    return {
      outcome: {
        kind: "bad_derivation",
        side: bad[0]!.side,
        keys: [...new Set(bad.map((b) => b.key))],
      },
      rows: verdicts,
    };
  }

  const unreachable = verdicts.filter((v) => v.status === "unreachable");
  if (unreachable.length) {
    const fact = unreachable.some((v) => v.kind === "F");
    const norm = unreachable.some((v) => v.kind === "N");
    return {
      outcome: {
        kind: "unreachable",
        keys: unreachable.map((v) => v.key),
        axis: fact && norm ? "both" : fact ? "fact" : "norm",
      },
      rows: verdicts,
    };
  }

  const factConflicts = verdicts.filter((v) => v.kind === "F" && v.status === "conflict");
  if (factConflicts.length)
    return { outcome: { kind: "fact_gap", keys: factConflicts.map((v) => v.key) }, rows: verdicts };

  const normConflicts = verdicts.filter((v) => v.kind === "N" && v.status === "conflict");
  if (normConflicts.length)
    return { outcome: { kind: "norm_gap", keys: normConflicts.map((v) => v.key) }, rows: verdicts };

  const singles = verdicts.filter((v) => v.status === "single_sided");
  if (singles.length)
    return { outcome: { kind: "single_sided", keys: singles.map((v) => v.key) }, rows: verdicts };

  return { outcome: { kind: "aligned" }, rows: verdicts };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/reconcile.test.ts`
Expected: 10 passed

- [ ] **Step 5: 提交**

```bash
git add src/domain/reconcile.ts tests/reconcile.test.ts
git commit -m "feat: add deterministic reconciliation engine"
```

---

### Task 4: 房间、接入与发话权

**Files:**
- Create: `src/domain/token.ts`
- Create: `src/db/events.ts`
- Create: `src/db/rooms.ts`
- Test: `tests/rooms.test.ts`

**Interfaces:**
- Produces: `newToken(): string`；`hashToken(token: string): string`
- Produces: `appendEvent(db, roomId, type, payload, actor, now?): EventRecord`
- Produces: `listEvents(db, roomId, after: number): EventRecord[]`
- Produces: `createRoom(db, input): { room: Room; tokens: Record<Side, string> }`
- Produces: `joinRoom(db, roomId, token): { room: Room; side: Side } | null`
- Produces: `getRoom(db, roomId): Room | null`；`resolveToken(db, roomId, token): Side | null`
- Produces: `advanceTurn(db, roomId, side): boolean`

- [ ] **Step 1: 写测试**

`tests/rooms.test.ts`
```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { advanceTurn, createRoom, getRoom, joinRoom, resolveToken } from "../src/db/rooms.js";
import { listEvents } from "../src/db/events.js";

const anchor = { repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" };
let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

describe("rooms", () => {
  it("creates a room in lobby with two tokens", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    expect(room.state).toBe("lobby");
    expect(room.round).toBe(0);
    expect(resolveToken(db, room.id, tokens.P)).toBe("P");
    expect(resolveToken(db, room.id, tokens.R)).toBe("R");
    expect(resolveToken(db, room.id, "nope")).toBeNull();
  });

  it("starts the debate when the second side joins", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    expect(joinRoom(db, room.id, tokens.P)).not.toBeNull();
    expect(getRoom(db, room.id)?.state).toBe("lobby");
    expect(joinRoom(db, room.id, tokens.R)?.side).toBe("R");
    const started = getRoom(db, room.id)!;
    expect(started.state).toBe("turn_p");
    expect(started.currentTurn).toBe("P");
    expect(started.round).toBe(1);
    expect(listEvents(db, room.id, 0).map((e) => e.type)).toContain("room_started");
  });

  it("advances turn only for the side that holds it", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.R);
    expect(advanceTurn(db, room.id, "R")).toBe(false);
    expect(advanceTurn(db, room.id, "P")).toBe(true);
    expect(getRoom(db, room.id)?.currentTurn).toBe("R");
    expect(getRoom(db, room.id)?.state).toBe("turn_r");
    expect(advanceTurn(db, room.id, "P")).toBe(false);
    expect(advanceTurn(db, room.id, "R")).toBe(true);
    expect(getRoom(db, room.id)?.round).toBe(2);
    expect(getRoom(db, room.id)?.currentTurn).toBe("P");
  });

  it("goes to needs_human after the last round", () => {
    const { room, tokens } = createRoom(db, { topic: "t", anchor, maxRounds: 1, ttlMs: 1000 });
    joinRoom(db, room.id, tokens.P);
    joinRoom(db, room.id, tokens.R);
    expect(advanceTurn(db, room.id, "P")).toBe(true);
    expect(advanceTurn(db, room.id, "R")).toBe(true);
    expect(getRoom(db, room.id)?.state).toBe("needs_human");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/rooms.test.ts`
Expected: FAIL，`Cannot find module '../src/db/rooms.js'`

- [ ] **Step 3: 写 `src/domain/token.ts`**

```ts
import { createHash, randomBytes } from "node:crypto";

export function newToken(): string {
  return randomBytes(16).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
```

- [ ] **Step 4: 写 `src/db/events.ts`**

```ts
import type { Database } from "better-sqlite3";
import type { Side } from "../domain/types.js";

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
```

- [ ] **Step 5: 写 `src/db/rooms.ts`**

```ts
import type { Database } from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { Anchor, Room, RoomState, Side } from "../domain/types.js";
import { hashToken, newToken } from "../domain/token.js";
import { appendEvent } from "./events.js";

export interface CreateRoomInput {
  topic: string;
  anchor: Anchor;
  hint?: string;
  maxRounds: number;
  ttlMs: number;
  now?: number;
}

function mapRoom(r: Record<string, unknown>): Room {
  return {
    id: r.id as string,
    topic: r.topic as string,
    anchor: JSON.parse(r.anchor_json as string) as Anchor,
    hint: (r.hint as string | null) ?? null,
    state: r.state as RoomState,
    currentTurn: (r.current_turn as Side | null) ?? null,
    round: r.round as number,
    maxRounds: r.max_rounds as number,
    createdAt: r.created_at as number,
    expiresAt: r.expires_at as number,
  };
}

export function createRoom(
  db: Database,
  input: CreateRoomInput,
): { room: Room; tokens: Record<Side, string> } {
  const now = input.now ?? Date.now();
  const id = `room_${randomUUID().slice(0, 8)}`;
  const tokens = { P: newToken(), R: newToken() } as Record<Side, string>;

  const tx = db.transaction(() => {
    db.prepare(
      `insert into rooms (id, topic, anchor_json, hint, state, current_turn, round, max_rounds, created_at, expires_at)
       values (?, ?, ?, ?, 'lobby', null, 0, ?, ?, ?)`,
    ).run(id, input.topic, JSON.stringify(input.anchor), input.hint ?? null, input.maxRounds, now, now + input.ttlMs);

    for (const side of ["P", "R"] as Side[]) {
      db.prepare(
        "insert into sides (room_id, side, token_hash, cursor_seq) values (?, ?, ?, 0)",
      ).run(id, side, hashToken(tokens[side]));
    }
    appendEvent(db, id, "room_created", { topic: input.topic, anchor: input.anchor }, "system", now);
  });
  tx();

  return { room: getRoom(db, id)!, tokens };
}

export function getRoom(db: Database, id: string): Room | null {
  const r = db.prepare("select * from rooms where id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? mapRoom(r) : null;
}

export function resolveToken(db: Database, roomId: string, token: string): Side | null {
  const r = db
    .prepare("select side from sides where room_id = ? and token_hash = ?")
    .get(roomId, hashToken(token)) as { side: Side } | undefined;
  return r?.side ?? null;
}

export function joinRoom(db: Database, roomId: string, token: string): { room: Room; side: Side } | null {
  const side = resolveToken(db, roomId, token);
  if (!side) return null;
  const now = Date.now();
  const prev = db
    .prepare("select joined_at from sides where room_id = ? and side = ?")
    .get(roomId, side) as { joined_at: number | null } | undefined;
  const firstJoin = prev?.joined_at == null;

  db.prepare(
    "update sides set joined_at = coalesce(joined_at, ?), last_seen_at = ? where room_id = ? and side = ?",
  ).run(now, now, roomId, side);

  const before = getRoom(db, roomId);
  if (!before) return null;

  if (before.state === "lobby") {
    const joined = db
      .prepare("select count(*) as n from sides where room_id = ? and joined_at is not null")
      .get(roomId) as { n: number };
    if (joined.n === 2) {
      db.prepare(
        "update rooms set state = 'turn_p', current_turn = 'P', round = 1 where id = ? and state = 'lobby'",
      ).run(roomId);
      appendEvent(db, roomId, "room_started", { round: 1, turn: "P" }, "system", now);
    }
  }

  if (firstJoin) appendEvent(db, roomId, "side_joined", { side }, side, now);
  return { room: getRoom(db, roomId)!, side };
}

export function advanceTurn(db: Database, roomId: string, side: Side, now = Date.now()): boolean {
  const room = getRoom(db, roomId);
  if (!room || room.currentTurn !== side) return false;

  if (side === "P") {
    const r = db
      .prepare(
        "update rooms set current_turn = 'R', state = 'turn_r' where id = ? and current_turn = 'P' and state = 'turn_p'",
      )
      .run(roomId);
    if (r.changes !== 1) return false;
    appendEvent(db, roomId, "turn_started", { turn: "R", round: room.round }, "system", now);
    return true;
  }

  if (room.round >= room.maxRounds) {
    const r = db
      .prepare(
        "update rooms set state = 'needs_human', current_turn = null where id = ? and current_turn = 'R'",
      )
      .run(roomId);
    if (r.changes !== 1) return false;
    appendEvent(db, roomId, "round_limit_reached", { round: room.round }, "system", now);
    return true;
  }

  const r = db
    .prepare(
      "update rooms set current_turn = 'P', state = 'turn_p', round = round + 1 where id = ? and current_turn = 'R' and state = 'turn_r'",
    )
    .run(roomId);
  if (r.changes !== 1) return false;
  appendEvent(db, roomId, "turn_started", { turn: "P", round: room.round + 1 }, "system", now);
  return true;
}
```

- [ ] **Step 6: 跑测试确认通过**

Run: `npx vitest run tests/rooms.test.ts`
Expected: 4 passed

- [ ] **Step 7: 提交**

```bash
git add src/domain/token.ts src/db/events.ts src/db/rooms.ts tests/rooms.test.ts
git commit -m "feat: add rooms, tokens, events and turn locking"
```

---

### Task 5: 卡片提交、证据编号与改立场

**Files:**
- Create: `src/db/cards.ts`
- Test: `tests/cards.test.ts`

**Interfaces:**
- Consumes: `validateCard`、`StoredRow`、`EvidenceInput`、`EvidenceRecord`
- Produces: `saveCard(db, roomId, side, card, round, now?): { evidenceMap: Record<string, string>; result: SubmitResult }`
- Produces: `latestCards(db, roomId): Record<Side, StoredRow[]>`
- Produces: `latestEvidence(db, roomId): Map<string, EvidenceRecord>`
- Produces: `opponentLatestEvidenceCodes(db, roomId, side): string[]`
- Produces: `SubmitResult { outcomeKind: string; text: string; terminal: boolean }`（文本由 Task 7 渲染，这里先存结构化结果）

- [ ] **Step 1: 写测试**

`tests/cards.test.ts`
```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { latestCards, latestEvidence, opponentLatestEvidenceCodes, saveCard } from "../src/db/cards.js";
import { validateCard } from "../src/domain/validate.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
let db: Database;
let roomId: string;
let tokens: { P: string; R: string };

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  tokens = created.tokens;
  joinRoom(db, roomId, tokens.P);
  joinRoom(db, roomId, tokens.R);
});

function card(text: string) {
  const v = validateCard("P", {
    evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
    rows: [
      { kind: "F", key: "F1", text, evidenceRefs: ["e1"] },
      { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
    ],
  });
  if (!v.ok) throw new Error(v.errors.join(","));
  return v.value;
}

describe("cards", () => {
  it("assigns global evidence codes and stores the card", () => {
    const { evidenceMap, result } = saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(evidenceMap.e1).toBe("E1");
    expect(result.terminal).toBe(false);
    const cards = latestCards(db, roomId);
    expect(cards.P.map((r) => r.key)).toEqual(["F1", "C1"]);
    expect(latestEvidence(db, roomId).get("E1")?.content).toBe("点击无变化");
  });

  it("reuses the same code for identical evidence", () => {
    saveCard(db, roomId, "P", card("点击无提示"), 1);
    const second = saveCard(db, roomId, "R", card("点击无提示"), 1);
    expect(second.evidenceMap.e1).toBe("E1");
  });

  it("is idempotent for the same payload", () => {
    const first = saveCard(db, roomId, "P", card("点击无提示"), 1);
    const again = saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(again.result).toEqual(first.result);
    const n = db.prepare("select count(*) as n from cards where room_id = ?").get(roomId) as { n: number };
    expect(n.n).toBe(1);
  });

  it("lists opponent evidence codes from the latest card", () => {
    saveCard(db, roomId, "P", card("点击无提示"), 1);
    expect(opponentLatestEvidenceCodes(db, roomId, "R")).toEqual(["E1"]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/cards.test.ts`
Expected: FAIL，`Cannot find module '../src/db/cards.js'`

- [ ] **Step 3: 写 `src/db/cards.ts`**

```ts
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
  const tx = db.transaction(() => {
    for (const e of card.evidence) {
      evidenceMap[e.ref] = findOrCreateEvidence(db, roomId, side, round, e);
    }
    const storedRows = card.rows.map((r) => ({
      ...r,
      evidence: r.evidence.map((ref) => evidenceMap[ref] ?? ref),
    }));
    const result: SubmitResult = { outcomeKind: "pending", terminal: false, detail: null };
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
  return { evidenceMap, result: { outcomeKind: "pending", terminal: false, detail: null } };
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
    rows.map((r) => [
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
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/cards.test.ts`
Expected: 4 passed

- [ ] **Step 5: 提交**

```bash
git add src/db/cards.ts tests/cards.test.ts
git commit -m "feat: add card storage, evidence numbering and idempotency"
```

---

### Task 6: 等待、超时与提交编排

**Files:**
- Create: `src/domain/turn.ts`
- Test: `tests/turn.test.ts`

**Interfaces:**
- Consumes: `getRoom`、`joinRoom`、`advanceTurn`、`latestCards`、`latestEvidence`、`saveCard`、`recordResult`、`reconcile`、`appendEvent`
- Produces: `submitCard(db, roomId, side, input, now?): SubmitOutcome`
- Produces: `waitForTurn(db, roomId, side, timeoutMs): Promise<"turn" | "terminal" | "idle">`
- Produces: `SubmitOutcome { ok: boolean; outcome: Outcome; text: string; evidenceMap: Record<string, string> }`

- [ ] **Step 1: 写测试**

`tests/turn.test.ts`
```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom, getRoom } from "../src/db/rooms.js";
import { submitCard, waitForTurn } from "../src/domain/turn.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
let db: Database;
let roomId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  joinRoom(db, roomId, created.tokens.P);
  joinRoom(db, roomId, created.tokens.R);
});

const card = (text: string) => ({
  evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" }],
  rows: [
    { kind: "F" as const, key: "F1", text, evidenceRefs: ["e1"] },
    { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1"] },
  ],
});

describe("turn orchestration", () => {
  it("rejects submission out of turn", () => {
    const r = submitCard(db, roomId, "R", card("点击无提示"), 1);
    expect(r.ok).toBe(false);
    expect(r.text).toContain("现在不是你说话");
  });

  it("records the card and passes the turn", () => {
    const r = submitCard(db, roomId, "P", card("点击无提示"), 1);
    expect(r.ok).toBe(true);
    expect(r.outcome.kind).toBe("single_sided");
    expect(getRoom(db, roomId)?.currentTurn).toBe("R");
  });

  it("reaches aligned when both sides submit the same card", () => {
    submitCard(db, roomId, "P", card("点击无提示"), 1);
    const r = submitCard(db, roomId, "R", card("点击无提示"), 1);
    expect(r.outcome.kind).toBe("aligned");
    expect(getRoom(db, roomId)?.state).toBe("agreed");
  });

  it("keeps the turn when the card is invalid", () => {
    const r = submitCard(db, roomId, "P", { rows: [], evidence: [] });
    expect(r.ok).toBe(true);
    expect(r.outcome.kind).toBe("invalid");
    expect(getRoom(db, roomId)?.currentTurn).toBe("P");
  });

  it("times out and returns idle", async () => {
    const res = await waitForTurn(db, roomId, "R", 150);
    expect(res).toBe("idle");
  });

  it("returns immediately when it is my turn", async () => {
    const res = await waitForTurn(db, roomId, "P", 1000);
    expect(res).toBe("turn");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/turn.test.ts`
Expected: FAIL，`Cannot find module '../src/domain/turn.js'`

- [ ] **Step 3: 写 `src/domain/turn.ts`**

```ts
import type { Database } from "better-sqlite3";
import type { EvidenceInput, RowInput, Side } from "./types.js";
import { getRoom, advanceTurn } from "../db/rooms.js";
import { latestCards, latestEvidence, opponentLatestEvidenceCodes, recordResult, saveCard } from "../db/cards.js";
import { appendEvent } from "../db/events.js";
import { reconcile, type Outcome } from "./reconcile.js";
import { validateCard } from "./validate.js";

export interface SubmitOutcome {
  ok: boolean;
  outcome: Outcome | { kind: "wrong_turn" } | { kind: "card_invalid"; errors: string[] };
  text: string;
  evidenceMap: Record<string, string>;
}

const TERMINAL = new Set(["agreed", "needs_human", "abandoned"]);

export function submitCard(
  db: Database,
  roomId: string,
  side: Side,
  input: { rows?: RowInput[]; evidence?: EvidenceInput[] },
  now = Date.now(),
): SubmitOutcome {
  const room = getRoom(db, roomId);
  if (!room) return { ok: false, outcome: { kind: "wrong_turn" }, text: "房间不存在", evidenceMap: {} };
  if (room.currentTurn !== side || TERMINAL.has(room.state))
    return { ok: false, outcome: { kind: "wrong_turn" }, text: "现在不是你说话，请调用 debate_wait", evidenceMap: {} };

  const validated = validateCard(side, input);
  if (!validated.ok) {
    appendEvent(db, roomId, "card_rejected", { side, errors: validated.errors }, side, now);
    return {
      ok: true,
      outcome: { kind: "invalid", side, errors: validated.errors },
      text: validated.errors.join("\n"),
      evidenceMap: {},
    };
  }

  const { evidenceMap } = saveCard(db, roomId, side, validated.value, room.round, now);
  appendEvent(db, roomId, "card_posted", { side, round: room.round, rows: validated.value.rows }, side, now);

  const cards = latestCards(db, roomId);
  const result = reconcile({
    anchorMismatch: false,
    cards,
    evidence: latestEvidence(db, roomId),
  });

  appendEvent(db, roomId, "reconciled", { side, outcome: result.outcome, rows: result.rows }, "system", now);
  recordResult(db, roomId, side, room.round, {
    outcomeKind: result.outcome.kind,
    terminal: ["aligned", "needs_human", "unreachable", "norm_gap", "different_question"].includes(result.outcome.kind),
    detail: result.outcome,
  });

  const terminal = ["aligned", "unreachable", "norm_gap", "different_question"].includes(result.outcome.kind);
  if (terminal) {
    const state = result.outcome.kind === "aligned" ? "agreed" : "needs_human";
    db.prepare("update rooms set state = ?, current_turn = null where id = ? and state in ('turn_p','turn_r')").run(state, roomId);
    appendEvent(db, roomId, state === "agreed" ? "agreed" : "needs_human", { outcome: result.outcome }, "system", now);
    return { ok: true, outcome: result.outcome, text: "", evidenceMap };
  }

  if (result.outcome.kind === "invalid" || result.outcome.kind === "bad_derivation") {
    return { ok: true, outcome: result.outcome, text: "", evidenceMap };
  }

  advanceTurn(db, roomId, side, now);
  return { ok: true, outcome: result.outcome, text: "", evidenceMap };
}

export async function waitForTurn(
  db: Database,
  roomId: string,
  side: Side,
  timeoutMs: number,
  pollMs = 100,
): Promise<"turn" | "terminal" | "idle"> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const room = getRoom(db, roomId);
    if (!room) return "terminal";
    if (TERMINAL.has(room.state)) return "terminal";
    if (room.currentTurn === side) return "turn";
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return "idle";
}

export function concede(
  db: Database,
  roomId: string,
  side: Side,
  citedIds: string[],
  input: { rows?: RowInput[]; evidence?: EvidenceInput[] },
  now = Date.now(),
): SubmitOutcome {
  const allowed = new Set(opponentLatestEvidenceCodes(db, roomId, side));
  if (citedIds.length === 0) {
    return {
      ok: false,
      outcome: { kind: "wrong_turn" },
      text: "拒绝：concede 必须引用对方新增的依据编号。若只是补充信息，请用 debate_post。",
      evidenceMap: {},
    };
  }
  const invalid = citedIds.filter((id) => !allowed.has(id));
  if (invalid.length) {
    return {
      ok: false,
      outcome: { kind: "wrong_turn" },
      text: `拒绝：concede 引用的 ${invalid.join("、")} 不存在于对方最新一轮。可用编号：${[...allowed].join(" ") || "（无）"}`,
      evidenceMap: {},
    };
  }
  return submitCard(db, roomId, side, input, now);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `npx vitest run tests/turn.test.ts`
Expected: 6 passed

- [ ] **Step 5: 提交**

```bash
git add src/domain/turn.ts tests/turn.test.ts
git commit -m "feat: orchestrate submissions, waiting and concede rule"
```

---

### Task 7: MCP 工具与 HTTP 挂载

**Files:**
- Create: `src/mcp/text.ts`
- Create: `src/mcp/server.ts`
- Create: `src/http/mcp.ts`
- Create: `src/http/server.ts`
- Test: `tests/mcp.test.ts`

**Interfaces:**
- Consumes: Task 4–6 的所有导出
- Produces: `buildMcpServer(ctx: ToolContext): McpServer`
- Produces: `handleMcp(req, res, deps): Promise<void>`
- Produces: `createNodeServer(app: Hono, deps): { listen(): Promise<void>; close(): Promise<void>; port: number }`

- [ ] **Step 1: 写测试**

`tests/mcp.test.ts`
```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { renderBrief, renderOutcome } from "../src/mcp/text.js";
import { submitCard } from "../src/domain/turn.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
let db: Database;
let roomId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "无反馈点击是否算 bug", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  joinRoom(db, roomId, created.tokens.P);
  joinRoom(db, roomId, created.tokens.R);
});

describe("mcp text", () => {
  it("renders a brief with the topic and anchor", () => {
    const text = renderBrief(db, roomId, "P");
    expect(text).toContain("无反馈点击是否算 bug");
    expect(text).toContain("commit c");
    expect(text).toContain("L1");
  });

  it("renders an aligned outcome", () => {
    const card = {
      evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" }],
      rows: [
        { kind: "F" as const, key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1"] },
      ],
    };
    submitCard(db, roomId, "P", card);
    const r = submitCard(db, roomId, "R", card);
    const text = renderOutcome(db, roomId, "R", r.outcome, r.evidenceMap);
    expect(text).toContain("已达成一致");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/mcp.test.ts`
Expected: FAIL，`Cannot find module '../src/mcp/text.js'`

- [ ] **Step 3: 写 `src/mcp/text.ts`**

```ts
import type { Database } from "better-sqlite3";
import type { Side } from "../domain/types.js";
import type { Outcome } from "../domain/reconcile.js";
import { getRoom } from "../db/rooms.js";
import { latestCards, latestEvidence } from "../db/cards.js";

const LEVEL_NAMES: Record<string, string> = {
  L1: "PRD", L2: "技术方案", L3: "团队约定", L4: "行业惯例", L5: "个人判断",
};

export function renderBrief(db: Database, roomId: string, side: Side): string {
  const room = getRoom(db, roomId);
  if (!room) return "房间不存在";
  return [
    `议题：${room.topic}`,
    `锚点：${room.anchor.repo} · ${room.anchor.branch} · ${room.anchor.commit} · ${room.anchor.env}${room.anchor.client ? ` · ${room.anchor.client}` : ""}`,
    `你是：${side === "P" ? "P 发起方" : "R 应对方"}`,
    `轮次上限：${room.maxRounds}`,
    "",
    "行格式：F 事实（依据 code/repro/log/test/screen）、N 规范（依据 doc，等级 L1-L5）、C 结论（用 derives 指向 F/N）。",
    "拿不到的材料标 no-access，不要用默认标准替代。",
    "流程：debate_wait → 读对方 → debate_post；只有对方新增依据时才能用 debate_concede。",
  ].join("\n");
}

export function renderOutcome(
  db: Database,
  roomId: string,
  side: Side,
  outcome: Outcome | { kind: string },
  evidenceMap: Record<string, string>,
): string {
  const room = getRoom(db, roomId);
  const mapText = Object.entries(evidenceMap)
    .map(([ref, code]) => `${ref} → ${code}`)
    .join("，");

  switch (outcome.kind) {
    case "aligned":
      return ["已达成一致。", `依据编号：${mapText || "无"}`, "房间已关闭，无需再提交。"].join("\n");
    case "fact_gap":
      return [
        `事实分歧：${(outcome as { keys: string[] }).keys.join("、")}`,
        `依据编号：${mapText || "无"}`,
        "请双方核对同一锚点下的实际行为，回填证据后重新提交。",
      ].join("\n");
    case "norm_gap":
      return [
        `规范分歧：${(outcome as { keys: string[] }).keys.join("、")}`,
        "两份依据打架，已冻结等待人工裁决。",
      ].join("\n");
    case "unreachable":
      return [
        `有一方无权访问：${(outcome as { keys: string[] }).keys.join("、")}`,
        "已转人工。不要再用默认标准推断。",
      ].join("\n");
    case "different_question":
      return "版本锚点不一致，这不是同一道题。请先对齐仓库、分支、commit 与环境。";
    case "invalid":
      return ["卡片被拒绝：", ...(outcome as { errors: string[] }).errors, "请修正后重新 debate_post。"].join("\n");
    case "bad_derivation":
      return [
        `结论行无法由已确认的事实与规范推出：${(outcome as { keys: string[] }).keys.join("、")}`,
        "请重写结论行，或补上缺失的 F/N 行。",
      ].join("\n");
    case "single_sided":
      return [
        `以下行只有一方提交：${(outcome as { keys: string[] }).keys.join("、")}`,
        "请对齐这些行，或由提交方撤回。",
      ].join("\n");
    case "card_invalid":
      return ["卡片格式有误：", ...(outcome as { errors: string[] }).errors].join("\n");
    default:
      return renderStatusText(db, roomId, side);
  }
}

export function renderStatusText(db: Database, roomId: string, side: Side): string {
  const room = getRoom(db, roomId);
  if (!room) return "房间不存在";
  const cards = latestCards(db, roomId);
  const evidence = latestEvidence(db, roomId);
  const lines = [
    `状态：${room.state}${room.currentTurn ? `，轮到 ${room.currentTurn}` : ""}，第 ${room.round}/${room.maxRounds} 轮`,
  ];
  for (const s of ["P", "R"] as Side[]) {
    if (!cards[s].length) continue;
    lines.push(`${s} 的卡片：`);
    for (const row of cards[s]) {
      const codes = row.evidence.map((c) => `${c}(${evidence.get(c)?.level ? LEVEL_NAMES[evidence.get(c)!.level!] : evidence.get(c)?.type ?? "?"})`);
      lines.push(`  ${row.key} ${row.text}${codes.length ? ` [${codes.join(" ")}]` : ""}`);
    }
  }
  return lines.join("\n");
}
```

- [ ] **Step 4: 写 `src/mcp/server.ts`**

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import type { Side } from "../domain/types.js";
import { getRoom } from "../db/rooms.js";
import { concede, submitCard, waitForTurn } from "../domain/turn.js";
import { renderBrief, renderOutcome, renderStatusText } from "./text.js";

export interface ToolContext {
  db: Database;
  config: Config;
  roomId: string;
  side: Side;
}

const rowSchema = z.object({
  kind: z.enum(["F", "N", "C"]),
  key: z.string(),
  text: z.string(),
  evidenceRefs: z.array(z.string()).optional(),
  level: z.enum(["L1", "L2", "L3", "L4", "L5"]).optional(),
  status: z.enum(["assert", "no-access"]).optional(),
  derives: z.array(z.string()).optional(),
});

const evidenceSchema = z.object({
  ref: z.string(),
  type: z.enum(["code", "repro", "log", "test", "doc", "screen"]),
  locator: z.string(),
  content: z.string(),
  level: z.enum(["L1", "L2", "L3", "L4", "L5"]).optional(),
});

export function buildMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: "debate", version: "0.1.0" });

  server.registerTool(
    "debate_brief",
    {
      title: "读取议题与规则",
      description: "返回议题、锚点、你的角色和对账规则。加入房间后先调用一次。",
      inputSchema: {},
    },
    async () => ({
      content: [{ type: "text", text: renderBrief(ctx.db, ctx.roomId, ctx.side) }],
    }),
  );

  server.registerTool(
    "debate_wait",
    {
      title: "等待轮次",
      description: "阻塞直到轮到你或辩论结束。返回对方新增的依据。",
      inputSchema: {},
    },
    async () => {
      const state = await waitForTurn(ctx.db, ctx.roomId, ctx.side, ctx.config.waitTimeoutMs);
      if (state === "idle")
        return { content: [{ type: "text", text: `暂时没有轮到你。\n${renderStatusText(ctx.db, ctx.roomId, ctx.side)}\n可继续调用 debate_wait。` }] };
      if (state === "terminal")
        return { content: [{ type: "text", text: `辩论已结束。\n${renderStatusText(ctx.db, ctx.roomId, ctx.side)}` }] };
      return { content: [{ type: "text", text: `【轮到你了 · ${ctx.side}】\n${renderStatusText(ctx.db, ctx.roomId, ctx.side)}` }] };
    },
  );

  server.registerTool(
    "debate_post",
    {
      title: "提交主张卡",
      description: "提交你方当前立场的完整快照。rows 为 F/N/C 行，evidence 为编号前的本地证据。",
      inputSchema: { rows: z.array(rowSchema), evidence: z.array(evidenceSchema).optional() },
    },
    async ({ rows, evidence }) => {
      const r = submitCard(ctx.db, ctx.roomId, ctx.side, { rows, evidence });
      if (!r.ok) return { content: [{ type: "text", text: r.text }], isError: true };
      return { content: [{ type: "text", text: renderOutcome(ctx.db, ctx.roomId, ctx.side, r.outcome, r.evidenceMap) }] };
    },
  );

  server.registerTool(
    "debate_concede",
    {
      title: "改立场",
      description: "引用对方最新一轮的依据编号并提交修正后的卡片。编号不存在会被拒绝。",
      inputSchema: {
        cited_ids: z.array(z.string()),
        rows: z.array(rowSchema),
        evidence: z.array(evidenceSchema).optional(),
      },
    },
    async ({ cited_ids, rows, evidence }) => {
      const r = concede(ctx.db, ctx.roomId, ctx.side, cited_ids, { rows, evidence });
      if (!r.ok) return { content: [{ type: "text", text: r.text }], isError: true };
      return { content: [{ type: "text", text: renderOutcome(ctx.db, ctx.roomId, ctx.side, r.outcome, r.evidenceMap) }] };
    },
  );

  server.registerTool(
    "debate_status",
    {
      title: "查看状态",
      description: "立即返回当前对账状态，不阻塞。",
      inputSchema: {},
    },
    async () => {
      const room = getRoom(ctx.db, ctx.roomId);
      if (!room) return { content: [{ type: "text", text: "房间不存在" }], isError: true };
      return { content: [{ type: "text", text: renderStatusText(ctx.db, ctx.roomId, ctx.side) }] };
    },
  );

  return server;
}
```

- [ ] **Step 5: 写 `src/http/mcp.ts`**

```ts
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Database } from "better-sqlite3";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Config } from "../config.js";
import { joinRoom } from "../db/rooms.js";
import { buildMcpServer } from "../mcp/server.js";

export async function handleMcp(
  req: IncomingMessage,
  res: ServerResponse,
  deps: { db: Database; config: Config },
): Promise<void> {
  const url = new URL(req.url ?? "/", deps.config.baseUrl);
  const roomId = url.searchParams.get("room") ?? "";
  const token = url.searchParams.get("token") ?? "";
  const joined = joinRoom(deps.db, roomId, token);
  if (!joined) {
    res.statusCode = 401;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "房间或 token 无效" }));
    return;
  }
  const side = joined.side;

  const server = buildMcpServer({ db: deps.db, config: deps.config, roomId, side });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  await transport.handleRequest(req, res);
}
```

- [ ] **Step 6: 写 `src/http/server.ts`**

```ts
import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import type { Hono } from "hono";

export interface AppServer {
  listen(port: number): Promise<void>;
  port(): number;
  close(): Promise<void>;
}

export function createNodeServer(
  app: Hono,
  onMcp: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>,
): AppServer {
  const listener = getRequestListener(app.fetch);
  const server = createServer((req, res) => {
    if ((req.url ?? "").startsWith("/mcp")) {
      void onMcp(req, res).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
      return;
    }
    listener(req, res);
  });
  return {
    listen: (port) => new Promise((resolve) => server.listen(port, () => resolve())),
    port: () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return 0;
      return addr.port;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
```

- [ ] **Step 7: 跑测试确认通过**

Run: `npx vitest run tests/mcp.test.ts`
Expected: 2 passed

- [ ] **Step 8: 提交**

```bash
git add src/mcp/text.ts src/mcp/server.ts src/http/mcp.ts src/http/server.ts tests/mcp.test.ts
git commit -m "feat: add MCP tools and node server mounting"
```

---

### Task 8: 页面路由与 SSE 时间线

**Files:**
- Create: `src/views/layout.tsx`
- Create: `src/views/create.tsx`
- Create: `src/views/room.tsx`
- Create: `src/views/board.tsx`
- Create: `src/http/pages.tsx`
- Create: `src/app.ts`
- Create: `src/index.ts`
- Test: `tests/pages.test.ts`

**Interfaces:**
- Consumes: `createRoom`、`getRoom`、`listEvents`、`latestCards`、`latestEvidence`
- Produces: `createApp(deps: { db; config }): Hono`
- Produces: 路由 `GET /`、`POST /rooms`、`GET /room/:id`、`GET /room/:id/board`、`GET /room/:id/events`

- [ ] **Step 1: 写测试**

`tests/pages.test.ts`
```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";

let db: Database;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDatabase(":memory:");
  app = createApp({ db, config: { ...loadConfig({}), dbPath: ":memory:" } });
});

describe("pages", () => {
  it("renders the create form", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("开房间");
    expect(html).toContain("议题");
  });

  it("creates a room and redirects with tokens in the fragment", async () => {
    const body = new URLSearchParams({
      topic: "无反馈点击是否算 bug",
      repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging",
    });
    const res = await app.request("/rooms", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
    });
    expect(res.status).toBe(303);
    const location = res.headers.get("location") ?? "";
    expect(location).toMatch(/\/room\/room_[a-f0-9]+\#p=/);
  });

  it("renders a room page", async () => {
    const created = await app.request("/rooms", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ topic: "t", repo: "r", branch: "b", commit: "c", env: "e" }),
    });
    const location = created.headers.get("location")!;
    const roomId = location.split("?")[0]!.split("#")[0]!.replace("/room/", "");
    const res = await app.request(`/room/${roomId}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("等待接入");
    expect(html).toContain("时间线");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/pages.test.ts`
Expected: FAIL，`Cannot find module '../src/app.js'`

- [ ] **Step 3: 写 `src/views/layout.tsx`**

```tsx
import type { Child } from "hono/jsx";

export function Layout(props: { title: string; children: Child }) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title}</title>
        <link rel="stylesheet" href="/public/styles.css" />
      </head>
      <body>
        <header class="topbar">
          <span class="brand">debate</span>
          <span class="online"><i class="dot" /> 服务在线</span>
        </header>
        {props.children}
        <script src="/public/room.js" defer />
      </body>
    </html>
  );
}
```

- [ ] **Step 4: 写 `src/views/create.tsx`**

```tsx
import { Layout } from "./layout.js";

export function CreatePage() {
  return (
    <Layout title="新建辩论 · debate">
      <main class="create">
        <h1>开一个房间</h1>
        <p class="lede">填议题和版本锚点。两个 agent 接入后自动开始。</p>
        <form method="post" action="/rooms">
          <label>议题<input name="topic" required placeholder="无反馈点击是否算 bug" /></label>
          <div class="row">
            <label>仓库<input name="repo" required placeholder="web-x" /></label>
            <label>分支<input name="branch" required placeholder="feat/login" /></label>
          </div>
          <div class="row">
            <label>commit<input name="commit" required placeholder="3f2a1c" /></label>
            <label>环境<input name="env" required placeholder="staging" /></label>
            <label>客户端<input name="client" placeholder="iOS 17" /></label>
          </div>
          <label>我方方向（可选）
            <textarea name="hint" rows={3} placeholder="仅供你的 agent 参考，不进对账" />
          </label>
          <button type="submit">开房间 ▸</button>
        </form>
      </main>
    </Layout>
  );
}
```

- [ ] **Step 5: 写 `src/views/board.tsx`**

```tsx
import type { EvidenceRecord, Room, Side, StoredRow } from "../domain/types.js";

const MARK: Record<string, string> = {
  agree: "■", conflict: "▲", unreachable: "!", single_sided: "○", pending: "○",
};

export function Board(props: {
  room: Room;
  cards: Record<Side, StoredRow[]>;
  evidence: Map<string, EvidenceRecord>;
  status: Record<string, string>;
  presence: Record<Side, boolean>;
}) {
  const sides: Side[] = ["P", "R"];
  return (
    <div class="board">
      {sides.map((side) => (
        <section class={`column ${side === "P" ? "p" : "r"}`} data-side={side}>
          <header class="colhead">
            <span class="role">{side === "P" ? "P · 我方" : "R · 对方"}</span>
            <span class={`presence ${props.presence[side] ? "on" : "off"}`}>
              {props.presence[side] ? "✓ 已接入" : "○ 等待接入"}
            </span>
          </header>
          {!props.presence[side] && (
            <div class="join-card">
              <p>把接入命令交给这一侧的 AI</p>
              <pre class="copy" data-copy={`${side.toLowerCase()}`}>等待读取本机凭据…</pre>
              <button type="button" data-copy-btn={side.toLowerCase()}>复制</button>
            </div>
          )}
          <ol class="rows">
            {props.cards[side].map((row) => {
              const st = props.status[row.key] ?? "pending";
              return (
                <li class={`row ${st}`} data-key={row.key} data-status={st}>
                  <span class="mark">{MARK[st]}</span>
                  <span class="kind">{row.kind}</span>
                  <span class="key">{row.key}</span>
                  <span class="text">{row.text}</span>
                  {row.evidence.map((code) => (
                    <button type="button" class="ev" data-ev={code} title={props.evidence.get(code)?.locator}>
                      ⌗ {code}
                    </button>
                  ))}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <div class="spine" aria-hidden="true" />
    </div>
  );
}
```

- [ ] **Step 6: 写 `src/views/room.tsx`**

```tsx
import type { EvidenceRecord, Room, Side, StoredRow } from "../domain/types.js";
import { Layout } from "./layout.js";
import { Board } from "./board.js";

export function RoomPage(props: {
  room: Room;
  cards: Record<Side, StoredRow[]>;
  evidence: Map<string, EvidenceRecord>;
  status: Record<string, string>;
  presence: Record<Side, boolean>;
  verdict: { kind: string; question: string; options: unknown } | null;
}) {
  const { room } = props;
  const turn = room.currentTurn ? `${room.currentTurn} 该说话` : "等待";
  return (
    <Layout title={`${room.topic} · debate`}>
      <main class="room" data-room={room.id} data-state={room.state}>
        <header class="roomhead">
          <span class="roomid">{room.id}</span>
          <h1>{room.topic}</h1>
          <span class="turn"><i class="dot live" /> {turn}</span>
          <span class="round">第 {room.round}/{room.maxRounds} 轮</span>
        </header>
        <div id="board" data-after="0">
          <Board
            room={props.room}
            cards={props.cards}
            evidence={props.evidence}
            status={props.status}
            presence={props.presence}
          />
        </div>
        <footer class="timeline" id="timeline">
          <span class="tick">▏</span><span class="muted">时间线</span>
        </footer>
        <div class="modal" id="verdict" hidden>
          <div class="modal-body" id="verdict-body" />
        </div>
      </main>
    </Layout>
  );
}
```

- [ ] **Step 7: 写 `src/http/pages.tsx`**

```tsx
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import { createRoom, getRoom } from "../db/rooms.js";
import { listEvents } from "../db/events.js";
import { latestCards, latestEvidence } from "../db/cards.js";
import { CreatePage } from "../views/create.js";
import { RoomPage } from "../views/room.js";
import { Board } from "../views/board.js";
import type { Side } from "../domain/types.js";

export function pageRoutes(deps: { db: Database; config: Config }) {
  const app = new Hono();

  app.get("/", (c) => c.html(<CreatePage />));

  app.post("/rooms", async (c) => {
    const form = await c.req.parseBody();
    const { room, tokens } = createRoom(deps.db, {
      topic: String(form.topic ?? "").trim() || "未命名议题",
      anchor: {
        repo: String(form.repo ?? ""), branch: String(form.branch ?? ""),
        commit: String(form.commit ?? ""), env: String(form.env ?? ""),
        client: form.client ? String(form.client) : undefined,
      },
      hint: form.hint ? String(form.hint) : undefined,
      maxRounds: deps.config.maxRounds,
      ttlMs: deps.config.roomTtlMs,
    });
    return c.redirect(`/room/${room.id}#p=${tokens.P}&r=${tokens.R}`, 303);
  });

  function boardData(roomId: string) {
    const room = getRoom(deps.db, roomId)!;
    const events = listEvents(deps.db, roomId, 0);
    const status: Record<string, string> = {};
    for (const e of events) {
      if (e.type === "reconciled") {
        const payload = e.payload as { rows?: Array<{ key: string; status: string }> };
        for (const r of payload.rows ?? []) status[r.key] = r.status;
      }
    }
    const presence = { P: false, R: false } as Record<Side, boolean>;
    for (const e of events) {
      if (e.type === "side_joined") presence[(e.payload as { side: Side }).side] = true;
    }
    return { room, cards: latestCards(deps.db, roomId), evidence: latestEvidence(deps.db, roomId), status, presence };
  }

  app.get("/room/:id", (c) => {
    const room = getRoom(deps.db, c.req.param("id"));
    if (!room) return c.notFound();
    const data = boardData(room.id);
    return c.html(<RoomPage {...data} verdict={null} />);
  });

  app.get("/room/:id/board", (c) => {
    const room = getRoom(deps.db, c.req.param("id"));
    if (!room) return c.notFound();
    const data = boardData(room.id);
    return c.html(<Board {...data} />);
  });

  app.get("/room/:id/events", (c) => {
    const roomId = c.req.param("id");
    if (!getRoom(deps.db, roomId)) return c.notFound();
    const header = c.req.header("last-event-id");
    let after = Number(header ?? c.req.query("after") ?? 0);
    return streamSSE(c, async (stream) => {
      while (true) {
        const events = listEvents(deps.db, roomId, after);
        for (const e of events) {
          after = e.seq;
          await stream.writeSSE({ id: String(e.seq), event: e.type, data: JSON.stringify(e) });
        }
        const room = getRoom(deps.db, roomId);
        if (!room || ["agreed", "needs_human", "abandoned"].includes(room.state)) {
          await stream.writeSSE({ event: "closed", data: "{}" });
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    });
  });

  return app;
}
```

- [ ] **Step 8: 写 `src/app.ts`**

```ts
import { Hono } from "hono";
import type { Database } from "better-sqlite3";
import type { Config } from "./config.js";
import { pageRoutes } from "./http/pages.js";

export function createApp(deps: { db: Database; config: Config }) {
  const app = new Hono();
  app.route("/", pageRoutes(deps));
  return app;
}
```

- [ ] **Step 9: 写 `src/index.ts`**

```ts
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/db.js";
import { createApp } from "./app.js";
import { createNodeServer } from "./http/server.js";
import { handleMcp } from "./http/mcp.js";

const config = loadConfig();
if (!config.dbPath.includes(":memory:")) mkdirSync(dirname(config.dbPath), { recursive: true });
const db = openDatabase(config.dbPath);
const app = createApp({ db, config });
const server = createNodeServer(app, (req, res) => handleMcp(req, res, { db, config }));

await server.listen(config.port);
console.log(`debate listening on ${config.baseUrl}`);
```

- [ ] **Step 10: 跑测试确认通过**

Run: `npx vitest run tests/pages.test.ts`
Expected: 3 passed

- [ ] **Step 11: 提交**

```bash
git add src/views src/http/pages.tsx src/app.ts src/index.ts tests/pages.test.ts
git commit -m "feat: add create/room pages and SSE timeline"
```

---

### Task 9: 人工动作、导出与过期

**Files:**
- Create: `src/domain/verdict.ts`
- Create: `src/domain/export.ts`
- Create: `src/domain/expiry.ts`
- Create: `src/http/human.ts`
- Modify: `src/db/events.ts`（新增 `latestOutcome`）
- Modify: `src/views/room.tsx`（弹窗结构）
- Modify: `src/http/pages.tsx`（挂载 human 路由）
- Modify: `src/index.ts`（定时清理过期房间）
- Test: `tests/human.test.ts`
- Test: `tests/export.test.ts`

**Interfaces:**
- Produces: `buildNormOptions(keys, evidence): { question, options }`
- Produces: `exportMarkdown(db, roomId): string`
- Produces: `latestOutcome(db, roomId): { kind: string; keys?: string[] } | null`
- Produces: `expireRooms(db, now?): number`
- Produces: `POST /room/:id/human`（要求 `x-debate-token`）、`GET /room/:id/verdict`、`GET /room/:id/export`

- [ ] **Step 1: 写测试**

`tests/export.test.ts`
```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { submitCard } from "../src/domain/turn.js";
import { exportMarkdown } from "../src/domain/export.js";

const anchor = { repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" };
let db: Database;
let roomId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "无反馈点击是否算 bug", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  joinRoom(db, roomId, created.tokens.P);
  joinRoom(db, roomId, created.tokens.R);
});

describe("export", () => {
  it("contains topic, anchor, rows, evidence and events", () => {
    const card = {
      evidence: [{ ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" }],
      rows: [
        { kind: "F" as const, key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1"] },
      ],
    };
    submitCard(db, roomId, "P", card);
    submitCard(db, roomId, "R", { ...card, rows: [{ ...card.rows[0]!, kind: "F", key: "F2" }] });
    const md = exportMarkdown(db, roomId);
    expect(md).toContain("无反馈点击是否算 bug");
    expect(md).toContain("feat/login");
    expect(md).toContain("E1");
    expect(md).toContain("时间线");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `npx vitest run tests/export.test.ts`
Expected: FAIL

- [ ] **Step 3: 写 `src/domain/export.ts`**

```ts
import type { Database } from "better-sqlite3";
import { getRoom } from "../db/rooms.js";
import { latestCards, latestEvidence } from "../db/cards.js";
import { listEvents } from "../db/events.js";

export function exportMarkdown(db: Database, roomId: string): string {
  const room = getRoom(db, roomId);
  if (!room) return "# 房间不存在\n";
  const cards = latestCards(db, roomId);
  const evidence = latestEvidence(db, roomId);
  const events = listEvents(db, roomId, 0);
  const substituted = new Set(
    events
      .filter((e) => e.type === "human_substituted")
      .map((e) => (e.payload as { side: "P" | "R" }).side),
  );

  const lines: string[] = [
    `# ${room.topic}`,
    "",
    `- 房间：${room.id}`,
    `- 锚点：${room.anchor.repo} · ${room.anchor.branch} · ${room.anchor.commit} · ${room.anchor.env}${room.anchor.client ? ` · ${room.anchor.client}` : ""}`,
    `- 状态：${room.state}`,
    `- 轮次：${room.round}/${room.maxRounds}`,
    "",
    "## 最终卡片",
    "",
  ];

  for (const side of ["P", "R"] as const) {
    lines.push(`### ${side}${substituted.has(side) ? "（由人代填，非该侧 AI 签署）" : ""}`, "");
    for (const row of cards[side]) {
      lines.push(`- ${row.key} ${row.text}${row.evidence.length ? ` [${row.evidence.join(" ")}]` : ""}`);
    }
    lines.push("");
  }

  lines.push("## 依据清单", "");
  for (const e of evidence.values()) {
    lines.push(`- ${e.code} · ${e.type} · ${e.locator}${e.level ? ` · ${e.level}` : ""} — ${e.content}`);
  }

  lines.push("", "## 时间线", "");
  for (const e of events) {
    lines.push(`- ${new Date(e.ts).toISOString()} · ${e.type} · ${e.actor}`);
  }

  return lines.join("\n") + "\n";
}
```

- [ ] **Step 4: 写 `src/domain/verdict.ts`**

```ts
import type { EvidenceRecord } from "./types.js";

const LEVEL_ORDER = ["L1", "L2", "L3", "L4", "L5"];

export function buildNormOptions(
  keys: string[],
  evidence: Map<string, EvidenceRecord>,
): { question: string; options: Array<{ key: string; label: string; level?: string; needsReason: boolean }> } {
  const options = [...evidence.values()]
    .filter((e) => e.type === "doc")
    .sort((a, b) => LEVEL_ORDER.indexOf(a.level ?? "L5") - LEVEL_ORDER.indexOf(b.level ?? "L5"))
    .map((e) => ({
      key: e.code,
      label: `${e.content}（${e.level ?? "L5"} · ${e.locator}）`,
      level: e.level,
      needsReason: false,
    }));
  const top = options[0]?.level ?? "L5";
  for (const o of options) o.needsReason = LEVEL_ORDER.indexOf(o.level ?? "L5") > LEVEL_ORDER.indexOf(top);
  return {
    question: `${keys.join("、")} 应采用哪份依据？`,
    options,
  };
}
```

- [ ] **Step 5: 扩展事件查询、新增过期清理与人工路由测试**

在 `src/db/events.ts` 末尾追加：

```ts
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
```

新建 `src/domain/expiry.ts`：

```ts
import type { Database } from "better-sqlite3";
import { appendEvent } from "../db/events.js";

export function expireRooms(db: Database, now = Date.now()): number {
  const rows = db
    .prepare("select id from rooms where expires_at <= ? and state in ('lobby','turn_p','turn_r')")
    .all(now) as Array<{ id: string }>;
  for (const r of rows) {
    db.prepare("update rooms set state = 'abandoned', current_turn = null where id = ?").run(r.id);
    appendEvent(db, r.id, "expired", {}, "system", now);
  }
  return rows.length;
}
```

新建 `tests/human.test.ts`：

```ts
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, getRoom } from "../src/db/rooms.js";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { expireRooms } from "../src/domain/expiry.js";

const anchor = { repo: "r", branch: "b", commit: "c", env: "e" };
let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

describe("expiry", () => {
  it("abandons rooms past their expiry", () => {
    const { room } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1 });
    expect(expireRooms(db, Date.now() + 10)).toBe(1);
    expect(getRoom(db, room.id)?.state).toBe("abandoned");
  });
});

describe("human routes", () => {
  it("rejects human actions without a room token", async () => {
    const { room } = createRoom(db, { topic: "t", anchor, maxRounds: 4, ttlMs: 1000 });
    const app = createApp({ db, config: { ...loadConfig({}), dbPath: ":memory:" } });
    const res = await app.request(`/room/${room.id}/human`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "freeze" }),
    });
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 6: 写 `src/http/human.ts`**

```ts
import { Hono } from "hono";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import { getRoom, resolveToken } from "../db/rooms.js";
import { appendEvent, latestOutcome } from "../db/events.js";
import { latestEvidence } from "../db/cards.js";
import { exportMarkdown } from "../domain/export.js";
import { buildNormOptions } from "../domain/verdict.js";
import type { Actor } from "../db/events.js";
import type { Side } from "../domain/types.js";

export function humanRoutes(deps: { db: Database; config: Config }) {
  const app = new Hono();

  const actorOf = (c: { req: { param: (k: string) => string; header: (k: string) => string | undefined } }): Actor | null => {
    const side = resolveToken(deps.db, c.req.param("id"), c.req.header("x-debate-token") ?? "");
    return side ? `human:${side}` : null;
  };

  app.post("/room/:id/human", async (c) => {
    const roomId = c.req.param("id");
    if (!getRoom(deps.db, roomId)) return c.notFound();
    const actor = actorOf(c);
    if (!actor) return c.json({ error: "缺少或无效的房间凭据" }, 401);
    const body = await c.req.json<{ kind: string; option?: string; reason?: string; side?: Side }>();

    if (body.kind === "verdict") {
      if (!body.option) return c.json({ error: "缺少 option" }, 400);
      const outcome = latestOutcome(deps.db, roomId);
      const options = outcome?.keys
        ? buildNormOptions(outcome.keys, latestEvidence(deps.db, roomId)).options
        : [];
      const chosen = options.find((o) => o.key === body.option);
      if (!chosen) return c.json({ error: "选项不存在" }, 400);
      if (chosen.needsReason && !body.reason?.trim())
        return c.json({ error: "选择非最高等级依据时必须填写理由" }, 400);
      appendEvent(deps.db, roomId, "human_verdict", body, actor);
      deps.db.prepare("update rooms set state = 'agreed', current_turn = null where id = ?").run(roomId);
      return c.json({ ok: true });
    }

    if (body.kind === "freeze" || body.kind === "end") {
      appendEvent(deps.db, roomId, `human_${body.kind}`, {}, actor);
      deps.db.prepare("update rooms set state = 'needs_human', current_turn = null where id = ?").run(roomId);
      return c.json({ ok: true });
    }

    if (body.kind === "substitute") {
      if (!body.side) return c.json({ error: "缺少 side" }, 400);
      appendEvent(deps.db, roomId, "human_substituted", { side: body.side }, actor);
      return c.json({ ok: true });
    }

    return c.json({ error: "未知动作" }, 400);
  });

  app.get("/room/:id/verdict", (c) => {
    const roomId = c.req.param("id");
    const outcome = latestOutcome(deps.db, roomId);
    if (!outcome || outcome.kind !== "norm_gap" || !outcome.keys) return c.json({ kind: "none" });
    return c.json({
      kind: "norm_gap",
      ...buildNormOptions(outcome.keys, latestEvidence(deps.db, roomId)),
    });
  });

  app.get("/room/:id/export", (c) => {
    const md = exportMarkdown(deps.db, c.req.param("id"));
    c.header("content-type", "text/markdown; charset=utf-8");
    c.header("content-disposition", `attachment; filename="${c.req.param("id")}.md"`);
    return c.body(md);
  });

  return app;
}
```

- [ ] **Step 7: 在 `src/app.ts` 挂载**

```ts
import { Hono } from "hono";
import type { Database } from "better-sqlite3";
import type { Config } from "./config.js";
import { pageRoutes } from "./http/pages.js";
import { humanRoutes } from "./http/human.js";

export function createApp(deps: { db: Database; config: Config }) {
  const app = new Hono();
  app.route("/", humanRoutes(deps));
  app.route("/", pageRoutes(deps));
  return app;
}
```

同时在 `src/index.ts` 里挂上过期清理：

```ts
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/db.js";
import { createApp } from "./app.js";
import { createNodeServer } from "./http/server.js";
import { handleMcp } from "./http/mcp.js";
import { expireRooms } from "./domain/expiry.js";

const config = loadConfig();
if (!config.dbPath.includes(":memory:")) mkdirSync(dirname(config.dbPath), { recursive: true });
const db = openDatabase(config.dbPath);
const app = createApp({ db, config });
const server = createNodeServer(app, (req, res) => handleMcp(req, res, { db, config }));

setInterval(() => expireRooms(db), 5 * 60 * 1000).unref();

await server.listen(config.port);
console.log(`debate listening on ${config.baseUrl}`);
```

- [ ] **Step 8: 跑测试**

Run: `npx vitest run tests/export.test.ts tests/human.test.ts`
Expected: 3 passed

- [ ] **Step 9: 提交**

```bash
git add src/domain/export.ts src/domain/verdict.ts src/domain/expiry.ts src/db/events.ts src/http/human.ts src/app.ts src/index.ts tests/export.test.ts tests/human.test.ts
git commit -m "feat: add human actions, verdict options, expiry and markdown export"
```

---

### Task 10: 前端资产（高密度布局、脊、动效）

**Files:**
- Create: `src/public/styles.css`
- Create: `src/public/room.js`
- Modify: `src/app.ts`（静态文件路由）

**Interfaces:**
- Consumes: `/room/:id/board`、`/room/:id/events`、`localStorage`
- Produces: 页面行为，无导出

- [ ] **Step 1: 写 `src/public/styles.css`**

```css
:root {
  --ground: #f1efe9;
  --surface: #16191c;
  --line: #d8d5ce;
  --ink: #15181b;
  --ink-dim: #5f6368;
  --on-dark: #e8e6e1;
  --ok: #1e7a5a;
  --warn: #b26a00;
  --bad: #b3261e;
  --muted: #6b7280;
  --live: #f2a900;
  --row: 28px;
  --sans: "Archivo", system-ui, sans-serif;
  --mono: "Commit Mono", ui-monospace, monospace;
}

* { box-sizing: border-box; }
html, body { margin: 0; background: var(--ground); color: var(--ink); font-family: var(--sans); }
.topbar { height: 56px; display: flex; align-items: center; justify-content: space-between;
  padding: 0 24px; background: var(--surface); color: var(--on-dark); }
.brand { font-weight: 700; letter-spacing: .04em; }
.online { font: 12px var(--mono); color: var(--on-dark); opacity: .8; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
.dot.live { background: var(--live); }

.create { max-width: 720px; margin: 64px auto; padding: 0 24px; }
.create h1 { font-size: 32px; margin: 0 0 8px; }
.lede { color: var(--ink-dim); margin: 0 0 32px; }
.create form { display: grid; gap: 20px; }
.create label { display: grid; gap: 6px; font-size: 13px; color: var(--ink-dim); }
.create .row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
input, textarea { font: 15px var(--sans); padding: 10px 12px; border: 1px solid var(--line);
  background: #fff; color: var(--ink); border-radius: 2px; }
input:focus, textarea:focus { outline: 2px solid var(--ink); outline-offset: -1px; }
button { font: 600 14px var(--sans); padding: 10px 18px; border: 1px solid var(--ink);
  background: var(--ink); color: var(--ground); border-radius: 2px; cursor: pointer; }
button.ghost { background: transparent; color: var(--ink); }

.room { padding: 0 24px 24px; }
.roomhead { display: flex; align-items: baseline; gap: 16px; height: 64px; }
.roomid, .round, .turn { font: 12px var(--mono); color: var(--ink-dim); }
.roomhead h1 { font-size: 20px; margin: 0; flex: 1; }

.board { position: relative; display: grid; grid-template-columns: 1fr 1fr;
  border-top: 1px solid var(--line); }
.column { padding: 16px 20px; min-height: 320px; }
.column.p { border-right: 1px solid var(--line); }
.colhead { display: flex; justify-content: space-between; height: 32px; align-items: center; }
.role { font: 600 13px var(--sans); }
.presence { font: 12px var(--mono); }
.presence.on { color: var(--ok); }
.presence.off { color: var(--muted); }

.rows { list-style: none; margin: 8px 0 0; padding: 0; }
.row { display: grid; grid-template-columns: 20px 20px 44px 1fr auto; gap: 8px;
  align-items: center; height: var(--row); font-size: 13px;
  border-bottom: 1px solid transparent; transition: transform .14s cubic-bezier(.2,.8,.2,1); }
.row .mark { font: 12px var(--mono); text-align: center; }
.row .kind, .row .key { font: 12px var(--mono); color: var(--ink-dim); }
.row.agree .mark { color: var(--ok); }
.row.conflict .mark { color: var(--bad); }
.row.conflict { background-image: repeating-linear-gradient(45deg, rgba(179,38,30,.14) 0 1px, transparent 1px 6px); }
.row.unreachable .mark { color: var(--muted); }
.row.pending .mark { color: var(--warn); }
.row.agree.p { transform: translateX(2px); }
.row.agree.r { transform: translateX(-2px); }

.spine { position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: var(--line); }

.ev { font: 11px var(--mono); border: 1px solid var(--line); background: #fff;
  color: var(--ink-dim); padding: 2px 6px; border-radius: 2px; }
.join-card { margin-top: 16px; padding: 16px; border: 1px solid var(--line); background: #fff; }
.join-card pre { margin: 0 0 12px; padding: 12px; background: var(--surface); color: var(--on-dark);
  font: 12px var(--mono); white-space: pre-wrap; word-break: break-all; }

.timeline { display: flex; gap: 12px; align-items: center; height: 48px; overflow-x: auto;
  border-top: 1px solid var(--line); font: 12px var(--mono); color: var(--ink-dim); }
.timeline .tick { color: var(--line); }

.modal[hidden] { display: none; }
.modal { position: fixed; inset: 0; background: rgba(22,25,28,.72); display: grid; place-items: center; }
.modal-body { min-width: 420px; max-width: 640px; background: var(--surface); color: var(--on-dark);
  padding: 28px; border-radius: 2px; }
.modal-body h2 { margin: 0 0 16px; font-size: 18px; }
.modal-body li { margin: 8px 0; }

@media (max-width: 900px) {
  .board { grid-template-columns: 1fr; }
  .column.p { border-right: 0; border-bottom: 1px solid var(--line); }
  .spine { display: none; }
  .row { grid-template-columns: 20px 20px 40px 1fr; }
  .row.agree.p, .row.agree.r { transform: none; }
}

@media (prefers-reduced-motion: reduce) {
  .row { transition: none; }
}
```

- [ ] **Step 2: 写 `src/public/room.js`**

```js
(() => {
  const root = document.querySelector(".room");
  if (!root) return;
  const roomId = root.dataset.room;

  // 凭据只在本机保存，服务端只存哈希
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get("p") || hash.get("r")) {
    const store = JSON.parse(localStorage.getItem("debate") || "{}");
    store[roomId] = { p: hash.get("p"), r: hash.get("r") };
    localStorage.setItem("debate", JSON.stringify(store));
    history.replaceState(null, "", location.pathname);
  }
  const creds = (JSON.parse(localStorage.getItem("debate") || "{}"))[roomId] || {};

  const makeCmd = (side) => {
    const token = creds[side];
    if (!token) return "本机没有该房间的凭据。请让创建者重新复制，或重新生成房间。";
    const url = `${location.origin}/mcp?room=${roomId}&token=${token}`;
    return `claude mcp add --transport http debate-${side} "${url}"\n\n用 debate 工具加入房间：先 debate_brief，然后循环 debate_wait → debate_post。`;
  };

  for (const btn of document.querySelectorAll("[data-copy-btn]")) {
    const side = btn.dataset.copyBtn;
    const pre = btn.closest(".join-card")?.querySelector("pre");
    if (pre) pre.textContent = makeCmd(side);
    btn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(makeCmd(side));
      btn.textContent = "已复制";
      setTimeout(() => (btn.textContent = "复制"), 1200);
    });
  }

  let after = 0;
  const board = document.getElementById("board");
  const timeline = document.getElementById("timeline");
  const REFRESH = new Set([
    "side_joined", "room_started", "card_posted", "card_rejected", "reconciled",
    "agreed", "needs_human", "human_verdict", "human_freeze", "human_end",
    "human_substituted", "expired",
  ]);

  let pending = false;
  async function refresh() {
    if (pending) return;
    pending = true;
    try {
      const res = await fetch(`/room/${roomId}/board`);
      board.innerHTML = await res.text();
    } finally {
      pending = false;
    }
  }

  const es = new EventSource(`/room/${roomId}/events?after=0`);
  const types = [
    "room_created", "side_joined", "room_started", "turn_started", "card_posted",
    "card_rejected", "reconciled", "agreed", "needs_human", "round_limit_reached",
    "expired", "human_verdict", "human_freeze", "human_end", "human_substituted",
  ];
  for (const t of types) es.addEventListener(t, onEvent);
  es.addEventListener("closed", () => es.close());

  function onEvent(e) {
    const ev = JSON.parse(e.data);
    if (ev.seq <= after) return;
    after = ev.seq;
    const t = new Date(ev.ts).toLocaleTimeString("zh-CN", { hour12: false });
    const span = document.createElement("span");
    span.textContent = `▏${t} ${ev.type}`;
    timeline.appendChild(span);
    if (REFRESH.has(ev.type)) void refresh();
    if (ev.type === "agreed" || ev.type === "needs_human") void showVerdict(ev.type);
  }

  async function showVerdict(kind) {
    const modal = document.getElementById("verdict");
    const body = document.getElementById("verdict-body");
    body.innerHTML = "";
    const h = document.createElement("h2");
    body.appendChild(h);

    if (kind === "agreed") {
      h.textContent = "▣ 已锁定 · 一致";
      const a = document.createElement("a");
      a.href = `/room/${roomId}/export`;
      a.textContent = "导出 markdown";
      body.appendChild(a);
    } else {
      h.textContent = "▣ 需要你定一句";
      const res = await fetch(`/room/${roomId}/verdict`);
      const data = await res.json();
      if (data.kind === "none") {
        const p = document.createElement("p");
        p.textContent = "辩论无法继续，见时间线与导出。";
        body.appendChild(p);
      } else {
        const p = document.createElement("p");
        p.textContent = data.question;
        body.appendChild(p);
        for (const opt of data.options) {
          const label = document.createElement("label");
          label.className = "opt";
          const radio = document.createElement("input");
          radio.type = "radio";
          radio.name = "verdict";
          radio.value = opt.key;
          label.appendChild(radio);
          label.appendChild(document.createTextNode(` ${opt.label}`));
          body.appendChild(label);
        }
        const reason = document.createElement("textarea");
        reason.placeholder = "选择非最高等级依据时必须填写理由";
        reason.rows = 2;
        body.appendChild(reason);
        const btn = document.createElement("button");
        btn.textContent = "提交裁决";
        btn.onclick = async () => {
          const checked = body.querySelector('input[name="verdict"]:checked');
          if (!checked) return;
          const r = await fetch(`/room/${roomId}/human`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-debate-token": creds.p || creds.r || "",
            },
            body: JSON.stringify({ kind: "verdict", option: checked.value, reason: reason.value }),
          });
          if (r.ok) modal.hidden = true;
          else btn.textContent = (await r.json()).error || "提交失败";
        };
        body.appendChild(btn);
        const a = document.createElement("a");
        a.href = `/room/${roomId}/export`;
        a.textContent = "导出 markdown";
        body.appendChild(a);
      }
    }
    modal.hidden = false;
  }
})();
```

- [ ] **Step 3: 在 `src/app.ts` 挂静态资源**

```ts
import { Hono } from "hono";
import type { Database } from "better-sqlite3";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Config } from "./config.js";
import { pageRoutes } from "./http/pages.js";
import { humanRoutes } from "./http/human.js";

export function createApp(deps: { db: Database; config: Config }) {
  const app = new Hono();
  app.use("/public/*", serveStatic({ root: "./src" }));
  app.route("/", humanRoutes(deps));
  app.route("/", pageRoutes(deps));
  return app;
}
```

- [ ] **Step 4: 手动验证**

Run: `npm run dev`，打开 `http://localhost:8787`，建一个房间，确认：
1. 两栏与中央脊显示；
2. 未接入侧的卡片显示复制按钮，点击后提示已复制；
3. 时间线在第二方接入后出现 `room_started`；
4. 900px 以下两栏堆叠。

- [ ] **Step 5: 提交**

```bash
git add src/public/styles.css src/public/room.js src/app.ts
git commit -m "feat: add room UI assets with reconciliation spine"
```

---

### Task 11: 容器化、README 与端到端验收

**Files:**
- Create: `Dockerfile`
- Create: `.dockerignore`
- Create: `README.md`
- Create: `scripts/e2e.ts`
- Test: `tests/e2e.test.ts`

**Interfaces:**
- Consumes: 完整服务
- Produces: 可部署镜像与一条端到端验收路径

- [ ] **Step 1: 写 `Dockerfile`**

```dockerfile
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run typecheck && npm test

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 DB_PATH=/data/debate.db
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/package.json ./
RUN mkdir -p /data
VOLUME /data
EXPOSE 8787
CMD ["npm", "start"]
```

- [ ] **Step 2: 写 `.dockerignore`**

```text
node_modules
data
.git
.impeccable
docs
```

- [ ] **Step 3: 写 `scripts/e2e.ts`**

```ts
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/db.js";
import { createApp } from "../src/app.js";
import { createNodeServer } from "../src/http/server.js";
import { handleMcp } from "../src/http/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const config = { ...loadConfig({}), port: 0, dbPath: ":memory:" };
const db = openDatabase(":memory:");
const app = createApp({ db, config });
const server = createNodeServer(app, (req, res) => handleMcp(req, res, { db, config }));
await server.listen(0);

const res = await app.request("/rooms", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ topic: "无反馈点击是否算 bug", repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" }),
});
const location = res.headers.get("location")!;
const roomId = location.match(/\/room\/(room_[a-z0-9]+)/)![1]!;
const frag = new URLSearchParams(location.split("#")[1]);
const port = server.port();

async function connect(side: "p" | "r") {
  const token = frag.get(side)!;
  const client = new Client({ name: `e2e-${side}`, version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp?room=${roomId}&token=${token}`));
  await client.connect(transport);
  return client;
}

const p = await connect("p");
const r = await connect("r");
await p.callTool({ name: "debate_brief", arguments: {} });
await r.callTool({ name: "debate_brief", arguments: {} });

const card = {
  evidence: [{ ref: "e1", type: "repro", locator: "录屏 00:12", content: "点击后无任何变化" }],
  rows: [
    { kind: "F", key: "F1", text: "点击提交后无任何提示", evidenceRefs: ["e1"] },
    { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
  ],
};

const pRes = await p.callTool({ name: "debate_post", arguments: card });
console.log(pRes.content);
const rRes = await r.callTool({ name: "debate_post", arguments: card });
console.log(rRes.content);

await server.close();
```

- [ ] **Step 4: 写 `tests/e2e.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/db.js";
import { createApp } from "../src/app.js";
import { createNodeServer } from "../src/http/server.js";
import { handleMcp } from "../src/http/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

describe("end to end", () => {
  it("runs a full debate to agreement", async () => {
    const config = { ...loadConfig({}), dbPath: ":memory:" };
    const db = openDatabase(":memory:");
    const app = createApp({ db, config });
    const server = createNodeServer(app, (req, res) => handleMcp(req, res, { db, config }));
    await server.listen(0);
    const port = server.port();

    const res = await app.request("/rooms", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ topic: "t", repo: "r", branch: "b", commit: "c", env: "e" }),
    });
    const location = res.headers.get("location")!;
    const roomId = location.match(/\/room\/(room_[a-z0-9]+)/)![1]!;
    const frag = new URLSearchParams(location.split("#")[1]);

    const make = async (side: "p" | "r") => {
      const client = new Client({ name: side, version: "0.1.0" });
      const transport = new StreamableHTTPClientTransport(
        new URL(`http://127.0.0.1:${port}/mcp?room=${roomId}&token=${frag.get(side)}`),
      );
      await client.connect(transport);
      return client;
    };

    const p = await make("p");
    const r = await make("r");
    await p.callTool({ name: "debate_brief", arguments: {} });
    await r.callTool({ name: "debate_brief", arguments: {} });

    const card = {
      evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击后无变化" }],
      rows: [
        { kind: "F", key: "F1", text: "点击后无提示", evidenceRefs: ["e1"] },
        { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
      ],
    };
    await p.callTool({ name: "debate_post", arguments: card });
    const last = await r.callTool({ name: "debate_post", arguments: card });
    const text = (last.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain("已达成一致");
    await server.close();
  }, 20000);
});
```

- [ ] **Step 5: 写 `README.md`**

````markdown
# ai-debate

两个 AI 对同一件事意见不一致时，让它们在同一个房间里轮流提交带依据的主张卡，服务端机械对账，直到一致或产出一句人能裁决的问题。

## 本地运行

```bash
npm install
npm run dev
```

打开 `http://localhost:8787`，填议题和版本锚点，把左栏的接入命令贴给你的 AI，把右栏的贴给同事的 AI。两边接入后自动开始。

## 部署

```bash
docker build -t debate .
docker run -p 8787:8787 -v debate-data:/data debate
cloudflared tunnel --url http://localhost:8787
```

把 cloudflared 给出的公网地址作为 `BASE_URL` 交给对方即可。

## 规则

- F 事实行、N 规范行、C 结论行；C 必须用 derives 指向 F/N。
- 规范依据分 L1-L5，等级只用于排序选项，不判输赢。
- 拿不到的材料必须标 `no-access`，不许用默认标准替代。
- 房间 token 即权限边界；两个 token 分别交给两侧的 agent。
````

- [ ] **Step 6: 跑全部测试**

Run: `npm test`
Expected: 全部通过，e2e 在 20s 内完成

- [ ] **Step 7: 提交**

```bash
git add Dockerfile .dockerignore README.md scripts/e2e.ts tests/e2e.test.ts
git commit -m "feat: add container build, readme and end-to-end acceptance"
```

---

## 自检记录

- 规格覆盖：§3 架构→Task 7/8；§5 工具契约→Task 7；§6 对账→Task 3；§7 状态机→Task 4/6；§8 数据→Task 1；§9 前端→Task 8/10；§10 失败处理→Task 6/9；§11 人机边界→Task 9；§12 部署→Task 11；§13 验收→Task 11。
- 已修：`pages.tsx` 扩展名、Task 5 的 `require` 用法、SSE 重连读取 `Last-Event-ID`、24 小时过期清理、人工裁决按等级校验、`concede` 必须引用编号、空卡片拒绝、首轮 `bad_derivation` 误判。
- 已知偏差：
  - `unreachable` 与 `norm_gap` 都直接转 `needs_human`；`single_sided` 不阻塞轮次，只在超轮次或人工介入时收尾。这与规格 §6.1 的"不参与收敛"一致。
  - `verdicts` 表在实现中已启用：记录逐 key 的选择与理由；导出同时写入人工裁决段。先例库仍留到下一版。
  - 实现阶段对执行计划做了两处修正，以设计文档为准：C 行指向冲突行时不再判 `bad_derivation`，交给聚合层出 `fact_gap`/`norm_gap`；人工动作改用独立的 `humanKey`，不复用 agent token。
  - 本节上方 Task 3 的参考代码保留的是修正前逻辑，实际实现以 `src/domain/reconcile.ts` 为准。
  - 过期清理靠 5 分钟一次的定时器，不是精确到秒的调度；房间在过期后最多 5 分钟内仍可读。
- 类型一致性：`StoredRow.derives` 全链路使用；`SubmitOutcome.outcome` 在 Task 6 定义、Task 7 消费；`Outcome` 只在 `src/domain/reconcile.ts` 定义一次；`AppServer.port()` 在 Task 7 定义、Task 11 消费。
