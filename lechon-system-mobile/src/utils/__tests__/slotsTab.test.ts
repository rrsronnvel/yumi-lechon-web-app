import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { KitchenBatch, KitchenCapacityDay } from '../../hooks/useKitchenCapacity.ts';
import type { OrderCalendarDay } from '../../hooks/useOrderCalendar.ts';
import { appRoles, hasRole, roleAccess } from '../roles.ts';
import {
  SIZE_FILTER_OPTIONS,
  addDaysToYmd,
  addMonthsToFirst,
  buildMonthGridCells,
  evaluateBatchForSizeFilter,
  formatCalendarMonthTitle,
  formatHourPillLabel,
  formatSlotsHeaderDate,
  getBatchZeroPitBellySlots,
  getCalendarSlotAvailability,
  getDaySlotPitAvailability,
  getNextOpenHint,
  getQuickDateChips,
  getVisibleHourlyLoads,
} from '../slotsHelper.ts';

const peakDayFixture: KitchenCapacityDay = {
  date: '2026-12-31',
  mode: 'PeakHoliday',
  isHalfDayHoliday: false,
  isPeakWaveMode: true,
  branch: {
    code: 'CARMONA',
    name: 'Carmona Main',
    totalPits: 14,
    safeBelliesPerPit: 3,
    maxSqueezeBelliesPerPit: 4,
    peakOvenEnabled: true,
    peakOvenBellyCapacity: 10,
  },
  activeBranches: [
    {
      code: 'CARMONA',
      name: 'Carmona Main',
      totalPits: 14,
      maxSqueezeBelliesPerPit: 4,
    },
  ],
  peakConcurrentPits: 14,
  jumboCount: 1,
  superJumboCount: 0,
  totalZeroPitBellySlots: 3,
  zeroPitBellyOpenings: [
    {
      sourceType: 'WholeHostTip',
      availableCount: 2,
      hostSalangTime: '2026-12-31T06:45:00',
      departureStart2To4Kg: '2026-12-31T09:15:00',
      departureEnd2To4Kg: '2026-12-31T09:45:00',
      departureStart5Kg: '2026-12-31T09:30:00',
      departureEnd5Kg: '2026-12-31T09:45:00',
      supports5Kg: false,
      supports2To4Kg: true,
      poleLabel: null,
      sizeLabel: 'M',
      memberCount: 1,
      safeCapacity: 1,
      activeHourStart: 7,
      overlappingHours: [7, 8, 9],
      waveBatchCode: 'PEAK_B2',
    },
    {
      sourceType: 'BellyPoleRoom',
      availableCount: 1,
      hostSalangTime: '2026-12-31T10:30:00',
      departureStart2To4Kg: '2026-12-31T13:00:00',
      departureEnd2To4Kg: '2026-12-31T13:30:00',
      departureStart5Kg: '2026-12-31T13:15:00',
      departureEnd5Kg: '2026-12-31T13:45:00',
      supports5Kg: true,
      supports2To4Kg: true,
      poleLabel: 'POLE B',
      sizeLabel: 'Belly 3kg',
      memberCount: 2,
      safeCapacity: 3,
      activeHourStart: 11,
      overlappingHours: [11, 12, 13],
      waveBatchCode: 'PEAK_B3',
    },
  ],
  hourlyLoads: [
    { hour: 2, label: '2 AM', peakPitsUsed: 0, maxPits: 14, status: 'open' },
    { hour: 3, label: '3 AM', peakPitsUsed: 5, maxPits: 14, status: 'open' },
    {
      hour: 9,
      label: '9 AM',
      peakPitsUsed: 14,
      maxPits: 14,
      status: 'atCap',
      clearsMidHour: true,
      midHourLowPits: 10,
    },
    { hour: 20, label: '8 PM', peakPitsUsed: 2, maxPits: 14, status: 'open' },
    { hour: 21, label: '9 PM', peakPitsUsed: 0, maxPits: 14, status: 'open' },
  ],
  batches: [
    {
      batchCode: 'PEAK_B1',
      label: '7:00 AM',
      departureRangeLabel: 'Before 10:00 AM',
      anchorTime: '07:00:00',
      usedPits: 14,
      maxPits: 14,
      remainingPits: 0,
      pitsFreeForSlot: 0,
      peakPitsDuringSlot: 14,
      status: 'Full',
      bookingStatus: 'Full',
      fittingSizes: [],
      peakOvenEnabled: true,
      ovenUsedBellies: 7,
      ovenCapacityBellies: 10,
      ovenRemainingBellies: 3,
      zeroPitBellySlots: 0,
    },
    {
      batchCode: 'PEAK_B2',
      label: '10:00 AM',
      departureRangeLabel: '10:00 AM – 1:59 PM',
      anchorTime: '10:00:00',
      usedPits: 14,
      maxPits: 14,
      remainingPits: 0,
      pitsFreeForSlot: 0,
      peakPitsDuringSlot: 14,
      status: 'Full',
      bookingStatus: 'Full',
      fittingSizes: [],
      peakOvenEnabled: true,
      ovenUsedBellies: 10,
      ovenCapacityBellies: 10,
      ovenRemainingBellies: 0,
      zeroPitBellySlots: 2,
    },
    {
      batchCode: 'PEAK_B3',
      label: '2:00 PM',
      departureRangeLabel: '2:00 PM – 4:59 PM',
      anchorTime: '14:00:00',
      usedPits: 9,
      maxPits: 14,
      remainingPits: 5,
      pitsFreeForSlot: 5,
      peakPitsDuringSlot: 9,
      status: 'Open',
      bookingStatus: 'Open',
      fittingSizes: ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'Belly 2–4kg', 'Belly 5kg'],
      peakOvenEnabled: true,
      ovenUsedBellies: 2,
      ovenCapacityBellies: 10,
      ovenRemainingBellies: 8,
      zeroPitBellySlots: 1,
    },
  ],
};

