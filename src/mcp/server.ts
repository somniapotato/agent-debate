import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Database } from "better-sqlite3";
import type { Config } from "../config.js";
import type { Side } from "../domain/types.js";
import { getRoom } from "../db/rooms.js";
import { concede, submitCard, waitForTurn } from "../domain/turn.js";
import { renderBrief, renderOutcome, renderStatusText } from "./text.js";

export interface ToolContext {
  db: Database;
  config: Config;
  roomId: string;
  side: Side;
}

const rowSchema = z.object({
  kind: z.enum(["F", "N", "C"]),
  key: z.string(),
  text: z.string(),
  evidenceRefs: z.array(z.string()).optional(),
  level: z.enum(["L1", "L2", "L3", "L4", "L5"]).optional(),
  status: z.enum(["assert", "no-access"]).optional(),
  derives: z.array(z.string()).optional(),
});

const evidenceSchema = z.object({
  ref: z.string(),
  type: z.enum(["code", "repro", "log", "test", "doc", "screen"]),
  locator: z.string(),
  content: z.string(),
  level: z.enum(["L1", "L2", "L3", "L4", "L5"]).optional(),
});

// Every field is optional at the schema level so a partial anchor reaches
// hasAnchor and gets the actionable Chinese error instead of a zod type error.
const anchorSchema = z.object({
  repo: z.string().optional(),
  branch: z.string().optional(),
  commit: z.string().optional(),
  env: z.string().optional(),
  client: z.string().optional(),
});

type AnchorInput = z.infer<typeof anchorSchema>;
type CompleteAnchor = { repo: string; branch: string; commit: string; env: string; client?: string };

// 这些结果要求 agent 采取行动，应标记为工具错误。
const ACTIONABLE_OUTCOMES = new Set(["invalid", "bad_derivation", "different_question"]);

function hasAnchor(anchor: AnchorInput | undefined): anchor is CompleteAnchor {
  if (!anchor) return false;
  return [anchor.repo, anchor.branch, anchor.commit, anchor.env].every(
    (value) => typeof value === "string" && value.trim() !== "",
  );
}

export function buildMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: "debate", version: "0.1.0" });

  server.registerTool(
    "debate_brief",
    {
      title: "读取议题与规则",
      description: "返回议题、锚点、你的角色和对账规则。加入房间后先调用一次。",
      inputSchema: {},
    },
    async () => ({
      content: [{ type: "text", text: renderBrief(ctx.db, ctx.roomId, ctx.side) }],
    }),
  );

  server.registerTool(
    "debate_wait",
    {
      title: "等待轮次",
      description: "阻塞直到轮到你或辩论结束。返回对方新增的依据。",
      inputSchema: {},
    },
    async () => {
      const state = await waitForTurn(ctx.db, ctx.roomId, ctx.side, ctx.config.waitTimeoutMs);
      if (state === "idle")
        return { content: [{ type: "text", text: `暂时没有轮到你。\n${renderStatusText(ctx.db, ctx.roomId, ctx.side)}\n继续调用 debate_wait，不要停下来问我。` }] };
      if (state === "terminal")
        return { content: [{ type: "text", text: `辩论已结束。\n${renderStatusText(ctx.db, ctx.roomId, ctx.side)}` }] };
      return { content: [{ type: "text", text: `【轮到你了 · ${ctx.side}】\n${renderStatusText(ctx.db, ctx.roomId, ctx.side)}` }] };
    },
  );

  server.registerTool(
    "debate_post",
    {
      title: "提交主张卡",
      description: "提交你方当前立场的完整快照。rows 为 F/N/C 行，evidence 为编号前的本地证据。",
      inputSchema: {
        rows: z.array(rowSchema),
        evidence: z.array(evidenceSchema).optional(),
        anchor: anchorSchema.optional(),
      },
    },
    async ({ rows, evidence, anchor }) => {
      // The anchor is optional: an agent that genuinely does not know its
      // version should omit it rather than invent placeholders.
      const declared = hasAnchor(anchor) ? anchor : undefined;
      const r = submitCard(ctx.db, ctx.roomId, ctx.side, { rows, evidence, anchor: declared });
      if (!r.ok) return { content: [{ type: "text", text: r.text }], isError: true };
      const base = r.text || renderOutcome(ctx.db, ctx.roomId, ctx.side, r.outcome, r.evidenceMap);
      const waiting = ["single_sided", "fact_gap", "no_conclusion"].includes(r.outcome.kind);
      return {
        content: [
          {
            type: "text",
            text: waiting ? `${base}\n\n下一步：调用 debate_wait 等对方，不要停。` : base,
          },
        ],
        isError: ACTIONABLE_OUTCOMES.has(r.outcome.kind),
      };
    },
  );

  server.registerTool(
    "debate_concede",
    {
      title: "改立场",
      description: "引用对方最新一轮的依据编号并提交修正后的卡片。编号不存在会被拒绝。",
      inputSchema: {
        cited_ids: z.array(z.string()),
        rows: z.array(rowSchema),
        evidence: z.array(evidenceSchema).optional(),
        anchor: anchorSchema.optional(),
      },
    },
    async ({ cited_ids, rows, evidence, anchor }) => {
      const declared = hasAnchor(anchor) ? anchor : undefined;
      const r = concede(ctx.db, ctx.roomId, ctx.side, cited_ids, { rows, evidence, anchor: declared });
      if (!r.ok) return { content: [{ type: "text", text: r.text }], isError: true };
      return {
        content: [
          {
            type: "text",
            text: r.text || renderOutcome(ctx.db, ctx.roomId, ctx.side, r.outcome, r.evidenceMap),
          },
        ],
        isError: ACTIONABLE_OUTCOMES.has(r.outcome.kind),
      };
    },
  );

  server.registerTool(
    "debate_status",
    {
      title: "查看状态",
      description: "立即返回当前对账状态，不阻塞。",
      inputSchema: {},
    },
    async () => {
      const room = getRoom(ctx.db, ctx.roomId);
      if (!room) return { content: [{ type: "text", text: "房间不存在" }], isError: true };
      return { content: [{ type: "text", text: renderStatusText(ctx.db, ctx.roomId, ctx.side) }] };
    },
  );

  return server;
}
