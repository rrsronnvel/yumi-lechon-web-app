import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { isAxiosError } from "axios";
import apiClient from "@/services/apiClient";
import { poleMutationKey } from "./useSchedules";

export type CapacityMode = "PeakHoliday" | "Weekend" | "Standard";
export type CapacityStatus = "Open" | "LastSlot" | "Full" | "Overbooked";
export type BookingStatus = "Open" | "Limited" | "Full";

export interface KitchenBranch {
  id: number;
  code: string;
  name: string;
  totalPits: number;
  safeBelliesPerPit: number;
  maxSqueezeBelliesPerPit: number;
  postDepartureBufferMinutes: number;
  allowBellyPiggybackOnSmallMedium: boolean;
  earliestSalangTime: string;
  isActive: boolean;
  isDefault: boolean;
  peakOvenEnabled?: boolean;
  peakOvenBellyCapacity?: number;
}

export interface KitchenBatchPreset {
  id: number;
  branchCode: string;
  scheduleType: Exclude<CapacityMode, "Standard">;
  batchCode: string;
  label: string;
  startTime: string;
  endTime: string;
  anchorTime: string;
  maxPits: number;
  isActive: boolean;
  sortOrder: number;
}

export interface CapacityRosterItem {
  scheduleId?: number | null;
  groupKey?: string | null;
  orderId: number;
  orderReference: string;
  customerName: string;
  size: string;
  quantity: number;
  salangTime: string;
  riderDepartureTime: string;
  cookFinishTime?: string | null;
  batchCode: string;
  batchLabel: string;
  suggestedPiggybackHost?: SuggestedPiggybackHost | null;
  isLocked?: boolean;
  poleLabel?: string | null;
  bellyPullOffTime?: string | null;
  matchType?: string | null;
  hostShiftMinutes?: number | null;
  bellyShiftMinutes?: number | null;
  bellyPriorityLabel?: string | null;
  isExplicitStandalone?: boolean;
  isAutoGrouped?: boolean;
  isSqueeze?: boolean;
  memberCount?: number | null;
  safeCapacity?: number | null;
  groupSummary?: string | null;
}

export interface SuggestedPiggybackHost {
  priorityLabel: string;
  hostSize: string;
  hostSalangTime: string;
  hostOrderReference: string;
  hostCustomerName: string;
  matchType?: "HostExact" | "HostEarly" | string | null;
  shiftMinutes?: number | null;
  syncedSalangTime?: string | null;
  bellyPullOffTime?: string | null;
}

export interface CapacityBlock {
  peakOvenEnabled?: boolean;
  ovenUsedBellies?: number;
  ovenCapacityBellies?: number;
  ovenRemainingBellies?: number;
  ovenItems?: CapacityRosterItem[] | null;
  departureRangeLabel?: string | null;
  zeroPitBellySlots?: number;
  batchCode: string;
  label: string;
  startTime: string;
  endTime: string;
  anchorTime: string;
  usedPits: number;
  maxPits: number;
  wholeCount: number;
  bellyCount: number;
  piggybackedBellies: number;
  overflowBellies: number;
  spilloverPits: number;
  directOrders: CapacityRosterItem[];
  piggybackedItems: CapacityRosterItem[];
  spilloverItems: CapacityRosterItem[];
  lockedPoleItems?: CapacityRosterItem[];
  standaloneBellies?: CapacityRosterItem[];
  bellyPoleItems?: CapacityRosterItem[];
  remainingPits: number;
  status: CapacityStatus;
  bookingStatus?: BookingStatus;
  pitsFreeForSlot?: number;
  peakPitsDuringSlot?: number;
  peakHourLabel?: string | null;
  fitsSummary?: string;
  fittingSizes?: string[];
  piggybackBellySlotsFree?: number;
  nextOpenWave?: { salangTime: string; freePits: number } | null;
}

export interface HourlyRoast {
  orderReference: string;
  customerName: string;
  size: string;
  quantity: number;
  salangTime: string;
  departureTime: string;
  cookFinishTime?: string;
  isBellyPoleGroup?: boolean;
  poleLabel?: string | null;
  isLockedPole?: boolean;
  isSqueeze?: boolean;
  memberSummary?: string | null;
}

