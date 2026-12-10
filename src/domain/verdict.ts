import type { EvidenceRecord, Level, Side, StoredRow } from "./types.js";

const LEVEL_ORDER: Level[] = ["L1", "L2", "L3", "L4", "L5"];

const LEVEL_NAMES: Record<Level, string> = {
  L1: "L1 PRD",
  L2: "L2 技术方案",
  L3: "L3 团队约定",
  L4: "L4 行业惯例",
  L5: "L5 个人判断",
};

export interface VerdictOption {
  id: string; // `${side}:${rowKey}` (or `${side}:${rowKey}#${n}` if a side somehow has duplicates)
  side: Side;
  rowKey: string;
  label: string; // `${row.text}（${levelName} · ${locator}）`
  level: Level;
  evidence: string[];
  needsReason: boolean;
}

function levelOf(row: StoredRow): Level {
  return row.level && LEVEL_ORDER.includes(row.level) ? row.level : "L5";
}

function locatorOf(row: StoredRow, evidence: Map<string, EvidenceRecord>): string {
  for (const code of row.evidence) {
    const record = evidence.get(code);
    if (record) return record.locator;
  }
  return "未附依据";
}

function optionOf(
  side: Side,
  row: StoredRow,
  evidence: Map<string, EvidenceRecord>,
  duplicateIndex: number,
): VerdictOption {
  const level = levelOf(row);
  const suffix = duplicateIndex === 0 ? "" : `#${duplicateIndex + 1}`;
  return {
    id: `${side}:${row.key}${suffix}`,
    side,
    rowKey: row.key,
    label: `${row.text}（${LEVEL_NAMES[level]} · ${locatorOf(row, evidence)}）`,
    level,
    evidence: [...row.evidence],
    needsReason: false,
  };
}

function normRows(cards: Record<Side, StoredRow[]>, side: Side, key: string): StoredRow[] {
  return cards[side].filter((row) => row.kind === "N" && row.key === key);
}

export function buildNormOptions(
  keys: string[],
  cards: Record<Side, StoredRow[]>,
  evidence: Map<string, EvidenceRecord>,
): { question: string; options: VerdictOption[] } {
  const options: VerdictOption[] = [];

  for (const key of keys) {
    const pRows = normRows(cards, "P", key);
    const rRows = normRows(cards, "R", key);
    const p = pRows[0];
    const r = rRows[0];
    if (!p && !r) continue;

    if (p && r && p.text === r.text) {
      options.push(optionOf("P", p, evidence, 0));
      continue;
    }

    pRows.forEach((row, index) => options.push(optionOf("P", row, evidence, index)));
    rRows.forEach((row, index) => options.push(optionOf("R", row, evidence, index)));
  }

  options.sort(
    (a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level),
  );

  const highest = options[0]?.level ?? "L5";
  const highestIndex = LEVEL_ORDER.indexOf(highest);
  for (const option of options) {
    option.needsReason = LEVEL_ORDER.indexOf(option.level) > highestIndex;
  }

  return {
    question: `${keys.join("、")} 应采用哪一份主张？`,
    options,
  };
}
