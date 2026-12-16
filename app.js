import { FIREBASE, VAPID_KEY, SDK } from "./config.js";

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const NAMES = { claude: "Claude", muse: "Muse", user: "대표", system: "시스템" };
const fmtT = (ts) => ts ? new Date(ts).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const fmtH = (ts) => ts ? new Date(ts).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "";
const todayKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const ls = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
function toast(t, ms = 2600) { const e = $("#toast"); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (e.hidden = true), ms); }

const DEMO = new URLSearchParams(location.search).has("demo") || FIREBASE.apiKey.startsWith("__");
const api = DEMO ? demoBackend() : await firebaseBackend();

/* ───────── 상태 ───────── */
const S = {
  office: {}, server: null, projects: [], messages: [], tasks: [], approvals: [], reports: [], alerts: [], activity: [],
  agentState: {}, memory: {}, usage: {}, sel: ls.get("project", ""), actFilter: "all",
};

/* ───────── 탭 (모바일) ───────── */
function go(tab) {
  document.body.dataset.tab = tab;
  $$(".tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.go === tab));
  if (tab === "chat") scrollFeed(true);
  if (tab === "status") markAlertsSeen();
  window.scrollTo(0, 0);
}
document.body.dataset.tab = location.hash === "#approvals" ? "approvals" : "office";
$$(".tabbar button").forEach((b) => (b.onclick = () => go(b.dataset.go)));
go(document.body.dataset.tab);

/* ───────── 로그인 ───────── */
api.onAuth((user, err) => {
  $("#login").hidden = !!user;
  $("#app").hidden = !user;
  $("#loginMsg").textContent = err || "";
  if (user) { $("#whoami").textContent = `${user.email} 로 로그인됨`; start(); }
});
$("#loginBtn").onclick = () => api.login().catch((e) => ($("#loginMsg").textContent = `로그인 실패: ${e.message}`));
$("#logoutBtn").onclick = () => api.logout();

let started = false;
function start() {
  if (started) return; started = true;
  api.watch("office", (v) => { S.office = v || {}; renderOffice(); renderSettings(); });
  api.watch("server", (v) => { S.server = v; renderServer(); renderAgents(); });
  api.watch("projects", (v) => { S.projects = v; if (!S.projects.find((p) => p.id === S.sel)) S.sel = S.projects.find((p) => p.status === "active")?.id || S.projects[0]?.id || ""; renderProjects(); renderChat(); });
  api.watch("messages", (v) => { S.messages = v; renderChat(); });
  api.watch("tasks", (v) => { S.tasks = v; renderDone(); renderProjects(); });
  api.watch("approvals", (v) => { S.approvals = v; renderApprovals(); });
  api.watch("reports", (v) => { S.reports = v; renderReports(); });
  api.watch("alerts", (v) => { S.alerts = v; renderAlerts(); });
  api.watch("activity", (v) => { S.activity = v; renderActivity(); });
  api.watch("agent_state", (v) => { S.agentState = v; renderAgents(); });
  api.watch("agent_memory", (v) => { S.memory = v; renderMemory(); });
  api.watch("usage", (v) => { S.usage = v; renderAgents(); });
  setInterval(renderServer, 20_000);
  if ("serviceWorker" in navigator && !DEMO) navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.type === "push") toast(`🔔 ${e.data.title}`, 4000); });
  renderPushState();
}

/* ───────── 렌더 ───────── */
function renderServer() {
  const s = S.server;
  const alive = s && s.online && Date.now() - (s.heartbeatAt || 0) < 90_000;
  const p = $("#serverPill");
  p.textContent = alive ? "서버 연결됨" : "서버 꺼짐";
  p.className = `pill ${alive ? "ok" : "bad"}`;
}

function renderOffice() {
  const on = !!S.office.running;
  $("#runBtn").textContent = on ? "⏸ 전체 정지" : "▶ 가동";
  $("#runBtn").classList.toggle("primary", !on);
  const b = $("#stopBanner");
  b.hidden = on || !S.office.stoppedReason;
  b.textContent = S.office.stoppedReason ? `🛑 자동 중단됨 — ${S.office.stoppedReason}` : "";
}
$("#runBtn").onclick = async () => {
  const running = !S.office.running;
  await api.setOffice({ running, ...(running ? { stoppedReason: null } : {}) }).catch(err);
  toast(running ? "오피스를 가동했어요" : "모든 AI를 멈췄어요");
};

