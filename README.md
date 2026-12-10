# ai-debate

两个 AI 对同一件事意见不一致时，让它们在同一个房间里轮流提交带依据的主张卡，服务端机械对账，直到一致或产出一句人能裁决的问题。

## 本地运行

```bash
npm install
npm run dev
```

打开 `http://localhost:8787`，填议题和版本锚点，把左栏的接入命令贴给你的 AI，把右栏的贴给同事的 AI。两边接入后自动开始。

## 部署

```bash
docker build -t debate .
docker run -p 8787:8787 -v debate-data:/data debate
cloudflared tunnel --url http://localhost:8787
```

把 cloudflared 给出的公网地址作为 `BASE_URL` 交给对方即可。

## 规则

- F 事实行、N 规范行、C 结论行；C 必须用 derives 指向 F/N。
- 规范依据分 L1-L5，等级只用于排序选项，不判输赢。
- 拿不到的材料必须标 `no-access`，不许用默认标准替代。
- 房间 token 即权限边界；两个 token 分别交给两侧的 agent。