describe('Mobile Slots tab navigation and role visibility', () => {
  it('exposes the 4 bottom tabs in exact order for Owner, Admin, Manager, and Cashier while isolating Accountant', () => {
    for (const role of appRoles) {
      assert.equal(hasRole(role, roleAccess.operations), role !== 'Accountant');
    }

    const shellSource = readFileSync(new URL('../../components/MainShell.tsx', import.meta.url), 'utf8');
    const ordersIdx = shellSource.search(/<Text[^>]*>\s*Orders\s*<\/Text>/);
    const slotsIdx = shellSource.search(/<Text[^>]*>\s*Slots\s*<\/Text>/);
    const posIdx = shellSource.search(/<Text[^>]*>\s*New POS\s*<\/Text>/);
    const drawerIdx = shellSource.search(/<Text[^>]*>\s*Drawer\s*<\/Text>/);

    assert.ok(ordersIdx > -1 && slotsIdx > ordersIdx && posIdx > slotsIdx && drawerIdx > posIdx);
    assert.match(shellSource, /<SlotsScreen\s+isActive=\{activeTab === 'slots'\}\s+onBookSlot=\{handleBookSlot\}/);
    assert.match(shellSource, /<PosScreen\s+onNavigateToOrders=\{openOrders\}\s+prefillSlot=\{prefillSlot\}/);

    const appSource = readFileSync(new URL('../../../App.tsx', import.meta.url), 'utf8');
    assert.match(appSource, /hasRole\(user\?\.role, roleAccess\.operations\)\) return <MainShell/);
    assert.match(appSource, /Accountant access is available on Web Expenses Ledger only/);
  });

  it('wires prefillSlot cleanly into PosScreen without resetting when null', () => {
    const posSource = readFileSync(new URL('../../screens/PosScreen.tsx', import.meta.url), 'utf8');
    assert.match(posSource, /prefillSlot\?:\s*\{\s*date:\s*string;\s*time\?:\s*string;\s*key:\s*number\s*\}\s*\|\s*null/);
    assert.match(posSource, /if \(!prefillSlot \|\| prefillSlot\.key === lastPrefillKeyRef\.current\) return;/);
    assert.match(posSource, /setTargetDate\(prefillSlot\.date\);/);
  });
});

