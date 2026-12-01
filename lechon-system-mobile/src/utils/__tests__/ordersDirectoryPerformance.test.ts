import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { scheduleSearchUpdate } from '../../hooks/useDebouncedSearch.ts';
import { getVisibleOrders, ORDER_PAGE_SIZE } from '../orderListWindow.ts';

describe('Mobile Orders directory performance', () => {
  it('starts with 20 orders and exposes successive windows in the original order', () => {
    const orders = Array.from({ length: 165 }, (_, index) => ({ id: index + 1 }));

    assert.equal(ORDER_PAGE_SIZE, 20);
    assert.deepEqual(getVisibleOrders(orders, 1), orders.slice(0, 20));
    assert.deepEqual(getVisibleOrders(orders, 2), orders.slice(0, 40));
    assert.strictEqual(getVisibleOrders(orders, 2)[0], orders[0]);
    assert.deepEqual(getVisibleOrders(orders, 8), orders.slice(0, 160));
    assert.deepEqual(getVisibleOrders(orders, 9), orders);
    assert.deepEqual(getVisibleOrders([], 1), []);
  });

  it('applies only the most recent search after 200 milliseconds', (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const searches: string[] = [];
    const update = (value: string) => searches.push(value);

    const cancelFirst = scheduleSearchUpdate('PER', update);
    context.mock.timers.tick(150);
    cancelFirst();
    scheduleSearchUpdate('  PERLA  ', update);

    context.mock.timers.tick(199);
    assert.deepEqual(searches, []);
    context.mock.timers.tick(1);
    assert.deepEqual(searches, ['PERLA']);
  });

  it('keeps the mobile operations screens in strict UTF-8 without mojibake', () => {
    const paths = [
      '../../screens/OrdersScreen.tsx',
      '../../screens/DrawerScreen.tsx',
      '../../components/MainShell.tsx',
      '../../components/orders/OrderDossierModal.tsx',
    ];
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    const damagedText = /\uFEFF|\uFFFD|\u00C3[\u0080-\u00BF]|\u00E2\u20AC|\u00F0\u0178|\u00EF\u00BB\u00BF/;

    for (const path of paths) {
      const source = decoder.decode(readFileSync(new URL(path, import.meta.url)));
      assert.doesNotMatch(source, damagedText, path);
    }
  });
});
