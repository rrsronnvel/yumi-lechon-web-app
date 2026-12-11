export type CapacityStatus = 'Open' | 'LastSlot' | 'Full' | 'Overbooked';

export function getHeavyweightSize(categoryName: string): 'Jumbo' | 'S. Jumbo' | null {
  const size = categoryName.trim();
  if (/^(?:super|s\.?)\s*jumbo$/i.test(size)) return 'S. Jumbo';
  return /^jumbo$/i.test(size) ? 'Jumbo' : null;
}

export interface CapacityTiming {
  targetTime: string;
  riderDepartureTime: string;
}

export interface CapacitySlot extends CapacityTiming {
  date: string;
  batchCode: string | null;
  label: string;
}

export type RecommendationStatus = 'Open' | 'Limited' | 'Full' | 'EarlySalang';

interface SlotRecommendation {
  departureRangeLabel?: string | null;
  slotCode: string;
  label: string;
  departureTime: string;
  suggestedDeliveryTime: string;
  status: RecommendationStatus;
  projectedPeakPits: number;
  maxPits: number;
  reason: string;
}

interface ConflictFreeDeparture {
  departureTime: string;
  suggestedDeliveryTime: string;
  salangTime: string;
  projectedPeakPits: number;
  maxPits: number;
  note: string;
}

export interface ZeroPitBellySuggestion {
  sourceType: 'WholeHostTip' | 'BellyPoleRoom' | 'Combined' | string;
  label: string;
  hostSalangTime: string;
  recommendedDepartureTime: string;
  recommendedDeliveryTime: string;
  availableCount: number;
  supports5Kg: boolean;
  poleLabel?: string | null;
  sizeLabel?: string | null;
  memberCount?: number | null;
  safeCapacity?: number | null;
  note?: string | null;
  safeDepartureWindowEnd?: string | null;
  availableSlotCount?: number | null;
  sourceSummary?: string | null;
}

export interface GroupedZeroPitBellyChip {
  key: string;
  recommendedDepartureTime: string;
  recommendedDeliveryTime: string;
  hostSalangTime: string;
  safeDepartureWindowEnd?: string | null;
  slotCount: number;
  sourceSummary: string;
  chipText: string;
  note?: string | null;
}

function parseClockMs(value: string): number {
  return Date.parse(`${value.replace(/Z$/, '')}Z`);
}

function normalizeZeroPitSource(suggestion: ZeroPitBellySuggestion): string {
  if (suggestion.sourceSummary?.trim()) return suggestion.sourceSummary.trim();
  const cleaned = suggestion.label
    .replace(/^w\/\s*/i, '')
    .replace(/\s*\(\+0 pits\)\s*$/i, '')
    .trim();
  if (cleaned) return cleaned;
  if (suggestion.sourceType === 'WholeHostTip' && suggestion.sizeLabel) {
    return `${suggestion.sizeLabel} Tip`;
  }
  if (suggestion.poleLabel && suggestion.memberCount && suggestion.safeCapacity) {
    return `${suggestion.poleLabel} ${suggestion.memberCount}/${suggestion.safeCapacity}`;
  }
  return 'Shared Pole';
}

function mergeZeroPitSourceSummaries(sources: readonly string[]): string {
  const unique = [...new Set(sources.filter(Boolean))];
  if (unique.length <= 1) return unique[0] ?? 'Shared Pole';
  const allTips = unique.every((item) => /\bTip$/i.test(item));
  if (allTips) {
    const sizes = [...new Set(unique.flatMap((item) => item.replace(/\s+Tip$/i, '').split('/')))];
    return `${sizes.join('/')} Tip`;
  }
  return unique.join(' + ');
}

export function getZeroPitBellySlot(
  suggestion: Pick<ZeroPitBellySuggestion, 'recommendedDeliveryTime' | 'recommendedDepartureTime'> & {
    label?: string;
    sourceSummary?: string;
  },
): CapacitySlot {
  const targetTime = suggestion.recommendedDeliveryTime;
  return {
    date: targetTime.slice(0, 10),
    targetTime,
    riderDepartureTime: suggestion.recommendedDepartureTime,
    label: suggestion.label ?? suggestion.sourceSummary ?? 'Zero-Pit Belly',
    batchCode: null,
  };
}

