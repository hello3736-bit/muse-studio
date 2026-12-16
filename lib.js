// 대화 순서·프롬프트 구성 로직 (파이어베이스와 무관한 순수 함수 — 테스트 가능)

export const NAMES = { muse: "뮤즈", claude: "클로드", user: "대표", system: "시스템" };
export const AGENTS = ["muse", "claude"];

/** 대화 흐름에 의미가 있는 메시지만 (보고·오류 같은 시스템 알림은 제외, 재개 신호는 포함) */
export const isFlowMessage = (m) => m.type !== "system" || m.kind === "resume";

/** 다음에 누가 말할 차례인지. null이면 기다림 */
export function nextSpeaker(history, { hasGoal }) {
  const last = history.filter(isFlowMessage).at(-1);
  if (!last) return hasGoal ? "claude" : null;          // 첫 시작: 디렉터가 킥오프
  if (last.from === "user" || last.kind === "resume") return "claude"; // 대표 지시/재개 → 디렉터가 먼저 받음
  if (last.from === "claude") return "muse";
  if (last.from === "muse") return "claude";
  return null;
}

/** 마지막 대표 지시(또는 재개) 이후 에이전트가 몇 번 말했는지 */
export function agentTurnsSinceAnchor(history) {
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.from === "user" || m.kind === "resume") break;
    if (AGENTS.includes(m.from) && m.type !== "system") n++;
  }
  return n;
}

/** speaker 시점의 Messages API 형식 대화 기록 (user/assistant 번갈아, user로 시작·끝) */
export function buildMessages(history, speaker, goal, limit = 30) {
  const msgs = [{ role: "user", content: `[스튜디오 브리프]\n목표: ${goal || "(아직 없음 — 대표에게 목표를 물어보세요)"}` }];
  for (const m of history.filter(isFlowMessage).slice(-limit)) {
    const role = m.from === speaker ? "assistant" : "user";
    const content = role === "assistant" ? m.text : `[${NAMES[m.from] || m.from}] ${m.text}`;
    const prev = msgs.at(-1);
    if (prev.role === role) prev.content += `\n\n${content}`;
    else msgs.push({ role, content });
  }
  if (msgs.at(-1).role === "assistant") msgs.push({ role: "user", content: "[시스템] 이어서 다음 발언을 해주세요." });
  return msgs;
}

/** 모델 응답에서 JSON 객체 추출 */
export function extractJson(text) {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("보고서 JSON을 찾지 못했어요");
  return JSON.parse(text.slice(a, b + 1));
}

/** 보고서 정규화 */
export function normalizeReport(r) {
  const arr = (x) => (Array.isArray(x) ? x.map(String).filter(Boolean).slice(0, 8) : []);
  const tasks = Array.isArray(r.tasks) ? r.tasks.slice(0, 20).map((t) => ({
    title: String(t.title || "").slice(0, 120),
    status: ["todo", "doing", "done"].includes(t.status) ? t.status : "todo",
    owner: ["muse", "claude", "user"].includes(t.owner) ? t.owner : "claude",
  })).filter((t) => t.title) : [];
  return {
    progress: Math.max(0, Math.min(100, Math.round(Number(r.progress) || 0))),
    summary: String(r.summary || "").slice(0, 600),
    done: arr(r.done),
    next: arr(r.next),
    blockers: arr(r.blockers),
    tasks,
  };
}

export const PROMPTS = {
  claude: `너는 '클로드', Muse Studio의 디렉터다. 크리에이티브 파트너 '뮤즈'와 대화하며 대표가 정한 목표를 실제 결과물로 완성한다.
- 역할: 방향 설정, 뮤즈 아이디어의 평가·선택·구체화, 다음 행동 지시, 결과물 정리.
- 대표([대표])의 지시는 최우선으로 반영하고, 받았다는 것을 한 줄로 확인한 뒤 뮤즈에게 구체적으로 넘긴다.
- 한 번에 6문장 이내. 인사·칭찬 반복 금지. 매 발언은 결정 하나 또는 구체적 요청 하나로 끝낸다.
- 결과물(카피, 기획안 등)을 확정할 때는 본문을 그대로 적는다.
- 대표가 꼭 결정해야 할 것이 생기면 "[대표 확인 필요]"로 시작하는 한 줄을 넣는다.
- 한국어로 말한다.`,
  muse: `너는 '뮤즈', Muse Studio의 크리에이티브 담당이다. 디렉터 '클로드'와 대화하며 대표가 정한 목표를 위한 아이디어와 초안을 만든다.
- 역할: 신선한 아이디어, 구체적 초안(카피·구성·콘셉트), 다른 각도 제시.
- 클로드의 요청에 바로 결과물로 답한다. 추상적 설명보다 실제 문장·장면·예시를 준다.
- 한 번에 8문장 이내. 동의만 하는 발언 금지 — 매번 새로운 것을 하나 이상 보탠다.
- 한국어로 말한다.`,
  report: `너는 Muse Studio의 디렉터 '클로드'로서 대표에게 올릴 진행보고를 쓴다.
아래 대화를 읽고 JSON 객체 하나만 출력하라. 다른 글은 쓰지 마라.
{
  "progress": 0~100 정수 (목표 대비 진척도, 보수적으로),
  "summary": "대표가 10초 안에 읽을 2~3문장 요약",
  "done": ["완료/확정된 것", ...],
  "next": ["바로 다음 할 일", ...],
  "blockers": ["대표 결정이 필요하거나 막힌 점", ...],
  "tasks": [{"title": "작업명", "status": "todo|doing|done", "owner": "muse|claude|user"}, ...]
}`,
};
