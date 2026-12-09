import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isStorePickupAddressPlaceholder,
  sanitizeAddressForFulfillment,
} from '../fulfillmentAddress.ts';

describe('fulfillmentAddress (Pickup -> Delivery conversion parity)', () => {
  it('identifies literal Store Pickup placeholders case-insensitively', () => {
    assert.equal(isStorePickupAddressPlaceholder('Store Pickup'), true);
    assert.equal(isStorePickupAddressPlaceholder('  store   pickup '), true);
    assert.equal(isStorePickupAddressPlaceholder('Store Counter'), true);
    assert.equal(isStorePickupAddressPlaceholder('Walk-in Store Pickup'), true);
    assert.equal(isStorePickupAddressPlaceholder('Pickup'), true);
    assert.equal(isStorePickupAddressPlaceholder('Blk 12 Lot 5 Carmona, Cavite'), false);
    assert.equal(isStorePickupAddressPlaceholder('Near Pickup Point, Biñan'), false);
  });

  it('clears Store Pickup placeholder for Delivery (1) and Lalamove (2) while keeping real addresses intact', () => {
    assert.equal(sanitizeAddressForFulfillment('Store Pickup', 1), '');
    assert.equal(sanitizeAddressForFulfillment('store pickup', 2), '');
    assert.equal(
      sanitizeAddressForFulfillment('Blk 12 Lot 5 Carmona, Cavite', 1),
      'Blk 12 Lot 5 Carmona, Cavite',
    );
    assert.equal(
      sanitizeAddressForFulfillment('Blk 12 Lot 5 Carmona, Cavite', 2),
      'Blk 12 Lot 5 Carmona, Cavite',
    );
    assert.equal(sanitizeAddressForFulfillment('Store Pickup', 0), 'Store Pickup');
  });
});