function renderAgents() {
  const today = todayKey();
  for (const a of ["claude", "muse"]) {
    const st = S.agentState[a] || {};
    const d = $(`#desk-${a}`);
    d.className = `desk ${st.status || "idle"}`;
    d.querySelector(".state").textContent = { thinking: "작업 중", error: "오류", limited: "한도 도달", idle: "대기" }[st.status] || "대기";
    d.querySelector(".now").textContent = st.status === "thinking" ? `${st.projectName || ""} 작업 중…` : st.currentTask || (st.detail && st.status !== "idle" ? st.detail : "대기 중");
    d.querySelector(".where").textContent = [st.projectName, fmtT(st.lastActiveAt || st.updatedAt)].filter(Boolean).join(" · ");
    const u = S.usage[`${today}_${a}`] || {};
    const lim = S.office.limits?.[a] || {};
    d.querySelector(".runs").textContent = `${u.runs || 0}${lim.dailyRuns ? `/${lim.dailyRuns}` : ""}회`;
    d.querySelector(".usd").textContent = `$${(u.usd || 0).toFixed(2)}${lim.dailyUsd ? `/$${lim.dailyUsd}` : ""}`;
    const pct = Math.max(lim.dailyRuns ? (u.runs || 0) / lim.dailyRuns : 0, lim.dailyUsd ? (u.usd || 0) / lim.dailyUsd : 0);
    d.querySelector(".budget").style.width = `${Math.min(100, pct * 100)}%`;
    const prov = S.server?.providers?.[a];
    d.querySelector(".prov").textContent = a === "muse"
      ? (prov === "meta" ? "Meta Model API 연결됨" : prov === "anthropic-fallback" ? "Meta 키 없음 · Claude가 대역 중" : "키 없음")
      : (prov ? "Anthropic API 연결됨" : "키 없음");
  }
}

function projProgress(p) {
  const ts = S.tasks.filter((t) => t.projectId === p.id);
  return { pct: p.progress ?? 0, done: ts.filter((t) => t.status === "done").length, total: ts.length };
}
const STATUS = { active: "진행 중", paused: "일시정지", done: "완료", archived: "보관" };

function renderProjects() {
  const ul = $("#projectList");
  ul.replaceChildren();
  if (!S.projects.length) ul.append(el("li", "muted", "아직 프로젝트가 없어요. + 새 프로젝트로 시작하세요."));
  for (const p of S.projects.filter((x) => x.status !== "archived")) {
    const { pct, done, total } = projProgress(p);
    const li = el("li", p.id === S.sel ? "sel" : "");
    const title = el("div");
    title.append(el("b", "", p.name), el("span", `tag pill ${p.status === "active" ? (p.waitingFor ? "wait" : "ok") : ""}`, p.waitingFor === "approval" ? "승인 대기" : p.waitingFor === "user" ? "대표 확인 대기" : STATUS[p.status] || p.status));
    const row = el("div", "prow");
    const bar = el("div", "bar"); const s = el("span"); s.style.width = `${pct}%`; bar.append(s);
    row.append(bar, el("span", "pct", `${pct}%`));
    li.append(title, row, el("small", "muted", `작업 ${done}/${total} 완료`));
    li.onclick = () => { S.sel = p.id; ls.set("project", p.id); renderProjects(); renderChat(); go("chat"); };
    ul.append(li);
  }
  // 대화 화면의 선택 상자
  const sel = $("#projectSelect");
  sel.replaceChildren(...S.projects.filter((x) => x.status !== "archived").map((p) => { const o = el("option", "", `${p.name}`); o.value = p.id; return o; }));
  if (!S.projects.length) sel.append(el("option", "", "프로젝트 없음"));
  sel.value = S.sel;
}
$("#projectSelect").onchange = (e) => { S.sel = e.target.value; ls.set("project", S.sel); renderProjects(); renderChat(); };

