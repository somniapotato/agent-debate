import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { submitCard } from "../src/domain/turn.js";
import { exportMarkdown } from "../src/domain/export.js";
import { appendEvent } from "../src/db/events.js";
import { latestCards, latestEvidence } from "../src/db/cards.js";
import { buildNormGroups } from "../src/domain/verdict.js";
import { saveVerdict, type VerdictChoice } from "../src/db/verdicts.js";

const anchor = { repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" };
let db: Database;
let roomId: string;

beforeEach(() => {
  db = openDatabase(":memory:");
  const created = createRoom(db, { topic: "无反馈点击是否算 bug", anchor, maxRounds: 4, ttlMs: 1000 });
  roomId = created.room.id;
  joinRoom(db, roomId, created.tokens.P);
  joinRoom(db, roomId, created.tokens.R);
});

function normGapDecision(): VerdictChoice[] {
  submitCard(db, roomId, "P", {
    evidence: [
      { ref: "d1", type: "doc", locator: "PRD §3.2", content: "无反馈点击算 bug", level: "L1" },
      { ref: "d2", type: "doc", locator: "团队约定", content: "无反馈也算完成", level: "L4" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击算 bug", evidenceRefs: ["d1"], level: "L1" },
      { kind: "N", key: "N2", text: "无反馈也算完成", evidenceRefs: ["d2"], level: "L4" },
    ],
  });
  submitCard(db, roomId, "R", {
    evidence: [
      { ref: "d1", type: "doc", locator: "技术方案 §5", content: "无反馈点击不算 bug", level: "L2" },
      { ref: "d2", type: "doc", locator: "团队规范", content: "失败必须提示", level: "L3" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击不算 bug", evidenceRefs: ["d1"], level: "L2" },
      { kind: "N", key: "N2", text: "失败必须提示", evidenceRefs: ["d2"], level: "L3" },
    ],
  });

  const { groups } = buildNormGroups(
    ["N1", "N2"],
    latestCards(db, roomId),
    latestEvidence(db, roomId),
  );
  const n1 = groups[0]!.options.find((option) => option.id === "P:N1")!;
  const n2 = groups[1]!.options.find((option) => option.id === "P:N2")!;
  const choices: VerdictChoice[] = [
    { key: "N1", option: n1, reason: null },
    { key: "N2", option: n2, reason: "L4 与团队规范冲突，但当前业务以团队约定为准" },
  ];
  saveVerdict(db, roomId, { kind: "norm_gap", groups, choices, actor: "human:P" });
  appendEvent(
    db,
    roomId,
    "human_verdict",
    {
      choices: choices.map((choice) => ({
        key: choice.key,
        option: choice.option.id,
        label: choice.option.label,
        reason: choice.reason,
      })),
    },
    "human:P",
  );
  return choices;
}

describe("export", () => {
  it("contains topic, anchor, rows, evidence, derives and Chinese event summaries", () => {
    const card = {
      evidence: [
        { ref: "e1", type: "repro" as const, locator: "录屏", content: "点击无变化" },
        { ref: "e2", type: "doc" as const, locator: "PRD §3.2", content: "点击应有提示", level: "L1" as const },
      ],
      rows: [
        { kind: "F" as const, key: "F1", text: "点击无提示", evidenceRefs: ["e1"] },
        { kind: "F" as const, key: "F2", text: "接口返回 200", evidenceRefs: ["e1"] },
        { kind: "N" as const, key: "N1", text: "无反馈点击算 bug", evidenceRefs: ["e2"], level: "L1" as const },
        { kind: "C" as const, key: "C1", text: "是 bug", derives: ["F1", "F2", "N1"] },
      ],
    };
    submitCard(db, roomId, "P", card);
    submitCard(db, roomId, "R", card);

    const md = exportMarkdown(db, roomId);
    expect(md).toContain("无反馈点击是否算 bug");
    expect(md).toContain("feat/login");
    expect(md).toContain("E1");
    expect(md).toContain("C1 是 bug ← F1 F2 N1");
    expect(md).toContain("时间线");
    // Event types and room state are rendered in Chinese, not as raw identifiers.
    expect(md).toContain("已达成一致");
    expect(md).toContain("· 提交卡片：");
    expect(md).toContain("· 对账：");
    expect(md).not.toContain("· card_posted ·");
  });

  it("lists every human decision with its key, label, reason and operator", () => {
    const choices = normGapDecision();
    const md = exportMarkdown(db, roomId);

    expect(md).toContain("## 人工裁决");
    for (const choice of choices) {
      expect(md).toContain(`- ${choice.key}：${choice.option.label}`);
    }
    expect(md).toContain("L4 与团队规范冲突，但当前业务以团队约定为准");
    expect(md).toContain("理由：未填写");
    expect(md).toContain("人工（P 侧）");
    expect(md).toContain("人工裁决：");
  });

  it("marks the chosen row as adopted and the other side's row as rejected", () => {
    normGapDecision();
    const md = exportMarkdown(db, roomId);

    expect(md).toMatch(/N1 无反馈点击算 bug \[[^\]]+\]（已采纳）/);
    expect(md).toMatch(/N1 无反馈点击不算 bug \[[^\]]+\]（未采纳）/);
    expect(md).toMatch(/N2 无反馈也算完成 \[[^\]]+\]（已采纳）/);
    expect(md).toMatch(/N2 失败必须提示 \[[^\]]+\]（未采纳）/);
    expect((md.match(/（已采纳）/g) ?? []).length).toBe(2);
    expect((md.match(/（未采纳）/g) ?? []).length).toBe(2);
  });

  it("marks a side substituted by a human", () => {
    appendEvent(db, roomId, "human_substituted", { side: "P" }, "human:P");
    const md = exportMarkdown(db, roomId);
    expect(md).toContain("（由人代填，非该侧 AI 签署）");
  });

  it("does not mark a side that signed its own card after the substitution", () => {
    appendEvent(db, roomId, "human_substituted", { side: "P" }, "human:P", 1000);
    submitCard(
      db,
      roomId,
      "P",
      {
        evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击无变化" }],
        rows: [{ kind: "F", key: "F1", text: "点击无提示", evidenceRefs: ["e1"] }],
      },
      2000,
    );
    const md = exportMarkdown(db, roomId);
    expect(md).not.toContain("（由人代填，非该侧 AI 签署）");
  });

  it("settles the conclusion with the adopted side", () => {
    submitCard(db, roomId, "P", {
      evidence: [{ ref: "d1", type: "doc", locator: "PRD §3.2", content: "无反馈点击算 bug", level: "L1" }],
      rows: [
        { kind: "N", key: "N1", text: "无反馈点击算 bug", evidenceRefs: ["d1"], level: "L1" },
        { kind: "C", key: "C1", text: "是 bug", derives: ["N1"] },
      ],
    });
    submitCard(db, roomId, "R", {
      evidence: [{ ref: "d2", type: "doc", locator: "技术方案 §5", content: "无反馈点击不算 bug", level: "L2" }],
      rows: [
        { kind: "N", key: "N1", text: "无反馈点击不算 bug", evidenceRefs: ["d2"], level: "L2" },
        { kind: "C", key: "C1", text: "不是 bug", derives: ["N1"] },
      ],
    });
    const { groups } = buildNormGroups(["N1"], latestCards(db, roomId), latestEvidence(db, roomId));
    const choice: VerdictChoice = {
      key: "N1",
      option: groups[0]!.options.find((option) => option.id === "P:N1")!,
      reason: null,
    };
    saveVerdict(db, roomId, { kind: "norm_gap", groups, choices: [choice], actor: "human:P" });
    appendEvent(db, roomId, "human_verdict", { choices: [{ key: "N1", option: choice.option.id }] }, "human:P");

    const md = exportMarkdown(db, roomId);
    expect(md).toContain("C1 是 bug ← N1（已采纳）");
    expect(md).toContain("C1 不是 bug ← N1（未采纳）");
  });
});
