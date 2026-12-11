import type { EvidenceRecord, RowKind, Side, StoredRow } from "./types.js";

export type RowStatus =
  | "agree"
  | "conflict"
  | "unreachable"
  | "single_sided"
  | "invalid";

export type Outcome =
  | { kind: "aligned" }
  | { kind: "no_conclusion" }
  | { kind: "different_question" }
  | { kind: "fact_gap"; keys: string[] }
  | { kind: "norm_gap"; keys: string[] }
  | { kind: "unreachable"; keys: string[]; axis: "fact" | "norm" | "both" | "none" }
  | { kind: "invalid"; side: Side; errors: string[] }
  | { kind: "bad_derivation"; side: Side; keys: string[]; reason: BadDerivationReason }
  | { kind: "single_sided"; keys: string[] };

export type BadDerivationReason = "unresolved_derives" | "contradictory_conclusions";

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
  ignoredKeys?: Set<string>;
}

export interface ReconcileResult {
  outcome: Outcome;
  rows: RowVerdict[];
}

function sameSet(a: string[], b: string[]): boolean {
  const sa = new Set(a);
  const sb = new Set(b);
  if (sa.size !== sb.size) return false;
  for (const x of sa) if (!sb.has(x)) return false;
  return true;
}

function rowEvidenceIssue(
  row: StoredRow,
  evidence: Map<string, EvidenceRecord>,
): string | null {
  if (row.status === "no-access") return null;
  if (row.kind !== "C" && row.evidence.length === 0) return `行 ${row.key} 缺少依据`;
  if (row.evidence.some((code) => !evidence.has(code))) return `行 ${row.key} 的依据编号无法解析`;
  return null;
}

export function reconcile(input: ReconcileInput): ReconcileResult {
  const { anchorMismatch, cards, evidence, cardErrors } = input;
  const ignored = input.ignoredKeys ?? new Set<string>();

  if (anchorMismatch) return { outcome: { kind: "different_question" }, rows: [] };

  for (const side of ["P", "R"] as Side[]) {
    const errors = cardErrors?.[side];
    if (errors?.length) return { outcome: { kind: "invalid", side, errors }, rows: [] };
  }

  const byPair: Record<Side, Map<string, StoredRow>> = {
    P: new Map(cards.P.map((r): [string, StoredRow] => [`${r.kind}:${r.key}`, r])),
    R: new Map(cards.R.map((r): [string, StoredRow] => [`${r.kind}:${r.key}`, r])),
  };
  const pairKeys = [...new Set([...byPair.P.keys(), ...byPair.R.keys()])].filter(
    (pairKey) => !ignored.has(pairKey.slice(pairKey.indexOf(":") + 1)),
  );
  const verdicts: RowVerdict[] = [];

  for (const pairKey of pairKeys) {
    const p = byPair.P.get(pairKey);
    const r = byPair.R.get(pairKey);
    const row = (p ?? r)!;
    const sides = [p ? "P" : null, r ? "R" : null].filter(Boolean) as Side[];
    let status: RowStatus;

    if (!p || !r) status = "single_sided";
    else if (p.status === "no-access" || r.status === "no-access") status = "unreachable";
    // Agreement is about the claim, not its provenance: two sides can support
    // the same assertion with different evidence and still be aligned. The
    // evidence codes stay visible per side in the board and the export.
    else if (p.text === r.text) status = "agree";
    else status = "conflict";

    if ((p && rowEvidenceIssue(p, evidence)) || (r && rowEvidenceIssue(r, evidence))) {
      status = "invalid";
    }

    verdicts.push({ key: row.key, kind: row.kind, status, sides });
  }

  const invalidOwners: Array<{ side: Side; message: string }> = [];
  for (const side of ["P", "R"] as Side[]) {
    for (const row of cards[side]) {
      const message = rowEvidenceIssue(row, evidence);
      if (message) invalidOwners.push({ side, message });
    }
  }
  if (invalidOwners.length) {
    return {
      outcome: {
        kind: "invalid",
        side: invalidOwners[0]!.side,
        errors: invalidOwners.map((o) => o.message),
      },
      rows: verdicts,
    };
  }

  const bothSubmitted = cards.P.length > 0 && cards.R.length > 0;
  const bad: Array<{ side: Side; key: string }> = [];
  let contradictory = false;
  if (bothSubmitted) {
    // A derivation is only broken when a target is absent or points at another
    // conclusion row. A conflicted, unreachable, or single-sided target is a
    // real state of the debate; leave it to the aggregation below so
    // fact_gap / norm_gap / unreachable / single_sided can surface. Treating a
    // single-sided target as a derivation error deadlocks the room when one
    // side's conclusion legitimately rests on a fact the other side has not
    // mirrored yet.
    const brokenDerivation = (row: StoredRow): boolean =>
      row.derives.length === 0 ||
      row.derives.some((key) => {
        if (ignored.has(key)) return false;
        const v = verdicts.find((x) => x.key === key);
        return !v || v.kind === "C";
      });

    // The contradictory-conclusion scans only make sense once every derive input
    // is settled. If a shared input is conflicted or unreachable, that input is
    // the real finding and the aggregation handles it.
    const settled = (row: StoredRow): boolean =>
      !brokenDerivation(row) &&
      row.derives.every(
        (key) => ignored.has(key) || verdicts.find((x) => x.key === key)?.status === "agree",
      );

    for (const side of ["P", "R"] as Side[]) {
      for (const row of cards[side]) {
        if (row.kind === "C" && brokenDerivation(row)) bad.push({ side, key: row.key });
      }
    }

    const pConclusions = cards.P.filter((row) => row.kind === "C");
    const rConclusions = cards.R.filter((row) => row.kind === "C");
    for (const p of pConclusions) {
      for (const r of rConclusions) {
        if (!settled(p) || !settled(r)) continue;
        if (sameSet(p.derives, r.derives) && p.text !== r.text) {
          contradictory = true;
          bad.push({ side: "P", key: p.key }, { side: "R", key: r.key });
        }
      }
    }

    for (const p of pConclusions) {
      const r = rConclusions.find((row) => row.key === p.key);
      if (!r || p.text === r.text || !settled(p) || !settled(r)) continue;
      contradictory = true;
      bad.push({ side: "P", key: p.key }, { side: "R", key: r.key });
    }
  }
  if (bad.length) {
    return {
      outcome: {
        kind: "bad_derivation",
        side: bad[0]!.side,
        keys: [...new Set(bad.map((b) => b.key))],
        // A contradiction is the sharper finding: both sides derived opposite
        // answers from rows they already agree on. Otherwise the C row simply
        // points at something that is not settled.
        reason: contradictory ? "contradictory_conclusions" : "unresolved_derives",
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
        axis: fact && norm ? "both" : fact ? "fact" : norm ? "norm" : "none",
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

  // 事实与规范都对上，却没有一方给出结论行：缺的是一次判断，不是证据。
  const hasConclusion =
    cards.P.some((row) => row.kind === "C") || cards.R.some((row) => row.kind === "C");
  if (!hasConclusion) return { outcome: { kind: "no_conclusion" }, rows: verdicts };

  return { outcome: { kind: "aligned" }, rows: verdicts };
}
