import { describe, expect, it } from "vitest";
import { buildConsensus } from "../src/domain/consensus.js";
import type { StoredRow } from "../src/domain/types.js";

const row = (over: Partial<StoredRow>): StoredRow => ({
  side: "P",
  kind: "F",
  key: "F1",
  text: "x",
  evidence: [],
  status: "assert",
  derives: [],
  ...over,
});

describe("buildConsensus", () => {
  it("reads the conclusion and the facts and norms it rests on", () => {
    const consensus = buildConsensus({
      P: [
        row({ kind: "F", key: "F1", text: "点击后无提示" }),
        row({ kind: "N", key: "N1", text: "须给出反馈", level: "L1" }),
        row({ kind: "C", key: "C1", text: "是 bug" }),
      ],
      R: [
        row({ side: "R", kind: "F", key: "F1", text: "点击后无提示" }),
        row({ side: "R", kind: "N", key: "N1", text: "须给出反馈", level: "L1" }),
        row({ side: "R", kind: "C", key: "C1", text: "是 bug" }),
      ],
    });
    expect(consensus).toEqual({
      conclusion: "是 bug",
      facts: ["点击后无提示"],
      norms: ["须给出反馈（L1）"],
    });
  });

  it("returns null when there is no conclusion row", () => {
    expect(buildConsensus({ P: [row({})], R: [row({ side: "R" })] })).toBeNull();
  });

  it("prefers the P side's reading for the same key", () => {
    const consensus = buildConsensus({
      P: [row({ kind: "C", key: "C1", text: "是 bug" })],
      R: [row({ side: "R", kind: "C", key: "C1", text: "不是 bug" })],
    });
    expect(consensus?.conclusion).toBe("是 bug");
  });
});
