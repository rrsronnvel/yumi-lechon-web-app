import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isStoreCounterCash } from '../paymentChannelHelper.ts';

describe('Store counter cash downpayments', () => {
  it('uses the API custody flag and preserves legacy payment channel support', () => {
    assert.equal(isStoreCounterCash({ receivedAtStore: true }), true);
    assert.equal(isStoreCounterCash({ receivedAtStore: false, paymentMethod: 'Cash' }), false);
    assert.equal(isStoreCounterCash({ downpaymentMethod: ' Physical Cash ' }), true);
    assert.equal(isStoreCounterCash({ paymentMethod: 'CounterCash' }), true);
    assert.equal(isStoreCounterCash({ paymentMethod: 'Maya' }), false);
  });
});
