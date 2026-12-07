// 시연용 비밀번호: 다시 만들기(heavy)까지 AI 기능은 쓰되, 저장은 막고 따로 센 한도 안에서만
const assert = require('assert');
process.env.APP_PASSCODE = 'admin-pass';
process.env.DEMO_PASSCODE = 'show-pass';
delete process.env.DEMO_HEAVY; delete process.env.DEMO_AI;
process.env.SHOWCASE_IP_PER_HOUR = '2';
process.env.DEMO_IP_PER_HOUR = '5';
const L = require('../api/_lib.js');
const req = (headers = {}) => ({ url: '/api/x', headers: Object.assign({ 'x-forwarded-for': '9.9.9.9' }, headers) });
const res = () => { const r = { statusCode: 0, body: null, setHeader() {}, end(x) { r.body = JSON.parse(x); } }; return r; };
const SHOW = { 'x-app-passcode': 'show-pass' };

assert.strictEqual(L.role(req(SHOW)), 'showcase');
assert.strictEqual(L.role(req()), 'demo');
assert.strictEqual(L.role(req({ 'x-app-passcode': 'admin-pass' })), 'admin');
assert.strictEqual(L.role(req({ 'x-app-passcode': 'wrong' })), 'demo');

// 시연용은 heavy 허용, 방문자는 막힘
assert.strictEqual(L.demoGate(req(SHOW), res(), 'heavy'), true);
let r = res();
assert.strictEqual(L.demoGate(req(), r, 'heavy'), false);
assert.strictEqual(r.statusCode, 403);

// 시연용 한도는 방문자와 따로 셈 (같은 IP라도)
assert.strictEqual(L.demoGate(req(SHOW), res(), 'light'), true); // 2번째
r = res();
assert.strictEqual(L.demoGate(req(SHOW), r, 'light'), false); // 3번째 → 시간당 2회 초과
assert.strictEqual(r.statusCode, 429);
assert.ok(/시연용/.test(r.body.error));
assert.strictEqual(L.demoGate(req(), res(), 'light'), true); // 방문자 한도는 별개

// 저장(allowDemo:false)은 시연용도 막힘, 관리자는 통과
r = res();
assert.strictEqual(L.checkPasscode(req(SHOW), r, { allowDemo: false }), null);
assert.strictEqual(r.statusCode, 403);
assert.strictEqual(L.checkPasscode(req({ 'x-app-passcode': 'admin-pass' }), res(), { allowDemo: false }), 'admin');
// AI 기능(allowDemo 기본)은 시연용 통과
assert.strictEqual(L.checkPasscode(req(SHOW), res()), 'showcase');

console.log('ok - 시연용 비밀번호');
