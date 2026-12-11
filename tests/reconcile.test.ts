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
    const conclusion = row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] });
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({}), conclusion], R: [row({ side: "R" }), { ...conclusion, side: "R" }] },
    });
    expect(r.outcome.kind).toBe("aligned");
  });

  it("treats the same claim supported by different evidence as agreement", () => {
    const conclusion = row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] });
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({ evidence: ["E1"] }), conclusion],
        R: [row({ side: "R", evidence: ["E2"] }), { ...conclusion, side: "R" }],
      },
    });
    expect(r.outcome).toEqual({ kind: "aligned" });
  });

  it("returns no_conclusion when facts and norms agree but neither side draws a conclusion", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({}), row({ kind: "N", key: "N1" })],
        R: [row({ side: "R" }), row({ side: "R", kind: "N", key: "N1" })],
      },
    });
    expect(r.outcome).toEqual({ kind: "no_conclusion" });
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

  it("drops dismissed rows and their derive targets so the debate can continue", () => {
    const cards = {
      P: [
        row({ key: "F1" }),
        row({ key: "F2" }),
        row({ kind: "C" as const, key: "C1", text: "是 bug", evidence: [], derives: ["F1", "F2"] }),
      ],
      R: [
        row({ side: "R" as const, key: "F1" }),
        row({ side: "R" as const, key: "F2", status: "no-access" as const, evidence: [] }),
        row({ side: "R" as const, kind: "C" as const, key: "C1", text: "是 bug", evidence: [], derives: ["F1", "F2"] }),
      ],
    };
    const before = reconcile({ anchorMismatch: false, evidence, cards });
    expect(before.outcome.kind).toBe("unreachable");

    const after = reconcile({
      anchorMismatch: false,
      evidence,
      cards,
      ignoredKeys: new Set(["F2"]),
    });
    expect(after.outcome).toEqual({ kind: "aligned" });
    expect(after.rows.map((v) => v.key)).toEqual(["F1", "C1"]);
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
    expect(r.outcome).toEqual({
      kind: "bad_derivation",
      side: "P",
      keys: ["C1"],
      reason: "unresolved_derives",
    });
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
    expect(r.outcome).toEqual({
      kind: "bad_derivation",
      side: "P",
      keys: ["C1"],
      reason: "contradictory_conclusions",
    });
  });

  it("returns bad_derivation for same-key C rows with different derives from individually-agreeing rows", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [
          row({}),
          row({ key: "F2", evidence: ["E2"] }),
          row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] }),
        ],
        R: [
          row({ side: "R" }),
          row({ side: "R", key: "F2", evidence: ["E2"] }),
          row({ side: "R", kind: "C", key: "C1", text: "不是 bug", evidence: [], derives: ["F2"] }),
        ],
      },
    });
    expect(r.outcome).toEqual({
      kind: "bad_derivation",
      side: "P",
      keys: ["C1"],
      reason: "contradictory_conclusions",
    });
  });

  it("returns bad_derivation for cross-key C rows with equal derives and different text", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({}), row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] })],
        R: [row({ side: "R" }), row({ side: "R", kind: "C", key: "C2", text: "不是 bug", evidence: [], derives: ["F1"] })],
      },
    });
    expect(r.outcome).toEqual({
      kind: "bad_derivation",
      side: "P",
      keys: ["C1", "C2"],
      reason: "contradictory_conclusions",
    });
  });

  it("lets a conflicting norm row surface as norm_gap when both conclusions derive from it", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [
          row({}),
          row({ key: "F2", evidence: ["E2"] }),
          row({ kind: "N", key: "N1" }),
          row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1", "F2", "N1"] }),
        ],
        R: [
          row({ side: "R" }),
          row({ side: "R", key: "F2", evidence: ["E2"] }),
          row({ side: "R", kind: "N", key: "N1", text: "y" }),
          row({ side: "R", kind: "C", key: "C1", text: "不是 bug", evidence: [], derives: ["F1", "F2", "N1"] }),
        ],
      },
    });
    expect(r.outcome).toEqual({ kind: "norm_gap", keys: ["N1"] });
  });

  it("lets a conflicting fact row surface as fact_gap when both conclusions derive from it", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [
          row({}),
          row({ kind: "N", key: "N1" }),
          row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1", "N1"] }),
        ],
        R: [
          row({ side: "R", text: "y" }),
          row({ side: "R", kind: "N", key: "N1" }),
          row({ side: "R", kind: "C", key: "C1", text: "不是 bug", evidence: [], derives: ["F1", "N1"] }),
        ],
      },
    });
    expect(r.outcome).toEqual({ kind: "fact_gap", keys: ["F1"] });
  });

  it("lets a conclusion resting on a single-sided row reach the aggregation", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [
          row({}),
          row({ kind: "N", key: "N1" }),
          row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1", "N1"] }),
        ],
        R: [row({ side: "R" })],
      },
    });
    expect(r.outcome).toEqual({ kind: "single_sided", keys: ["N1", "C1"] });
  });

  it("keeps bad_derivation for same-key C rows with different text and different agrees-only derives", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [
          row({}),
          row({ key: "F2", evidence: ["E2"] }),
          row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] }),
        ],
        R: [
          row({ side: "R" }),
          row({ side: "R", key: "F2", evidence: ["E2"] }),
          row({ side: "R", kind: "C", key: "C1", text: "不是 bug", evidence: [], derives: ["F1", "F2"] }),
        ],
      },
    });
    expect(r.outcome).toEqual({
      kind: "bad_derivation",
      side: "P",
      keys: ["C1"],
      reason: "contradictory_conclusions",
    });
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

  it("reports invalid for a P-owned asserted F row with no evidence", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({ evidence: [] })], R: [] },
    });
    expect(r.outcome).toMatchObject({ kind: "invalid", side: "P" });
  });

  it("reports invalid for an R-owned asserted F row with no evidence", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [], R: [row({ side: "R", evidence: [] })] },
    });
    expect(r.outcome).toMatchObject({ kind: "invalid", side: "R" });
  });

  it("does not report bad_derivation before both sides have submitted", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({}), row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] })],
        R: [],
      },
    });
    expect(r.outcome).toEqual({ kind: "single_sided", keys: ["F1", "C1"] });
  });

  it("lets a conclusion follow a single-sided fact into the aggregation", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({}), row({ key: "F2" }), row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F2"] })],
        R: [row({ side: "R" })],
      },
    });
    expect(r.outcome).toEqual({ kind: "single_sided", keys: ["F2", "C1"] });
  });

  it("does not pair rows that share a key but have different kinds", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: { P: [row({})], R: [row({ side: "R", kind: "N", key: "N1" })] },
    });
    expect(r.outcome).toEqual({ kind: "single_sided", keys: ["F1", "N1"] });
    expect(r.rows).toEqual([
      { key: "F1", kind: "F", status: "single_sided", sides: ["P"] },
      { key: "N1", kind: "N", status: "single_sided", sides: ["R"] },
    ]);
  });

  it("reports axis none when only a conclusion row is unreachable", () => {
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({}), row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] })],
        R: [
          row({ side: "R" }),
          row({ side: "R", kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"], status: "no-access" }),
        ],
      },
    });
    expect(r.outcome).toEqual({ kind: "unreachable", keys: ["C1"], axis: "none" });
  });

  it("compares evidence codes as a set", () => {
    const conclusion = row({ kind: "C", key: "C1", text: "是 bug", evidence: [], derives: ["F1"] });
    const r = reconcile({
      anchorMismatch: false,
      evidence,
      cards: {
        P: [row({ evidence: ["E1", "E1"] }), conclusion],
        R: [row({ side: "R" }), { ...conclusion, side: "R" }],
      },
    });
    expect(r.outcome).toEqual({ kind: "aligned" });
  });
});
