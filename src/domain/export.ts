import type { Database } from "better-sqlite3";
import { getRoom, getSideAnchor } from "../db/rooms.js";
import { latestCards, latestEvidence } from "../db/cards.js";
import { listEvents, type EventRecord } from "../db/events.js";
import { latestVerdict } from "../db/verdicts.js";
import type { Anchor, Side } from "../domain/types.js";

const STATE_LABELS: Record<string, string> = {
  lobby: "等待双方接入",
  turn_p: "轮到 P 侧",
  turn_r: "轮到 R 侧",
  agreed: "已达成一致",
  needs_human: "需要人工",
  abandoned: "已过期 / 关闭",
};

const EVENT_LABELS: Record<string, string> = {
  room_created: "建房间",
  side_joined: "接入",
  room_started: "开始",
  turn_started: "轮次",
  card_posted: "提交卡片",
  card_rejected: "卡片被拒",
  reconciled: "对账",
  agreed: "达成一致",
  needs_human: "转人工",
  round_limit_reached: "轮次上限",
  anchor_mismatch: "锚点不一致",
  human_verdict: "人工裁决",
  human_freeze: "人工冻结",
  human_end: "人工结束",
  human_substituted: "人工代答",
  expired: "过期",
};

const OUTCOME_LABELS: Record<string, string> = {
  aligned: "已对齐",
  fact_gap: "事实缺口",
  norm_gap: "规范分歧",
  unreachable: "无法继续",
  invalid: "卡片无效",
  bad_derivation: "结论推导不成立",
  single_sided: "单边行",
  no_conclusion: "缺少结论行",
  different_question: "锚点不一致",
};

function anchorText(anchor: Anchor | null | undefined): string {
  if (!anchor) return "（缺失）";
  const base = `${anchor.repo} · ${anchor.branch} · ${anchor.commit} · ${anchor.env}`;
  return anchor.client ? `${base} · ${anchor.client}` : base;
}

function anchorIsEmpty(anchor: Anchor | null | undefined): boolean {
  return !anchor || (!anchor.repo && !anchor.branch && !anchor.commit && !anchor.env);
}

function actorLabel(actor: string): string {
  if (actor === "P") return "P 侧";
  if (actor === "R") return "R 侧";
  if (actor === "system") return "系统";
  if (actor === "human:P") return "人工（P 侧）";
  if (actor === "human:R") return "人工（R 侧）";
  return actor;
}

function outcomeLabel(outcome: unknown): string {
  if (!outcome || typeof outcome !== "object") return "未知结果";
  const o = outcome as { kind?: string; keys?: string[]; side?: string };
  const kind = o.kind ?? "";
  const base = OUTCOME_LABELS[kind] ?? kind ?? "未知结果";
  const keys = o.keys?.length ? `（${o.keys.join("、")}）` : "";
  const side = o.side ? `（${o.side} 侧）` : "";
  return `${base}${side}${keys}`;
}

function eventSummary(event: EventRecord): string {
  const p = (event.payload && typeof event.payload === "object" ? event.payload : {}) as Record<
    string,
    unknown
  >;
  const side = typeof p.side === "string" ? p.side : "";
  switch (event.type) {
    case "room_created":
      return `创建房间「${String(p.topic ?? "")}」`;
    case "side_joined":
      return `${side} 侧已接入`;
    case "room_started":
      return `辩论开始：第 ${String(p.round ?? "")} 轮，${String(p.turn ?? "")} 侧先发言`;
    case "turn_started":
      return `轮到 ${String(p.turn ?? "")} 侧（第 ${String(p.round ?? "")} 轮）`;
    case "card_posted": {
      const rows = Array.isArray(p.rows) ? (p.rows as Array<{ key?: string }>) : [];
      const keys = rows.map((row) => row.key).filter((key): key is string => Boolean(key));
      return `${side} 侧提交第 ${String(p.round ?? "")} 轮卡片${keys.length ? `：${keys.join(" ")}` : ""}`;
    }
    case "card_rejected": {
      const errors = Array.isArray(p.errors) ? (p.errors as string[]) : [];
      return `${side} 侧卡片被拒：${errors.join("；")}`;
    }
    case "reconciled":
      return `对账：${outcomeLabel(p.outcome)}`;
    case "agreed":
      return "双方达成一致";
    case "needs_human":
      return `转人工：${outcomeLabel(p.outcome)}`;
    case "round_limit_reached":
      return `达到轮次上限（第 ${String(p.round ?? "")} 轮）`;
    case "anchor_mismatch":
      return `锚点不一致：声明 ${anchorText(p.got as Anchor | undefined)}，对方 ${anchorText(
        p.expected as Anchor | undefined,
      )}`;
    case "human_verdict": {
      const choices = Array.isArray(p.choices)
        ? (p.choices as Array<{ key?: string; label?: string; reason?: string | null }>)
        : [];
      if (choices.length) {
        const parts = choices.map((choice) => {
          const reason = choice.reason ? `（理由：${choice.reason}）` : "";
          return `${choice.key ?? ""} ${choice.label ?? ""}${reason}`.trim();
        });
        return `人工裁决：${parts.join("；")}`;
      }
      const label = typeof p.label === "string" ? p.label : String(p.option ?? "");
      const reason = typeof p.reason === "string" && p.reason ? `；理由：${p.reason}` : "";
      return `人工裁决：${label}${reason}`;
    }
    case "human_freeze":
      return "人工冻结，转人工处理";
    case "human_end":
      return "人工结束房间";
    case "human_substituted":
      return `人工代答 ${side} 侧`;
    case "expired":
      return "房间过期，转只读";
    default:
      return event.type;
  }
}

