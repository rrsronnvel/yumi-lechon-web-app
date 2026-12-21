import type {
  KitchenBatch,
  KitchenCapacityDay,
  KitchenDayZeroPitBellyOpening,
  KitchenHourlyLoad,
} from '../hooks/useKitchenCapacity';
import type { OrderCalendarDay, OrderCalendarSlot } from '../hooks/useOrderCalendar';
import { formatKitchenClock } from './kitchenCapacity.ts';

export type SizeFilterKey =
  | 'all'
  | 'xxs-m'
  | 'l-xl'
  | 'xxl-sjumbo'
  | 'belly-2-4'
  | 'belly-5';

export interface SizeFilterOption {
  key: SizeFilterKey;
  label: string;
  targetSizes: readonly string[];
}

export const SIZE_FILTER_OPTIONS: readonly SizeFilterOption[] = [
  { key: 'all', label: 'All', targetSizes: [] },
  { key: 'xxs-m', label: 'XXS–M', targetSizes: ['XXS', 'XS', 'S', 'M'] },
  { key: 'l-xl', label: 'L–XL', targetSizes: ['L', 'XL'] },
  { key: 'xxl-sjumbo', label: 'XXL–S. Jumbo', targetSizes: ['XXL', 'Jumbo', 'S. Jumbo'] },
  { key: 'belly-2-4', label: 'Belly 2–4kg', targetSizes: ['Belly 2–4kg'] },
  { key: 'belly-5', label: 'Belly 5kg', targetSizes: ['Belly 5kg'] },
] as const;

export const ORDER_CALENDAR_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const PEAK_MONTH_DAYS = [
  { monthDay: '12-24', label: 'Dec 24' },
  { monthDay: '12-25', label: 'Dec 25' },
  { monthDay: '12-31', label: 'Dec 31' },
] as const;

const headerDateFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const monthYearFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const shortMonthDayFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function parseUtcDate(ymd: string): Date {
  return new Date(`${ymd}T00:00:00Z`);
}

export function addDaysToYmd(ymd: string, deltaDays: number): string {
  const date = parseUtcDate(ymd);
  if (Number.isNaN(date.getTime())) return ymd;
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

export function addMonthsToFirst(monthStartYmd: string, deltaMonths: number): string {
  const date = parseUtcDate(monthStartYmd);
  if (Number.isNaN(date.getTime())) return monthStartYmd;
  date.setUTCMonth(date.getUTCMonth() + deltaMonths, 1);
  return date.toISOString().slice(0, 10);
}

export function formatSlotsHeaderDate(ymd: string): string {
  const date = parseUtcDate(ymd);
  return Number.isNaN(date.getTime()) ? ymd : headerDateFormatter.format(date);
}

export function formatCalendarMonthTitle(year: number, month: number): string {
  const date = new Date(Date.UTC(year, month - 1, 1));
  return Number.isNaN(date.getTime()) ? `${year}-${String(month).padStart(2, '0')}` : monthYearFormatter.format(date);
}

export function formatShortMonthDay(ymd: string): string {
  const date = parseUtcDate(ymd);
  return Number.isNaN(date.getTime()) ? ymd : shortMonthDayFormatter.format(date);
}

export function isPeakHolidayDate(ymd: string): boolean {
  const suffix = ymd.slice(5);
  return suffix === '12-24' || suffix === '12-25' || suffix === '12-31';
}

export interface QuickDateChip {
  label: string;
  date: string;
  isPeak: boolean;
}

export function getQuickDateChips(todayYmd: string): QuickDateChip[] {
  const tomorrowYmd = addDaysToYmd(todayYmd, 1);
  const chips: QuickDateChip[] = [
    { label: 'Today', date: todayYmd, isPeak: isPeakHolidayDate(todayYmd) },
    { label: 'Tomorrow', date: tomorrowYmd, isPeak: isPeakHolidayDate(tomorrowYmd) },
  ];

  const year = todayYmd.slice(0, 4);
  for (const peak of PEAK_MONTH_DAYS) {
    const date = `${year}-${peak.monthDay}`;
    if (date >= todayYmd && date !== todayYmd && date !== tomorrowYmd) {
      chips.push({ label: peak.label, date, isPeak: true });
    }
  }

  return chips;
}

function clockToMinutes(clock: string | undefined | null): number | null {
  if (!clock) return null;
  const hhmm = clock.includes('T') ? clock.slice(11, 16) : clock.slice(0, 5);
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function openingMatchesBatch(
  opening: KitchenDayZeroPitBellyOpening,
  batch: KitchenBatch,
  allBatches: readonly KitchenBatch[],
  isPeakWaveMode: boolean,
): boolean {
  if (opening.waveBatchCode) {
    return opening.waveBatchCode === batch.batchCode;
  }
  if (isPeakWaveMode) return false;

  const depMinutes = clockToMinutes(opening.departureStart2To4Kg) ?? clockToMinutes(opening.hostSalangTime);
  if (depMinutes === null) return false;

  let bestBatchCode: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of allBatches) {
    const anchor = clockToMinutes(candidate.anchorTime);
    if (anchor === null) continue;
    const distance = Math.abs(depMinutes - anchor);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestBatchCode = candidate.batchCode;
    }
  }
  return bestBatchCode === batch.batchCode;
}

