// 공통 도우미: 비밀번호 확인, JSON 응답, 시간 제한이 있는 fetch
// 파일 이름이 _ 로 시작하면 Vercel이 API 주소로 만들지 않습니다.

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

const NEED_PASS = '새로 만들기와 저장은 관리자 비밀번호가 필요합니다. 매일 아침 자동으로 만들어진 결과는 비밀번호 없이 \'불러오기\'로 볼 수 있습니다.';
const DEMO_NO_SAVE = '체험·시연 모드에서는 시트에 저장되지 않습니다. 화면에 나온 결과는 그대로 볼 수 있습니다.';
// 요청한 사람의 권한
//  'admin'    관리자·아침 자동 실행: 모든 기능 + 시트 저장
//  'showcase' 시연용 비밀번호(DEMO_PASSCODE): 다시 만들기 등 AI 기능은 모두 쓰되 저장은 안 됨 (공용 기록·적중률 보호)
//  'demo'     비밀번호 없는 방문자(체험 모드): 보기 + 가벼운 AI 기능만, 저장 안 됨
//  null       OPEN_DEMO=0 이고 비밀번호가 없을 때
// APP_PASSCODE를 설정하지 않았으면(로컬 개발) 누구나 관리자
function role(req) {
  const admin = process.env.APP_PASSCODE;
  if (!admin) return 'admin';
  const url = new URL(req.url, 'http://x');
  const given = req.headers['x-app-passcode'] || url.searchParams.get('pass');
  if (given && given === admin) return 'admin';
  if (process.env.CRON_SECRET && req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`) return 'admin';
  const show = process.env.DEMO_PASSCODE;
  if (show && given && given === show) return 'showcase';
  if (process.env.OPEN_DEMO !== '0') return 'demo';
  return null;
}
const isGuest = (r) => r === 'demo' || r === 'showcase';
// 통과하면 권한 문자열을 돌려주고, 아니면 401 응답 후 null
function checkPasscode(req, res, { allowDemo = true } = {}) {
  const r = role(req);
  if (r === 'admin' || (isGuest(r) && allowDemo)) return r;
  sendJson(res, isGuest(r) ? 403 : 401, { ok: false, error: isGuest(r) ? DEMO_NO_SAVE : NEED_PASS });
  return null;
}

// 체험 모드(비밀번호 없이 들어온 사람)의 AI 사용 제한: 무료 Gemini 사용량을 지켜 아침 자동 브리핑이 멈추지 않게 함
//  - heavy(브리핑 토론·산업 이슈·기업 카드 새로 만들기): 기본으로 막고 저장된 결과를 보게 함 (DEMO_HEAVY=1 이면 허용)
//  - light(증권사 리포트 교차검증·AI 분석): 사람(IP)당 시간당 DEMO_IP_PER_HOUR(기본 5)회, 서버당 하루 DEMO_DAILY(기본 40)회
//  - DEMO_AI=0 이면 체험 모드 AI를 모두 끔
// 서버(함수 인스턴스)마다 따로 세는 간단한 제한이라 완벽하진 않지만, 무분별한 반복 호출은 막습니다.
const DEMO_HEAVY_MSG = '체험 모드에서는 매일 아침 자동으로 만든 결과를 보여드려요. \'불러오기\'로 확인하세요. (새로 만들기는 관리자만 가능)';
const DEMO_LIMIT_MSG = '체험 모드의 AI 사용 횟수를 다 썼어요. 잠시 뒤 다시 시도하거나, 저장된 결과를 불러와 보세요.';
const SHOW_LIMIT_MSG = '오늘 시연용 AI 사용 횟수를 다 썼어요. 저장된 결과는 계속 볼 수 있어요.';
const demoCount = { day: '', total: 0, ip: new Map() };
const showCount = { day: '', total: 0, ip: new Map() };
function demoGate(req, res, kind = 'light') {
  const r = role(req);
  if (!isGuest(r)) return true;
  const show = r === 'showcase';
  if (process.env.DEMO_AI === '0') { sendJson(res, 403, { ok: false, error: DEMO_LIMIT_MSG }); return false; }
  // 시연용은 다시 만들기(heavy)도 허용. 결과는 화면에만 보이고 저장되지 않음
  if (!show && kind === 'heavy' && process.env.DEMO_HEAVY !== '1') { sendJson(res, 403, { ok: false, error: DEMO_HEAVY_MSG }); return false; }
  const count = show ? showCount : demoCount;
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  if (count.day !== today) { count.day = today; count.total = 0; count.ip.clear(); }
  // 시연용: 브리핑 다시 만들기 한 번에 AI 호출이 4번(토론 단계별) 들어가서 한도를 넉넉하게 둠
  const perHour = Number(show ? process.env.SHOWCASE_IP_PER_HOUR || 40 : process.env.DEMO_IP_PER_HOUR || 5);
  const perDay = Number(show ? process.env.SHOWCASE_DAILY || 80 : process.env.DEMO_DAILY || 40);
  const ip = String(req.headers['x-forwarded-for'] || req.socket && req.socket.remoteAddress || 'x').split(',')[0].trim();
  const now = Date.now();
  const hits = (count.ip.get(ip) || []).filter((t) => now - t < 3600000);
  if (count.total >= perDay || hits.length >= perHour) { sendJson(res, 429, { ok: false, error: show ? SHOW_LIMIT_MSG : DEMO_LIMIT_MSG }); return false; }
  hits.push(now); count.ip.set(ip, hits); count.total++;
  return true;
}

async function fetchWithTimeout(url, options = {}, ms = 9000) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(ms) });
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

// ---------- Gemini ----------
// 흐름
// 1) 기본 모델(GEMINI_MODEL, 기본 gemini-3.8-flash)에 최대 약 28초까지 기다림
// 2) 느리거나(시간 초과) 사용자가 몰려 거절되면, 남은 시간 동안 '가벼운 모델'로 다시 시도
//    가벼운 모델은 GEMINI_FALLBACK_MODEL이 있으면 그것, 없으면 Gemini 모델 목록에서 이름에 flash-lite가 들어간 최신 모델을 자동 선택
// 3) 생각(thinking) 단계는 짧게 요청 (GEMINI_THINKING, 기본 low). 모델이 이 설정을 모르면 빼고 바로 다시 보냄
// Vercel 함수 제한(60초) 안에 끝나도록 남은 시간을 계산해서 씁니다.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
let modelCache = null; // { at, names }

async function listModels(key) {
  if (modelCache && Date.now() - modelCache.at < 6 * 3600 * 1000) return modelCache.names;
  const r = await fetchWithTimeout(`${GEMINI}/models?pageSize=200`, { headers: { 'x-goog-api-key': key } }, 6000);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || `모델 목록 오류 ${r.status}`);
  const names = (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter(Boolean);
  modelCache = { at: Date.now(), names };
  return names;
}

// 이름 속 버전 숫자로 정렬 (gemini-3.8-flash-lite > gemini-3-flash-lite)
function version(name) {
  const m = /gemini-(\d+(?:\.\d+)?)/.exec(name);
  return m ? Number(m[1]) : 0;
}
function pickLight(names, primary) {
  const ok = names.filter((n) => n !== primary && /flash-lite/.test(n) && !/(tts|image|audio|live|embedding)/.test(n));
  const stable = ok.filter((n) => !/(preview|exp)/.test(n));
  const pool = stable.length ? stable : ok;
  pool.sort((a, b) => version(b) - version(a) || a.length - b.length);
  return pool[0] || null;
}

async function requestOnce({ key, model, system, parts, temperature, maxOutputTokens, thinking, timeoutMs, json }) {
  const generationConfig = { temperature, maxOutputTokens };
  if (json) generationConfig.responseMimeType = 'application/json';
  if (thinking) generationConfig.thinkingConfig = { thinkingLevel: thinking };
  const r = await fetchWithTimeout(
    `${GEMINI}/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig }),
    },
    timeoutMs
  );
  const j = await r.json().catch(() => ({}));
  if (r.ok) {
    const out = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [])
      .filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
    return out ? { ok: true, text: out } : { ok: false, status: 200, error: 'AI 응답이 비어 있습니다.' };
  }
  return { ok: false, status: r.status, error: (j.error && j.error.message) || `Gemini 오류 ${r.status}` };
}

