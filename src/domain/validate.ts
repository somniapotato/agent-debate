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
