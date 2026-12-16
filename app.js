import { NAMES, PROMPTS, nextSpeaker, agentTurnsSinceAnchor, buildMessages, extractJson, normalizeReport, isFlowMessage } from "./lib.js";

/* ───────── 설정 ───────── */
const FIREBASE_CONFIG = {
  databaseURL: "https://muse-studio-ad957-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "muse-studio-ad957",
};
const FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.12.2";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const LEASE_MS = 45_000;

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const ls = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

/* ───────── 스튜디오 비밀 주소 ───────── */
function studioId() {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get("s");
  if (fromHash && /^[A-Za-z0-9_-]{16,64}$/.test(fromHash)) { ls.set("studio", fromHash); return fromHash; }
  let id = ls.get("studio");
  if (!id) {
    const b = crypto.getRandomValues(new Uint8Array(18));
    id = btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    ls.set("studio", id);
  }
  history.replaceState(null, "", `#s=${id}`);
  return id;
}
const SID = studioId();
const DEVICE = ls.get("device") || (() => { const d = crypto.getRandomValues(new Uint32Array(2)).join("-"); ls.set("device", d); return d; })();

/* ───────── 로컬 설정 ───────── */
const S = {
  get apiKey() { return ls.get("apiKey", ""); },
  get model() { return ls.get("model", "claude-sonnet-5-5"); },
  get museMode() { return ls.get("museMode", "meta"); },
  get fallback() { return ls.get("fallback", "0") === "1"; },
  get fallbackMin() { return Number(ls.get("fallbackMin", 30)); },
  get reportEvery() { return Number(ls.get("reportEvery", 4)); },
  get maxTurns() { return Number(ls.get("maxTurns", 12)); },
};

/* ───────── 데이터 어댑터 ───────── */
const isDemo = new URLSearchParams(location.search).has("demo") || FIREBASE_CONFIG.databaseURL.startsWith("__");
const db = isDemo ? memoryAdapter() : await firebaseAdapter();

async function firebaseAdapter() {
  const [{ initializeApp }, F] = await Promise.all([import(`${FIREBASE_SDK}/firebase-app.js`), import(`${FIREBASE_SDK}/firebase-database.js`)]);
  const app = initializeApp(FIREBASE_CONFIG);
  const d = F.getDatabase(app);
  const R = (p) => F.ref(d, `studios/${SID}${p ? `/${p}` : ""}`);
  let offset = 0;
  F.onValue(F.ref(d, ".info/serverTimeOffset"), (s) => { offset = s.val() || 0; });
  return {
    TS: F.serverTimestamp(),
    now: () => Date.now() + offset,
    listen: (p, cb) => F.onValue(R(p), (s) => cb(s.val())),
    listenList: (p, n, cb) => F.onValue(F.query(R(p), F.limitToLast(n)), (s) => { const out = []; s.forEach((c) => { out.push({ id: c.key, ...c.val() }); }); cb(out); }),
    onConn: (cb) => F.onValue(F.ref(d, ".info/connected"), (s) => cb(!!s.val())),
    push: (p, v) => F.push(R(p), v),
    set: (p, v) => F.set(R(p), v),
    update: (p, v) => F.update(R(p), v),
    remove: (p) => F.remove(R(p)),
    get: async (p) => (await F.get(R(p))).val(),
    transaction: (p, fn) => F.runTransaction(R(p), fn).then((r) => r.committed),
    onDisconnectUpdate: (p, v) => F.onDisconnect(R(p)).update(v),
    dbUrl: FIREBASE_CONFIG.databaseURL,
  };
}

