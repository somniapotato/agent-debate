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
