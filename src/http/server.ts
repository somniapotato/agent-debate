import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import type { Hono } from "hono";

export interface AppServer {
  listen(port: number): Promise<void>;
  port(): number;
  close(): Promise<void>;
}

export function createNodeServer(
  app: Hono,
  onMcp: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => Promise<void>,
): AppServer {
  const listener = getRequestListener(app.fetch);
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname;
    if (pathname === "/mcp") {
      void onMcp(req, res).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
      return;
    }
    listener(req, res);
  });
  return {
    listen: (port) =>
      new Promise((resolve, reject) => {
        const onError = (err: Error) => reject(err);
        server.once("error", onError);
        server.listen(port, () => {
          server.off("error", onError);
          resolve();
        });
      }),
    port: () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return 0;
      return addr.port;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
