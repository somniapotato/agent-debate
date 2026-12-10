import { Hono } from "hono";
import type { Database } from "better-sqlite3";
import type { Config } from "./config.js";
import { pageRoutes } from "./http/pages.js";
import { humanRoutes } from "./http/human.js";

export function createApp(deps: { db: Database; config: Config }) {
  const app = new Hono();
  app.route("/", humanRoutes(deps));
  app.route("/", pageRoutes(deps));
  return app;
}