function lastSubmittedAt(db: Database, roomId: string, side: Side): number | null {
  const row = db
    .prepare(
      "select submitted_at from cards where room_id = ? and side = ? order by round desc, submitted_at desc limit 1",
    )
    .get(roomId, side) as { submitted_at: number } | undefined;
  return row?.submitted_at ?? null;
}

export function exportMarkdown(db: Database, roomId: string): string {
  const room = getRoom(db, roomId);
  if (!room) return "# 房间不存在\n";
  const cards = latestCards(db, roomId);
  const evidence = latestEvidence(db, roomId);
  const events = listEvents(db, roomId, 0);
  const verdict = latestVerdict(db, roomId);
  const adopted = new Set<string>();
  const rejected = new Set<string>();
  if (verdict) {
    for (const choice of verdict.choices) {
      for (const side of ["P", "R"] as Side[]) {
        const bucket = side === choice.option.side ? adopted : rejected;
        bucket.add(`${side}:${choice.key}`);
      }
    }
  }

  // Substitution only sticks when the side has not signed its own card since.
  const substitutedAt = new Map<Side, number>();
  for (const e of events) {
    if (e.type !== "human_substituted") continue;
    const side = (e.payload as { side?: Side }).side;
    if (side === "P" || side === "R") substitutedAt.set(side, e.ts);
  }
  const substituted = (side: Side): boolean => {
    const ts = substitutedAt.get(side);
    if (ts === undefined) return false;
    const submitted = lastSubmittedAt(db, roomId, side);
    return submitted === null || submitted < ts;
  };

  const declaredAnchors = (["P", "R"] as Side[])
    .map((side) => [side, getSideAnchor(db, roomId, side)] as const)
    .filter(([, anchor]) => !anchorIsEmpty(anchor))
    .map(([side, anchor]) => `- ${side} 声明：${anchorText(anchor ?? undefined)}`);
  const anchorLines = anchorIsEmpty(room.anchor)
    ? declaredAnchors
    : [`- 锚点：${anchorText(room.anchor)}`];

  const lines: string[] = [
    `# ${room.topic}`,
    "",
    `- 房间：${room.id}`,
    ...anchorLines,
    `- 状态：${STATE_LABELS[room.state] ?? room.state}`,
    `- 轮次：${room.round}/${room.maxRounds}`,
    "",
  ];

  if (verdict && verdict.choices.length) {
    lines.push("## 人工裁决", "", `- 操作者：${actorLabel(verdict.decidedBy ?? "")}`);
    for (const choice of verdict.choices) {
      lines.push(`- ${choice.key}：${choice.option.label}`);
      lines.push(`  - 理由：${choice.reason?.trim() ? choice.reason : "未填写"}`);
    }
    lines.push("");
  }

  lines.push("## 最终卡片", "");

  const decidedSides = new Set(verdict?.choices.map((choice) => choice.option.side) ?? []);
  const settledSide =
    decidedSides.size === 1 ? [...decidedSides][0]! : null;
  const conclusionSettled =
    settledSide !== null && cards[settledSide].some((row) => row.kind === "C");

  for (const side of ["P", "R"] as Side[]) {
    lines.push(`### ${side}${substituted(side) ? "（由人代填，非该侧 AI 签署）" : ""}`, "");
    for (const row of cards[side]) {
      const decisionMark = adopted.has(`${side}:${row.key}`)
        ? "（已采纳）"
        : rejected.has(`${side}:${row.key}`)
          ? "（未采纳）"
          : "";
      if (row.kind === "C") {
        const derives = row.derives.length ? ` ← ${row.derives.join(" ")}` : "";
        const conclusionMark =
          decisionMark ||
          (conclusionSettled
            ? side === settledSide
              ? "（已采纳）"
              : "（未采纳）"
            : "");
        lines.push(`- ${row.key} ${row.text}${derives}${conclusionMark}`);
      } else {
        const refs = row.evidence.length ? ` [${row.evidence.join(" ")}]` : "";
        lines.push(`- ${row.key} ${row.text}${refs}${decisionMark}`);
      }
    }
    lines.push("");
  }

  lines.push("## 依据清单", "");
  for (const e of evidence.values()) {
    lines.push(`- ${e.code} · ${e.type} · ${e.locator}${e.level ? ` · ${e.level}` : ""} — ${e.content}`);
  }

  lines.push("", "## 时间线", "");
  for (const e of events) {
    lines.push(
      `- ${new Date(e.ts).toISOString()} · ${actorLabel(e.actor)} · ${
        EVENT_LABELS[e.type] ?? e.type
      }：${eventSummary(e)}`,
    );
  }

  return lines.join("\n") + "\n";
}
