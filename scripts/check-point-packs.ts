import assert from 'node:assert/strict';
import { POINT_PACKS, packByProductId } from '../src/point-packs';

assert.equal(POINT_PACKS.length, 3);
assert.equal(POINT_PACKS[0].bonusPoints, 0);
assert.equal(POINT_PACKS[0].totalPoints, 10);
assert.equal(POINT_PACKS[1].bonusPoints, 10);
assert.equal(POINT_PACKS[1].totalPoints, 110);
assert.equal(POINT_PACKS[2].bonusPoints, 100);
assert.equal(POINT_PACKS[2].totalPoints, 1100);

for (const pack of POINT_PACKS) {
  assert.equal(pack.totalPoints, pack.basePoints + pack.bonusPoints);
  assert.match(pack.productId, /^com\.anyplan75\.geuttae\.points\.(10|100|1000)$/);
  assert.equal(packByProductId(pack.productId)?.productId, pack.productId);
}

console.log('check-point-packs ok');
