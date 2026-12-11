import type { Database } from "better-sqlite3";
import type { Side } from "../domain/types.js";
import type { Outcome } from "../domain/reconcile.js";
import { getRoom } from "../db/rooms.js";
import { latestCards, latestEvidence, opponentNewEvidenceCodes } from "../db/cards.js";
import { latestReconciled } from "../db/events.js";

export function renderBrief(db: Database, roomId: string, side: Side): string {
  const room = getRoom(db, roomId);
  if (!room) return "房间不存在";
  const cards = latestCards(db, roomId);
  const hasAnchor = Boolean(room.anchor.repo || room.anchor.branch || room.anchor.commit || room.anchor.env);
  const lines = [
    `议题：${room.topic}`,
    hasAnchor
      ? `锚点（房间设定）：${room.anchor.repo} · ${room.anchor.branch} · commit ${room.anchor.commit} · ${room.anchor.env}${room.anchor.client ? ` · ${room.anchor.client}` : ""}`
      : "锚点：确定自己看的版本就带上 repo / branch / commit / env；不确定就省略，不要填「待确认」这类占位符。",
    `你是：${side === "P" ? "P 发起方" : "R 应对方"}`,
    `轮次上限：${room.maxRounds}`,
  ];
  if (side === "P" && room.hint) {
    lines.push(`发起方方向提示（不参与对账）：${room.hint}`);
  }
  const hasCards = cards.P.length > 0 || cards.R.length > 0;
  let next: string;
  if (room.state === "lobby") {
    next = "房间还在等双方接入。调用 debate_wait 等待开局；对方接入后你会拿到轮次。";
  } else if (room.state === "needs_human") {
    next = "房间已进入人工阶段，不要再提交，等待人在页面上裁决。";
  } else if (room.state === "agreed" || room.state === "abandoned") {
    next = "这场已经结束，不用再提交。可以导出记录或新开房间。";
  } else if (room.currentTurn === side) {
    next = hasCards
      ? "轮到你。调用 debate_post 提交你方当前立场的完整卡片；只有接受对方本轮新增依据时才用 debate_concede。"
      : "轮到你。现在直接调用 debate_post 提交第一张主张卡，不要先停下来询问用户。";
  } else {
    next = "还没轮到你。调用 debate_wait，拿到对方内容后再提交。";
  }
  lines.push(
    "",
    "行格式：F 事实（依据 code/repro/log/test/screen）、N 规范（依据 doc，等级 L1-L5）、C 结论（用 derives 指向 F/N）。",
    "在标 no-access 之前，先用你自己的工具（读代码、查库、造数据复现、跑测试）尝试获取；确实拿不到时才标 no-access，不要用默认标准替代，也不要把没查当成查不到。",
    "流程：debate_wait → 读对方 → debate_post；只有对方新增依据时才能用 debate_concede。",
    "",
    `下一步：${next}`,
  );
  return lines.join("\n");
}

