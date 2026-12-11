import type { Side, StoredRow } from "./types.js";

export interface Consensus {
  conclusion: string;
  facts: string[];
  norms: string[];
}

const SIDES: Side[] = ["P", "R"];

/**
 * A mechanical reading of the agreed cards: the conclusion, the facts it rests
 * on, and the norms that settled. No model call, so the summary cannot invent
 * anything the cards do not contain.
 */
export function buildConsensus(cards: Record<Side, StoredRow[]>): Consensus | null {
  const pick = (kind: StoredRow["kind"]): StoredRow[] => {
    const seen = new Map<string, StoredRow>();
    for (const side of SIDES) {
      for (const row of cards[side]) {
        if (row.kind !== kind) continue;
        const existing = seen.get(row.key);
        // Prefer the P side as the shared reading when both sides state it.
        if (!existing || (existing.side !== "P" && side === "P")) seen.set(row.key, row);
      }
    }
    return [...seen.values()];
  };

  const conclusions = pick("C");
  if (conclusions.length === 0) return null;

  return {
    conclusion: conclusions.map((row) => row.text).join("；"),
    facts: pick("F").map((row) => row.text),
    norms: pick("N").map((row) => `${row.text}（${row.level ?? "L5"}）`),
  };
}