async function callGemini({ system, parts, temperature = 0.4, maxOutputTokens = 2048, json = false, budgetMs = 56000, primaryMs = 28000 }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ok: false, status: 500, error: 'GEMINI_API_KEY가 설정되지 않았습니다.' };
  const primary = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
  const thinkingSetting = process.env.GEMINI_THINKING || 'low';
  let thinking = thinkingSetting === 'off' ? null : thinkingSetting;
  const started = Date.now();
  const left = () => budgetMs - (Date.now() - started);
  const tried = [];
  let lastErr = '';

  // 가벼운 모델 이름은 기본 모델 요청과 동시에 미리 찾아둠
  const lightPromise = process.env.GEMINI_FALLBACK_MODEL
    ? Promise.resolve(process.env.GEMINI_FALLBACK_MODEL)
    : listModels(key).then((n) => pickLight(n, primary)).catch(() => null);

  const attempt = async (model, timeoutMs) => {
    tried.push(model);
    try {
      let r = await requestOnce({ key, model, system, parts, temperature, maxOutputTokens, thinking, timeoutMs, json });
      if (!r.ok && r.status === 400 && thinking && /think/i.test(r.error)) {
        thinking = null; // 이 모델은 thinking 설정을 모름 → 빼고 다시
        r = await requestOnce({ key, model, system, parts, temperature, maxOutputTokens, thinking, json, timeoutMs: Math.max(left() - 1500, 3000) });
      }
      return r;
    } catch (e) {
      return { ok: false, status: /abort|timeout/i.test(e.message) ? 504 : 502, error: e.message };
    }
  };

  // 1) 기본 모델
  let r = await attempt(primary, Math.min(primaryMs, left() - 2000));
  if (r.ok) return { ok: true, model: primary, text: r.text };
  lastErr = r.error;
  const retryable = (x) => x.status === 504 || x.status === 429 || x.status === 503 || x.status === 500 || x.status === 200;
  if (!retryable(r)) return { ok: false, status: 502, error: r.error };

  // 2) 사용자 몰림이면 잠깐 쉬고 기본 모델 한 번 더 (시간이 충분할 때만)
  if ((r.status === 429 || r.status === 503) && left() > 40000) {
    await sleep(2000);
    r = await attempt(primary, Math.min(left() - 22000, 20000));
    if (r.ok) return { ok: true, model: primary, text: r.text };
    lastErr = r.error;
  }

  // 3) 가벼운 모델로 남은 시간 동안
  const light = await lightPromise;
  if (light && left() > 5000) {
    r = await attempt(light, left() - 1500);
    if (r.ok) return { ok: true, model: light, text: r.text };
    lastErr = r.error;
  }

  const tryList = tried.join(' → ');
  if (/abort|timeout/i.test(lastErr)) {
    return { ok: false, status: 504, error: `AI가 시간 안에 답하지 못했습니다 (시도: ${tryList}). 잠시 뒤 다시 눌러주세요.` };
  }
  if (/high demand|overloaded|unavailable|429|503|quota|rate/i.test(lastErr)) {
    return { ok: false, status: 503, error: `Gemini에 사용자가 몰려 응답을 받지 못했습니다 (시도: ${tryList}). 몇 분 뒤 다시 눌러주세요.` };
  }
  return { ok: false, status: 502, error: `AI 호출 실패 (시도: ${tryList}): ${lastErr}` };
}

