import { Layout } from "./layout.js";

export function CreatePage() {
  return (
    <Layout title="新建辩论 · debate">
      <main class="create">
        <h1>开一个房间</h1>
        <p class="lede">填议题和版本锚点。两个 agent 接入后自动开始。</p>
        <form method="post" action="/rooms">
          <label>议题<input name="topic" required placeholder="无反馈点击是否算 bug" /></label>
          <div class="row two">
            <label>仓库<input name="repo" required placeholder="web-x" /></label>
            <label>分支<input name="branch" required placeholder="feat/login" /></label>
          </div>
          <div class="row">
            <label>commit<input name="commit" required placeholder="3f2a1c" /></label>
            <label>环境<input name="env" required placeholder="staging" /></label>
            <label>客户端<input name="client" placeholder="iOS 17" /></label>
          </div>
          <label>我方方向（可选）
            <textarea name="hint" rows={3} placeholder="仅供你的 agent 参考，不进对账" />
          </label>
          <button type="submit">开房间 ▸</button>
        </form>
      </main>
    </Layout>
  );
}
