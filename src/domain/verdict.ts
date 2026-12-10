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