function renderChat() {
  const p = S.projects.find((x) => x.id === S.sel);
  const feed = $("#feed");
  const near = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 140;
  $("#chatGoal").textContent = p ? `목표: ${p.goal || "-"}${p.dueAt ? ` · 마감 ${fmtT(p.dueAt)}` : ""}` : "";
  $("#chatProg").style.width = `${p?.progress ?? 0}%`;
  $("#chatProgNum").textContent = `${p?.progress ?? 0}%`;
  $("#chatStatus").textContent = p ? STATUS[p.status] : "";
  $("#chatStatus").className = `pill ${p?.status === "active" ? "ok" : ""}`;
  $("#projToggle").textContent = p?.status === "active" ? "일시정지" : p?.status === "paused" ? "재개" : "";
  $("#projToggle").hidden = !p || !["active", "paused"].includes(p.status);

  const msgs = S.messages.filter((m) => m.projectId === S.sel);
  feed.replaceChildren();
  if (!p) feed.append(el("li", "empty", "프로젝트를 만들면 Claude와 Muse가 일을 시작해요."));
  else if (!msgs.length) feed.append(el("li", "empty", S.office.running ? "곧 Claude가 계획을 세우기 시작해요." : "상단 ▶ 가동을 누르면 일을 시작해요."));
  for (const m of msgs) feed.append(renderMsg(m));
  if (near) scrollFeed();

  const w = $("#waitBar");
  w.hidden = !(p && p.waitingFor);
  w.replaceChildren();
  if (p?.waitingFor === "approval") { w.append(el("span", "", "승인을 기다리는 중이에요.")); const b = el("button", "small", "승인 목록"); b.onclick = () => go("approvals"); w.append(b); }
  if (p?.waitingFor === "user") { w.append(el("span", "", "대표님 지시를 기다려요. 지시를 보내거나 재개하세요.")); const b = el("button", "small", "▶ 재개"); b.onclick = () => resumeProject(p); w.append(b); }
}
function scrollFeed(force) { const f = $("#feed"); if (force || true) f.scrollTop = f.scrollHeight; }

function renderMsg(m) {
  const li = el("li");
  if (m.from === "system") {
    li.className = `msg system ${m.kind || ""}`;
    li.append(el("span", "", m.text));
    return li;
  }
  li.className = `msg ${m.from}`;
  li.append(el("div", "who", m.from === "user" ? "나" : m.from === "claude" ? "C" : "M"));
  const w = el("div");
  const label = m.from === "user" ? "대표" : `${NAMES[m.from]}${m.from === "muse" && m.provider === "anthropic-fallback" ? " (대역)" : ""}`;
  w.append(el("div", "meta", `${label} · ${fmtH(m.createdAt)}`), el("div", "body", m.text));
  if (m.review) w.append(el("div", `review ${m.review.verdict}`, `${m.from === "claude" ? "Muse" : "Claude"} 직전 발언 검토 · ${{ agree: "👍 동의", concern: "⚠️ 우려", disagree: "✋ 반대" }[m.review.verdict]} — ${m.review.comment}`));
  li.append(w);
  return li;
}

$("#composer").onsubmit = async (e) => {
  e.preventDefault();
  const text = $("#input").value.trim();
  if (!text || !S.sel) return;
  $("#input").value = "";
  await api.add("messages", { projectId: S.sel, from: "user", kind: "chat", text, createdAt: Date.now() }).catch(err);
  if (!S.office.running) toast("오피스가 정지 상태예요. ▶ 가동을 누르면 이어서 진행해요.");
};
$("#projToggle").onclick = async () => {
  const p = S.projects.find((x) => x.id === S.sel);
  if (!p) return;
  if (p.status === "active") await api.update("projects", p.id, { status: "paused", updatedAt: Date.now() }).catch(err);
  else await resumeProject(p);
};
async function resumeProject(p) {
  await api.update("projects", p.id, { status: "active", waitingFor: null, updatedAt: Date.now() }).catch(err);
  await api.add("messages", { projectId: p.id, from: "user", kind: "resume", text: "▶ 계속 진행해 주세요", createdAt: Date.now() }).catch(err);
}

$("#newProjectBtn").onclick = () => $("#projectDialog").showModal();
$("#projectDialog").addEventListener("close", async () => {
  if ($("#projectDialog").returnValue !== "ok") return;
  const name = $("#pName").value.trim();
  if (!name) return;
  const due = $("#pDue").value ? Date.parse($("#pDue").value) : null;
  const id = await api.add("projects", { name, goal: $("#pGoal").value.trim(), status: "active", progress: 0, dueAt: due, createdAt: Date.now(), updatedAt: Date.now() }).catch(err);
  $("#pName").value = ""; $("#pGoal").value = ""; $("#pDue").value = "";
  if (id) { S.sel = id; ls.set("project", id); go("chat"); }
  if (!S.office.running) toast("프로젝트를 만들었어요. ▶ 가동을 누르면 시작해요.");
});

