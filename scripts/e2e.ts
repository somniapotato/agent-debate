import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/db.js";
import { createApp } from "../src/app.js";
import { createNodeServer } from "../src/http/server.js";
import { handleMcp } from "../src/http/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const config = { ...loadConfig({}), port: 0, dbPath: ":memory:" };
const db = openDatabase(":memory:");
const app = createApp({ db, config });
const server = createNodeServer(app, (req, res) => handleMcp(req, res, { db, config }));
await server.listen(0);

const res = await app.request("/rooms", {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ topic: "无反馈点击是否算 bug", repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" }),
});
const location = res.headers.get("location")!;
const roomId = location.match(/\/room\/(room_[a-z0-9]+)/)![1]!;
const frag = new URLSearchParams(location.split("#")[1]);
const port = server.port();

async function connect(side: "p" | "r") {
  const token = frag.get(side)!;
  const client = new Client({ name: `e2e-${side}`, version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp?room=${roomId}&token=${token}`));
  await client.connect(transport);
  return client;
}

let p: Client | undefined;
let r: Client | undefined;
try {
  p = await connect("p");
  r = await connect("r");
  await p.callTool({ name: "debate_brief", arguments: {} });
  await r.callTool({ name: "debate_brief", arguments: {} });

  const card = {
    evidence: [{ ref: "e1", type: "repro", locator: "录屏 00:12", content: "点击后无任何变化" }],
    rows: [
      { kind: "F", key: "F1", text: "点击提交后无任何提示", evidenceRefs: ["e1"] },
      { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
    ],
    anchor: { repo: "web-x", branch: "feat/login", commit: "3f2a1c", env: "staging" },
  };

  const pRes = await p.callTool({ name: "debate_post", arguments: card });
  console.log(pRes.content);
  const rRes = await r.callTool({ name: "debate_post", arguments: card });
  console.log(rRes.content);
} finally {
  await p?.close();
  await r?.close();
  await server.close();
}