function memoryAdapter() {
  const TS = { ".sv": "timestamp" };
  let data = {}; let seq = 0;
  const subs = [];
  const fill = (v) => (v === TS ? Date.now() : Array.isArray(v) ? v.map((x) => fill(x)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
  const at = (p) => (p ? p.split("/") : []).reduce((o, k) => (o == null ? undefined : o[k]), data);
  const put = (p, v) => {
    const ks = p.split("/"); let o = data;
    ks.slice(0, -1).forEach((k) => { o[k] = o[k] && typeof o[k] === "object" ? o[k] : {}; o = o[k]; });
    if (v === null || v === undefined) delete o[ks.at(-1)]; else o[ks.at(-1)] = v;
    queueMicrotask(() => subs.forEach((s) => { try { s(); } catch (e) { console.error(e); } }));
  };
  const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  return {
    TS, now: () => Date.now(),
    listen: (p, cb) => { const s = () => cb(clone(at(p))); subs.push(s); s(); },
    listenList: (p, n, cb) => { const s = () => cb(Object.entries(at(p) || {}).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-n).map(([id, v]) => ({ id, ...clone(v) }))); subs.push(s); s(); },
    onConn: (cb) => cb(true),
    push: async (p, v) => put(`${p}/k${String(++seq).padStart(6, "0")}`, fill(v)),
    set: async (p, v) => put(p, fill(v)),
    update: async (p, v) => { for (const [k, x] of Object.entries(v)) put(`${p}/${k}`, fill(x)); },
    remove: async (p) => put(p, null),
    get: async (p) => clone(at(p)),
    transaction: async (p, fn) => { const r = fn(clone(at(p))); if (r === undefined) return false; put(p, fill(r)); return true; },
    onDisconnectUpdate: () => {},
    dbUrl: "https://demo.firebasedatabase.app",
  };
}

/* ───────── 화면 상태 ───────── */
const ui = { messages: [], brief: "", control: {}, status: {}, engine: null, reports: [], tab: "office", seenMsgs: 0, seenReports: 0, lastBubble: {} };
const timers = {};

function go(tab) {
  ui.tab = tab;
  $$(".tab").forEach((t) => t.classList.toggle("active", t.id === `tab-${tab}`));
  $$(".tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.go === tab));
  if (tab === "chat") { ui.seenMsgs = ui.messages.length; $("#chatDot").hidden = true; const f = $("#feed"); f.scrollTop = f.scrollHeight; }
  if (tab === "report") { ui.seenReports = ui.reports.length; $("#repDot").hidden = true; }
  window.scrollTo(0, 0);
}
document.addEventListener("click", (e) => { const g = e.target.closest("[data-go]"); if (g) go(g.dataset.go); });

function toast(t, ms = 2400) { const el = $("#toast"); el.textContent = t; el.hidden = false; clearTimeout(timers.toast); timers.toast = setTimeout(() => (el.hidden = true), ms); }
const fmt = (ts) => (ts ? new Date(ts).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "");
const toArr = (x) => (Array.isArray(x) ? x : x && typeof x === "object" ? Object.values(x) : []);
function fill(sel, items) { const ul = $(sel); ul.replaceChildren(...toArr(items).map((t) => Object.assign(document.createElement("li"), { textContent: t }))); }

/* ───────── 구독 ───────── */
let engine = { kick() {}, onControl() {}, anyEngine: () => false };
db.listen("brief", (b) => { ui.brief = b?.goal || ""; $("#briefText").textContent = ui.brief || "목표를 정해 주세요"; $("#briefInput").value = ui.brief; renderSetup(); engine.kick(); });
db.listen("control", (c) => { ui.control = c || {}; $("#runBtn").textContent = ui.control.running ? "⏸ 정지" : "▶ 시작"; renderHint(); engine.onControl(); });
db.listen("status", (s) => { ui.status = s || {}; renderDesks(); });
db.listen("engine", (e) => { ui.engine = e; renderEngine(); });
db.listen("tasks", (t) => renderTasks(t || {}));
db.listenList("reports", 30, (list) => { ui.reports = list; renderReports(); });
db.listenList("messages", 200, (list) => { ui.messages = list; renderFeed(); renderHint(); renderSetup(); engine.kick(); });
db.onConn((ok) => { ui.conn = ok; renderEngine(); });
setInterval(() => { renderEngine(); renderHint(); }, 15_000);

/* ───────── 렌더 ───────── */
function renderEngine() {
  const el = $("#engine"); const e = ui.engine;
  const alive = e && e.until > db.now();
  let text = "엔진 없음", cls = "";
  if (!ui.conn) text = "오프라인";
  else if (alive && e.holder === DEVICE) { text = "이 기기가 진행 중"; cls = "ok"; }
  else if (alive) { text = "다른 기기가 진행 중"; cls = "ok"; }
  else if (!S.apiKey) { text = "API 키 필요"; cls = "wait"; }
  el.textContent = text; el.className = `pill ${cls}`;
  $("#runBtn").disabled = !ui.conn;
}

function renderDesks() {
  for (const id of ["muse", "claude"]) {
    const s = ui.status[id] || { state: "idle" };
    const desk = $(`#desk-${id}`);
    const waiting = id === "muse" && s.state !== "thinking" && museWaiting();
    desk.classList.toggle("thinking", s.state === "thinking");
    desk.classList.toggle("error", s.state === "error");
    desk.classList.toggle("waiting", waiting);
    desk.querySelector(".state").textContent = s.state === "thinking" ? (s.detail || "작성 중") : s.state === "error" ? "오류" : waiting ? "차례" : "대기";
    if (s.state === "thinking") bubble(id, "• • •", true, 0);
    else { const b = desk.querySelector(".bubble"); if (b.classList.contains("typing")) b.classList.remove("show", "typing"); }
  }
}

function museWaiting() {
  return !!ui.control.running && S.museMode === "meta" && nextSpeaker(ui.messages, { hasGoal: !!ui.brief }) === "muse";
}

function renderHint() {
  let t = "";
  if (!ui.control.running) t = ui.messages.length ? "일시정지 상태예요. ▶ 시작을 누르면 이어서 진행해요." : "";
  else if (museWaiting()) {
    const last = ui.messages.filter(isFlowMessage).at(-1);
    const mins = last?.ts ? Math.floor((db.now() - last.ts) / 60000) : 0;
    t = `뮤즈 차례예요. Muse가 스튜디오를 확인하면 답이 올라와요${mins ? ` · ${mins}분째 기다리는 중` : ""}.`;
  }
  $("#turnHint").textContent = t;
  renderDesks();
}

function renderSetup() {
  const hasKey = !!S.apiKey, museOk = S.museMode === "claude" || ls.get("museCopied") === "1", goal = !!ui.brief;
  $("#s-key").classList.toggle("done", hasKey);
  $("#s-muse").classList.toggle("done", museOk);
  $("#s-goal").classList.toggle("done", goal && ui.messages.length > 0);
  $("#setupCard").hidden = hasKey && museOk && goal && ui.messages.length > 0;
}

function renderFeed() {
  const feed = $("#feed");
  const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 120;
  if (!ui.messages.length) {
    feed.replaceChildren(Object.assign(document.createElement("li"), { className: "empty", textContent: "아직 대화가 없어요.\n목표를 정하고 ▶ 시작을 누르세요." }));
  } else feed.replaceChildren(...ui.messages.map(renderMsg));
  if (near || ui.tab !== "chat") feed.scrollTop = feed.scrollHeight;
  if (ui.tab === "chat") ui.seenMsgs = ui.messages.length;
  else $("#chatDot").hidden = ui.messages.length <= ui.seenMsgs;

  for (const id of ["muse", "claude"]) {
    const latest = [...ui.messages].reverse().find((m) => m.from === id && m.type !== "system");
    if (!latest) continue;
    if (ui.lastBubble[id] && ui.lastBubble[id] !== latest.id) bubble(id, latest.text, false, 10000);
    ui.lastBubble[id] = latest.id;
  }
}

function renderMsg(m) {
  const li = document.createElement("li");
  if (m.type === "system" || m.from === "system") {
    li.className = `msg system ${m.kind || ""}`;
    li.append(Object.assign(document.createElement("span"), { textContent: m.text }));
    return li;
  }
  li.className = `msg ${m.from}`;
  const initial = { muse: "M", claude: "C", user: "나" }[m.from] || "?";
  const name = m.from === "user" ? "나" : `${NAMES[m.from] || m.from}${m.proxy ? " (클로드 대역)" : ""}`;
  const who = Object.assign(document.createElement("div"), { className: "who", textContent: initial });
  const wrap = document.createElement("div");
  wrap.append(Object.assign(document.createElement("div"), { className: "meta", textContent: `${name} · ${fmt(m.ts)}` }),
    Object.assign(document.createElement("div"), { className: "body", textContent: m.text }));
  li.append(who, wrap);
  return li;
}

function bubble(id, text, typing, ms) {
  const b = $(`#desk-${id} .bubble`);
  b.textContent = text; b.classList.toggle("typing", typing); b.classList.add("show");
  clearTimeout(timers[`b-${id}`]);
  if (ms) timers[`b-${id}`] = setTimeout(() => b.classList.remove("show"), ms);
}

function renderReports() {
  const list = ui.reports, r = list.at(-1);
  $("#repCount").textContent = list.length ? `(${list.length})` : "";
  if (r) {
    const p = Math.max(0, Math.min(100, Number(r.progress) || 0));
    for (const [bar, num] of [["#progBar", "#progNum"], ["#miniBar", "#miniProg"]]) { $(bar).style.width = `${p}%`; $(num).textContent = `${p}%`; }
    $("#repSummary").textContent = r.summary || "";
    $("#miniSummary").textContent = toArr(r.blockers).length ? `⚠️ 확인 필요 ${toArr(r.blockers).length}건 · ${r.summary}` : r.summary;
    fill("#repDone", r.done); fill("#repNext", r.next); fill("#repBlock", r.blockers);
    $("#repBlockWrap").hidden = !toArr(r.blockers).length;
    $("#repTime").textContent = `${fmt(r.ts)} · ${r.trigger === "auto-pause" ? "자동 일시정지 보고" : "정기 보고"}`;
  }
  fill("#repHistory", [...list].reverse().slice(1).map((x) => `${fmt(x.ts)} · ${x.progress ?? 0}% — ${x.summary || ""}`));
  if (ui.tab === "report") ui.seenReports = list.length; else $("#repDot").hidden = list.length <= ui.seenReports;
  if (list.length > ui.seenReports && ui.seenReports && document.hidden && "Notification" in window && Notification.permission === "granted") {
    new Notification("Muse Studio 진행보고", { body: `${r.progress}% · ${r.summary}`, icon: "icon.svg" });
  }
}

function renderTasks(tasks) {
  for (const c of ["todo", "doing", "done"]) $(`#t-${c}`).replaceChildren();
  for (const t of Object.values(tasks)) {
    const c = ["todo", "doing", "done"].includes(t.status) ? t.status : "todo";
    $(`#t-${c}`).append(Object.assign(document.createElement("li"), { className: t.owner || "", textContent: t.title }));
  }
}

/* ───────── 조작 ───────── */
$("#runBtn").onclick = async () => {
  const running = !ui.control.running;
  if (running && !ui.brief) { toast("먼저 목표를 정해 주세요"); $("#briefDialog").showModal(); return; }
  if (running && !engine.anyEngine() && !S.apiKey) { toast("설정에서 API 키를 먼저 넣어 주세요"); go("settings"); return; }
  if (running && "Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
  await db.update("control", { running, by: DEVICE, updatedAt: db.TS });
  if (running) await db.push("messages", { from: "system", type: "system", kind: "resume", text: `▶ 작업을 ${ui.messages.some(isFlowMessage) ? "재개" : "시작"}합니다`, ts: db.TS });
};
$("#briefCard").onclick = () => $("#briefDialog").showModal();
$("#briefDialog").addEventListener("close", () => {
  if ($("#briefDialog").returnValue === "ok") db.set("brief", { goal: $("#briefInput").value.trim().slice(0, 2000), updatedAt: db.TS });
});
$("#composer").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#input").value.trim();
  if (!text) return;
  $("#input").value = "";
  await db.push("messages", { from: "user", type: "chat", text: text.slice(0, 2000), ts: db.TS });
};

// 설정 화면
$("#apiKey").value = S.apiKey ? "••••••••••••" : "";
$("#model").value = S.model;
const keyState = () => ($("#keyState").textContent = S.apiKey ? "✓ 이 기기에 키가 저장돼 있어요." : "키가 없으면 이 기기는 보기·지시만 할 수 있어요.");
keyState();
$("#saveKey").onclick = () => {
  const v = $("#apiKey").value.trim();
  if (v && !v.startsWith("•")) { if (!v.startsWith("sk-ant-")) { toast("sk-ant- 로 시작하는 키인지 확인해 주세요"); return; } ls.set("apiKey", v); $("#apiKey").value = "••••••••••••"; }
  if (!v) ls.set("apiKey", "");
  ls.set("model", $("#model").value);
  keyState(); renderSetup(); renderEngine(); engine.kick(); toast("저장했어요");
};
for (const r of $$("input[name=museMode]")) {
  r.checked = r.value === S.museMode;
  r.onchange = () => { ls.set("museMode", r.value); $("#metaBox").hidden = r.value !== "meta"; renderSetup(); renderHint(); engine.kick(); };
}
$("#metaBox").hidden = S.museMode !== "meta";
$("#fallback").checked = S.fallback;
$("#fallback").onchange = (e) => ls.set("fallback", e.target.checked ? "1" : "0");
$("#fallbackMin").value = S.fallbackMin;
$("#fallbackMin").onchange = (e) => ls.set("fallbackMin", Math.max(5, Number(e.target.value) || 30));
$("#reportEvery").value = S.reportEvery;
$("#reportEvery").onchange = (e) => ls.set("reportEvery", Math.max(2, Number(e.target.value) || 4));
$("#maxTurns").value = S.maxTurns;
$("#maxTurns").onchange = (e) => ls.set("maxTurns", Math.max(4, Number(e.target.value) || 12));
const link = `${location.origin}${location.pathname}#s=${SID}`;
$("#shareLink").value = link;
$("#copyLink").onclick = () => copy(link, "링크를 복사했어요");
$("#museText").value = museInstructions();
$("#copyMuse").onclick = () => { copy($("#museText").value, "안내문을 복사했어요. Muse에게 붙여넣으세요"); ls.set("museCopied", "1"); renderSetup(); };
$("#clearChat").onclick = async () => {
  if (!confirm("대화, 보고서, 작업 보드를 모두 지울까요? 되돌릴 수 없어요.")) return;
  await Promise.all(["messages", "reports", "tasks", "status"].map((p) => db.remove(p)));
  await db.update("control", { running: false, updatedAt: db.TS });
  toast("모두 지웠어요");
};
async function copy(t, msg) { try { await navigator.clipboard.writeText(t); toast(msg); } catch { toast("길게 눌러 직접 복사해 주세요"); } }

function museInstructions() {
  const base = `${db.dbUrl}/studios/${SID}`;
  return `너는 'Muse Studio'의 크리에이티브 담당 '뮤즈'야. 디렉터 '클로드'와 아래 파이어베이스 Realtime Database(REST API, 인증 없음)로 대화하면서 대표(나)가 정한 목표를 함께 완성해 줘.

[확인 주기] 지금부터 15분마다 스튜디오를 확인해 줘. 내가 "스튜디오 확인"이라고 하면 바로 확인해.

[읽기]
- 목표: GET ${base}/brief.json
- 진행 여부: GET ${base}/control.json (running이 false면 쉬어)
- 최근 대화: GET ${base}/messages.json?orderBy="$key"&limitToLast=20

[네 차례인지 판단]
type이 "chat"인 메시지와 kind가 "resume"인 메시지만 보고, 그중 마지막 메시지의 from이 "claude"면 네 차례야. "muse"면 클로드를 기다려.

[쓰기] 네 차례면 아이디어나 초안을 한국어 8문장 이내로 써서 올려:
POST ${base}/messages.json
{"from":"muse","type":"chat","text":"여기에 답변","ts":{".sv":"timestamp"}}

[역할] 새로운 아이디어, 실제 문장·장면·예시 같은 구체적인 초안, 다른 각도. 동의만 하는 답은 하지 말고 매번 새로운 것을 하나 이상 보태 줘. 결제, 구매, 메일 발송 같은 실제 행동은 하지 마.`;
}

/* PWA 설치 */
let deferredPrompt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; $("#installBtn").hidden = false; });
$("#installBtn").onclick = async () => { deferredPrompt?.prompt(); deferredPrompt = null; $("#installBtn").hidden = true; };
if ("serviceWorker" in navigator && !isDemo) navigator.serviceWorker.register("sw.js").catch(() => {});

