// 5거래일 전망은 '상승·보합·하락'만 남기고, 숫자(목표 수준)나 애매한 답은 비운다 (12/7 아침에 숫자로 답한 사례)
const assert = require('assert');
const { cleanDirection, cleanForecast, cleanChief } = require('../api/_lib');

assert.strictEqual(cleanDirection('상승'), '상승');
assert.strictEqual(cleanDirection(' 하락 '), '하락');
assert.strictEqual(cleanDirection('보합 예상'), '보합');
assert.strictEqual(cleanDirection('5.08%'), '');
assert.strictEqual(cleanDirection('7,405.98'), '');
assert.strictEqual(cleanDirection('상승|보합|하락'), '');
assert.strictEqual(cleanDirection(undefined), '');

const fc = cleanForecast({ '미국10년물': '5.08%', 'S&P500': '상승', '원달러': '1,316.6', 'KOSPI': '하락' });
assert.deepStrictEqual(fc, { '미국10년물': '', 'S&P500': '상승', '원달러': '', 'KOSPI': '하락' });

const chief = cleanChief({ '국면 판단': '골디락스 쪽', '전망': { 'KOSPI': '5,241.55', 'S&P500': '보합' } });
assert.strictEqual(chief['전망'].KOSPI, '');
assert.strictEqual(chief['전망']['S&P500'], '보합');

console.log('forecast-clean: ok');
