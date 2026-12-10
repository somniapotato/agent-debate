import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/db.js";
import { createApp } from "../src/app.js";
import { createNodeServer } from "../src/http/server.js";
import { handleMcp } from "../src/http/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

describe("end to end", () => {
  it("runs a full debate to agreement", async () => {
    const config = { ...loadConfig({}), dbPath: ":memory:" };
    const db = openDatabase(":memory:");
    const app = createApp({ db, config });
    const server = createNodeServer(app, (req, res) => handleMcp(req, res, { db, config }));
    await server.listen(0);
    const port = server.port();

    let p: Client | undefined;
    let r: Client | undefined;
    try {
      const res = await app.request("/rooms", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ topic: "t", repo: "r", branch: "b", commit: "c", env: "e" }),
      });
      const location = res.headers.get("location")!;
      const roomId = location.match(/\/room\/(room_[a-z0-9]+)/)![1]!;
      const frag = new URLSearchParams(location.split("#")[1]);

      const make = async (side: "p" | "r") => {
        const client = new Client({ name: side, version: "0.1.0" });
        const transport = new StreamableHTTPClientTransport(
          new URL(`http://127.0.0.1:${port}/mcp?room=${roomId}&token=${frag.get(side)}`),
        );
        await client.connect(transport);
        return client;
      };

      p = await make("p");
      r = await make("r");
      await p.callTool({ name: "debate_brief", arguments: {} });
      await r.callTool({ name: "debate_brief", arguments: {} });

      const card = {
        evidence: [{ ref: "e1", type: "repro", locator: "录屏", content: "点击后无变化" }],
        rows: [
          { kind: "F", key: "F1", text: "点击后无提示", evidenceRefs: ["e1"] },
          { kind: "C", key: "C1", text: "是 bug", derives: ["F1"] },
        ],
        anchor: { repo: "r", branch: "b", commit: "c", env: "e" },
      };
      await p.callTool({ name: "debate_post", arguments: card });
      const last = await r.callTool({ name: "debate_post", arguments: card });
      const text = (last.content as Array<{ text: string }>)[0]!.text;
      expect(text).toContain("已达成一致");
    } finally {
      await p?.close();
      await r?.close();
      await server.close();
    }
  }, 20000);
});
