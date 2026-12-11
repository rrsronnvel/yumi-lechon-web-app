import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  getCapacityMessage,
  getCrossBatchMessage,
  getEarlySalangMessage,
  getHeavyweightSize,
  getKitchenBatchSlot,
  getKitchenTiming,
  getRecommendedCapacitySlot,
  getRoastingDate,
  getVisibleZeroPitBellySuggestions,
  getZeroPitBellySlot,
  getZeroPitFitMessage,
  getZeroPitSafeWindowMessage,
  groupZeroPitBellySuggestions,
  isCapacityBlocked,
  selectZeroPitBellyChips,
  type CapacityEvaluation,
  type ZeroPitBellySuggestion,
} from '../kitchenCapacity.ts';

const open: CapacityEvaluation = {
  branchCode: 'CARMONA',
  batchCode: 'PEAK_B2',
  currentPits: 0,
  incomingPits: 1,
  projectedPits: 1,
  maxPits: 14,
  remainingAfter: 13,
  status: 'Open',
  canFitWithOwnerSqueeze: false,
  squeezedProjectedPits: 1,
  suggestedNextSlot: null,
  requiresOwnerOverride: false,
};

describe('Mobile kitchen capacity V2', () => {
  it('confirms a Peak Oven fit for Cashier and Owner when all 14 charcoal pits are occupied', () => {
    const ovenFit: CapacityEvaluation = {
      ...open,
      currentPits: 14,
      incomingPits: 0,
      projectedPits: 14,
      remainingAfter: 0,
      status: 'Full',
      isPeakOvenFit: true,
      peakOvenWaveLabel: '2 PM',
      peakOvenUsedBellies: 10,
      peakOvenCapacityBellies: 10,
      peakOvenRemainingBellies: 0,
    };
    for (const isOwner of [false, true]) {
      assert.equal(isCapacityBlocked(ovenFit, isOwner, false), false);
      assert.equal(getCapacityMessage(ovenFit, isOwner), '♨️ Fits in Peak Oven · 10/10 Bellies (2 PM Wave)');
    }
  });

  it('requires explicit owner approval for 2:00 AM Salang with open pits', () => {
    const early: CapacityEvaluation = {
      ...open,
      requiresOwnerOverride: true,
      violatesEarliestSalang: true,
      computedSalangTime: '2026-12-03T02:00:00',
      earliestAllowedSalangTime: '2026-12-03T03:00:00',
      suggestedEarliestDeliveryOrDepartureTime: '2026-12-03T11:00:00',
    };
    assert.equal(isCapacityBlocked(early, false, false), true);
    assert.equal(isCapacityBlocked(early, false, true), true);
    assert.equal(isCapacityBlocked(early, true, false), true);
    assert.equal(isCapacityBlocked(early, true, true), false);
    assert.match(getCapacityMessage(early, false), /1\/14 pits used/);
    assert.match(
      getEarlySalangMessage(early.computedSalangTime!, early.earliestAllowedSalangTime!),
      /2:00 AM \(before 3:00 AM kitchen open\).*VIP override/,
    );
  });

  it('surfaces batch overlap and fit sizes while keeping a warning-only booking open', () => {
    const collision = {
      collidingBatchCode: 'PEAK_B1',
      collidingBatchLabel: 'Batch 1 (7 AM)',
      overlapMinutes: 150,
      incomingSalangTime: '2026-12-31T04:30:00',
      collidingBatchCurrentPits: 9,
      collidingBatchProjectedPits: 10,
      collidingBatchMaxPits: 14,
      incomingSizes: ['S. Jumbo'],
      recommendedFitSizes: ['Belly 2–5kg', 'XXS', 'XS', 'S'],
    };
    assert.equal(isCapacityBlocked({ ...open, crossBatchCollisions: [collision] }, false, false), false);
    assert.match(getCrossBatchMessage(collision), /S\. Jumbo .*4:30 AM.*Batch 1 \(7 AM\) by 2h 30m \(9 → 10\/14 pits\)/);
    assert.match(getCrossBatchMessage(collision), /Belly 2–5kg, XXS, XS, S/);
  });

  it('preserves delivery travel when moving to a new departure anchor', () => {
    const timing = getKitchenTiming('2026-12-31', '10:00', '07:00', 1);
    const batch = { batchCode: 'PEAK_B2', anchorTime: '10:00:00', label: 'Batch 2 (10 AM)' };
    assert.deepEqual(getKitchenBatchSlot('2026-12-31', batch, timing, 1), {
      date: '2026-12-31',
      batchCode: 'PEAK_B2',
      label: 'Batch 2 (10 AM)',
      riderDepartureTime: '2026-12-31T10:00:00',
      targetTime: '2026-12-31T13:00:00',
    });
  });

  it('keeps the exact pit turnover and the suggested delivery together when applying the advisor', () => {
    const exact = getRecommendedCapacitySlot({
      departureTime: '2026-11-08T12:30:00',
      suggestedDeliveryTime: '2026-11-08T13:35:00',
    }, 'Earliest Conflict-Free Departure');
    assert.deepEqual(exact, {
      date: '2026-11-08', batchCode: null, label: 'Earliest Conflict-Free Departure',
      riderDepartureTime: '2026-11-08T12:30:00', targetTime: '2026-11-08T13:35:00',
    });
  });

  it('loads the prior roasting day for an overnight long-haul departure', () => {
    const date = '2027-01-01';
    const delivery = getKitchenTiming(date, '00:30', '22:00', 1);
    assert.equal(getRoastingDate(date, delivery, 1), '2026-12-31');
    const attemptedLongerRollover = getKitchenTiming(date, '00:30', '21:00', 1);
    assert.equal(getRoastingDate(date, attemptedLongerRollover, 1), date);
    assert.equal(getRoastingDate(date, attemptedLongerRollover, 2), '2026-12-31');
  });

  it('distinguishes Jumbo and S. Jumbo from names that only mention jumbo', () => {
    assert.equal(getHeavyweightSize('  JUMBO '), 'Jumbo');
    assert.equal(getHeavyweightSize('S. Jumbo'), 'S. Jumbo');
    assert.equal(getHeavyweightSize('Super Jumbo'), 'S. Jumbo');
    assert.equal(getHeavyweightSize('Jumbo add-on'), null);
    assert.equal(getHeavyweightSize('M'), null);
  });

  it('tracks piggybacked vs standalone overflow bellies cleanly under the strict +-30m capacity model', () => {
    const polePairedBelly: CapacityEvaluation = {
      ...open,
      currentPits: 4,
      incomingPits: 0,
      projectedPits: 4,
      remainingAfter: 10,
      piggybackedBellies: 1,
      overflowBellies: 0,
    };
    const standaloneBelly: CapacityEvaluation = {
      ...open,
      currentPits: 4,
      incomingPits: 1,
      projectedPits: 5,
      remainingAfter: 9,
      piggybackedBellies: 0,
      overflowBellies: 1,
    };
    assert.equal(isCapacityBlocked(polePairedBelly, false, false), false);
    assert.match(getCapacityMessage(polePairedBelly, false), /4\/14 pits used \(10 left\)/);
    assert.match(getCapacityMessage(standaloneBelly, false), /5\/14 pits used \(9 left\)/);
  });

  it('formats green 0-extra-pit confirmation, groups duplicate times with counts, and expands >6 closest chips', () => {
    const suggestions: ZeroPitBellySuggestion[] = [
      {
        sourceType: 'WholeHostTip', label: 'w/ XS Tip (+0 pits)', sourceSummary: 'XS Tip',
        hostSalangTime: '2026-12-31T06:45:00', recommendedDepartureTime: '2026-12-31T09:15:00',
        recommendedDeliveryTime: '2026-12-31T09:30:00', availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: 'WholeHostTip', label: 'w/ S Tip (+0 pits)', sourceSummary: 'S Tip',
        hostSalangTime: '2026-12-31T07:00:00', recommendedDepartureTime: '2026-12-31T09:30:00',
        recommendedDeliveryTime: '2026-12-31T09:45:00', availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: 'BellyPoleRoom', label: 'POLE J 2/3 (+0 pits)', sourceSummary: 'POLE J 2/3',
        hostSalangTime: '2026-12-31T13:00:00', recommendedDepartureTime: '2026-12-31T15:30:00',
        recommendedDeliveryTime: '2026-12-31T15:45:00', availableCount: 1, availableSlotCount: 1, supports5Kg: false,
      },
      {
        sourceType: 'WholeHostTip', label: 'w/ M Tip (+0 pits)', sourceSummary: 'M Tip',
        hostSalangTime: '2026-12-31T13:30:00', recommendedDepartureTime: '2026-12-31T16:00:00',
        recommendedDeliveryTime: '2026-12-31T16:15:00', availableCount: 2, availableSlotCount: 2, supports5Kg: true,
      },
      {
        sourceType: 'WholeHostTip', label: 'w/ XS Tip (+0 pits)', sourceSummary: 'XS Tip',
        hostSalangTime: '2026-12-31T14:00:00', recommendedDepartureTime: '2026-12-31T16:30:00',
        recommendedDeliveryTime: '2026-12-31T16:45:00', availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: 'WholeHostTip', label: 'w/ XXS Tip (+0 pits)', sourceSummary: 'XXS Tip',
        hostSalangTime: '2026-12-31T14:00:00', recommendedDepartureTime: '2026-12-31T16:30:00',
        recommendedDeliveryTime: '2026-12-31T16:45:00', availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: 'WholeHostTip', label: 'w/ M Tip (+0 pits)', sourceSummary: 'M Tip',
        hostSalangTime: '2026-12-31T14:30:00', recommendedDepartureTime: '2026-12-31T17:00:00',
        recommendedDeliveryTime: '2026-12-31T17:15:00', availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
      {
        sourceType: 'WholeHostTip', label: 'w/ M Tip (+0 pits)', sourceSummary: 'M Tip',
        hostSalangTime: '2026-12-31T16:30:00', recommendedDepartureTime: '2026-12-31T19:00:00',
        recommendedDeliveryTime: '2026-12-31T19:15:00', availableCount: 1, availableSlotCount: 1, supports5Kg: true,
      },
    ];

    const quietWeekday: CapacityEvaluation = {
      ...open,
      isPeakRecommenderDay: false,
      zeroPitBellySuggestions: suggestions,
    };
    assert.deepEqual(getVisibleZeroPitBellySuggestions(quietWeekday, 'Standard'), []);

    const confirmedFit: CapacityEvaluation = {
      ...open,
      currentPits: 14,
      projectedPits: 14,
      remainingAfter: 0,
      status: 'Full',
      isPeakRecommenderDay: true,
      isZeroPitBellyFit: true,
      zeroPitFitSourceLabel: 'M Tip',
      zeroPitFitSalangTime: '2026-12-31T13:30:00',
      zeroPitFitDepartureWindowStart: '2026-12-31T16:00:00',
      zeroPitFitDepartureWindowEnd: '2026-12-31T16:30:00',
      zeroPitBellySuggestions: suggestions,
    };
    assert.equal(
      getZeroPitFitMessage(confirmedFit),
      '✅ Fits at 0 Extra Pits (14/14 → 14/14) · Rides M Tip (Salang 1:30 PM)',
    );
    assert.equal(
      getZeroPitSafeWindowMessage(confirmedFit),
      'Safe departure window: 4:00 PM – 4:30 PM (0 extra pits)',
    );

    const grouped = groupZeroPitBellySuggestions(getVisibleZeroPitBellySuggestions(confirmedFit, 'PeakHoliday'));
    assert.equal(grouped.length, 7);
    assert.equal(grouped[3].chipText, '4:00 PM · 2 slots (M Tip)');
    assert.equal(grouped[4].chipText, '4:30 PM · 2 slots (XS/XXS Tip)');

    const closestSix = selectZeroPitBellyChips(grouped, '2026-12-31T16:00:00', false, 6);
    assert.equal(closestSix.length, 6);
    assert.equal(closestSix[0].recommendedDepartureTime, '2026-12-31T09:30:00');
    assert.equal(closestSix[5].recommendedDepartureTime, '2026-12-31T19:00:00');

    const expandedAll = selectZeroPitBellyChips(grouped, '2026-12-31T16:00:00', true, 6);
    assert.equal(expandedAll.length, 7);

    assert.deepEqual(getZeroPitBellySlot(grouped[3]), {
      date: '2026-12-31',
      targetTime: '2026-12-31T16:15:00',
      riderDepartureTime: '2026-12-31T16:00:00',
      label: 'M Tip',
      batchCode: null,
    });
  });
});
