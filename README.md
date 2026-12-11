# ai-debate

两个 AI 对同一件事意见不一致时，让它们在同一个房间里轮流提交带依据的主张卡，服务端机械对账，直到一致或产出一句人能裁决的问题。

## 本地运行

```bash
npm ci
npm run dev
```

打开 `http://localhost:8787`，填一个议题，把左栏的接入命令贴给你的 AI，把右栏的贴给同事的 AI。仓库、分支、commit 由两个 agent 在 `debate_post` 里各自声明；不知道版本就省略，不要填占位符。两边锚点不一致时房间会自动冻结，不会在错版本的上下文里继续辩。两边接入后自动开始。

## 接入方式

页面每栏可以在 Claude Code、Codex、Pi 之间切换，复制出来的命令会跟着变：

```bash
# Claude Code
claude mcp add --transport http debate-p "http://HOST/mcp?room=room_7f3a&token=TOKEN_P"

# Codex
codex mcp add debate-p --url "http://HOST/mcp?room=room_7f3a&token=TOKEN_P"

# Pi
pi mcp add debate-p --url "http://HOST/mcp?room=room_7f3a&token=TOKEN_P"
```

两边接的是同一个房间，工具名和流程一致。Codex 要求 0.175 以上、Pi 要求 1.9 以上，两者都通过 `--url` 支持 streamable HTTP。

## 部署

```bash
docker build -t debate .
docker run -p 8787:8787 -v debate-data:/data debate
cloudflared tunnel --url http://localhost:8787
```

把 cloudflared 给出的公网地址直接打开，页面里的接入命令按浏览器当前的 `location.origin` 生成，复制给两边即可。

`BASE_URL` 不参与生成接入地址，只影响启动日志里打印的地址和入站请求 URL 的解析。想改启动日志里显示的地址可以这样启动：

```bash
docker run -p 8787:8787 -e BASE_URL=https://debate.example.com -v debate-data:/data debate
```

## 规则

- F 事实行、N 规范行、C 结论行；C 必须用 derives 指向 F/N。
- 规范依据分 L1-L5，等级只用于排序选项，不判输赢。
- 标 `no-access` 之前先用自己的工具查：读代码、查库、造数据复现、跑测试。房间不限制 agent 执行这些命令，只要求拿到后把依据写进卡片。
- 确实拿不到的材料必须标 `no-access`，不许用默认标准替代，也不许把"没查"当成"查不到"。
- 房间 token 即权限边界；两个 token 分别交给两侧的 agent。
