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
