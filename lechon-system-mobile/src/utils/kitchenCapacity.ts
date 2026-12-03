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
  Boolean(evaluation?.requiresOwnerOverride || evaluation?.violatesEarliestSalang);

export const isCapacityBlocked = (
  evaluation: CapacityEvaluation | undefined,
  isOwner: boolean,
  approved: boolean,
): boolean => needsCapacityApproval(evaluation) && !(isOwner && approved);

export function getCapacityMessage(evaluation: CapacityEvaluation, isOwner: boolean): string {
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