// ---------- 구글 시트 (Apps Script 웹앱) ----------
async function sheetPost(payload) {
  const hook = process.env.SHEET_WEBHOOK_URL;
  if (!hook) throw new Error('SHEET_WEBHOOK_URL 미설정');
  const r = await fetchWithTimeout(hook, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ secret: process.env.SHEET_SECRET || '' }, payload)), redirect: 'follow' }, 15000);
  const j = JSON.parse(await r.text());
  if (!j.ok) throw new Error(j.error || '시트 응답 오류');
  return j;
}
async function sheetRows(sheet, limit = 30) {
  const hook = process.env.SHEET_WEBHOOK_URL;
  if (!hook) return [];
  const u = new URL(hook);
  u.searchParams.set('secret', process.env.SHEET_SECRET || '');
  u.searchParams.set('sheet', sheet);
  u.searchParams.set('limit', String(limit));
  try {
    const r = await fetchWithTimeout(u.toString(), { redirect: 'follow' }, 12000);
    const j = JSON.parse(await r.text());
    return j.ok ? j.rows || [] : [];
  } catch (e) { return []; }
}
function isAuthorized(req) { return role(req); }
function parseJsonLoose(text) {
  const t = String(text).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch (e) { const m = t.match(/\{[\s\S]*\}/); try { return m ? JSON.parse(m[0]) : null; } catch (e2) { return null; } }
}
const kstDate = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

