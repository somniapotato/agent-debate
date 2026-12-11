import type { IncomingMessage, ServerResponse } from "node:http";
import type { Database } from "better-sqlite3";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Config } from "../config.js";
import { joinRoom } from "../db/rooms.js";
import { buildMcpServer } from "../mcp/server.js";

export async function handleMcp(
  req: IncomingMessage,
  res: ServerResponse,
  deps: { db: Database; config: Config },
): Promise<void> {
  // 无状态传输没有服务端主动推送，除 POST 外的请求（GET/DELETE 等）一律拒绝，避免客户端打开永不结束的 SSE 流。
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("allow", "POST");
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }),
    );
    return;
  }

  const url = new URL(req.url ?? "/", deps.config.baseUrl);
  const roomId = url.searchParams.get("room") ?? "";
  const token = url.searchParams.get("token") ?? "";
  const joined = joinRoom(deps.db, roomId, token);
  if (!joined) {
    res.statusCode = 401;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: "房间或 token 无效" }));
    return;
  }
  const side = joined.side;

  const server = buildMcpServer({ db: deps.db, config: deps.config, roomId, side });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  await transport.handleRequest(req, res);
  res.on("close", () => {
    void server.close();
  });
}