export function shouldShowZeroPitBellyChips(
  evaluation: CapacityEvaluation | undefined,
  dayMode?: 'PeakHoliday' | 'Weekend' | 'Standard',
): boolean {
  const suggestions = evaluation?.zeroPitBellySuggestions ?? [];
  if (!evaluation || suggestions.length === 0) return false;
  return Boolean(
    evaluation.isZeroPitBellyFit ||
    evaluation.projectedPits > evaluation.maxPits ||
    evaluation.requiresOwnerOverride ||
    evaluation.violatesEarliestSalang ||
    evaluation.status !== 'Open' ||
    evaluation.remainingAfter <= 2 ||
    evaluation.isPeakRecommenderDay ||
    dayMode === 'Weekend' ||
    dayMode === 'PeakHoliday',
  );
}

export function groupZeroPitBellySuggestions(
  suggestions: readonly ZeroPitBellySuggestion[],
): GroupedZeroPitBellyChip[] {
  const groups = new Map<string, {
    first: ZeroPitBellySuggestion;
    slotCount: number;
    sources: string[];
    notes: string[];
    safeEnd?: string | null;
  }>();

  for (const item of suggestions) {
    const key = item.recommendedDepartureTime.slice(0, 16);
    const count = Math.max(1, item.availableSlotCount ?? item.availableCount ?? 1);
    const source = normalizeZeroPitSource(item);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        first: item,
        slotCount: count,
        sources: [source],
        notes: item.note ? [item.note] : [],
        safeEnd: item.safeDepartureWindowEnd,
      });
    } else {
      existing.slotCount += count;
      existing.sources.push(source);
      if (item.note && !existing.notes.includes(item.note)) existing.notes.push(item.note);
      if (!existing.safeEnd && item.safeDepartureWindowEnd) existing.safeEnd = item.safeDepartureWindowEnd;
    }
  }

  return [...groups.entries()]
    .sort(([left], [right]) => parseClockMs(left) - parseClockMs(right))
    .map(([key, group]) => {
      const timeLabel = formatKitchenClock(group.first.recommendedDepartureTime);
      const sourceSummary = mergeZeroPitSourceSummaries(group.sources);
      const chipText = group.slotCount > 1
        ? `${timeLabel} · ${group.slotCount} slots (${sourceSummary})`
        : `${timeLabel} · ${sourceSummary} (+0 pits)`;
      return {
        key,
        recommendedDepartureTime: group.first.recommendedDepartureTime,
        recommendedDeliveryTime: group.first.recommendedDeliveryTime,
        hostSalangTime: group.first.hostSalangTime,
        safeDepartureWindowEnd: group.safeEnd,
        slotCount: group.slotCount,
        sourceSummary,
        chipText,
        note: group.notes[0] ?? null,
      };
    });
}

export function selectZeroPitBellyChips(
  grouped: readonly GroupedZeroPitBellyChip[],
  currentDepartureTime: string | undefined | null,
  expanded: boolean,
  maxDefault = 6,
): GroupedZeroPitBellyChip[] {
  if (expanded || grouped.length <= maxDefault) return [...grouped];
  const anchorMs = currentDepartureTime ? parseClockMs(currentDepartureTime) : Number.NaN;
  if (!Number.isFinite(anchorMs)) return grouped.slice(0, maxDefault);

  return [...grouped]
    .sort((left, right) => {
      const diff = Math.abs(parseClockMs(left.recommendedDepartureTime) - anchorMs)
        - Math.abs(parseClockMs(right.recommendedDepartureTime) - anchorMs);
      return diff !== 0 ? diff : parseClockMs(left.recommendedDepartureTime) - parseClockMs(right.recommendedDepartureTime);
    })
    .slice(0, maxDefault)
    .sort((left, right) => parseClockMs(left.recommendedDepartureTime) - parseClockMs(right.recommendedDepartureTime));
}

export function getVisibleZeroPitBellySuggestions(
  evaluation: CapacityEvaluation | undefined,
  dayMode?: 'PeakHoliday' | 'Weekend' | 'Standard',
): ZeroPitBellySuggestion[] {
  if (!shouldShowZeroPitBellyChips(evaluation, dayMode)) return [];
  return evaluation?.zeroPitBellySuggestions ?? [];
}

export function getZeroPitFitMessage(evaluation: CapacityEvaluation): string {
  const source = evaluation.zeroPitFitSourceLabel ?? 'Shared Pole';
  const salang = evaluation.zeroPitFitSalangTime
    ? ` (Salang ${formatKitchenClock(evaluation.zeroPitFitSalangTime)})`
    : '';
  return `✅ Fits at 0 Extra Pits (${evaluation.currentPits}/${evaluation.maxPits} → ${evaluation.projectedPits}/${evaluation.maxPits}) · Rides ${source}${salang}`;
}

