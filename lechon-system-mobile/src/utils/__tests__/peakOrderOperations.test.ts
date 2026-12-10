import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formatCreatedTime, getCreatedOrderTally } from '../createdOrders.ts';
import { getEditOrderItems, type EditableCartItem } from '../editOrderItems.ts';
import { isCapacityBlocked, type CapacityEvaluation } from '../kitchenCapacity.ts';

test('EditOrderModal sends the new roast and zero-weight extras as separate lines after switching modes', () => {
  const roast: EditableCartItem = {
    id: 0, itemCategoryId: 4, quantity: 1, name: 'M', unitPrice: 12700, isRoast: true, minimumWeightKg: 22,
  };
  const extra: EditableCartItem = {
    id: 0, itemCategoryId: 23, quantity: 1, name: 'Shanghai', unitPrice: 400, isRoast: false, minimumWeightKg: 0,
  };
  assert.deepEqual(getEditOrderItems([extra], true, true)?.items.map(item => item.itemCategoryId), [23]);
  assert.equal(getEditOrderItems([extra], false, true), null);
  const edited = getEditOrderItems([extra, roast], false, true);
  assert.equal(edited?.isNonLechonOnly, false);
  assert.deepEqual(edited?.items.map(item => [item.id, item.itemCategoryId, item.quantity]), [[0, 23, 1], [0, 4, 1]]);
  const screen = readFileSync(new URL('../../components/orders/EditOrderModal.tsx', import.meta.url), 'utf8');
  assert.match(screen, /getEditOrderItems\(cartItems, isNonLechonMode/);
  assert.match(screen, /\.\.\.orderItems,/);
});

test('Mobile POS requires explicit Owner approval when a Jumbo exceeds the peak size cap', () => {
  const evaluation = {
    isPeakWaveMode: true, sizeCapBlocked: true, maxAllowedPeakSize: 'XXL',
    blockedHeavyweightSizes: ['S. Jumbo'], projectedPits: 1, maxPits: 14,
  } as CapacityEvaluation;
  assert.equal(isCapacityBlocked(evaluation, false, true), true);
  assert.equal(isCapacityBlocked(evaluation, true, false), true);
  assert.equal(isCapacityBlocked(evaluation, true, true), false);
});

test('OrdersScreen Created tally uses PH time, roast quantities and assigned admins', () => {
  assert.equal(formatCreatedTime('2026-12-09T18:15:00Z'), '2:15 AM');
  assert.deepEqual(getCreatedOrderTally([
    { assistedByAdmin: 'Cristel', items: [{ categoryName: 'M', minimumWeightKg: 22, quantity: 1 }] },
    { assistedByAdmin: 'Cristel', items: [{ categoryName: 'Belly 3kg', quantity: 2 }] },
    { items: [{ categoryName: 'Shanghai', minimumWeightKg: 0, quantity: 1 }] },
  ]), { total: 3, whole: 1, bellies: 2, admins: [['Cristel', 2], ['Unassigned', 1]] });
  const screen = readFileSync(new URL('../../screens/OrdersScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /label: '🆕 Created', serverTab: 'created-date'/);
  assert.match(screen, /isCreatedView \? creationDay : activeDateFilter/);
  assert.match(screen, /showCreatedTime=\{isCreatedView\}/);
});