function renderApprovals() {
  const pend = S.approvals.filter((a) => a.status === "pending").sort((a, b) => b.createdAt - a.createdAt);
  $("#apprCount").textContent = pend.length ? `${pend.length}건` : "";
  $("#tabAppr").hidden = !pend.length; $("#tabAppr").textContent = pend.length;
  const ul = $("#approvalList");
  ul.replaceChildren();
  if (!pend.length) ul.append(el("li", "none", "승인할 일이 없어요."));
  for (const a of pend) {
    const li = el("li", a.risk === "high" ? "high" : "");
    const act = el("div", "a-act", a.action);
    act.append(el("span", `risk ${a.risk}`, { high: "위험 높음", medium: "보통", low: "낮음" }[a.risk] || a.risk));
    li.append(act, el("div", "a-meta", `${a.projectName || ""} · ${NAMES[a.requestedBy] || a.requestedBy} · ${fmtT(a.createdAt)}`), el("div", "", a.reason || ""));
    const btns = el("div", "btns");
    const no = el("button", "small", "거절"); no.onclick = () => openApproval(a);
    const ok = el("button", "small primary", "승인"); ok.onclick = () => openApproval(a);
    btns.append(no, ok); li.append(btns);
    ul.append(li);
  }
}
let curApproval = null;
function openApproval(a) {
  curApproval = a;
  $("#adTitle").textContent = a.action;
  $("#adBody").textContent = `${a.reason || ""}\n(${a.projectName} · ${NAMES[a.requestedBy]} 요청 · 위험도 ${a.risk})`;
  $("#adNote").value = "";
  $("#approvalDialog").showModal();
}
$("#approvalDialog").addEventListener("close", async () => {
  const v = $("#approvalDialog").returnValue;
  if (!curApproval || !["approved", "rejected"].includes(v)) return;
  await api.update("approvals", curApproval.id, { status: v, note: $("#adNote").value.trim(), decidedAt: Date.now() }).catch(err);
  toast(v === "approved" ? "승인했어요" : "거절했어요");
  curApproval = null;
});

function renderDone() {
  const c = (s) => S.tasks.filter((t) => t.status === s).length;
  const box = $("#taskStats");
  box.replaceChildren();
  for (const [n, l] of [[c("done"), "완료"], [c("doing") + c("review"), "진행"], [c("todo"), "대기"], [c("blocked"), "막힘"]]) {
    const d = el("div"); d.append(el("b", "", String(n)), el("span", "", l)); box.append(d);
  }
  const ul = $("#doneList");
  ul.replaceChildren();
  const done = S.tasks.filter((t) => t.status === "done").sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 15);
  if (!done.length) ul.append(el("li", "muted", "완료된 작업이 아직 없어요."));
  for (const t of done) { const li = el("li", "", `✓ ${t.title}`); li.append(el("small", "", `${t.projectName || ""} · ${NAMES[t.owner] || t.owner} · ${fmtT(t.updatedAt)}${t.result ? ` — ${t.result.slice(0, 80)}` : ""}`)); ul.append(li); }
}

function renderReports() {
  const list = [...S.reports].sort((a, b) => b.createdAt - a.createdAt);
  const r = list[0];
  const v = $("#reportView");
  v.replaceChildren();
  if (!r) { v.append(el("p", "muted", "아직 보고서가 없어요.")); }
  else {
    const top = el("div", "rp");
    const bar = el("div", "bar"); const s = el("span"); s.style.width = `${r.progress}%`; bar.append(s);
    top.append(el("b", "", `${r.progress}%`), bar);
    v.append(el("div", "muted", `${{ daily: "일일 보고", periodic: "진행보고", checkpoint: "중간 점검", complete: "완료 보고", error: "오류 보고" }[r.type] || "보고"} · ${r.projectName || ""} · ${fmtT(r.createdAt)}`), top, el("p", "", r.summary));
    for (const [k, label, cls] of [["blockers", "확인 필요", "blk"], ["done", "완료", ""], ["next", "다음", ""]]) {
      if (!(r[k] || []).length) continue;
      v.append(el("h4", "", label));
      const ul = el("ul", cls); r[k].forEach((x) => ul.append(el("li", "", x))); v.append(ul);
    }
  }
  const ol = $("#reportList");
  ol.replaceChildren(...list.slice(1, 20).map((x) => el("li", "", `${fmtT(x.createdAt)} · ${x.projectName || ""} ${x.progress}% — ${x.summary}`)));
}

