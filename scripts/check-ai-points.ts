import assert from 'node:assert/strict';
import { ANALYSIS_POINT_COST, POINT_WON, POINTS_COLLECTION, PRICE_LABEL } from '../src/ai-points';

assert.equal(ANALYSIS_POINT_COST, 1, '1회 분석 = 1포인트');
assert.equal(POINT_WON, 100, '1포인트 = 100원');
assert.equal(POINTS_COLLECTION, 'photo_hint_ai_points', '프로젝트 말머리 유지');
assert.ok(PRICE_LABEL.includes('1포인트'), PRICE_LABEL);
assert.ok(PRICE_LABEL.includes('100원'), PRICE_LABEL);

console.log('check-ai-points ok');