export interface HourlyLoad {
  hour: number;
  label: string;
  peakPitsUsed: number;
  maxPits: number;
  status: "open" | "busy" | "atCap" | "over";
  activeRoasts: HourlyRoast[];
  clearingPits: KitchenPitClearing[];
  endOfHourPits?: number;
  clearsMidHour?: boolean;
  midHourLowPits?: number | null;
  checkpoints?: KitchenFireCheckpoint[];
  openWindow?: KitchenOpenWindow | null;
}

type KitchenPitClearing = {
  pitsCleared: number;
  orders: HourlyRoast[];
} & (
  | { cookFinishTime: string; departureTime?: never }
  | { cookFinishTime?: never; departureTime: string }
);

interface KitchenFireCheckpoint {
  time: string;
  activePits: number;
  freePits: number;
}

interface KitchenOpenWindow {
  salangTime: string;
  freePits: number;
  departures: { sizeLabel: string; earliestDeparture: string; latestDeparture: string }[];
}

export interface HalfHourLoad {
  startTime: string;
  activePits: number;
  freePits: number;
  status: HourlyLoad["status"];
  clearingCount: number;
  roasts: HourlyRoast[];
  openWindow: KitchenOpenWindow | null;
}

export interface ZeroPitBellyOpening {
  groupKey?: string | null;
  waveBatchCode?: string | null;
  supports2To4Kg?: boolean;
  sourceType: "WholeHostTip" | "BellyPoleRoom" | string;
  availableCount: number;
  hostSalangTime: string;
  departureStart2To4Kg: string;
  departureEnd2To4Kg: string;
  departureStart5Kg: string;
  departureEnd5Kg: string;
  supports5Kg: boolean;
  poleLabel?: string | null;
  orderId: number;
  orderReference: string;
  customerName: string;
  sizeLabel: string;
  unitIndex: number;
  memberCount: number;
  safeCapacity: number;
  activeHourStart: number;
  overlappingHours: number[];
  priority?: number | null;
  memberPriorities?: number[];
  isLockedPole?: boolean;
}