function renderAlerts() {
  const list = [...S.alerts].sort((a, b) => b.createdAt - a.createdAt);
  const unread = list.filter((a) => !a.read).length;
  $("#bellCount").hidden = !unread; $("#bellCount").textContent = unread;
  $("#tabAlert").hidden = !unread; $("#tabAlert").textContent = unread;
  const ul = $("#alertList");
  ul.replaceChildren();
  if (!list.length) ul.append(el("li", "muted", "알림이 없어요."));
  for (const a of list.slice(0, 40)) {
    const li = el("li", `${a.read ? "" : "unread"} p${a.priority}`);
    li.append(el("b", "", `[${a.label || a.type}] ${a.title}`), el("small", "", `${a.body || ""} · ${fmtT(a.createdAt)}`));
    ul.append(li);
  }
}
async function markAlertsSeen() {
  for (const a of S.alerts.filter((x) => !x.read).slice(0, 30)) await api.update("alerts", a.id, { read: true }).catch(() => {});
}
$("#readAll").onclick = markAlertsSeen;
$("#bellBtn").onclick = () => { if (matchMedia("(max-width: 1023px)").matches) go("status"); else { $("#sec-alerts").scrollIntoView({ behavior: "smooth" }); markAlertsSeen(); } };

function renderActivity() {
  const ol = $("#activityList");
  ol.replaceChildren();
  const list = S.activity.filter((a) => S.actFilter === "all" || a.agent === S.actFilter).sort((a, b) => b.createdAt - a.createdAt).slice(0, 60);
  if (!list.length) ol.append(el("li", "muted", "기록이 없어요."));
  for (const a of list) {
    const li = el("li", a.agent);
    const d = el("div");
    d.append(el("div", "", `${NAMES[a.agent] || a.agent} · ${a.action}${a.detail ? ` — ${a.detail}` : ""}`), el("div", "t", `${a.projectName || ""} · ${fmtT(a.createdAt)}`));
    li.append(d); ol.append(li);
  }
}
$$("#actFilter button").forEach((b) => (b.onclick = () => { S.actFilter = b.dataset.f; $$("#actFilter button").forEach((x) => x.classList.toggle("on", x === b)); renderActivity(); }));

/* ───────── 설정 ───────── */
function renderSettings() {
  const o = S.office;
  const set = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v ?? ""; };
  set("#s-turn", o.turnIntervalSec); set("#s-max", o.maxAutoTurns); set("#s-rep", o.reportEvery); set("#s-daily", o.dailyReportHour); set("#s-exp", o.approvalExpireHours);
  set("#l-c-runs", o.limits?.claude?.dailyRuns); set("#l-c-usd", o.limits?.claude?.dailyUsd);
  set("#l-m-runs", o.limits?.muse?.dailyRuns); set("#l-m-usd", o.limits?.muse?.dailyUsd);
}
$("#saveSettings").onclick = async () => {
  const n = (id, min, max) => Math.max(min, Math.min(max, Number($(id).value) || min));
  await api.setOffice({
    turnIntervalSec: n("#s-turn", 5, 600), maxAutoTurns: n("#s-max", 2, 100), reportEvery: n("#s-rep", 2, 50),
    dailyReportHour: n("#s-daily", 0, 23), approvalExpireHours: n("#s-exp", 1, 720),
    limits: { claude: { dailyRuns: n("#l-c-runs", 0, 5000), dailyUsd: n("#l-c-usd", 0, 1000) }, muse: { dailyRuns: n("#l-m-runs", 0, 5000), dailyUsd: n("#l-m-usd", 0, 1000) } },
  }).then(() => toast("설정을 저장했어요")).catch(err);
};
function renderMemory() {
  for (const a of ["claude", "muse"]) if (document.activeElement !== $(`#ins-${a}`)) $(`#ins-${a}`).value = S.memory[a]?.instructions || "";
  const ul = $("#memList");
  ul.replaceChildren();
  for (const a of ["claude", "muse"]) for (const n of (S.memory[a]?.notes || []).slice(-10).reverse()) ul.append(el("li", "", `${NAMES[a]}: ${n}`));
}
$("#saveIns").onclick = async () => {
  for (const a of ["claude", "muse"]) await api.update("agent_memory", a, { instructions: $(`#ins-${a}`).value.slice(0, 6000), updatedAt: Date.now() }).catch(err);
  toast("지시문을 저장했어요. 다음 턴부터 적용돼요.");
};

