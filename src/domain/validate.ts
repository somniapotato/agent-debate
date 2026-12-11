import type { EvidenceInput, Level, RowInput, RowKind, Side, StoredRow } from "./types.js";

const KEY_RE = /^([FNC])\d+$/;
const LEVELS = new Set<Level>(["L1", "L2", "L3", "L4", "L5"]);
const EVIDENCE_TYPES = new Set(["code", "repro", "log", "test", "doc", "screen"]);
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
  const inputRows = input.rows ?? [];
  if (inputRows.length === 0) errors.push("卡片不能为空");
  const refs = new Map(evidence.map((e) => [e.ref, e]));
  if (refs.size !== evidence.length) errors.push("证据 ref 有重复");
  for (const e of evidence) {
    if (!e.locator.trim()) errors.push(`证据 ${e.ref} 缺少 locator`);
    if (!e.content.trim()) errors.push(`证据 ${e.ref} 缺少 content`);
    if (!EVIDENCE_TYPES.has(e.type)) errors.push(`证据 ${e.ref} 的 type ${e.type} 不合法`);
    if (e.level !== undefined && !LEVELS.has(e.level))
      errors.push(`证据 ${e.ref} 的 level ${e.level} 不合法`);
  }

  // 同一卡片内的行键与 kind，供结论行 derives 校验使用。
  const rowKinds = new Map<string, RowKind>(inputRows.map((r) => [r.key, r.kind]));

  const rows: StoredRow[] = [];
  const seen = new Set<string>();
  for (const row of inputRows) {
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

    if (!row.text || !row.text.trim()) errors.push(`行 ${row.key} 的 text 不能为空`);

    // 任何行（包括 no-access）引用的证据都必须在本卡片内存在。
    for (const ref of used) {
      if (!refs.has(ref)) errors.push(`行 ${row.key} 引用了不存在的证据 ${ref}`);
    }

    if (row.kind === "C") {
      if (used.length > 0) errors.push(`结论行 ${row.key} 不允许自带依据`);
      if (status === "no-access") errors.push(`结论行 ${row.key} 不能标 no-access`);
      if (!row.derives || row.derives.length === 0) {
        errors.push(`结论行 ${row.key} 必须声明 derives`);
      } else {
        for (const k of row.derives) {
          if (!rowKinds.has(k)) {
            errors.push(`结论行 ${row.key} 的 derives 指向不存在的行 ${k}`);
          } else if (rowKinds.get(k) === "C") {
            errors.push(`结论行 ${row.key} 的 derives 不能指向结论行 ${k}`);
          }
        }
      }
    } else {
      if (row.derives && row.derives.length > 0)
        errors.push(`行 ${row.key} 不是结论行，不能声明 derives`);
      if (status !== "no-access" && used.length === 0)
        errors.push(`行 ${row.key} 缺少依据`);
    }

    for (const ref of used) {
      const e = refs.get(ref);
      if (!e) continue;
      if (row.kind === "F" && !FACT_TYPES.has(e.type))
        errors.push(`事实行 ${row.key} 的证据 ${ref} 必须是 code/repro/log/test/screen`);
      if (row.kind === "N" && e.type !== "doc")
        errors.push(`规范行 ${row.key} 的证据 ${ref} 必须是 doc`);
    }

    let level: Level | undefined;
    if (row.kind === "N") {
      if (row.level === undefined) level = "L5";
      else if (LEVELS.has(row.level)) level = row.level;
      else errors.push(`规范行 ${row.key} 的 level ${row.level} 不合法`);
    }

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
