import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { resolveDisplayedBalanceDue } from '../orderBalance.ts';
import { formatManifestFreebiesSummary, formatPromoBadge, resolveDossierPromoPills } from '../freebiesHelper.ts';
import { formatPhilippineTimestamp, normalizeUtcIsoString } from '../philippineTimestamp.ts';

describe('Paid-in-Full Upgrade Lockout, Duplicate Promo Pill & PH Audit Timestamps (Mobile)', () => {
  it('computes positive unpaid balance for upgraded paid-in-full #121626-032 so + Record Payment stays visible', () => {
    const balance = resolveDisplayedBalanceDue({
      grandTotal: 12365,
      downpayment: 11565,
      balanceDue: 0,
      settlementCustodyStatus: 'Settled',
    });
    assert.equal(balance, 800);

    // Genuinely settled COD Delivery order stays ₱0
    const settledCod = resolveDisplayedBalanceDue({
      grandTotal: 1000,
      downpayment: 900,
      balanceDue: 0,
      settlementCustodyStatus: 'Settled',
      riderFeeSettledAtDoor: 100,
    });
    assert.equal(settledCod, 0);
  });

  it('deduplicates Option 3 Less ₱2k promo and freebies pills into a single pill while keeping Belly freebies', () => {
    const badge = formatPromoBadge('DEC_OPT3_LESS_2K', 'Option 3 – ₱2,000 Cash Discount', false, 2000);
    const summary = formatManifestFreebiesSummary({
      promoCode: 'DEC_OPT3_LESS_2K',
      promoLabel: 'Option 3 – ₱2,000 Cash Discount',
      wholePigCount: 1,
      discountAmount: 2000,
    });
    const pills = resolveDossierPromoPills(badge, summary);
    assert.equal(pills.primaryPromoBadge, '🎄 Option 3 (Less ₱2k) • 1x Sarsa Only');
    assert.equal(pills.secondaryFreebiesSummary, null);

    // When a belly is also ordered, the secondary freebies summary stays visible
    const withBellySummary = formatManifestFreebiesSummary({
      promoCode: 'DEC_OPT3_LESS_2K',
      promoLabel: 'Option 3 – ₱2,000 Cash Discount',
      wholePigCount: 1,
      discountAmount: 2000,
      bellyItems: [{ kg: 3, quantity: 1 }],
    });
    const withBellyPills = resolveDossierPromoPills(badge, withBellySummary);
    assert.equal(withBellyPills.primaryPromoBadge, '🎄 Option 3 (Less ₱2k) • 1x Sarsa Only');
    assert.ok(withBellyPills.secondaryFreebiesSummary?.includes('Belly Freebies'));
  });

  it('formats UTC and timezone-less audit log timestamps deterministically in PH (UTC+8) without Hermes Intl drift', () => {
    assert.equal(normalizeUtcIsoString('2026-12-17T18:25:00'), '2026-12-17T18:25:00Z');
    assert.equal(normalizeUtcIsoString('2026-12-18T10:05:00Z'), '2026-12-18T10:05:00Z');

    // Cristel's exact reported timestamps:
    // 2:25 AM PH Dec 18 == 18:25 UTC Dec 17
    assert.equal(
      formatPhilippineTimestamp('2026-12-17T18:25:00', { includeWeekday: true }),
      'Fri, Dec 18, 2026, 2:25 AM',
    );
    assert.equal(
      formatPhilippineTimestamp('2026-12-17T18:25:00Z'),
      'Dec 18, 2026, 2:25 AM',
    );

    // 6:05 PM PH Dec 18 == 10:05 UTC Dec 18
    assert.equal(
      formatPhilippineTimestamp('2026-12-18T10:05:00', { includeWeekday: true }),
      'Fri, Dec 18, 2026, 6:05 PM',
    );
    assert.equal(
      formatPhilippineTimestamp('2026-12-18T10:05:00Z'),
      'Dec 18, 2026, 6:05 PM',
    );
  });

  it('OrderDossierModal wires defensive balance calculation, deduplicated promo pills, and PH audit timestamps', () => {
    const source = readFileSync(
      new URL('../../components/orders/OrderDossierModal.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(source.includes('resolveDisplayedBalanceDue(orderDetails, fallbackOrder)'));
    assert.ok(source.includes('resolveDossierPromoPills(promoBadgeText, sanitizedFreebiesSummary)'));
    assert.ok(source.includes('formatPhilippineTimestamp(log.timestamp'));
    assert.ok(source.includes('formatPhilippineTimestamp(payment.createdAt)'));
  });
});