export function getZeroPitSafeWindowMessage(evaluation: CapacityEvaluation): string | null {
  if (!evaluation.zeroPitFitDepartureWindowStart || !evaluation.zeroPitFitDepartureWindowEnd) return null;
  return `Safe departure window: ${formatKitchenClock(evaluation.zeroPitFitDepartureWindowStart)} – ${formatKitchenClock(evaluation.zeroPitFitDepartureWindowEnd)} (0 extra pits)`;
}

export function getRecommendedCapacitySlot(
  recommendation: Pick<SlotRecommendation, 'departureTime' | 'suggestedDeliveryTime'>,
  label: string,
  batchCode: string | null = null,
): CapacitySlot {
  const targetTime = recommendation.suggestedDeliveryTime;
  return { date: targetTime.slice(0, 10), targetTime, riderDepartureTime: recommendation.departureTime, label, batchCode };
}

interface CrossBatchCollision {
  collidingBatchCode: string;
  collidingBatchLabel: string;
  overlapMinutes: number;
  incomingSalangTime: string;
  collidingBatchCurrentPits: number;
  collidingBatchProjectedPits: number;
  collidingBatchMaxPits: number;
  recommendedFitSizes: string[];
  incomingSizes: string[];
}

export interface CapacityEvaluation {
  isPeakOvenFit?: boolean;
  peakOvenWaveLabel?: string | null;
  peakOvenUsedBellies?: number;
  peakOvenCapacityBellies?: number;
  peakOvenRemainingBellies?: number;
  peakWaveLabel?: string | null;
  departureRangeLabel?: string | null;
  isPeakWaveMode?: boolean;
  sizeCapBlocked?: boolean;
  maxAllowedPeakSize?: string | null;
  blockedHeavyweightSizes?: string[] | null;
  branchCode: string;
  batchCode: string | null;
  currentPits: number;
  incomingPits: number;
  projectedPits: number;
  maxPits: number;
  remainingAfter: number;
  status: CapacityStatus;
  canFitWithOwnerSqueeze: boolean;
  squeezedProjectedPits: number;
  suggestedNextSlot: CapacitySlot | null;
  requiresOwnerOverride: boolean;
  piggybackedBellies?: number;
  overflowBellies?: number;
  violatesEarliestSalang?: boolean;
  computedSalangTime?: string | null;
  earliestAllowedSalangTime?: string | null;
  suggestedEarliestDeliveryOrDepartureTime?: string | null;
  crossBatchCollisions?: CrossBatchCollision[];
  isPeakRecommenderDay?: boolean;
  slotRecommendations?: SlotRecommendation[];
  smallerSizesThatFitRequestedTime?: string[];
  earliestConflictFreeDeparture?: ConflictFreeDeparture | null;
  zeroPitBellySuggestions?: ZeroPitBellySuggestion[];
  isZeroPitBellyFit?: boolean;
  zeroPitFitSourceLabel?: string | null;
  zeroPitFitSalangTime?: string | null;
  zeroPitFitDepartureWindowStart?: string | null;
  zeroPitFitDepartureWindowEnd?: string | null;
}

export const isKitchenDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

export const getKitchenTiming = (
  date: string,
  time: string | null,
  departure: string | null,
  fulfillment: number,
): CapacityTiming | null => {
  if (!isKitchenDate(date) || !time) return null;
  const targetTime = `${date}T${time}:00`;
  if (fulfillment === 0 || (!departure && fulfillment === 2)) {
    return { targetTime, riderDepartureTime: targetTime };
  }
  if (!departure) {
    const targetClock = new Date(`${targetTime}Z`);
    targetClock.setUTCHours(targetClock.getUTCHours() - 1);
    return { targetTime, riderDepartureTime: targetClock.toISOString().slice(0, 19) };
  }

  let departureDate = date;
  if (departure > time) {
    const previousDay = new Date(`${date}T00:00:00Z`);
    previousDay.setUTCDate(previousDay.getUTCDate() - 1);
    departureDate = previousDay.toISOString().slice(0, 10);
  }

  return { targetTime, riderDepartureTime: `${departureDate}T${departure}:00` };
};

