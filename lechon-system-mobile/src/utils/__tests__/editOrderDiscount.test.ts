import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateEditOrderDiscount } from '../editOrderDiscount.ts';

const cashPromo = { code: 'DEC_OPT3_LESS_2K', discountAmount: 2000 };
const foodPromo = { code: 'DEC_OPT1_PANCIT_DINUGUAN', discountAmount: 0 };

test('mobile edit opens a gifted Option 3 order with its exact saved discount', () => {
  const hydrated = updateEditOrderDiscount('0', { type: 'hydrate', discount: 15300 });
  assert.equal(hydrated, '15300');
  assert.equal(updateEditOrderDiscount(hydrated, {
    type: 'switchPromo', previous: cashPromo, next: cashPromo, wholeQuantity: 1,
  }), '15300');
  assert.equal(updateEditOrderDiscount(hydrated, {
    type: 'changeWholeQuantity', promo: cashPromo, previousQuantity: 1, wholeQuantity: 1, regularDiscountDelta: 0,
  }), '15300');
});

test('mobile edit recalculates only on an explicit cash promo switch or changed whole quantity', () => {
  const hydrated = updateEditOrderDiscount('', { type: 'hydrate', discount: 15300 });
  const switchedAway = updateEditOrderDiscount(hydrated, {
    type: 'switchPromo', previous: cashPromo, next: foodPromo, wholeQuantity: 1,
  });
  assert.equal(switchedAway, '0');
  assert.equal(updateEditOrderDiscount(switchedAway, {
    type: 'switchPromo', previous: foodPromo, next: cashPromo, wholeQuantity: 1,
  }), '2000');
  assert.equal(updateEditOrderDiscount(hydrated, {
    type: 'changeWholeQuantity', promo: cashPromo, previousQuantity: 1, wholeQuantity: 2, regularDiscountDelta: 2000,
  }), '4000');
});

test('mobile edit preserves Precy Reyes ₱2,400 discount on unchanged open and recalculates only on explicit split changes', () => {
  const hydrated = updateEditOrderDiscount('0', { type: 'hydrate', discount: 2400 });
  assert.equal(hydrated, '2400');

  // Unchanged wholeQuantity keeps 2400
  assert.equal(updateEditOrderDiscount(hydrated, {
    type: 'changeWholeQuantity',
    promo: { code: 'MIXED_SPLIT' },
    previousQuantity: 2,
    wholeQuantity: 2,
    regularDiscountDelta: 0,
    isSplitMode: true,
    splitDiscountTotal: 2000,
  }), '2400');

  // Explicit split row edit recalculates to the new split discount total (e.g. 2x Option 3 = 4000)
  assert.equal(updateEditOrderDiscount(hydrated, {
    type: 'changeSplitRows',
    splitDiscountTotal: 4000,
  }), '4000');

  // Switching to split mode recalculates to splitDiscountTotal (1x Option 2 + 1x Option 3 = 2000)
  assert.equal(updateEditOrderDiscount('0', {
    type: 'switchSplit',
    splitDiscountTotal: 2000,
  }), '2000');

  // Explicit whole quantity change in split mode updates to splitDiscountTotal
  assert.equal(updateEditOrderDiscount(hydrated, {
    type: 'changeWholeQuantity',
    promo: { code: 'MIXED_SPLIT' },
    previousQuantity: 2,
    wholeQuantity: 3,
    regularDiscountDelta: 0,
    isSplitMode: true,
    splitDiscountTotal: 4000,
  }), '4000');
});