export function getBatchZeroPitBellySlots(
  batch: KitchenBatch,
  day: Pick<KitchenCapacityDay, 'batches' | 'isPeakWaveMode' | 'mode' | 'zeroPitBellyOpenings'> | undefined,
  sizeFilter: SizeFilterKey = 'all',
): number {
  const openings = day?.zeroPitBellyOpenings;
  const isPeakWaveMode = Boolean(day?.isPeakWaveMode || day?.mode === 'PeakHoliday');
  if (openings && openings.length > 0 && day) {
    let total = 0;
    for (const opening of openings) {
      if (!openingMatchesBatch(opening, batch, day.batches, isPeakWaveMode)) continue;
      if (sizeFilter === 'belly-5' && !opening.supports5Kg) continue;
      if (sizeFilter === 'belly-2-4' && opening.supports2To4Kg === false) continue;
      total += Math.max(0, opening.availableCount);
    }
    return total;
  }

  if (sizeFilter === 'belly-5') return 0;
  return Math.max(0, batch.zeroPitBellySlots ?? batch.piggybackBellySlotsFree ?? 0);
}

export type SlotDisplayStatus = 'OPEN' | 'LIMITED' | 'FULL';

export function getCalendarSlotAvailability(slot: OrderCalendarSlot) {
  const remaining = slot.remainingPits ?? Math.max(0, slot.totalPits - slot.usedPits);
  const status = remaining === 0 ? 'full' : remaining <= 2 || slot.status !== 'open' ? 'limited' : 'open';
  const ovenRemaining = slot.ovenRemaining ?? Math.max(0, slot.ovenCapacityBellies - slot.ovenUsedBellies);
  return {
    label: `${slot.label} · ${remaining === 0 ? 'FULL (0 left)' : `${remaining} left`}`,
    status,
    ovenLabel: slot.peakOvenEnabled ? `♨️ Oven · ${ovenRemaining} left` : null,
  };
}

export function getDaySlotPitAvailability(batch: KitchenBatch) {
  const used = batch.peakPitsDuringSlot ?? batch.usedPits;
  const remaining = Math.max(0, batch.maxPits - used);
  return {
    remaining,
    label: remaining === 0 ? 'FULL (0 left)' : `${remaining} ${remaining === 1 ? 'pit' : 'pits'} left`,
    bookedLabel: `${used}/${batch.maxPits} pits booked`,
  };
}

export type SlotFitTone = 'emerald' | 'amber' | 'red' | 'teal';

export interface BatchSizeEvaluation {
  overallStatus: SlotDisplayStatus;
  pitsFree: number;
  usedPits: number;
  maxPits: number;
  ovenEnabled: boolean;
  ovenLeft: number;
  ovenCap: number;
  zeroPitCount: number;
  fitHeadline: string | null;
  fitTone: SlotFitTone;
  isBookable: boolean;
}

export function getOverallSlotStatus(batch: KitchenBatch): SlotDisplayStatus {
  const raw = (batch.bookingStatus ?? batch.status ?? 'Open').toLowerCase();
  if (raw === 'full' || raw === 'overbooked') return 'FULL';
  if (raw === 'limited' || raw === 'lastslot') return 'LIMITED';
  return 'OPEN';
}

