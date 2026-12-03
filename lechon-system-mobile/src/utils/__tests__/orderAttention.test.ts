import assert from 'node:assert/strict';
import test from 'node:test';
import { attentionLabels, needsDownpayment } from '../orderAttention.ts';

test('gifted and fully paid orders never trigger a directory deposit warning', () => {
  const reservation = { grandTotal: 15300, balanceDue: 15300, downpayment: 0, isTrustedCustomer: false, isCancelled: false };
  assert.equal(needsDownpayment(reservation), true);
  assert.equal(needsDownpayment({ ...reservation, grandTotal: 0, needsDownpayment: true }), false);
  assert.equal(needsDownpayment({ ...reservation, balanceDue: 0 }), false);
  assert.equal(needsDownpayment({ ...reservation, isTrustedCustomer: true }), false);
  assert.equal(attentionLabels['Time TBD'], '⏳ Time TBD');
  assert.equal(attentionLabels['No Location'], '📍 No Address');
});
