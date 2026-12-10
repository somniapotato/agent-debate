(() => {
  "use strict";

  const root = document.querySelector(".room");
  if (!root) return;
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
  if (fragmentP || fragmentR) {
    const existing =
      store[roomId] && typeof store[roomId] === "object" ? store[roomId] : {};
    store[roomId] = {
      ...existing,
      ...(fragmentP ? { p: fragmentP } : {}),
      ...(fragmentR ? { r: fragmentR } : {}),
    };
    writeStore(store);
    history.replaceState(null, "", location.pathname + location.search);
  }
  const creds = store[roomId] && typeof store[roomId] === "object" ? store[roomId] : {};

  function commandFor(side) {
    const token = creds[side];
    if (!token) return null;
    const url = `${location.origin}/mcp?room=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`;
    return `claude mcp add --transport http debate-${side} "${url}"\n\n用 debate 工具加入房间：先 debate_brief，然后循环 debate_wait → debate_post。`;
  }

  function previewFor(side) {
    const command = commandFor(side);
    const token = creds[side];
    if (!command || !token) return null;
    // Never put the token in the page body; the copy button writes the real command.
    return command.split(token).join("•".repeat(12));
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
  }

  function focusVerdict() {
    window.requestAnimationFrame(() => {
      const target = verdictBody?.querySelector("input, textarea, button, a");
      if (target instanceof HTMLElement) target.focus();
    });
  }

  function fillCopyBlocks() {
    for (const pre of board.querySelectorAll("pre[data-copy]")) {
      const side = pre.dataset.copy;
      const preview = previewFor(side);
      const button = pre.closest(".join-card")?.querySelector("[data-copy-btn]");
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

  board.addEventListener("click", async (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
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
    try {
      await navigator.clipboard.writeText(command);
      showResult("已复制");
    } catch {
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

  function appendTimeline(event) {
    if (!timeline) return;
    const time = new Date(event.ts).toLocaleTimeString("zh-CN", { hour12: false });
    const human =
      typeof event.actor === "string" && event.actor.startsWith("human:");
    const span = document.createElement("span");
    span.className = human ? "event human" : "event";
    span.textContent = `▏${time}${human ? ` ${event.actor}` : ""} ${event.type}`;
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
  ];

  const initialAfter = Number.parseInt(board.dataset.after || "", 10);
  let cursor = Number.isInteger(initialAfter) && initialAfter >= 0 ? initialAfter : 0;
  const source = new EventSource(
    `/room/${encodeURIComponent(roomId)}/events?after=${cursor}`,
  );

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
    appendTimeline(event);
    syncHead(event);
    if (REFRESH.has(event.type)) void refresh();
    if (event.type === "agreed" || event.type === "human_verdict") {
      void showVerdict("agreed");
    } else if (
      event.type === "needs_human" ||
      event.type === "human_freeze" ||
      event.type === "human_end"
    ) {
      void showVerdict("needs_human");
    }
  }

  for (const type of TYPES) source.addEventListener(type, onEvent);
  source.addEventListener("closed", () => source.close());

  function exportLink() {
    const link = document.createElement("a");
    link.href = `/room/${encodeURIComponent(roomId)}/export`;
    link.textContent = "导出 markdown";
    return link;
  }

  function closeButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost";
    button.textContent = "关闭";
    button.addEventListener("click", () => {
      if (modal) modal.hidden = true;
    });
    return button;
  }

  function actions(...children) {
    const row = document.createElement("div");
    row.className = "actions";
    row.append(...children);
    return row;
  }

  async function showVerdict(kind) {
    if (!modal || !verdictBody) return;
    verdictBody.replaceChildren();

    const heading = document.createElement("h2");
    verdictBody.appendChild(heading);

    if (kind === "agreed") {
      heading.textContent = "■ 已锁定 · 一致";
      verdictBody.appendChild(actions(exportLink(), closeButton()));
      modal.hidden = false;
      focusVerdict();
      return;
    }

    heading.textContent = "○ 需要你定一句";

    let data = { kind: "none" };
    try {
      const response = await fetch(`/room/${encodeURIComponent(roomId)}/verdict`, {
        cache: "no-store",
      });
      if (response.ok) data = await response.json();
    } catch {
      // Fall through to the no-options message.
    }

    if (
      !data ||
      data.kind === "none" ||
      !Array.isArray(data.options) ||
      data.options.length === 0
    ) {
      const note = document.createElement("p");
      note.textContent = "辩论无法继续，见时间线与导出。";
      verdictBody.appendChild(note);
      verdictBody.appendChild(actions(exportLink(), closeButton()));
      modal.hidden = false;
      focusVerdict();
      return;
    }

    const question = document.createElement("p");
    question.textContent = data.question;
    verdictBody.appendChild(question);

    const options = data.options;
    const form = document.createElement("form");
    form.noValidate = true;

    for (const option of options) {
      const label = document.createElement("label");
      label.className = "opt";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "verdict";
      radio.value = option.key;
      const text = document.createElement("span");
      text.textContent = option.label;
      label.append(radio, text);
      form.appendChild(label);
    }

    const reason = document.createElement("textarea");
    reason.rows = 2;
    reason.placeholder = "选择非最高等级依据时必须填写理由";
    form.appendChild(reason);

    const error = document.createElement("p");
    error.className = "err";
    error.setAttribute("role", "alert");
    form.appendChild(error);

    const submit = document.createElement("button");
    submit.type = "button";
    submit.textContent = "提交裁决";
    form.appendChild(submit);

    const needsReason = (key) =>
      Boolean(options.find((option) => option.key === key)?.needsReason);

    function sync() {
      const checked = form.querySelector('input[name="verdict"]:checked');
      const required = checked ? needsReason(checked.value) : false;
      reason.required = required;
      submit.disabled = !checked || (required && reason.value.trim() === "");
    }

    form.addEventListener("change", sync);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submit.click();
    });
    reason.addEventListener("input", sync);

    submit.addEventListener("click", async () => {
      const checked = form.querySelector('input[name="verdict"]:checked');
      if (!checked) return;
      submit.disabled = true;
      submit.textContent = "提交中…";
      error.textContent = "";
      try {
        const response = await fetch(`/room/${encodeURIComponent(roomId)}/human`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-debate-token": creds.p || creds.r || "",
          },
          body: JSON.stringify({
            kind: "verdict",
            option: checked.value,
            reason: reason.value.trim(),
          }),
        });
        if (response.ok) {
          modal.hidden = true;
          void refresh();
          return;
        }
        const payload = await response.json().catch(() => ({}));
        error.textContent = payload.error || "提交失败，请重试。";
      } catch {
        error.textContent = "网络中断，请重试。";
      }
      submit.textContent = "提交裁决";
      sync();
    });

    sync();
    verdictBody.appendChild(form);
    verdictBody.appendChild(actions(exportLink()));
    modal.hidden = false;
    focusVerdict();
  }

  fillCopyBlocks();
  labelRows(board);

  if (root.dataset.state === "needs_human") void showVerdict("needs_human");
  else if (root.dataset.state === "agreed") void showVerdict("agreed");
})();