export function evaluateBatchForSizeFilter(
  batch: KitchenBatch,
  day: Pick<KitchenCapacityDay, 'date' | 'batches' | 'isPeakWaveMode' | 'mode' | 'zeroPitBellyOpenings'> | undefined,
  sizeFilter: SizeFilterKey,
  dateYmd?: string,
): BatchSizeEvaluation {
  const overallStatus = getOverallSlotStatus(batch);
  const pitsFree = Math.max(0, batch.pitsFreeForSlot ?? batch.remainingPits ?? 0);
  const usedPits = Math.max(0, batch.peakPitsDuringSlot ?? batch.usedPits ?? 0);
  const maxPits = Math.max(0, batch.maxPits ?? 0);
  const ovenEnabled = Boolean(batch.peakOvenEnabled);
  const ovenLeft = Math.max(0, batch.ovenRemainingBellies ?? 0);
  const ovenCap = Math.max(0, batch.ovenCapacityBellies ?? 0);
  const zeroPitCount = getBatchZeroPitBellySlots(batch, day, sizeFilter);
  const fittingSizes = batch.fittingSizes ?? [];
  const effectiveDate = dateYmd ?? day?.date ?? '';
  const peakDay = Boolean(day?.isPeakWaveMode || day?.mode === 'PeakHoliday' || isPeakHolidayDate(effectiveDate));

  if (sizeFilter === 'all') {
    return {
      overallStatus,
      pitsFree,
      usedPits,
      maxPits,
      ovenEnabled,
      ovenLeft,
      ovenCap,
      zeroPitCount,
      fitHeadline: null,
      fitTone: overallStatus === 'FULL' ? 'red' : overallStatus === 'LIMITED' ? 'amber' : 'emerald',
      isBookable: overallStatus !== 'FULL',
    };
  }

  if (sizeFilter === 'belly-2-4' || sizeFilter === 'belly-5') {
    const is5Kg = sizeFilter === 'belly-5';
    const targetLabel = is5Kg ? 'Belly 5kg' : 'Belly 2–4kg';
    const fitsPit = fittingSizes.some((size) =>
      is5Kg ? size === 'Belly 5kg' : size === 'Belly 2–4kg' || size === 'Belly 2-4kg',
    );
    const fitsOven = ovenEnabled && ovenLeft > 0;
    const fitsZeroPit = zeroPitCount > 0;

    if (overallStatus === 'FULL') {
      if (fitsOven) {
        return {
          overallStatus,
          pitsFree,
          usedPits,
          maxPits,
          ovenEnabled,
          ovenLeft,
          ovenCap,
          zeroPitCount,
          fitHeadline: `✅ Fits in Peak Oven (${ovenLeft}/${ovenCap} left)`,
          fitTone: 'emerald',
          isBookable: true,
        };
      }
      if (fitsZeroPit) {
        return {
          overallStatus,
          pitsFree,
          usedPits,
          maxPits,
          ovenEnabled,
          ovenLeft,
          ovenCap,
          zeroPitCount,
          fitHeadline: `✅ Fits at 0 Extra Pits (+${zeroPitCount} slot${zeroPitCount === 1 ? '' : 's'})`,
          fitTone: 'teal',
          isBookable: true,
        };
      }
      if (fitsPit) {
        return {
          overallStatus,
          pitsFree,
          usedPits,
          maxPits,
          ovenEnabled,
          ovenLeft,
          ovenCap,
          zeroPitCount,
          fitHeadline: `✅ ${targetLabel} fits in slot`,
          fitTone: 'emerald',
          isBookable: true,
        };
      }
      return {
        overallStatus,
        pitsFree,
        usedPits,
        maxPits,
        ovenEnabled,
        ovenLeft,
        ovenCap,
        zeroPitCount,
        fitHeadline: `🚫 Full for ${targetLabel}`,
        fitTone: 'red',
        isBookable: false,
      };
    }

    if (fitsPit || fitsOven || fitsZeroPit) {
      const extras: string[] = [];
      if (fitsOven) extras.push(`Peak Oven ${ovenLeft}/${ovenCap}`);
      if (fitsZeroPit) extras.push(`+${zeroPitCount} Zero-Pit`);
      const suffix = extras.length > 0 ? ` · ${extras.join(' · ')}` : '';
      return {
        overallStatus,
        pitsFree,
        usedPits,
        maxPits,
        ovenEnabled,
        ovenLeft,
        ovenCap,
        zeroPitCount,
        fitHeadline: fitsPit ? `✅ ${targetLabel} fits${suffix}` : `✅ ${extras.join(' · ')}`,
        fitTone: fitsPit || fitsOven ? 'emerald' : 'teal',
        isBookable: true,
      };
    }

    return {
      overallStatus,
      pitsFree,
      usedPits,
      maxPits,
      ovenEnabled,
      ovenLeft,
      ovenCap,
      zeroPitCount,
      fitHeadline: `🚫 ${targetLabel} unavailable in this window`,
      fitTone: 'red',
      isBookable: false,
    };
  }

  const filterOption = SIZE_FILTER_OPTIONS.find((option) => option.key === sizeFilter);
  const targetSizes = filterOption?.targetSizes ?? [];
  const matchingSizes = targetSizes.filter((size) => fittingSizes.includes(size));

  if (matchingSizes.length === 0) {
    return {
      overallStatus,
      pitsFree,
      usedPits,
      maxPits,
      ovenEnabled,
      ovenLeft,
      ovenCap,
      zeroPitCount,
      fitHeadline: `🚫 Full for ${filterOption?.label ?? 'size'}`,
      fitTone: 'red',
      isBookable: false,
    };
  }

  if (
    sizeFilter === 'xxl-sjumbo' &&
    peakDay &&
    !matchingSizes.includes('Jumbo') &&
    !matchingSizes.includes('S. Jumbo')
  ) {
    return {
      overallStatus,
      pitsFree,
      usedPits,
      maxPits,
      ovenEnabled,
      ovenLeft,
      ovenCap,
      zeroPitCount,
      fitHeadline: '✅ XXL fits (Jumbo/S. Jumbo need Owner)',
      fitTone: 'amber',
      isBookable: true,
    };
  }

  const allFit = matchingSizes.length === targetSizes.length;
  return {
    overallStatus,
    pitsFree,
    usedPits,
    maxPits,
    ovenEnabled,
    ovenLeft,
    ovenCap,
    zeroPitCount,
    fitHeadline: allFit
      ? `✅ All ${filterOption?.label ?? ''} fit`
      : `✅ Fits: ${matchingSizes.join(', ')}`,
    fitTone: allFit ? 'emerald' : 'amber',
    isBookable: true,
  };
}

