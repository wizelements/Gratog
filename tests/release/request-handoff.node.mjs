import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canSelectOrderVariant, initialRequestFulfillment } from '../../lib/request-handoff.mjs';

test('request-only and unavailable products cannot select a size that gets lost', () => {
  assert.equal(canSelectOrderVariant({checkoutReady:false,stock:10}), false);
  assert.equal(canSelectOrderVariant({stock:0}), false);
  assert.equal(canSelectOrderVariant({stock:2,checkoutReady:true}), true);
  assert.equal(canSelectOrderVariant({stock:0,preorderOnly:true}), false);
  assert.equal(canSelectOrderVariant({stock:3,marketPickupOnly:true}), false);
  assert.equal(canSelectOrderVariant(null), false);
});
test('requested fulfillment survives the entry link', () => {
  assert.equal(initialRequestFulfillment('delivery'), 'delivery');
  assert.equal(initialRequestFulfillment('shipping'), 'shipping');
  assert.equal(initialRequestFulfillment('unexpected'), 'pickup');
  assert.equal(initialRequestFulfillment(null), 'pickup');
});
