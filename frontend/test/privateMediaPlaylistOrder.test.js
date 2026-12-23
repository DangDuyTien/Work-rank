import test from 'node:test';
import assert from 'node:assert/strict';
import { reorderedItemIds } from '../src/components/privateMedia/playlistOrder.js';

test('moving filtered neighbours does not reorder the hidden rows', () => {
  const items = [1, 2, 3, 4, 5].map((id) => ({ id }));
  assert.deepEqual(reorderedItemIds(items, 4, 2), [1, 4, 3, 2, 5]);
  assert.deepEqual(items.map((x) => x.id), [1, 2, 3, 4, 5]);
});
test('adjacent rows move normally and stale or absent targets do nothing', () => {
  const items = [{ id: 1 }, { id: 2 }];
  assert.deepEqual(reorderedItemIds(items, 1, 2), [2, 1]);
  for (const pair of [[2, undefined], [1, 1], [99, 1]]) {
    assert.equal(reorderedItemIds(items, ...pair), null);
  }
});