export function getNextOpenHint(
  batch: KitchenBatch,
  day: Pick<KitchenCapacityDay, 'batches'> | undefined,
): string | null {
  if (batch.nextOpenWave) {
    return `Next open: Salang ${formatKitchenClock(batch.nextOpenWave.salangTime)} (${batch.nextOpenWave.freePits} pits free)`;
  }
  const batches = day?.batches ?? [];
  const index = batches.findIndex((candidate) => candidate.batchCode === batch.batchCode);
  if (index < 0) return null;
  for (let i = index + 1; i < batches.length; i += 1) {
    const candidate = batches[i];
    if (getOverallSlotStatus(candidate) !== 'FULL') {
      const free = Math.max(0, candidate.pitsFreeForSlot ?? candidate.remainingPits ?? 0);
      return `Next open wave: ${candidate.label} (${free} pit${free === 1 ? '' : 's'} left)`;
    }
  }
  return null;
}

export function getVisibleHourlyLoads(
  hourlyLoads: readonly KitchenHourlyLoad[] | undefined,
): KitchenHourlyLoad[] {
  return (hourlyLoads ?? []).filter((load) => load.hour >= 3 && load.hour <= 20);
}

export type MonthGridCell =
  | { kind: 'empty'; key: string }
  | { kind: 'day'; key: string; day: OrderCalendarDay; dayNumber: number };

export function buildMonthGridCells(
  year: number,
  month: number,
  days: readonly OrderCalendarDay[],
): MonthGridCell[] {
  const firstDayOfWeek = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const cells: MonthGridCell[] = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    cells.push({ kind: 'empty', key: `before-${i}` });
  }
  for (const day of days) {
    const dayNumber = Number(day.date.slice(8, 10)) || 0;
    cells.push({ kind: 'day', key: day.date, day, dayNumber });
  }
  const trailingCount = (7 - (cells.length % 7)) % 7;
  for (let i = 0; i < trailingCount; i += 1) {
    cells.push({ kind: 'empty', key: `after-${i}` });
  }
  return cells;
}

export function formatHourPillLabel(hour: number): string {
  return `${hour % 12 || 12} ${hour >= 12 ? 'PM' : 'AM'}`;
}