// AI가 선택지 목록("A | B | C")을 그대로 베껴 쓰는 경우를 막음: 선택지 중 하나면 그대로, 아니면 대체값
const CHOICES = {
  '이야기': ['성장', '물가', '정책', '위험 회피·지정학', '실적·개별 이슈', '뚜렷한 동인 없음'],
  '국면 판단': ['골디락스 쪽', '리플레이션 쪽', '침체·디스인플레이션 쪽', '스태그플레이션 우려 쪽', '판단 보류'],
  '뷰 변화': ['유지', '강화', '약화', '수정'],
  balance: ['BULL 우세', 'BEAR 우세', '팽팽'],
};
const FALLBACK = { '이야기': '', '국면 판단': '판단 보류', '뷰 변화': '유지', balance: '' };
function cleanChoice(key, v) {
  const opts = CHOICES[key];
  if (!opts || typeof v !== 'string') return v;
  const t = v.trim();
  if (opts.includes(t)) return t;
  if (t.includes('|')) return FALLBACK[key];
  const hit = opts.filter((o) => t.includes(o));
  return hit.length === 1 ? hit[0] : t; // 문장으로 답했으면 원문 유지
}
// 5거래일 전망은 '상승·보합·하락' 중 하나만 받는다. 숫자(목표 수준)나 문장으로 답하면 채점할 수 없으므로 비운다.
const DIRS = ['상승', '보합', '하락'];
function cleanDirection(v) {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  if (DIRS.includes(t)) return t;
  const hit = DIRS.filter((d) => t.includes(d));
  return hit.length === 1 ? hit[0] : '';
}
function cleanForecast(fc) {
  if (!fc || typeof fc !== 'object') return fc;
  Object.keys(fc).forEach((k) => { fc[k] = cleanDirection(fc[k]); });
  return fc;
}
function cleanChief(chief) {
  if (!chief || typeof chief !== 'object') return chief;
  ['이야기', '국면 판단', '뷰 변화'].forEach((k) => { if (k in chief) chief[k] = cleanChoice(k, chief[k]); });
  if (chief['전망']) cleanForecast(chief['전망']);
  return chief;
}

// 아침 자동 실행 재시도 판단 (Vercel 크론이 ?retry=1로 부름). 건너뛸 이유를 돌려주고, 만들어야 하면 ''.
const kstMinutes = (now = new Date()) => { const k = new Date(now.getTime() + 9 * 3600000); return k.getUTCHours() * 60 + k.getUTCMinutes(); };
async function retrySkip({ sheet, field, cutoffMin, now = new Date() }) {
  const day = new Date(now.getTime() + 9 * 3600000).getUTCDay();
  if (day === 0 || day === 6) return '주말';
  const m = kstMinutes(now);
  if (m >= cutoffMin) return '재시도 시간 지남';
  const today = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  const row = (await sheetRows(sheet, 3)).find((r) => String(r['날짜'] || '').slice(0, 10) === today);
  if (row && row[field]) return '오늘 것이 이미 있음';
  if (!row && m < 7 * 60 + 30) return '7시 자동 실행 전';
  return '';
}

module.exports = { NEED_PASS, DEMO_NO_SAVE, demoGate, role, isGuest, sendJson, checkPasscode, fetchWithTimeout, readBody, callGemini, listModels, pickLight, sheetPost, sheetRows, isAuthorized, parseJsonLoose, kstDate, cleanChoice, cleanChief, cleanDirection, cleanForecast, retrySkip, kstMinutes };
