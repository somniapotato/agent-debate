import type { Database } from "better-sqlite3";
import { getRoom } from "../db/rooms.js";
import { latestCards, latestEvidence } from "../db/cards.js";
import { listEvents } from "../db/events.js";

export function exportMarkdown(db: Database, roomId: string): string {
  const room = getRoom(db, roomId);
  if (!room) return "# 房间不存在\n";
  const cards = latestCards(db, roomId);
  const evidence = latestEvidence(db, roomId);
  const events = listEvents(db, roomId, 0);
  const substituted = new Set(
    events
      .filter((e) => e.type === "human_substituted")
      .map((e) => (e.payload as { side: "P" | "R" }).side),
  );

  const lines: string[] = [
    `# ${room.topic}`,
    "",
    `- 房间：${room.id}`,
    `- 锚点：${room.anchor.repo} · ${room.anchor.branch} · ${room.anchor.commit} · ${room.anchor.env}${room.anchor.client ? ` · ${room.anchor.client}` : ""}`,
    `- 状态：${room.state}`,
    `- 轮次：${room.round}/${room.maxRounds}`,
    "",
    "## 最终卡片",
    "",
  ];

  for (const side of ["P", "R"] as const) {
    lines.push(`### ${side}${substituted.has(side) ? "（由人代填，非该侧 AI 签署）" : ""}`, "");
    for (const row of cards[side]) {
      lines.push(`- ${row.key} ${row.text}${row.evidence.length ? ` [${row.evidence.join(" ")}]` : ""}`);
    }
    lines.push("");
  }

  lines.push("## 依据清单", "");
  for (const e of evidence.values()) {
    lines.push(`- ${e.code} · ${e.type} · ${e.locator}${e.level ? ` · ${e.level}` : ""} — ${e.content}`);
  }

  lines.push("", "## 时间线", "");
  for (const e of events) {
    lines.push(`- ${new Date(e.ts).toISOString()} · ${e.type} · ${e.actor}`);
  }

  return lines.join("\n") + "\n";
}
