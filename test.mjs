import assert from "node:assert/strict";
import { nextSpeaker, agentTurnsSinceAnchor, buildMessages, extractJson, normalizeReport } from "./lib.js";

const m = (from, text, extra = {}) => ({ from, text, type: from === "system" ? "system" : "chat", ...extra });

// 순서
assert.equal(nextSpeaker([], { hasGoal: false }), null);
assert.equal(nextSpeaker([], { hasGoal: true }), "claude");
assert.equal(nextSpeaker([m("claude", "a")], { hasGoal: true }), "muse");
assert.equal(nextSpeaker([m("claude", "a"), m("muse", "b")], { hasGoal: true }), "claude");
assert.equal(nextSpeaker([m("muse", "b"), m("user", "지시")], { hasGoal: true }), "claude");
assert.equal(nextSpeaker([m("claude", "a"), m("system", "📋", { kind: "report" })], { hasGoal: true }), "muse", "보고 알림은 순서에 영향 없음");
assert.equal(nextSpeaker([m("muse", "b"), m("system", "▶", { kind: "resume" })], { hasGoal: true }), "claude");

// 턴 카운트
const h = [m("user", "x"), m("claude", "1"), m("muse", "2"), m("system", "📋", { kind: "report" }), m("claude", "3")];
assert.equal(agentTurnsSinceAnchor(h), 3);
assert.equal(agentTurnsSinceAnchor([...h, m("system", "▶", { kind: "resume" })]), 0);

// 메시지 구성: user로 시작·끝, 역할 번갈아
for (const sp of ["claude", "muse"]) {
  const msgs = buildMessages([...h, m("muse", "4")], sp, "목표");
  assert.equal(msgs[0].role, "user");
  assert.equal(msgs.at(-1).role, "user");
  for (let i = 1; i < msgs.length; i++) assert.notEqual(msgs[i].role, msgs[i - 1].role);
}
assert.equal(buildMessages([], "claude", "").length, 1);

// 보고서
const r = normalizeReport(extractJson('설명 {"progress": 140, "summary": "요약", "done": ["a"], "tasks": [{"title":"t","status":"weird","owner":"muse"}]} 끝'));
assert.equal(r.progress, 100);
assert.deepEqual(r.tasks, [{ title: "t", status: "todo", owner: "muse" }]);
assert.deepEqual(r.blockers, []);

console.log("모든 테스트 통과");
