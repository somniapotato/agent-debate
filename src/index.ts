import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db/db.js";
import { createApp } from "./app.js";
import { createNodeServer } from "./http/server.js";
import { handleMcp } from "./http/mcp.js";
import { expireRooms } from "./domain/expiry.js";

const config = loadConfig();
if (!config.dbPath.includes(":memory:")) mkdirSync(dirname(config.dbPath), { recursive: true });
const db = openDatabase(config.dbPath);
const app = createApp({ db, config });
const server = createNodeServer(app, (req, res) => handleMcp(req, res, { db, config }));

setInterval(() => {
  try {
    expireRooms(db);
  } catch (err) {
    console.error("房间过期处理失败：", err);
  }
}, 5 * 60 * 1000).unref();

await server.listen(config.port);
console.log(`debate listening on ${config.baseUrl}`);
