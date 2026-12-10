import type { Database } from "better-sqlite3";
import type { Side } from "../domain/types.js";
import type { Outcome } from "../domain/reconcile.js";
import { getRoom } from "../db/rooms.js";
import { latestCards, latestEvidence } from "../db/cards.js";

const LEVEL_NAMES: Record<string, string> = {
  L1: "PRD", L2: "技术方案", L3: "团队约定", L4: "行业惯例", L5: "个人判断",
};

export function renderBrief(db: Database, roomId: string, side: Side): string {
  const room = getRoom(db, roomId);
  if (!room) return "房间不存在";
  return [
    `议题：${room.topic}`,
    `锚点：${room.anchor.repo} · ${room.anchor.branch} · commit ${room.anchor.commit} · ${room.anchor.env}${room.anchor.client ? ` · ${room.anchor.client}` : ""}`,
    `你是：${side === "P" ? "P 发起方" : "R 应对方"}`,
    `轮次上限：${room.maxRounds}`,
    "",
    "行格式：F 事实（依据 code/repro/log/test/screen）、N 规范（依据 doc，等级 L1-L5）、C 结论（用 derives 指向 F/N）。",
    "拿不到的材料标 no-access，不要用默认标准替代。",
    "流程：debate_wait → 读对方 → debate_post；只有对方新增依据时才能用 debate_concede。",
  ].join("\n");
}

export function renderOutcome(
  db: Database,
  roomId: string,
  side: Side,
  outcome: Outcome | { kind: string },
  evidenceMap: Record<string, string>,
): string {
  const room = getRoom(db, roomId);
  const mapText = Object.entries(evidenceMap)
    .map(([ref, code]) => `${ref} → ${code}`)
    .join("，");

  switch (outcome.kind) {
    case "aligned":
      return ["已达成一致。", `依据编号：${mapText || "无"}`, "房间已关闭，无需再提交。"].join("\n");
    case "fact_gap":
      return [
        `事实分歧：${(outcome as { keys: string[] }).keys.join("、")}`,
        `依据编号：${mapText || "无"}`,
        "请双方核对同一锚点下的实际行为，回填证据后重新提交。",
      ].join("\n");
    case "norm_gap":
      return [
        `规范分歧：${(outcome as { keys: string[] }).keys.join("、")}`,
        "两份依据打架，已冻结等待人工裁决。",
      ].join("\n");
    case "unreachable":
      return [
        `有一方无权访问：${(outcome as { keys: string[] }).keys.join("、")}`,
        "已转人工。不要再用默认标准推断。",
      ].join("\n");
    case "different_question":
      return "版本锚点不一致，这不是同一道题。请先对齐仓库、分支、commit 与环境。";
    case "invalid":
      return ["卡片被拒绝：", ...(outcome as { errors: string[] }).errors, "请修正后重新 debate_post。"].join("\n");
    case "bad_derivation":
      return [
        `结论行无法由已确认的事实与规范推出：${(outcome as { keys: string[] }).keys.join("、")}`,
        "请重写结论行，或补上缺失的 F/N 行。",
      ].join("\n");
    case "single_sided":
      return [
        `以下行只有一方提交：${(outcome as { keys: string[] }).keys.join("、")}`,
        "请对齐这些行，或由提交方撤回。",
      ].join("\n");
    case "card_invalid":
      return ["卡片格式有误：", ...(outcome as unknown as { errors: string[] }).errors].join("\n");
    default:
      return renderStatusText(db, roomId, side);
  }
}

export function renderStatusText(db: Database, roomId: string, side: Side): string {
  const room = getRoom(db, roomId);
  if (!room) return "房间不存在";
  const cards = latestCards(db, roomId);
  const evidence = latestEvidence(db, roomId);
  const lines = [
    `状态：${room.state}${room.currentTurn ? `，轮到 ${room.currentTurn}` : ""}，第 ${room.round}/${room.maxRounds} 轮`,
  ];
  for (const s of ["P", "R"] as Side[]) {
    if (!cards[s].length) continue;
    lines.push(`${s} 的卡片：`);
    for (const row of cards[s]) {
      const codes = row.evidence.map((c) => `${c}(${evidence.get(c)?.level ? LEVEL_NAMES[evidence.get(c)!.level!] : evidence.get(c)?.type ?? "?"})`);
      lines.push(`  ${row.key} ${row.text}${codes.length ? ` [${codes.join(" ")}]` : ""}`);
    }
  }
  return lines.join("\n");
}
