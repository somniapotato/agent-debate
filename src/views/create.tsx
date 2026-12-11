import { Layout } from "./layout.js";

export function CreatePage() {
  return (
    <Layout title="新建辩论 · debate">
      <main class="create">
        <h1>开一个房间</h1>
        <p class="lede">填一个议题就够了。仓库、分支、commit 由两个 agent 各自声明，不一致时会自动冻结。</p>
        <form method="post" action="/rooms">
          <label>议题<input name="topic" required placeholder="无反馈点击是否算 bug" /></label>
          <label>我方方向（可选）
            <textarea name="hint" rows={3} placeholder="仅供你的 agent 参考，不进对账" />
          </label>
          <button type="submit">开房间 ▸</button>
        </form>
      </main>
    </Layout>
  );
}
