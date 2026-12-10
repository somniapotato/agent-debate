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

  it("rejects an evidence with an unknown type", () => {
    const r = validateCard("P", {
      evidence: [{ ref: "e1", type: "video", locator: "x", content: "y" } as any],
      rows: [{ kind: "F", key: "F1", text: "x", evidenceRefs: ["e1"] }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("证据 e1 的 type video 不合法");
  });

  it("rejects an evidence with an invalid level", () => {
    const r = validateCard("P", {
      evidence: [{ ref: "e1", type: "doc", locator: "x", content: "y", level: "L9" } as any],
      rows: [{ kind: "N", key: "N1", text: "x", evidenceRefs: ["e1"] }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("证据 e1 的 level L9 不合法");
  });

  it("rejects dangling evidence refs even on a no-access row", () => {
    const r = validateCard("P", {
      evidence: [repro],
      rows: [{ kind: "F", key: "F1", text: "x", status: "no-access", evidenceRefs: ["e9"] }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("行 F1 引用了不存在的证据 e9");
  });

  it("rejects conclusion derives that are missing or point at conclusions", () => {
    const r = validateCard("P", {
      evidence: [repro],
      rows: [
        { kind: "F", key: "F1", text: "x", evidenceRefs: ["e2"] },
        { kind: "C", key: "C1", text: "y", derives: ["F9", "C2"] },
        { kind: "C", key: "C2", text: "z", derives: ["F1"] },
      ],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const joined = r.errors.join();
    expect(joined).toContain("结论行 C1 的 derives 指向不存在的行 F9");
    expect(joined).toContain("结论行 C1 的 derives 不能指向结论行 C2");
  });

  it("rejects a conclusion marked no-access", () => {
    const r = validateCard("P", {
      evidence: [repro],
      rows: [
        { kind: "F", key: "F1", text: "x", evidenceRefs: ["e2"] },
        { kind: "C", key: "C1", text: "y", status: "no-access", derives: ["F1"] },
      ],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("结论行 C1 不能标 no-access");
  });

  it("rejects derives on a non-conclusion row", () => {
    const r = validateCard("P", {
      evidence: [repro],
      rows: [{ kind: "F", key: "F1", text: "x", evidenceRefs: ["e2"], derives: ["N1"] }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("行 F1 不是结论行，不能声明 derives");
  });

  it("rejects empty row text", () => {
    const r = validateCard("P", {
      evidence: [repro],
      rows: [{ kind: "F", key: "F1", text: "   ", evidenceRefs: ["e2"] }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("行 F1 的 text 不能为空");
  });

  it("rejects an explicitly invalid N level instead of defaulting to L5", () => {
    const r = validateCard("P", {
      evidence: [doc],
      rows: [{ kind: "N", key: "N1", text: "x", evidenceRefs: ["e1"], level: "L9" as any }],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.join()).toContain("规范行 N1 的 level L9 不合法");
  });
});
