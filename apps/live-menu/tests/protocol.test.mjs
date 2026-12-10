import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canChange,
  CODE_PATTERN,
  parseChange,
  publicState,
  ROOM_TTL_MS,
} from '../shared/protocol.mjs';
const allowed = new Set(['kissed-by-gods', 'supplemint']);
const room = {
  code: 'ABCDE23456',
  slug: 'kissed-by-gods',
  revision: 3,
  expiresAt: 1000,
  controllerHash: 'private-hash',
};
test('viewer state never contains controller credentials', () => {
  const state = publicState(room);
  assert.deepEqual(Object.keys(state).sort(), ['code', 'slug', 'revision', 'expiresAt'].sort());
  assert(!JSON.stringify(state).includes('private-hash'));
});
test('valid canonical selection is accepted', () => {
  assert.deepEqual(parseChange({ slug: 'supplemint', revision: 3 }, allowed), {
    slug: 'supplemint',
    revision: 3,
  });
});
test('unknown products and injected price, inventory or controller fields are rejected', () => {
  for (const data of [
    { slug: 'made-up', revision: 3 },
    { slug: 'supplemint', revision: 3, price: 1 },
    { slug: 'supplemint', revision: 3, stock: 100 },
    { slug: 'supplemint', revision: 3, controllerHash: 'spoof' },
  ])
    assert.equal(parseChange(data, allowed), null);
});
test('malformed revisions and payloads are rejected', () => {
  for (const revision of [-1, 1.2, '3', null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(parseChange({ slug: 'supplemint', revision }, allowed), null);
  for (const data of [null, [], false, '{}', {}]) assert.equal(parseChange(data, allowed), null);
});
test('viewers cannot control the menu', () => {
  assert.equal(canChange(room, { revision: 3 }, 'wrong', 500), 403);
});
test('concurrent stale writes are rejected', () => {
  assert.equal(canChange(room, { revision: 2 }, 'private-hash', 500), 409);
  assert.equal(canChange(room, { revision: 3 }, 'private-hash', 500), 200);
});
test('expired sessions cannot be changed, even by the controller', () => {
  assert.equal(canChange(room, { revision: 3 }, 'private-hash', 1000), 404);
  assert.equal(canChange(undefined, { revision: 3 }, 'private-hash', 100), 404);
});
test('sessions use bounded lifetime and unambiguous 10-character codes', () => {
  assert.equal(ROOM_TTL_MS, 14400000);
  assert(CODE_PATTERN.test('ABCDE23456'));
  assert(!CODE_PATTERN.test('ABCDE2345I'));
  assert(!CODE_PATTERN.test('../room'));
});
