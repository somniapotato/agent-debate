(() => {
  "use strict";

  const root = document.querySelector(".room");
  const serviceDot = document.getElementById("service-dot");
  const serviceLabel = document.getElementById("service-label");
  const setService = (cls, text) => {
    if (serviceDot) serviceDot.className = `dot ${cls}`;
    if (serviceLabel) serviceLabel.textContent = text;
  };
  if (!root) {
    // The create page has no live stream; the server answered, so say so.
    setService("ok", "服务在线");
    return;
  }
  const roomId = root.dataset.room;
  if (!roomId) return;

  // Credentials live on this machine only; the server stores hashes.
  const STORE_KEY = "debate";

  function readStore() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch {
      return {};
    }
  }

  function writeStore(value) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(value));
    } catch {
      // Private mode or quota: keep the credentials in memory for this page.
    }
  }

  const store = readStore();
  const hash = new URLSearchParams(location.hash.slice(1));
  const fragmentP = hash.get("p");
  const fragmentR = hash.get("r");
  const fragmentH = hash.get("h");
  if (fragmentP || fragmentR || fragmentH) {
    const existing =
      store[roomId] && typeof store[roomId] === "object" ? store[roomId] : {};
    store[roomId] = {
      ...existing,
      ...(fragmentP ? { p: fragmentP } : {}),
      ...(fragmentR ? { r: fragmentR } : {}),
      // The human key stays in localStorage only; it is never rendered.
      ...(fragmentH ? { h: fragmentH } : {}),
    };
    writeStore(store);
    history.replaceState(null, "", location.pathname + location.search);
  }
  const creds = store[roomId] && typeof store[roomId] === "object" ? store[roomId] : {};
  const HUMAN_SIDE = "P";
  const AGENT_KEY = "debate-agent";
  const AGENTS = new Set(["claude", "codex", "pi"]);
  function readAgents() {
    try {
      const raw = localStorage.getItem(AGENT_KEY);
      if (!raw) return { p: "claude", r: "claude" };
      // Older builds stored a single string; keep it working by applying it to both.
      const parsed = JSON.parse(raw);
      if (typeof parsed === "string" && AGENTS.has(parsed)) return { p: parsed, r: parsed };
      return {
        p: AGENTS.has(parsed?.p) ? parsed.p : "claude",
        r: AGENTS.has(parsed?.r) ? parsed.r : "claude",
      };
    } catch {
      return { p: "claude", r: "claude" };
    }
  }
  let agents = readAgents();
  const agentFor = (side) => agents[side] || "claude";

  function endpointFor(side) {
    const token = creds[side];
    if (!token) return null;
    const url = `${location.origin}/mcp?room=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`;
    return { url, encodedToken: encodeURIComponent(token) };
  }

  function commandWith(side, url) {
    const current = agentFor(side);
    const add =
      current === "codex"
        ? `codex mcp add debate-${side} --url "${url}"`
        : current === "pi"
          ? `pi mcp add debate-${side} --url "${url}"`
          : `claude mcp add --transport http debate-${side} "${url}"`;
    return [
      add,
      "",
      "接入后由你自己把这场辩论跑完。这是持续任务，不是一次问答：",
      "- 不要向我汇报进度，不要问我要不要继续，提交完不要停。",
      "- 每次 debate_post 或 debate_concede 返回后，立刻调用 debate_wait；返回 idle 就继续等，直到轮到你。",
      "- 只有三种情况可以停：辩论已达成一致、转入人工裁决、或你确实拿不到材料（标 no-access 后继续）。",
      "- 中途断了就调用 debate_status 恢复，然后接着 debate_wait。",
      "1. 工具列表里没有 debate_brief，先重启或重连本会话。",
      "2. 调用 debate_brief 读规则，按最后一行「下一步」行动。",
      "3. 轮到你用 debate_post 提交完整卡片；没轮到用 debate_wait，idle 也继续等。",
      "4. 对方有新依据就自己核对，必要时 debate_concede。",
      "5. 证据自己查：读代码、查库、造数据复现、跑测试；确实拿不到才标 no-access。",
      "6. 一直循环到结束。不要因为一轮提交完了就结束回答。",
    ].join("\n");
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    // Plain HTTP on a LAN address is not a secure context, so fall back to
    // the legacy selection copy before giving up.
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      area.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }

  // Last resort for insecure origins where both clipboard paths are blocked:
  // show the command in a selected textarea so the user can press Cmd/Ctrl+C.
  // This is the only place the raw token reaches the DOM, and only on a click
  // that already tried to copy.
  function revealCommand(button, command) {
    const card = button.closest(".join-card");
    const preview = card ? card.querySelector("pre") : null;
    if (!preview) return false;
    const area = document.createElement("textarea");
    area.className = "copy-reveal";
    area.value = command;
    area.readOnly = true;
    area.rows = Math.min(7, command.split("\n").length + 1);
    area.setAttribute("aria-label", "接入命令，已选中，按 Cmd 或 Ctrl + C 复制");
    preview.hidden = true;
    preview.after(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, command.length);
    button.title = "这段命令含接入凭据，只发给你要接入的那一侧。";
    return true;
  }

  function commandFor(side) {
    const endpoint = endpointFor(side);
    return endpoint ? commandWith(side, endpoint.url) : null;
  }

  function previewFor(side) {
    const endpoint = endpointFor(side);
    if (!endpoint) return null;
    // Redact from the already-encoded URL; raw-token splitting misses escaped tokens.
    const url = endpoint.url.replace(`token=${endpoint.encodedToken}`, "token=REDACTED");
    return commandWith(side, url);
  }

  const board = document.getElementById("board");
  if (!board) return;
  const timeline = document.getElementById("timeline");
  const modal = document.getElementById("verdict");
  const verdictBody = document.getElementById("verdict-body");

  if (timeline) timeline.setAttribute("aria-live", "polite");
  if (modal) {
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "verdict-title");
  }

  function formatElapsed(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  const elapsed = root.querySelector(".elapsed");
  const createdAt = Number.parseInt(elapsed?.dataset.created || "", 10);

  function renderElapsed() {
    if (!elapsed || !Number.isInteger(createdAt)) return;
    elapsed.textContent = `已用 ${formatElapsed(Date.now() - createdAt)}`;
  }

  renderElapsed();
  window.setInterval(renderElapsed, 30000);

  function focusVerdict() {
    window.requestAnimationFrame(() => {
      const target = verdictBody?.querySelector("input, textarea, button, a");
      if (target instanceof HTMLElement) target.focus();
    });
  }

  let returnFocus = null;

  function openModal() {
    if (!modal) return;
    if (modal.hidden) {
      const active = document.activeElement;
      returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    modal.hidden = false;
    focusVerdict();
  }

  function closeModal() {
    if (!modal) return;
    modal.hidden = true;
    const target = returnFocus;
    returnFocus = null;
    if (target && document.contains(target)) target.focus();
  }

  function focusable(scope) {
    return [...scope.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((el) => el instanceof HTMLElement && el.getClientRects().length > 0);
  }

  document.addEventListener("keydown", (event) => {
    if (!modal || modal.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key !== "Tab") return;
    // Keep Tab inside the dialog; background controls stay unreachable.
    const items = focusable(modal);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!modal.contains(active)) {
      event.preventDefault();
      first.focus();
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  async function postHuman(body) {
    const response = await fetch(`/room/${encodeURIComponent(roomId)}/human`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-debate-human-key": creds.h || "",
      },
      body: JSON.stringify({ side: HUMAN_SIDE, ...body }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || "操作失败，请重试。");
    }
  }

  const TERMINAL_STATES = new Set(["agreed", "needs_human", "abandoned"]);
  const OPERABLE_STATES = new Set(["turn_p", "turn_r", "needs_human"]);
  const actionBar = root.querySelector(".roomhead-actions");

  function ensureAction(attribute, label) {
    if (!actionBar) return null;
    let button = actionBar.querySelector(`[${attribute}]`);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "ghost";
      button.setAttribute(attribute, "");
      button.textContent = label;
      actionBar.appendChild(button);
    }
    return button;
  }

  const recordButton = ensureAction("data-record", "记录");
  const endButton = ensureAction("data-end", "结束");

  function syncActions() {
    const state = root.dataset.state;
    if (recordButton) recordButton.hidden = !TERMINAL_STATES.has(state);
    if (endButton) endButton.hidden = !OPERABLE_STATES.has(state);
  }

  // Re-opening the record after the dialog was closed must not strand the
  // decision, so the header button replays the same terminal modal.
  recordButton?.addEventListener("click", () => {
    void showVerdict(root.dataset.state);
  });

  endButton?.addEventListener("click", async () => {
    if (!window.confirm("结束这场辩论并转人工？")) return;
    endButton.disabled = true;
    try {
      await postHuman({ kind: "end" });
      void refresh();
      // Ending an already-frozen room is a no-op on the server, so open the
      // terminal record ourselves rather than waiting for an event.
      void showVerdict("needs_human");
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "结束失败，请重试。");
    } finally {
      endButton.disabled = false;
    }
  });

  function endAction() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost";
    button.textContent = "结束";
    button.addEventListener("click", async () => {
      if (!window.confirm("结束这场辩论并转人工？")) return;
      button.disabled = true;
      try {
        await postHuman({ kind: "end" });
        closeModal();
        void refresh();
        void showVerdict("needs_human");
      } catch (error) {
        button.disabled = false;
        window.alert(error instanceof Error ? error.message : "结束失败，请重试。");
      }
    });
    return button;
  }

  function fillCopyBlocks() {
    for (const toggle of board.querySelectorAll("[data-agent]")) {
      const card = toggle.closest("[data-join-card]");
      const side = card ? card.dataset.joinCard : "";
      toggle.setAttribute("aria-pressed", String(toggle.dataset.agent === agentFor(side)));
    }
    for (const pre of board.querySelectorAll("pre[data-copy]")) {
      const side = pre.dataset.copy;
      const preview = previewFor(side);
      const button = pre.closest(".join-card")?.querySelector("[data-copy-btn]");
      const card = pre.closest(".join-card");
      if (card) {
        for (const revealed of card.querySelectorAll("textarea.copy-reveal")) revealed.remove();
      }
      pre.hidden = false;
      pre.textContent =
        preview || "本机没有该房间的凭据。请让创建者重新复制，或重新生成房间。";
      if (button) {
        button.disabled = !preview;
        button.title = preview
          ? "复制包含本机凭据的接入命令"
          : "本机缺少这一侧的凭据";
        if (preview) button.textContent = "复制";
      }
    }
  }

  function labelRows(scope) {
    for (const cell of scope.querySelectorAll(".row .text, .row .key")) {
      const value = cell.textContent || "";
      if (value) cell.title = value;
    }
  }

  root.addEventListener("click", async (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const nudge = target.closest("[data-nudge]");
    if (nudge) {
      const side = nudge.dataset.nudge || "";
      const text = `现在是 ${side} 的轮次。直接调用 debate_post 提交完整卡片；提交后调用 debate_wait 等对方，不要停。`;
      const ok = await copyText(text);
      if (ok) {
        nudge.textContent = "已复制";
        window.setTimeout(() => {
          nudge.textContent = "复制催促指令";
        }, 1400);
      } else {
        window.prompt("复制这段发给 agent：", text);
      }
      return;
    }
    const agentButton = target.closest("[data-agent]");
    if (agentButton) {
      const next = agentButton.dataset.agent;
      const card = agentButton.closest("[data-join-card]");
      const side = card ? card.dataset.joinCard : "";
      if (next && AGENTS.has(next) && (side === "p" || side === "r")) {
        agents = { ...agents, [side]: next };
        localStorage.setItem(AGENT_KEY, JSON.stringify(agents));
      }
      fillCopyBlocks();
      return;
    }
    const toggle = target.closest("[data-join-toggle]");
    if (toggle) {
      const card = toggle.closest(".column")?.querySelector(".join-card");
      if (card instanceof HTMLElement) {
        card.hidden = !card.hidden;
        card.classList.toggle("collapsed", card.hidden);
        toggle.setAttribute("aria-expanded", String(!card.hidden));
      }
      return;
    }
    const button = target.closest("[data-copy-btn]");
    if (!button || button.disabled) return;
    const command = commandFor(button.dataset.copyBtn);
    if (!command) return;
    const showResult = (text) => {
      button.textContent = text;
      window.setTimeout(() => {
        if (button.textContent === text) button.textContent = "复制";
      }, 1200);
    };
    if (await copyText(command)) {
      showResult("已复制");
    } else if (revealCommand(button, command)) {
      button.textContent = "已选中";
    } else {
      button.title = "复制失败：请手动选中上面的命令复制。";
      showResult("复制失败");
    }
  });

  function statusKey(row) {
    const column = row.closest("[data-side]");
    const side = column ? column.dataset.side : "";
    const kind = row.querySelector(".kind")?.textContent || "";
    const key = row.dataset.key || "";
    return `${side}|${kind}|${key}`;
  }

  function snapshotStatuses() {
    const statuses = new Map();
    for (const row of board.querySelectorAll(".row")) {
      statuses.set(statusKey(row), row.dataset.status || "");
    }
    return statuses;
  }

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function animateResolved(previous) {
    if (reduceMotion.matches) return;
    for (const row of board.querySelectorAll(".row")) {
      const before = previous.get(statusKey(row));
      if (before === undefined || before === row.dataset.status) continue;
      if (row.dataset.status !== "agree") continue;
      row.classList.add("is-resolving");
      window.setTimeout(() => row.classList.remove("is-resolving"), 220);
    }
  }

  let pending = false;
  let queued = false;

  async function refresh() {
    if (pending) {
      queued = true;
      return;
    }
    pending = true;
    const previous = snapshotStatuses();
    try {
      const response = await fetch(`/room/${encodeURIComponent(roomId)}/board`, {
        cache: "no-store",
      });
      if (!response.ok) return;
      board.innerHTML = await response.text();
      fillCopyBlocks();
      labelRows(board);
      animateResolved(previous);
    } catch {
      // Transient network error; the next event retries.
    } finally {
      pending = false;
      if (queued) {
        queued = false;
        void refresh();
      }
    }
  }

  let refreshTimer = null;

  // card_posted and reconciled arrive together; coalesce them into one fetch.
  function scheduleRefresh() {
    if (refreshTimer !== null) window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      refreshTimer = null;
      void refresh();
    }, 60);
  }

  const OUTCOME_LABELS = {
    aligned: "已对齐",
    fact_gap: "事实缺口",
    norm_gap: "规范分歧",
    unreachable: "无法继续",
    invalid: "卡片无效",
    bad_derivation: "结论推导不成立",
    single_sided: "单边行",
    no_conclusion: "缺少结论行",
    different_question: "锚点不一致",
  };

  function outcomeLabel(value) {
    if (!value || typeof value !== "object") return "未知结果";
    const kind = typeof value.kind === "string" ? value.kind : "";
    const base = OUTCOME_LABELS[kind] || kind || "未知结果";
    const keys = Array.isArray(value.keys)
      ? value.keys.filter((key) => typeof key === "string")
      : [];
    return keys.length ? `${base}（${keys.join("、")}）` : base;
  }

  // Mirrors the server-side describeEvent so live entries keep the same labels.
  function describeEvent(event) {
    const type = event.type;
    const data = event.payload && typeof event.payload === "object" ? event.payload : {};
    const side = typeof data.side === "string" ? data.side : "";
    switch (type) {
      case "room_created":
        return `创建房间「${typeof data.topic === "string" ? data.topic : ""}」`;
      case "side_joined":
        return `${side} 侧已接入`;
      case "room_started":
        return `辩论开始：第 ${data.round ?? ""} 轮，${data.turn ?? ""} 侧先发言`;
      case "turn_started":
        return `轮到 ${data.turn ?? ""} 侧（第 ${data.round ?? ""} 轮）`;
      case "card_posted": {
        const rows = Array.isArray(data.rows) ? data.rows : [];
        const keys = rows
          .map((row) => (row && typeof row === "object" ? row.key : undefined))
          .filter((key) => typeof key === "string");
        return `${side} 侧提交第 ${data.round ?? ""} 轮卡片${keys.length ? `：${keys.join(" ")}` : ""}`;
      }
      case "card_rejected":
        return `${side} 侧卡片被拒`;
      case "reconciled":
        return `对账：${outcomeLabel(data.outcome)}`;
      case "agreed":
        return "双方达成一致";
      case "needs_human":
        return `转人工：${outcomeLabel(data.outcome)}`;
      case "round_limit_reached":
        return `达到轮次上限（第 ${data.round ?? ""} 轮）`;
      case "anchor_mismatch":
        return `锚点不一致（${side} 侧）`;
      case "human_verdict": {
        const choices = Array.isArray(data.choices) ? data.choices : [];
        if (choices.length) {
          const parts = choices.map((choice) => {
            const item = choice && typeof choice === "object" ? choice : {};
            const key = typeof item.key === "string" ? item.key : "";
            const label = typeof item.label === "string" ? item.label : "";
            return `${key} ${label}`.trim();
          });
          return `人工裁决：${parts.join("；")}`;
        }
        const label =
          typeof data.label === "string" ? data.label : typeof data.option === "string" ? data.option : "";
        return `人工裁决：${label || "已提交"}`;
      }
      case "human_freeze":
        return "人工冻结，转人工处理";
      case "human_end":
        return "人工结束房间";
      case "human_substituted":
        return `人工代答 ${side} 侧`;
      case "expired":
        return "房间过期，转只读";
      default:
        return type;
    }
  }

  function appendTimeline(event) {
    if (!timeline) return;
    const time = new Date(event.ts).toLocaleTimeString("zh-CN", { hour12: false });
    const human =
      typeof event.actor === "string" && event.actor.startsWith("human:");
    const span = document.createElement("span");
    span.className = human ? "event human" : "event";
    span.dataset.seq = String(event.seq);
    span.textContent = `▏${time} ${describeEvent(event)}`;
    timeline.appendChild(span);
    timeline.scrollLeft = timeline.scrollWidth;
  }

  function setTurnLabel(text) {
    const turn = root.querySelector(".turn");
    if (!turn) return;
    const last = turn.lastChild;
    if (last && last.nodeType === Node.TEXT_NODE) last.textContent = ` ${text}`;
    else turn.appendChild(document.createTextNode(` ${text}`));
  }

  function setRound(round) {
    const el = root.querySelector(".round");
    if (!el) return;
    const match = /第\s*\d+\/(\d+)\s*轮/.exec(el.textContent || "");
    if (match) el.textContent = `第 ${round}/${match[1]} 轮`;
  }

  function setState(state, turnText) {
    root.dataset.state = state;
    if (turnText) setTurnLabel(turnText);
    const turnDot = document.querySelector(".roomhead .turn .dot");
    if (turnDot) turnDot.classList.toggle("live", state === "turn_p" || state === "turn_r");
    syncActions();
  }

  function syncHead(event) {
    const payload = event.payload && typeof event.payload === "object" ? event.payload : {};
    if (event.type === "room_started" || event.type === "turn_started") {
      const turn = payload.turn;
      if (turn === "P" || turn === "R") {
        setState(turn === "P" ? "turn_p" : "turn_r", `${turn} 该说话`);
        if (typeof payload.round === "number") setRound(payload.round);
      }
    } else if (event.type === "agreed" || event.type === "human_verdict") {
      setState("agreed", "已锁定");
    } else if (
      event.type === "needs_human" ||
      event.type === "human_freeze" ||
      event.type === "human_end" ||
      event.type === "anchor_mismatch" ||
      event.type === "round_limit_reached"
    ) {
      setState("needs_human", "需要裁决");
    } else if (event.type === "expired") {
      setState("abandoned", "已过期");
    }
  }

  const REFRESH = new Set([
    "side_joined",
    "room_started",
    "card_posted",
    "card_rejected",
    "reconciled",
    "agreed",
    "needs_human",
    "human_verdict",
    "human_freeze",
    "human_end",
    "human_substituted",
    "anchor_mismatch",
    "round_limit_reached",
    "expired",
  ]);

  const TYPES = [
    "room_created",
    "side_joined",
    "room_started",
    "turn_started",
    "card_posted",
    "card_rejected",
    "reconciled",
    "agreed",
    "needs_human",
    "round_limit_reached",
    "expired",
    "human_verdict",
    "human_freeze",
    "human_end",
    "human_substituted",
    "anchor_mismatch",
  ];

  // The timeline is a live ticker: it starts at data-after and does not replay
  // history. Known events are represented by the server-rendered board and the
  // markdown export; replaying them would need a second SSE pass or a new route.
  const initialAfter = Number.parseInt(board.dataset.after || "", 10);
  let cursor = Number.isInteger(initialAfter) && initialAfter >= 0 ? initialAfter : 0;
  // The timeline is a live ticker, so this mirrors its newest event.
  let lastEvent = null;
  const source = new EventSource(
    `/room/${encodeURIComponent(roomId)}/events?after=${cursor}`,
  );
  source.onopen = () => setService("ok", "服务在线");
  source.onerror = () => setService("degraded", "连接中断");

  function onEvent(message) {
    let event;
    try {
      event = JSON.parse(message.data);
    } catch {
      return;
    }
    const seq = Number(event.seq);
    if (!Number.isInteger(seq) || seq <= cursor) return;
    cursor = seq;
    lastEvent = event;
    appendTimeline(event);
    syncHead(event);
    if (REFRESH.has(event.type)) scheduleRefresh();
    if (event.type === "agreed" || event.type === "human_verdict") {
      void showVerdict("agreed");
    } else if (
      event.type === "needs_human" ||
      event.type === "human_freeze" ||
      event.type === "human_end" ||
      event.type === "anchor_mismatch" ||
      event.type === "round_limit_reached"
    ) {
      void showVerdict("needs_human");
    } else if (event.type === "expired") {
      void showVerdict("abandoned");
    }
  }

  for (const type of TYPES) source.addEventListener(type, onEvent);
  source.addEventListener("closed", () => source.close());

  function exportLink(label = "导出 markdown") {
    const link = document.createElement("a");
    link.href = `/room/${encodeURIComponent(roomId)}/export`;
    link.textContent = label;
    return link;
  }

  function closeButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost";
    button.textContent = "关闭";
    button.addEventListener("click", closeModal);
    return button;
  }

  function newRoomLink() {
    const link = document.createElement("a");
    link.href = "/";
    link.textContent = "新开房间";
    return link;
  }

  function actions(...children) {
    const row = document.createElement("div");
    row.className = "actions";
    row.append(...children);
    return row;
  }

  function anchorParts(anchor) {
    if (!anchor || typeof anchor !== "object") return null;
    const { repo, branch, commit, env } = anchor;
    if (
      typeof repo !== "string" || repo === "" ||
      typeof branch !== "string" || branch === "" ||
      typeof commit !== "string" || commit === "" ||
      typeof env !== "string" || env === ""
    ) {
      return null;
    }
    return `${repo} · ${branch} · ${commit} · ${env}`;
  }

  // Shown when the mismatch event is the newest one in the ticker; payloads
  // from the server carry the agent's declared anchor under `got` and the
  // room's anchor under `expected`.
  function anchorNote(event) {
    const payload = event?.payload;
    if (!payload || typeof payload !== "object") return null;
    const got = anchorParts(payload.got);
    const expected = anchorParts(payload.expected);
    if (!got || !expected) return null;
    const note = document.createElement("p");
    note.className = "anchor-note";
    note.textContent = `你声明：${got}；房间：${expected}`;
    return note;
  }

  async function fetchVerdict() {
    try {
      const response = await fetch(`/room/${encodeURIComponent(roomId)}/verdict`, {
        cache: "no-store",
      });
      if (response.ok) return await response.json();
    } catch {
      // Fall through to the no-options message.
    }
    return { kind: "none" };
  }

  function decisionBlock(data) {
    const wrap = document.createElement("div");
    wrap.className = "decision";
    const choices = Array.isArray(data.choices) ? data.choices : [];
    if (choices.length === 0) {
      const choice = document.createElement("p");
      choice.className = "choice";
      choice.textContent = "已记录人工裁决";
      wrap.appendChild(choice);
    }
    for (const choice of choices) {
      const key = typeof choice.key === "string" ? choice.key : "";
      const option = choice.option && typeof choice.option === "object" ? choice.option : {};
      const label =
        typeof option.label === "string"
          ? option.label
          : typeof choice.label === "string"
            ? choice.label
            : "";
      const line = document.createElement("p");
      line.className = "choice";
      line.textContent = `${key}：${label || "已记录"}`;
      wrap.appendChild(line);

      const reasonLine = document.createElement("p");
      reasonLine.className = "muted";
      reasonLine.textContent = `理由：${
        typeof choice.reason === "string" && choice.reason.trim() ? choice.reason : "未填写"
      }`;
      wrap.appendChild(reasonLine);
    }
    if (typeof data.decidedBy === "string" && data.decidedBy) {
      const by = document.createElement("p");
      by.className = "muted";
      by.textContent = `操作者：${data.decidedBy}`;
      wrap.appendChild(by);
    }
    return wrap;
  }

  // Reads the server's mechanical reading of the agreed cards. No model call,
  // so the modal can only show what the cards actually agreed on.
  async function appendSummary(container) {
    try {
      const response = await fetch(`/room/${encodeURIComponent(roomId)}/summary`);
      const data = await response.json();
      const consensus = data && data.consensus;
      if (!consensus) return;
      const wrap = document.createElement("div");
      wrap.className = "decision";
      const conclusion = document.createElement("p");
      conclusion.className = "choice";
      conclusion.textContent = consensus.conclusion || "";
      wrap.appendChild(conclusion);
      for (const [label, items] of [
        ["事实", consensus.facts],
        ["规范", consensus.norms],
      ]) {
        if (!Array.isArray(items) || items.length === 0) continue;
        const line = document.createElement("p");
        line.className = "muted";
        line.textContent = `${label}：${items.join("；")}`;
        wrap.appendChild(line);
      }
      container.appendChild(wrap);
    } catch {
      /* the section on the page still carries the summary */
    }
  }

  async function showVerdict(kind) {
    if (!modal || !verdictBody) return;
    verdictBody.replaceChildren();

    const anchorEvent =
      lastEvent && lastEvent.type === "anchor_mismatch" ? lastEvent : null;

    const heading = document.createElement("h2");
    heading.id = "verdict-title";
    verdictBody.appendChild(heading);

    if (kind === "agreed") {
      const data = await fetchVerdict();
      heading.textContent =
        data.kind === "decided" ? "■ 已锁定 · 人已裁决" : "■ 已锁定 · 一致";
      if (data.kind === "decided") verdictBody.appendChild(decisionBlock(data));
      await appendSummary(verdictBody);
      verdictBody.appendChild(actions(exportLink("导出"), newRoomLink(), closeButton()));
      openModal();
      return;
    }

    if (kind === "abandoned") {
      heading.textContent = "○ 已过期 · 房间关闭";
      verdictBody.appendChild(actions(exportLink("导出"), newRoomLink(), closeButton()));
      openModal();
      return;
    }

    heading.textContent = "○ 需要你定一句";

    const note = anchorNote(anchorEvent);
    if (note) verdictBody.appendChild(note);

    const data = await fetchVerdict();

    if (data.kind === "decided") {
      heading.textContent = "■ 已锁定 · 人已裁决";
      verdictBody.appendChild(decisionBlock(data));
      await appendSummary(verdictBody);
      verdictBody.appendChild(actions(exportLink("导出"), newRoomLink(), closeButton()));
      openModal();
      return;
    }

    if (data.kind === "unreachable") {
      heading.textContent = "○ 辩论无法继续 · 有材料拿不到";
      const rows = Array.isArray(data.rows) ? data.rows : [];
      for (const row of rows) {
        const line = document.createElement("p");
        line.className = "choice";
        line.textContent = `${row.key} ${row.text}`;
        verdictBody.appendChild(line);
      }
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent = "这些行有一方无权访问。补上材料后继续，或忽略它们去比较其余行。";
      verdictBody.appendChild(note);

      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.textContent = "忽略这些行并继续";
      dismiss.addEventListener("click", async () => {
        dismiss.disabled = true;
        try {
          await postHuman({ kind: "dismiss", keys: data.keys });
          closeModal();
          void refresh();
        } catch (err) {
          dismiss.disabled = false;
          window.alert(err instanceof Error ? err.message : "提交失败");
        }
      });
      verdictBody.appendChild(actions(dismiss, endAction(), exportLink(), newRoomLink(), closeButton()));
      openModal();
      return;
    }

    const groups = Array.isArray(data.groups) ? data.groups : [];
    if (!data || data.kind === "none" || groups.length === 0) {
      const note = document.createElement("p");
      note.textContent = "辩论无法继续，见时间线与导出。";
      verdictBody.appendChild(note);
      verdictBody.appendChild(actions(endAction(), exportLink(), newRoomLink(), closeButton()));
      openModal();
      return;
    }

    const form = document.createElement("form");
    form.noValidate = true;
    const controls = [];

    for (const group of groups) {
      const fieldset = document.createElement("fieldset");
      fieldset.className = "verdict-group";
      fieldset.dataset.key = group.key;
      const legend = document.createElement("legend");
      legend.textContent = group.question;
      fieldset.appendChild(legend);

      const name = `verdict-${group.key}`;
      for (const option of group.options) {
        const label = document.createElement("label");
        label.className = "opt";
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = name;
        radio.value = option.id;
        const text = document.createElement("span");
        text.textContent = option.label;
        label.append(radio, text);
        fieldset.appendChild(label);
      }

      // A reason is only asked for a lower-level choice in this group.
      const reason = document.createElement("textarea");
      reason.rows = 2;
      reason.hidden = true;
      reason.setAttribute("aria-label", `${group.key} 裁决理由`);
      reason.placeholder = "选择非最高等级主张时必须填写理由";
      fieldset.appendChild(reason);

      form.appendChild(fieldset);
      controls.push({ group, fieldset, reason, name });
    }

    const error = document.createElement("p");
    error.className = "err";
    error.setAttribute("role", "alert");
    form.appendChild(error);

    const submit = document.createElement("button");
    submit.type = "button";
    submit.textContent = "提交裁决";
    form.appendChild(submit);

    function selected(control) {
      return control.fieldset.querySelector(`input[name="${control.name}"]:checked`);
    }

    function selectedOption(control) {
      const checked = selected(control);
      if (!checked) return null;
      return control.group.options.find((option) => option.id === checked.value) || null;
    }

    function sync() {
      let missing = false;
      let reasonMissing = false;
      for (const control of controls) {
        const option = selectedOption(control);
        const required = Boolean(option && option.needsReason);
        control.reason.hidden = !required;
        control.reason.required = required;
        if (!option) missing = true;
        else if (required && control.reason.value.trim() === "") reasonMissing = true;
      }
      submit.disabled = missing || reasonMissing;
    }

    form.addEventListener("change", sync);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit.click();
    });
    for (const control of controls) control.reason.addEventListener("input", sync);

    submit.addEventListener("click", async () => {
      const choices = [];
      for (const control of controls) {
        const option = selectedOption(control);
        if (!option) {
          error.textContent = "每一行都要选一项。";
          sync();
          return;
        }
        const reasonText = control.reason.value.trim();
        if (option.needsReason && !reasonText) {
          error.textContent = "选择非最高等级主张时必须填写理由";
          control.reason.focus();
          return;
        }
        choices.push({
          key: control.group.key,
          option: option.id,
          ...(reasonText ? { reason: reasonText } : {}),
        });
      }

      submit.disabled = true;
      submit.textContent = "提交中…";
      error.textContent = "";
      try {
        await postHuman({ kind: "verdict", choices });
        closeModal();
        void refresh();
        return;
      } catch (failure) {
        error.textContent =
          failure instanceof Error ? failure.message : "提交失败，请重试。";
      }
      submit.textContent = "提交裁决";
      sync();
    });

    sync();
    verdictBody.appendChild(form);
    verdictBody.appendChild(actions(exportLink("导出"), newRoomLink(), closeButton()));
    openModal();
  }

  fillCopyBlocks();
  labelRows(board);
  syncActions();
  if (timeline) timeline.scrollLeft = timeline.scrollWidth;

  if (root.dataset.state === "needs_human") void showVerdict("needs_human");
  else if (root.dataset.state === "agreed") void showVerdict("agreed");
  else if (root.dataset.state === "abandoned") void showVerdict("abandoned");
})();