export function renderOutcome(
  db: Database,
  roomId: string,
  side: Side,
  outcome: Outcome | { kind: "wrong_turn" },
  evidenceMap: Record<string, string>,
): string {
  const room = getRoom(db, roomId);
  const mapText = Object.entries(evidenceMap)
    .map(([ref, code]) => `${ref} → ${code}`)
    .join("，");

  switch (outcome.kind) {
    case "aligned":
      return ["已达成一致。", `依据编号：${mapText || "无"}`, "房间已关闭，无需再提交。"].join("\n");
    case "no_conclusion":
      return "事实与规范已对齐，但双方都没有结论行。请补一条 C 行（derives 指向已对齐的行）。";
    case "fact_gap":
      return [
        `事实分歧：${outcome.keys.join("、")}`,
        `依据编号：${mapText || "无"}`,
        "请双方核对同一锚点下的实际行为，回填证据后重新提交。",
      ].join("\n");
    case "norm_gap":
      return [
        `规范分歧：${outcome.keys.join("、")}`,
        "两份依据打架，已冻结等待人工裁决。",
      ].join("\n");
    case "unreachable":
      return [
        `有一方无权访问：${outcome.keys.join("、")}`,
        "已转人工。不要再用默认标准推断。",
      ].join("\n");
    case "different_question":
      return "版本锚点不一致，这不是同一道题。请先对齐仓库、分支、commit 与环境。";
    case "invalid":
      return ["卡片被拒绝：", ...outcome.errors, "请修正后重新 debate_post。"].join("\n");
    case "bad_derivation": {
      const keys = outcome.keys.join("、");
      if (outcome.reason === "contradictory_conclusions") {
        const opponent: Side = side === "P" ? "R" : "P";
        const cards = latestCards(db, roomId);
        const conclusions = (target: Side): string => {
          const rows = cards[target].filter((row) => row.kind === "C");
          return rows.length
            ? rows.map((row) => `${row.key} ${row.text}`).join("；")
            : "（无结论行）";
        };
        return [
          `双方结论互相矛盾：${keys}`,
          `你方结论：${conclusions(side)}`,
          `对方结论：${conclusions(opponent)}`,
          "同一组已确认的事实与规范不应推出相反结论。请核对推导过程，或引用依据改正立场。",
        ].join("\n");
      }
      return [
        `结论行无法由已确认的事实与规范推出：${keys}`,
        "请检查 derives 指向的行：必须存在、双方都已提交，且不能是结论行。补齐后重写 C 行。",
      ].join("\n");
    }
    case "single_sided":
      return [
        `以下行只有一方提交：${outcome.keys.join("、")}`,
        "请对齐这些行，或由提交方撤回。",
      ].join("\n");
    default:
      return renderStatusText(db, roomId, side);
  }
}

const ROW_STATUS_NAMES: Record<string, string> = {
  agree: "agree",
  conflict: "conflict",
  single_sided: "single",
  unreachable: "unreachable",
  invalid: "invalid",
};

export function renderStatusText(db: Database, roomId: string, side: Side): string {
  const room = getRoom(db, roomId);
  if (!room) return "房间不存在";
  const cards = latestCards(db, roomId);
  const evidence = latestEvidence(db, roomId);
  const opponentNew = new Set(opponentNewEvidenceCodes(db, roomId, side));
  const STATE_TEXT: Record<string, string> = {
    lobby: "等待双方接入",
    turn_p: "轮到 P，等它提交",
    turn_r: "轮到 R，等它提交",
    agreed: "已达成一致",
    needs_human: "等待人工裁决",
    abandoned: "已结束",
  };
  const lines = [
    `状态：${STATE_TEXT[room.state] ?? room.state}，第 ${room.round}/${room.maxRounds} 轮`,
  ];
  for (const s of ["P", "R"] as Side[]) {
    if (!cards[s].length) continue;
    lines.push(`${s} 的卡片：`);
    for (const row of cards[s]) {
      if (row.kind === "C") {
        const derives = row.derives.length ? ` ← ${row.derives.join(" ")}` : "";
        lines.push(`  ${row.key} ${row.text}${derives}`);
        continue;
      }
      lines.push(`  ${row.key} ${row.text}`);
      for (const code of row.evidence) {
        const record = evidence.get(code);
        if (!record) continue;
        const level = row.kind === "N" ? row.level ?? record.level : undefined;
        const levelPart = level ? ` · ${level}` : "";
        const marker = opponentNew.has(code) ? "（对方本轮新增）" : "";
        lines.push(
          `    ${code} · ${record.type} · ${record.locator}${levelPart} — ${record.content}${marker}`,
        );
      }
    }
  }

  const reconciled = latestReconciled(db, roomId);
  if (reconciled) {
    lines.push(`对账：${reconciled.outcome.kind}`);
    for (const row of reconciled.rows) {
      lines.push(`  ${row.key} [${ROW_STATUS_NAMES[row.status] ?? row.status}]`);
    }
  }
  return lines.join("\n");
}