export interface ZeroPitBellySuggestion {
  sourceType: "WholeHostTip" | "BellyPoleRoom" | "Combined" | string;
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

export interface KitchenCapacityDay {
  isPeakWaveMode?: boolean;
  date: string;
  mode: CapacityMode;
  isHalfDayHoliday: boolean;
  branch: KitchenBranch;
  activeBranches: KitchenBranch[];
  batches: CapacityBlock[];
  timeBlocks: CapacityBlock[];
  peakConcurrentPits: number;
  jumboCount: number;
  superJumboCount: number;
  hourlyLoads?: HourlyLoad[];
  halfHourLoads?: HalfHourLoad[];
  zeroPitBellyOpenings?: ZeroPitBellyOpening[];
  totalZeroPitBellySlots?: number;
}

export interface CapacityItem {
  itemCategoryId: number;
  orderItemId?: number;
  fulfilledItemCategoryId?: number | null;
  quantity: number;
}

export interface CapacityRequest {
  date: string;
  targetTime: string;
  riderDepartureTime?: string;
  branchCode?: string;
  batchCode?: string;
  fulfillment: number;
  items: CapacityItem[];
  excludeOrderId?: number;
}

export interface CapacitySuggestion {
  date: string;
  targetTime: string;
  riderDepartureTime: string;
  batchCode?: string | null;
  label: string;
}

export interface CrossBatchCollision {
  collidingBatchCode: string;
  collidingBatchLabel: string;
  overlapMinutes: number;
  incomingSalangTime: string;
  collidingBatchCurrentPits: number;
  collidingBatchProjectedPits: number;
  collidingBatchMaxPits: number;
  incomingSizes: string[];
  recommendedFitSizes: string[];
}

export interface SlotRecommendation {
  departureRangeLabel?: string | null;
  slotCode: string;
  label: string;
  departureTime: string;
  suggestedDeliveryTime: string;
  status: BookingStatus | "EarlySalang";
  projectedPeakPits: number;
  maxPits: number;
  reason: string;
}

export interface ConflictFreeDeparture {
  departureTime: string;
  suggestedDeliveryTime: string;
  salangTime: string;
  projectedPeakPits: number;
  maxPits: number;
  note: string;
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
  requiresOwnerOverride: boolean;
  suggestedNextSlot: CapacitySuggestion | null;
  piggybackedBellies: number;
  overflowBellies: number;
  violatesEarliestSalang: boolean;
  computedSalangTime: string | null;
  earliestAllowedSalangTime: string | null;
  suggestedEarliestDeliveryOrDepartureTime: string | null;
  crossBatchCollisions: CrossBatchCollision[];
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

const capacityKey = ["kitchen-capacity"] as const;

export interface KitchenAvailabilityDay {
  date: string;
  isPeakWaveMode: boolean;
  batches: {
    batchCode: string;
    label: string;
    anchorTime: string;
    departureRangeLabel?: string | null;
    usedPits: number;
    totalPits: number;
    remainingPits: number;
    status: string;
    fittingSizes: string[];
    ovenRemaining: number | null;
    zeroPitBellySlots: number;
  }[];
  hourlyLoads: { hour: number; label: string; usedPits: number; totalPits: number }[];
}

export function useKitchenAvailability(date: string) {
  return useQuery({
    queryKey: [...capacityKey, "day", date, "availability"],
    queryFn: async ({ signal }) => (await apiClient.get<KitchenAvailabilityDay>("/kitchen-capacity/day", {
      params: { date, availabilityOnly: true }, signal,
    })).data,
  });
}

export function useKitchenCapacityDay(date?: string, branch?: string, enabled = true) {
  const { isAuthenticated } = useAuth();
  const client = useQueryClient();
  const isPoleMutating = useIsMutating({ mutationKey: poleMutationKey }) > 0;
  const canRefresh = () => client.isMutating({ mutationKey: poleMutationKey }) === 0;
  return useQuery({
    refetchOnMount: canRefresh,
    refetchOnWindowFocus: canRefresh,
    refetchOnReconnect: canRefresh,
    queryKey: [...capacityKey, "day", date, branch],
    queryFn: async ({ signal }) => (await apiClient.get<KitchenCapacityDay>("/kitchen-capacity/day", {
      params: { date, branch }, signal,
    })).data,
    enabled: isAuthenticated && enabled && Boolean(date),
    refetchInterval: isPoleMutating ? false : 30_000,
    retry: false,
  });
}

export function useKitchenCapacityEvaluation(request: CapacityRequest | null) {
  const { isAuthenticated } = useAuth();
  const client = useQueryClient();
  const isPoleMutating = useIsMutating({ mutationKey: poleMutationKey }) > 0;
  const canRefresh = () => client.isMutating({ mutationKey: poleMutationKey }) === 0;
  return useQuery({
    refetchOnMount: canRefresh,
    refetchOnWindowFocus: canRefresh,
    refetchOnReconnect: canRefresh,
    queryKey: [...capacityKey, "evaluate", request],
    queryFn: async ({ signal }) => (await apiClient.post<CapacityEvaluation>(
      "/kitchen-capacity/evaluate", request, { signal },
    )).data,
    enabled: isAuthenticated && Boolean(request),
    refetchInterval: isPoleMutating ? false : 30_000,
    retry: false,
    gcTime: 30_000,
  });
}

export function getCapacityConflict(error: unknown): CapacityEvaluation | undefined {
  if (isAxiosError<{ code?: string; capacity?: CapacityEvaluation }>(error) &&
      error.response?.status === 409 && error.response.data?.code === "KitchenCapacityExceeded") {
    return error.response.data.capacity;
  }
}

type KitchenCapacityConfig = { branches: KitchenBranch[]; batches: KitchenBatchPreset[] };
type ConfigChange =
  | { kind: "branch"; value: KitchenBranch }
  | { kind: "batch"; value: KitchenBatchPreset }
  | { kind: "delete"; id: number };

export function useKitchenCapacityConfig() {
  const { isAuthenticated } = useAuth();
  return useQuery({
    enabled: isAuthenticated,
    queryKey: [...capacityKey, "config"],
    queryFn: async () => (await apiClient.get<KitchenCapacityConfig>("/kitchen-capacity/config")).data,
  });
}

export function useChangeKitchenCapacityConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: ConfigChange) => {
      if (change.kind === "branch") {
        await apiClient.put(`/kitchen-capacity/branches/${change.value.id}`, change.value);
      } else if (change.kind === "delete") {
        await apiClient.delete(`/kitchen-capacity/batches/${change.id}`);
      } else if (change.value.id) {
        await apiClient.put(`/kitchen-capacity/batches/${change.value.id}`, change.value);
      } else {
        await apiClient.post("/kitchen-capacity/batches", change.value);
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: capacityKey }),
        queryClient.invalidateQueries({ queryKey: ["schedules"] }),
      ]);
    },
  });
}
