import assert from 'node:assert/strict';
import { describeCompositionIntent, parseComposition } from '../src/shoot-composition';
import type { ShootPoint } from '../src/shoot-points';

const parsed = parseComposition({
  photographer: { lat: 33.39, lng: 126.55, name: '작가' },
  subject: { lat: 33.4, lng: 126.56 },
  sensorId: 'full',
  frames: [24, 85],
  subjectKind: 'person',
  subjectHeightM: 1.7,
  cameraHeightM: 1.5,
});
assert.ok(parsed);
assert.equal(parsed?.sensorId, 'full');
assert.deepEqual(parsed?.frames, [24, 85]);

const bad = parseComposition({ sensorId: 'unknown', frames: ['x'] });
assert.equal(bad, undefined);

const point: ShootPoint = {
  id: 'p1',
  region: '제주',
  name: '테스트',
  lat: 33.39,
  lng: 126.55,
  savedAt: '2026-12-09T00:00:00.000Z',
  composition: parsed,
};
const intent = describeCompositionIntent(point);
assert.ok(intent && intent.includes('작가→피사체'));
assert.ok(intent.includes('24/85mm') || intent.includes('초점'));

console.log('composition checks passed');
