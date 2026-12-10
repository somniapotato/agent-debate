import type { Child } from "hono/jsx";

export function Layout(props: { title: string; children: Child }) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title}</title>
        <link rel="stylesheet" href="/public/styles.css" />
      </head>
      <body>
        <header class="topbar">
          <span class="brand">debate</span>
          <span class="online"><i class="dot" id="service-dot" /> <span id="service-label">连接中</span></span>
        </header>
        {props.children}
        <script src="/public/room.js" defer />
      </body>
    </html>
  );
}