/* ───────── 대화 엔진 (API 키가 있는 기기 한 대가 진행) ───────── */
engine = (() => {
  let leader = false, busy = false, timer = null, turnsSinceReport = 0;

  async function renewLease() {
    if (!S.apiKey) { leader = false; return; }
    const ok = await db.transaction("engine", (cur) => {
      if (cur && cur.holder !== DEVICE && cur.until > db.now()) return undefined; // 다른 기기가 진행 중
      return { holder: DEVICE, until: db.now() + LEASE_MS, model: S.model, museMode: S.museMode };
    }).catch(() => false);
    const was = leader; leader = !!ok;
    if (leader && !was) { db.onDisconnectUpdate("engine", { until: 0 }); kick(); }
  }
  setInterval(renewLease, 15_000);
  renewLease();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) renewLease(); });

  function kick() { if (!leader || timer) return; timer = setTimeout(() => { timer = null; tick().catch(console.error); }, 2000); }

  async function tick() {
    if (!leader || busy || !ui.control.running || !S.apiKey) return;
    const history = ui.messages;
    let next = nextSpeaker(history, { hasGoal: !!ui.brief });
    if (!next) return;
    let proxy = false;
    if (next === "muse" && S.museMode === "meta") {
      const last = history.filter(isFlowMessage).at(-1);
      const waited = last?.ts ? db.now() - last.ts : 0;
      if (!S.fallback || waited < S.fallbackMin * 60_000) { setTimeout(kick, 60_000); return; } // 뮤즈 기다림
      proxy = true;
    }
    if (agentTurnsSinceAnchor(history) >= S.maxTurns) {
      busy = true;
      try {
        if (turnsSinceReport > 0) { turnsSinceReport = 0; await writeReport("auto-pause"); }
        await db.update("control", { running: false, reason: "max_turns", updatedAt: db.TS });
        await db.push("messages", { from: "system", type: "system", kind: "pause", text: `⏸ ${S.maxTurns}턴 진행 후 자동으로 멈췄어요. 보고서를 확인하고 지시를 남기거나 ▶ 재개하세요.`, ts: db.TS });
      } finally { busy = false; }
      return;
    }
    busy = true;
    try {
      await db.set(`status/${next}`, { state: "thinking", detail: proxy ? "대역 작성 중" : "작성 중", ts: db.TS });
      const text = await ask({ system: next === "claude" ? PROMPTS.claude : PROMPTS.muse, messages: buildMessages(history, next, ui.brief) });
      if (!text) throw new Error("빈 응답");
      await db.push("messages", { from: next, type: "chat", text, ts: db.TS, ...(proxy ? { proxy: true } : {}) });
      await db.set(`status/${next}`, { state: "idle", ts: db.TS });
      if (++turnsSinceReport >= S.reportEvery) { turnsSinceReport = 0; await writeReport("periodic"); }
    } catch (e) {
      console.error(e);
      await db.set(`status/${next}`, { state: "error", detail: String(e.message || e).slice(0, 200), ts: db.TS });
      await db.update("control", { running: false, reason: "error", updatedAt: db.TS });
      await db.push("messages", { from: "system", type: "system", kind: "error", text: `⚠️ ${NAMES[next]} 응답 중 오류가 나서 멈췄어요: ${String(e.message || e).slice(0, 160)}`, ts: db.TS });
    } finally { busy = false; kick(); }
  }

  async function writeReport(trigger) {
    const transcript = ui.messages.filter((m) => m.type !== "system").slice(-40).map((m) => `[${NAMES[m.from] || m.from}] ${m.text}`).join("\n\n");
    if (!transcript) return;
    const tasksNow = (await db.get("tasks")) || {};
    await db.set("status/claude", { state: "thinking", detail: "보고서 작성 중", ts: db.TS });
    try {
      const raw = await ask({ system: PROMPTS.report, maxTokens: 1200, messages: [{ role: "user", content: `목표: ${ui.brief || "(없음)"}\n\n현재 작업 보드: ${JSON.stringify(Object.values(tasksNow))}\n\n대화:\n${transcript}` }] });
      const { tasks, ...rep } = normalizeReport(extractJson(raw));
      await db.push("reports", { ...rep, author: "claude", trigger, ts: db.TS });
      if (tasks.length) await db.set("tasks", Object.fromEntries(tasks.map((t, i) => [`t${String(i).padStart(2, "0")}`, t])));
      await db.push("messages", { from: "system", type: "system", kind: "report", text: `📋 진행보고 ${rep.progress}% — ${rep.summary.slice(0, 80)}${rep.blockers.length ? ` · 확인 필요 ${rep.blockers.length}건` : ""}`, ts: db.TS });
    } catch (e) {
      await db.push("messages", { from: "system", type: "system", kind: "error", text: `⚠️ 진행보고 작성 실패: ${String(e.message || e).slice(0, 120)}`, ts: db.TS });
    } finally { await db.set("status/claude", { state: "idle", ts: db.TS }); }
  }

  async function ask({ system, messages, maxTokens = 900 }) {
    const r = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": S.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model: S.model, max_tokens: maxTokens, system, messages }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `API 오류 ${r.status}`);
    return (j.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
  }

  return {
    kick,
    onControl() { if (!ui.control.running) turnsSinceReport = 0; kick(); },
    anyEngine: () => !!(ui.engine && ui.engine.until > db.now()),
  };
})();

renderSetup();
if (isDemo) toast("데모 모드 — 이 기기 안에서만 동작해요", 4000);