describe('Mobile SlotsScreen Day Slots & Size Check logic', () => {
  it('evaluates Peak Oven and Zero-Pit Belly availability even when charcoal pits are FULL', () => {
    const [wave7am, wave10am, wave2pm] = peakDayFixture.batches;

    // 7 AM: charcoal pits FULL, Peak Oven has 3 left
    const all7am = evaluateBatchForSizeFilter(wave7am, peakDayFixture, 'all', '2026-12-31');
    assert.equal(all7am.overallStatus, 'FULL');
    assert.equal(all7am.pitsFree, 0);
    assert.equal(all7am.ovenLeft, 3);
    assert.equal(all7am.isBookable, false);

    const belly7am = evaluateBatchForSizeFilter(wave7am, peakDayFixture, 'belly-2-4', '2026-12-31');
    assert.equal(belly7am.fitHeadline, '✅ Fits in Peak Oven (3/10 left)');
    assert.equal(belly7am.isBookable, true);

    // 10 AM: charcoal pits FULL, Peak Oven FULL, but 2 Zero-Pit Belly slots for 2-4kg only
    const belly2to4_10am = evaluateBatchForSizeFilter(wave10am, peakDayFixture, 'belly-2-4', '2026-12-31');
    assert.equal(belly2to4_10am.fitHeadline, '✅ Fits at 0 Extra Pits (+2 slots)');
    assert.equal(belly2to4_10am.isBookable, true);

    // 5kg belly must NOT fit on 10 AM because supports5Kg is false
    const belly5kg_10am = evaluateBatchForSizeFilter(wave10am, peakDayFixture, 'belly-5', '2026-12-31');
    assert.equal(belly5kg_10am.zeroPitCount, 0);
    assert.equal(belly5kg_10am.fitHeadline, '🚫 Full for Belly 5kg');
    assert.equal(belly5kg_10am.isBookable, false);

    // 2 PM: Open wave with XXL fitting, Jumbo/S. Jumbo requiring Owner on Dec 31
    const xxl2pm = evaluateBatchForSizeFilter(wave2pm, peakDayFixture, 'xxl-sjumbo', '2026-12-31');
    assert.equal(xxl2pm.fitHeadline, '✅ XXL fits (Jumbo/S. Jumbo need Owner)');
    assert.equal(xxl2pm.isBookable, true);

    // 2 PM: 5kg zero-pit opening has supports5Kg: true
    assert.equal(getBatchZeroPitBellySlots(wave2pm, peakDayFixture, 'belly-5'), 1);

    // Next open hint on FULL 7 AM / 10 AM points to 2:00 PM
    assert.equal(getNextOpenHint(wave7am, peakDayFixture), 'Next open wave: 2:00 PM (5 pits left)');
  });

  it('supports non-peak nextOpenWave hints and 3 AM - 8 PM hourly fire load filtering', () => {
    const standardBatch: KitchenBatch = {
      batchCode: 'STD_11',
      label: '11:00 AM',
      anchorTime: '11:00:00',
      usedPits: 14,
      maxPits: 14,
      remainingPits: 0,
      pitsFreeForSlot: 0,
      peakPitsDuringSlot: 14,
      status: 'Full',
      bookingStatus: 'Full',
      nextOpenWave: { salangTime: '2026-12-18T11:30:00', freePits: 4 },
    };
    assert.equal(
      getNextOpenHint(standardBatch, { batches: [standardBatch] }),
      'Next open: Salang 11:30 AM (4 pits free)',
    );

    const visibleHours = getVisibleHourlyLoads(peakDayFixture.hourlyLoads);
    assert.deepEqual(
      visibleHours.map((h) => h.hour),
      [3, 9, 20],
    );
    assert.equal(formatHourPillLabel(3), '3 AM');
    assert.equal(formatHourPillLabel(20), '8 PM');
    assert.equal(SIZE_FILTER_OPTIONS.length, 6);
  });

  it('generates quick date chips including Today, Tomorrow, and upcoming Peak dates without duplicates', () => {
    assert.deepEqual(
      getQuickDateChips('2026-12-17').map((c) => c.label),
      ['Today', 'Tomorrow', 'Dec 24', 'Dec 25', 'Dec 31'],
    );
    assert.deepEqual(
      getQuickDateChips('2026-12-24').map((c) => c.label),
      ['Today', 'Tomorrow', 'Dec 31'],
    );
    assert.equal(addDaysToYmd('2026-12-31', 1), '2027-01-01');
    assert.equal(addMonthsToFirst('2026-12-01', 1), '2027-01-01');
    assert.equal(formatSlotsHeaderDate('2026-12-31'), 'Thu, Dec 31, 2026');
    assert.equal(formatCalendarMonthTitle(2026, 12), 'December 2026');
  });
});