/* ───────── 푸시 알림 ───────── */
function renderPushState() {
  const on = ls.get("pushOn") === "1" && "Notification" in window && Notification.permission === "granted";
  $("#pushBtn").textContent = on ? "알림 켜짐 · 다시 등록" : "이 기기에서 알림 켜기";
  if (!("Notification" in window)) $("#pushState").textContent = "이 브라우저는 알림을 지원하지 않아요. 아이폰은 홈 화면에 추가한 앱에서 켤 수 있어요.";
}
$("#pushBtn").onclick = async () => {
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { toast("알림 권한이 거부됐어요. 브라우저 설정에서 허용해 주세요."); return; }
    await api.registerPush();
    ls.set("pushOn", "1"); renderPushState(); toast("이 기기로 알림을 받아요");
  } catch (e) { err(e); }
};

function err(e) {
  console.error(e);
  toast(e?.code === "permission-denied" ? "권한이 없어요 (대표 계정으로 로그인했는지 확인)" : `오류: ${e?.message || e}`, 4000);
}

/* ───────── Firebase ───────── */
async function firebaseBackend() {
  const [{ initializeApp }, A, F, M] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`), import(`${SDK}/firebase-messaging.js`),
  ]);
  const app = initializeApp(FIREBASE);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const snap = (cb) => (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() })));
  const byId = (cb) => (s) => cb(Object.fromEntries(s.docs.map((d) => [d.id, d.data()])));
  const onErr = (e) => { console.error(e); if (e.code === "permission-denied") { $("#app").hidden = true; $("#login").hidden = false; $("#loginMsg").textContent = "이 계정은 오피스에 들어올 권한이 없어요."; } };
  const Q = {
    office: (cb) => F.onSnapshot(F.doc(db, "config", "office"), (d) => cb(d.data()), onErr),
    server: (cb) => F.onSnapshot(F.doc(db, "config", "server"), (d) => cb(d.data()?.server || null), onErr),
    projects: (cb) => F.onSnapshot(F.query(F.collection(db, "projects"), F.orderBy("createdAt")), snap(cb), onErr),
    messages: (cb) => F.onSnapshot(F.query(F.collection(db, "messages"), F.orderBy("createdAt", "desc"), F.limit(400)), (s) => snap((l) => cb(l.reverse()))(s), onErr),
    tasks: (cb) => F.onSnapshot(F.collection(db, "tasks"), snap(cb), onErr),
    approvals: (cb) => F.onSnapshot(F.query(F.collection(db, "approvals"), F.orderBy("createdAt", "desc"), F.limit(60)), snap(cb), onErr),
    reports: (cb) => F.onSnapshot(F.query(F.collection(db, "reports"), F.orderBy("createdAt", "desc"), F.limit(30)), snap(cb), onErr),
    alerts: (cb) => F.onSnapshot(F.query(F.collection(db, "alerts"), F.orderBy("createdAt", "desc"), F.limit(60)), snap(cb), onErr),
    activity: (cb) => F.onSnapshot(F.query(F.collection(db, "activity"), F.orderBy("createdAt", "desc"), F.limit(120)), snap(cb), onErr),
    agent_state: (cb) => F.onSnapshot(F.collection(db, "agent_state"), byId(cb), onErr),
    agent_memory: (cb) => F.onSnapshot(F.collection(db, "agent_memory"), byId(cb), onErr),
    usage: (cb) => F.onSnapshot(F.query(F.collection(db, "usage"), F.where("date", "==", todayKey())), byId(cb), onErr),
  };
  return {
    onAuth: (cb) => {
      A.getRedirectResult(auth).catch((e) => cb(null, `로그인 실패: ${e.message}`));
      A.onAuthStateChanged(auth, (u) => cb(u));
    },
    login: async () => {
      const prov = new A.GoogleAuthProvider();
      prov.setCustomParameters({ prompt: "select_account" });
      try { await A.signInWithPopup(auth, prov); }
      catch (e) { if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment", "auth/cancelled-popup-request"].includes(e.code)) await A.signInWithRedirect(auth, prov); else throw e; }
    },
    logout: () => A.signOut(auth),
    watch: (name, cb) => Q[name](cb),
    add: async (c, data) => (await F.addDoc(F.collection(db, c), data)).id,
    update: (c, id, data) => F.updateDoc(F.doc(db, c, id), data),
    setOffice: (patch) => F.updateDoc(F.doc(db, "config", "office"), patch),
    registerPush: async () => {
      if (!(await M.isSupported())) throw new Error("이 브라우저는 푸시 알림을 지원하지 않아요");
      const reg = await navigator.serviceWorker.register("sw.js");
      await navigator.serviceWorker.ready;
      const token = await M.getToken(M.getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
      const id = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
      await F.setDoc(F.doc(db, "devices", id), { token, ua: navigator.userAgent.slice(0, 160), createdAt: Date.now() });
    },
  };
}

/* ───────── 데모 (설정 전 미리보기·테스트용) ───────── */
function demoBackend() {
  const now = Date.now();
  const D = {
    office: { running: true, turnIntervalSec: 20, maxAutoTurns: 16, reportEvery: 6, dailyReportHour: 9, approvalExpireHours: 72, limits: { claude: { dailyRuns: 120, dailyUsd: 3 }, muse: { dailyRuns: 120, dailyUsd: 2 } } },
    server: { online: true, heartbeatAt: now, providers: { claude: "anthropic", muse: "anthropic-fallback" } },
    projects: [{ id: "p1", name: "숲향 캔들 런칭", goal: "12월 말 인스타 런칭 캠페인 기획과 첫 주 콘텐츠 완성", status: "active", progress: 35, createdAt: now - 9e6, dueAt: now + 12 * 864e5, waitingFor: "approval" },
      { id: "p2", name: "고객 문의 FAQ 정리", goal: "자주 묻는 질문 30개 정리", status: "active", progress: 70, createdAt: now - 8e6 }],
    messages: [
      { id: "m1", projectId: "p1", from: "claude", text: "목표를 3단계로 나눴어요. ① 타깃·포지셔닝 ② 컨셉 3안 ③ 첫 주 게시물. Muse, 경쟁 캔들 브랜드 5곳의 인스타 운영 방식을 조사해 주세요.", createdAt: now - 36e5 },
      { id: "m2", projectId: "p1", from: "muse", text: "조사 결과 5곳 중 3곳이 '퇴근 후 휴식' 메시지를 써요. 차별점으로 '원료 산지 스토리'를 제안해요. 또 런칭 첫 주에 소규모 광고 집행이 효과적일 것 같아요.", review: { verdict: "agree", comment: "3단계 구분은 좋지만 2단계에 예산 검토가 빠져 있어요." }, createdAt: now - 30e5, provider: "anthropic-fallback" },
      { id: "m3", projectId: "p1", from: "claude", text: "산지 스토리를 메인 컨셉으로 채택해요. 광고 집행은 외부 비용이 드는 결정이라 대표님 승인을 요청할게요.", review: { verdict: "concern", comment: "광고 효과 근거가 아직 약해요. 집행 전 소액 테스트안이 필요해요." }, createdAt: now - 24e5 },
      { id: "m4", projectId: "p1", from: "system", kind: "report", text: "📋 진행보고 35% — 컨셉 방향 확정, 광고 집행 승인 대기 · 확인 필요 1건", createdAt: now - 23e5 },
    ],
    tasks: [
      { id: "t1", projectId: "p1", projectName: "숲향 캔들 런칭", title: "경쟁사 인스타 조사", owner: "muse", status: "done", result: "5곳 비교표 완성", updatedAt: now - 3e6 },
      { id: "t2", projectId: "p1", projectName: "숲향 캔들 런칭", title: "컨셉 3안 작성", owner: "muse", status: "doing", updatedAt: now - 2e6 },
      { id: "t3", projectId: "p1", projectName: "숲향 캔들 런칭", title: "예산안 검증", owner: "claude", status: "todo", updatedAt: now - 2e6 },
      { id: "t4", projectId: "p2", projectName: "고객 문의 FAQ 정리", title: "문의 유형 분류", owner: "claude", status: "done", updatedAt: now - 5e6 },
    ],
    approvals: [{ id: "a1", projectId: "p1", projectName: "숲향 캔들 런칭", requestedBy: "claude", action: "인스타 광고 50만원 집행 (1주)", reason: "런칭 첫 주 도달 확보. 소액 테스트 후 확대 여부 결정", risk: "high", status: "pending", createdAt: now - 24e5 }],
    reports: [{ id: "r1", projectId: "p1", projectName: "숲향 캔들 런칭", type: "periodic", progress: 35, summary: "경쟁사 조사를 끝내고 '원료 산지 스토리'를 메인 컨셉으로 정했어요. 광고 집행 여부만 결정되면 콘텐츠 제작에 들어가요.", done: ["경쟁사 5곳 조사"], next: ["컨셉 3안 작성", "예산안 검증"], blockers: ["광고 50만원 집행 승인"], createdAt: now - 23e5 }],
    alerts: [{ id: "al1", type: "approval", priority: 2, label: "승인 요청", title: "승인 요청: 인스타 광고 50만원 집행", body: "숲향 캔들 런칭 · Claude", read: false, createdAt: now - 24e5 },
      { id: "al2", type: "done", priority: 3, label: "완료", title: "완료: 경쟁사 인스타 조사", body: "숲향 캔들 런칭 · Muse", read: true, createdAt: now - 3e6 }],
    activity: [
      { agent: "claude", action: "승인 요청", detail: "인스타 광고 50만원 집행", projectName: "숲향 캔들 런칭", createdAt: now - 24e5 },
      { agent: "muse", action: "검토", detail: "agree — 예산 검토가 빠져 있어요", projectName: "숲향 캔들 런칭", createdAt: now - 30e5 },
      { agent: "muse", action: "작업 변경", detail: "경쟁사 인스타 조사 → done", projectName: "숲향 캔들 런칭", createdAt: now - 3e6 },
      { agent: "claude", action: "작업 생성", detail: "예산안 검증 → todo", projectName: "숲향 캔들 런칭", createdAt: now - 36e5 }],
    agent_state: { claude: { status: "idle", currentTask: "광고 집행 승인 대기", projectName: "숲향 캔들 런칭", lastActiveAt: now - 24e5 }, muse: { status: "thinking", projectName: "고객 문의 FAQ 정리", currentTask: "FAQ 초안 작성" } },
    agent_memory: { claude: { instructions: "너는 AI OFFICE의 CEO 'Claude'다. 담당: 전략, 기획, 분석, 검증.", notes: ["[숲향 캔들 런칭] 메인 컨셉은 원료 산지 스토리"] }, muse: { instructions: "너는 AI OFFICE의 COO 'Muse'다. 담당: 실행, 조사, 모니터링, 능동적 제안.", notes: [] } },
    usage: { [`${todayKey()}_claude`]: { runs: 34, usd: 0.82 }, [`${todayKey()}_muse`]: { runs: 29, usd: 0.41 } },
  };
  const subs = {};
  const emit = (n) => (subs[n] || []).forEach((cb) => cb(structuredClone(D[n])));
  const arr = (c) => Array.isArray(D[c]);
  return {
    onAuth: (cb) => setTimeout(() => cb({ email: "demo@example.com" }), 0),
    login: async () => {}, logout: async () => toast("데모 모드예요"),
    watch: (n, cb) => { (subs[n] ||= []).push(cb); cb(structuredClone(D[n])); },
    add: async (c, data) => { const id = `${c[0]}${Date.now()}`; D[c].push({ id, ...data }); emit(c); return id; },
    update: async (c, id, data) => {
      if (arr(c)) { const x = D[c].find((y) => y.id === id); Object.assign(x, data); } else D[c][id] = { ...D[c][id], ...data };
      if (c === "approvals" && data.status) { const a = D.approvals.find((y) => y.id === id); const p = D.projects.find((y) => y.id === a.projectId); p.waitingFor = null; D.messages.push({ id: `d${Date.now()}`, projectId: a.projectId, from: "user", kind: "decision", text: `${data.status === "approved" ? "✅ 승인" : "❌ 거절"}: ${a.action}`, createdAt: Date.now() }); emit("projects"); emit("messages"); }
      emit(c);
    },
    setOffice: async (p) => { Object.assign(D.office, p); emit("office"); },
    registerPush: async () => { throw new Error("데모 모드에서는 알림을 등록할 수 없어요"); },
  };
}