const travelMilliseconds = ({ targetTime, riderDepartureTime }: CapacityTiming) =>
  Date.parse(`${targetTime}Z`) - Date.parse(`${riderDepartureTime}Z`);

export function getRoastingDate(date: string, timing: CapacityTiming | null, fulfillment: number): string {
  if (timing && (fulfillment === 2 || (fulfillment === 1 && travelMilliseconds(timing) <= 3 * 60 * 60 * 1000))) {
    return timing.riderDepartureTime.slice(0, 10);
  }
  return date;
}

export function getKitchenBatchSlot(
  date: string,
  batch: { batchCode: string; label: string; anchorTime: string },
  timing: CapacityTiming | null,
  fulfillment: number,
): CapacitySlot {
  const clock = batch.anchorTime.slice(0, 5);
  const riderDepartureTime = `${date}T${clock}:00`;
  const currentTiming = timing ?? getKitchenTiming(date, clock, null, fulfillment);
  const travel = currentTiming ? travelMilliseconds(currentTiming) : 0;
  const targetTime = new Date(Date.parse(`${riderDepartureTime}Z`) + travel).toISOString().slice(0, 19);
  return { date: targetTime.slice(0, 10), targetTime, riderDepartureTime, label: batch.label, batchCode: batch.batchCode };
}

export const needsCapacityApproval = (evaluation: CapacityEvaluation | undefined): boolean =>
  Boolean(evaluation?.sizeCapBlocked || evaluation?.requiresOwnerOverride || evaluation?.violatesEarliestSalang);

export const isCapacityBlocked = (
  evaluation: CapacityEvaluation | undefined,
  isOwner: boolean,
  approved: boolean,
): boolean => needsCapacityApproval(evaluation) && !(isOwner && approved);

export function getCapacityMessage(evaluation: CapacityEvaluation, isOwner: boolean): string {
  if (evaluation.isPeakOvenFit) {
    return `♨️ Fits in Peak Oven · ${evaluation.peakOvenUsedBellies}/${evaluation.peakOvenCapacityBellies} Bellies (${evaluation.peakOvenWaveLabel} Wave)`;
  }
  const { projectedPits, maxPits, remainingAfter, status, requiresOwnerOverride } = evaluation;
  const used = `${projectedPits}/${maxPits} pits`;
  if (requiresOwnerOverride && projectedPits > maxPits) {
    return isOwner
      ? `🚫 Batch/Slot Full (${used} projected)`
      : `🚫 Batch/Slot Full (${maxPits}/${maxPits} pits) — Pick another time or ask Owner`;
  }
  if (status === 'Full') return `🚫 FULL (${used})`;
  if (status === 'LastSlot') return `🔥 LAST 1 SLOT LEFT (${used})`;
  return `✅ ${used} used (${remainingAfter} left)`;
}

export function formatKitchenClock(time: string): string {
  const [hours, minutes] = (time.includes('T') ? time.slice(11, 16) : time).split(':').map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours >= 12 ? 'PM' : 'AM'}`;
}

export function getEarlySalangMessage(salangTime: string, earliestAllowed: string): string {
  return `⚠️ Earliest Salang is ${formatKitchenClock(salangTime)} (before ${formatKitchenClock(earliestAllowed)} kitchen open). Adjust delivery/departure time, offer a faster-cooking size, or ask Owner for a VIP override.`;
}

export function getCrossBatchMessage(collision: CrossBatchCollision): string {
  const hours = Math.floor(collision.overlapMinutes / 60);
  const minutes = collision.overlapMinutes % 60;
  const overlap = [hours ? `${hours}h` : '', minutes ? `${minutes}m` : ''].filter(Boolean).join(' ');
  const sizes = collision.incomingSizes.join(', ') || 'Incoming roast';
  const fits = collision.recommendedFitSizes.join(', ') || 'None at this departure time';
  return `⚠️ Cross-Batch Pit Overlap: ${sizes} starts Salang at ${formatKitchenClock(collision.incomingSalangTime)}, overlapping ${collision.collidingBatchLabel} by ${overlap} (${collision.collidingBatchCurrentPits} → ${collision.collidingBatchProjectedPits}/${collision.collidingBatchMaxPits} pits). Sizes that fit without colliding: ${fits}.`;
}

export function formatBatchAnchor(time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  return `${hours % 12 || 12}${minutes ? `:${String(minutes).padStart(2, '0')}` : ''} ${hours >= 12 ? 'PM' : 'AM'}`;
}