describe('Mobile SlotsScreen Month Calendar & read-only guarantees', () => {
  it('pads month grid cells into complete 7-day weeks', () => {
    // Dec 2026 starts on Tuesday (day index 2 -> 2 leading empty cells), 31 days -> 35 total cells (5 weeks)
    const days: OrderCalendarDay[] = Array.from({ length: 31 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`,
      wholeHeadsCount: i === 30 ? 43 : 2,
      bellyCount: i === 30 ? 48 : 1,
      heavyweightCount: 0,
      orderCount: 1,
      draftCount: i === 30 ? 4 : 0,
      isPeakHoliday: i + 1 === 24 || i + 1 === 25 || i + 1 === 31,
      isFullyBooked: i === 30,
      hasFullSlot: i === 30,
    }));

    const cells = buildMonthGridCells(2026, 12, days);
    assert.equal(cells.length, 35);
    assert.equal(cells[0].kind, 'empty');
    assert.equal(cells[1].kind, 'empty');
    assert.equal(cells[2].kind, 'day');
    if (cells[2].kind === 'day') {
      assert.equal(cells[2].dayNumber, 1);
    }
    const dec31 = cells[32];
    assert.equal(dec31.kind, 'day');
    if (dec31.kind === 'day') {
      assert.equal(dec31.day.isFullyBooked, true);
      assert.equal(dec31.day.wholeHeadsCount, 43);
    }
  });

  it('contains strictly zero peso/money figures or mutation calls in SlotsScreen and helpers', () => {
    const slotsScreenSource = readFileSync(new URL('../../screens/SlotsScreen.tsx', import.meta.url), 'utf8');
    const slotsHelperSource = readFileSync(new URL('../slotsHelper.ts', import.meta.url), 'utf8');
    const orderCalendarHookSource = readFileSync(new URL('../../hooks/useOrderCalendar.ts', import.meta.url), 'utf8');

    for (const [name, source] of [
      ['SlotsScreen.tsx', slotsScreenSource],
      ['slotsHelper.ts', slotsHelperSource],
      ['useOrderCalendar.ts', orderCalendarHookSource],
    ]) {
      assert.doesNotMatch(source, /\u20B1|grandTotal|balanceDue|downpayment|deliveryFee|useMutation|\.post\(|\.put\(|\.delete\(/, name);
    }

    assert.match(slotsScreenSource, /Hourly Fire Load \(3 AM – 8 PM\)/);
    assert.match(slotsScreenSource, /const \[hourlyExpanded, setHourlyExpanded\] = useState\(false\);/);
    assert.match(slotsScreenSource, /View Day Slots →/);
    assert.match(slotsScreenSource, /\+ Book/);
    assert.match(slotsScreenSource, /FULL/);
    assert.match(slotsScreenSource, /RefreshControl/);
  });

  it('shows exact pits and separate oven openings in both Slots views', () => {
    const slot = {
      label: '7 AM', status: 'open' as const, usedPits: 5, totalPits: 14, remainingPits: 9,
      peakOvenEnabled: true, ovenUsedBellies: 4, ovenCapacityBellies: 10, ovenRemaining: 6,
    };
    assert.deepEqual(getCalendarSlotAvailability(slot), {
      label: '7 AM · 9 left', status: 'open', ovenLabel: '♨️ Oven · 6 left',
    });
    assert.equal(getCalendarSlotAvailability({ ...slot, label: '10 AM', usedPits: 15, remainingPits: 0 }).label,
      '10 AM · FULL (0 left)');
    assert.equal(getCalendarSlotAvailability({ ...slot, remainingPits: 2 }).status, 'limited');
    const batch = peakDayFixture.batches[0];
    assert.deepEqual(getDaySlotPitAvailability({ ...batch, usedPits: 2, peakPitsDuringSlot: 5, maxPits: 14 }), {
      remaining: 9, label: '9 pits left', bookedLabel: '5/14 pits booked',
    });
    assert.equal(getDaySlotPitAvailability({ ...batch, peakPitsDuringSlot: 15, maxPits: 14 }).label, 'FULL (0 left)');
    const screen = readFileSync(new URL('../../screens/SlotsScreen.tsx', import.meta.url), 'utf8');
    assert.match(screen, /getDaySlotPitAvailability\(batch\)/);
    assert.match(screen, /getCalendarSlotAvailability\(slot\)/);
    assert.match(screen, /Time TBD draft/);
  });

  it('keeps all new and modified mobile files in strict UTF-8 without BOM or mojibake', () => {
    const paths = [
      '../../components/MainShell.tsx',
      '../../screens/SlotsScreen.tsx',
      '../../screens/PosScreen.tsx',
      '../../hooks/useKitchenCapacity.ts',
      '../../hooks/useOrderCalendar.ts',
      '../slotsHelper.ts',
    ];
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
    const damagedText = /\uFEFF|\uFFFD|\u00C3[\u0080-\u00BF]|\u00E2\u20AC|\u00F0\u0178|\u00EF\u00BB\u00BF/;

    for (const path of paths) {
      const bytes = readFileSync(new URL(path, import.meta.url));
      assert.equal(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, false, `${path} has UTF-8 BOM`);
      const source = decoder.decode(bytes);
      assert.doesNotMatch(source, damagedText, path);
    }
  });
});
