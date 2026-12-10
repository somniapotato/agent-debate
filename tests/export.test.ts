import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "better-sqlite3";
import { openDatabase } from "../src/db/db.js";
import { createRoom, joinRoom } from "../src/db/rooms.js";
import { submitCard } from "../src/domain/turn.js";
import { exportMarkdown } from "../src/domain/export.js";
import { appendEvent } from "../src/db/events.js";
import { latestCards, latestEvidence } from "../src/db/cards.js";
import { buildNormOptions } from "../src/domain/verdict.js";
import { saveVerdict } from "../src/db/verdicts.js";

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

function normGapDecision() {
  submitCard(db, roomId, "P", {
    evidence: [
      { ref: "d1", type: "doc", locator: "PRD §3.2", content: "无反馈点击算 bug", level: "L1" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击算 bug", evidenceRefs: ["d1"], level: "L1" },
    ],
  });
  submitCard(db, roomId, "R", {
    evidence: [
      { ref: "d1", type: "doc", locator: "技术方案 §5", content: "无反馈点击不算 bug", level: "L2" },
    ],
    rows: [
      { kind: "N", key: "N1", text: "无反馈点击不算 bug", evidenceRefs: ["d1"], level: "L2" },
    ],
  });

  const { question, options } = buildNormOptions(
    ["N1"],
    latestCards(db, roomId),
    latestEvidence(db, roomId),
  );
  const choice = options.find((option) => option.id === "R:N1")!;
  saveVerdict(db, roomId, {
    kind: "norm_gap",
    question,
    options,
    choice,
    reason: "L2 方案覆盖了重试场景",
    actor: "human:P",
  });
  appendEvent(
    db,
    roomId,
    "human_verdict",
    { option: choice.id, label: choice.label, reason: "L2 方案覆盖了重试场景" },
    "human:P",
  );
  return choice;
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

  it("records the human decision with its label, reason and operator", () => {
    const choice = normGapDecision();
    const md = exportMarkdown(db, roomId);

    expect(md).toContain("## 人工裁决");
    expect(md).toContain(`- 选择：${choice.label}`);
    expect(md).toContain("L2 方案覆盖了重试场景");
    expect(md).toContain("人工（P 侧）");
    expect(md).toContain("人工裁决：");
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
});
