/* eslint-disable @typescript-eslint/no-explicit-any */
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import type { SplitMotoAssignment } from '@/utils/splitMoto';
import type { SuggestedPiggybackHost } from './useKitchenCapacity';

export interface PiggybackPoleLink {
  groupKey?: string | null;
  id: number;
  scheduleDate: string;
  branchId: number;
  poleLabel: string;
  matchType: 'HostExact' | 'HostEarly' | string;
  hostOrderId: number;
  hostHeadIndex: number;
  hostScheduleId?: number | null;
  hostOrderReference: string;
  hostCustomerName: string;
  hostSize: string;
  hostPriority?: number | null;
  bellyOrderId: number;
  bellyUnitIndex: number;
  bellyScheduleId?: number | null;
  bellyOrderReference: string;
  bellyCustomerName: string;
  bellySize: string;
  bellyPriority?: number | null;
  syncedTahiTime: string;
  syncedSalangTime: string;
  hostShiftMinutes: number;
  bellyShiftMinutes: number;
  bellyPullOffTime: string;
  originalHostTahiTime?: string | null;
  originalHostSalangTime?: string | null;
  originalBellyTahiTime?: string | null;
  originalBellySalangTime?: string | null;
  originalHostIsManualOverride?: boolean;
  originalBellyIsManualOverride?: boolean;
}

export interface BellyPoleMemberDto {
  orderId: number;
  unitIndex: number;
  scheduleId?: number | null;
  orderReference: string;
  customerName: string;
  size: string;
  priority?: number | null;
  baseTahiTime: string;
  baseSalangTime: string;
  riderDepartureTime: string;
  shiftMinutes: number;
  originalIsManualOverride?: boolean;
}

export interface BellyPoleGroupDto {
  groupKey: string;
  groupId?: number | null;
  scheduleDate: string;
  branchId: number;
  poleLabel: string;
  isLocked: boolean;
  isSqueeze: boolean;
  memberCount: number;
  safeCapacity: number;
  maxSqueezeCapacity: number;
  syncedTahiTime: string;
  syncedSalangTime: string;
  members: BellyPoleMemberDto[];
}

export interface BellyPoleCandidateDto {
  kind: 'JoinGroup' | 'CombineWithBelly' | 'join-locked' | 'join-auto' | 'new-pair' | string;
  targetGroupId?: number | null;
  targetPoleLabel?: string | null;
  targetIsAuto: boolean;
  currentMemberCount: number;
  resultingMemberCount: number;
  requiresOwnerSqueeze: boolean;
  syncedTahiTime: string;
  syncedSalangTime: string;
  spreadMinutes: number;
  previewMembers: BellyPoleMemberDto[];
}

export interface PiggybackCandidate {
  hostOrderId: number;
  hostHeadIndex: number;
  hostScheduleId: number;
  hostOrderReference: string;
  hostCustomerName: string;
  hostSize: string;
  hostPriority: number;
  hostBaseTahiTime: string;
  hostBaseSalangTime: string;
  matchType: 'HostExact' | 'HostEarly' | string;
  diffMinutes: number;
  hostShiftMinutes: number;
  bellyShiftMinutes: number;
  syncedTahiTime: string;
  syncedSalangTime: string;
  bellyPullOffTime: string;
}

export interface RoastingScheduleItem extends SplitMotoAssignment {
  isDraft?: boolean;
  id: number;
  orderItemId?: number;
  orderId?: number;
  bookedItemCategoryId?: number;
  fulfilledItemCategoryId?: number | null;
  orderReference?: string;
  customerName?: string;
  facebookName?: string | null;
  source?: string;
  eventType?: string | null;
  size?: string;
  categoryName?: string;
  weight?: string;
  weightRange?: string;
  standardWeightRange?: string;
  customWeightDisplay?: string | null;
  bookedSizeName?: string | null;
  minimumWeightKg?: number;
  maximumWeightKg?: number;
  targetDeliveryTime: string;
  riderDepartureTime?: string | null;
  tahiStartTime: string;
  salangStartTime: string;
  packagingStartTime: string;
  priority?: number | null;
  location?: string;
  landmark?: string | null;
  remarks?: string;
  freebiesSummary?: string | null;
  freebiesConfigJson?: string | null;
  addOns?: string;
  price?: number;
  lechonPrice?: number;
  addOnsTotal?: number;
  deliveryFee?: number;
  lechonFee?: number;
  downpayment?: number;
  downpaymentMethod?: string;
  grandTotal?: number;
  totalToCollect?: number;
  isTrustedCustomer?: boolean;
  needsDownpayment?: boolean;
  fulfillment?: number;
  quantity?: number;
  unitIndex?: number;
  unitTotal?: number;
  orderUnitIndex?: number;
  isBelly?: boolean;
  effectiveCookingStation?: CookingStation;
  cookingStationOverride?: CookingStation | null;
  peakOvenWaveCode?: string | null;
  cookFinishTime?: string | null;
  cookingDepartureTime?: string | null;
  isNonLechon?: boolean;
  suggestedPiggybackHost?: SuggestedPiggybackHost | null;
  suggestedPiggybackHosts?: SuggestedPiggybackHost[] | null;
  piggybackLink?: PiggybackPoleLink | null;
  isStandaloneBelly?: boolean;
  piggybackCandidates?: PiggybackCandidate[] | null;
  bellyPoleGroup?: BellyPoleGroupDto | null;
  isBellyAutoGroupOptedOut?: boolean;
  bellyPoleCandidates?: BellyPoleCandidateDto[] | null;
  kitchenBranch?: string;
  riderName?: string;
  assignedRiderName?: string | null;
  status?: string;
  isManualOverride?: boolean;
  isTimeTbd?: boolean;
  promoPackageCode?: string | null;
  promoPackageLabel?: string | null;
  [key: string]: any;
}

export interface ScheduleSnapshotRestorePayload {
  orderItemId: number;
  unitIndex?: number;
  scheduleId?: number;
  tahiStartTime: string;
  salangStartTime: string;
  packagingStartTime?: string;
  riderDepartureTime?: string | null;
  clearRiderDepartureTime?: boolean;
  isManualOverride: boolean;
}

export interface ScheduleUndoEntry {
  id: string;
  label: string;
  primaryOrderItemId: number;
  primaryUnitIndex?: number;
  snapshots: ScheduleSnapshotRestorePayload[];
}

export type CookingStation = 'Oven' | 'Charcoal';

export interface OverrideSchedulePayload {
  orderItemId: number;
  unitIndex?: number;
  tahiStartTime?: string;
  salangStartTime?: string;
  packagingStartTime?: string;
  riderDepartureTime?: string;
  departureTime?: string;
  confirmDepartureBeforeSalang?: boolean;
  riderName?: string;
  remarks?: string;
  customWeightDisplay?: string | null;
  fulfilledItemCategoryId?: number | null;
  shiftEntirePole?: boolean;
  poleScheduleIds?: number[];
  isManualOverride?: boolean;
  restoreSnapshots?: ScheduleSnapshotRestorePayload[];
}

export interface ResetScheduleTargetPayload {
  orderItemId: number;
  unitIndex?: number;
  scheduleId?: number;
}

export interface ResetScheduleAutoPayload {
  orderItemId?: number;
  unitIndex?: number;
  scheduleId?: number;
  resetEntirePole?: boolean;
  targets?: ResetScheduleTargetPayload[];
}

export interface ResetScheduleAutoResponse {
  resetCount: number;
  items: {
    scheduleId: number;
    orderItemId: number;
    unitIndex: number;
    tahiStartTime: string;
    salangStartTime: string;
    packagingStartTime: string;
    isManualOverride: boolean;
  }[];
}

export interface DailySheetsResponse {
  targetDate: string;
  formattedDate: string;
  items: RoastingScheduleItem[];
  ovenItems?: RoastingScheduleItem[];
  needsAttentionDrafts: DailySheetAttentionDraft[];
}

export interface DailySheetAttentionDraft {
  orderId: number;
  orderReference: string;
  customerName: string;
  facebookName: string | null;
  source?: string;
  contactNumber: string;
  itemsSummary: string;
  items: { name: string; quantity: number }[];
  hasJumboOrSJumbo: boolean;
  heavyweightSizeLabel: string | null;
  deliveryAddress: string | null;
  estimatedTotal: number;
  downpayment: number;
  isTentativeDraft: boolean;
  isTimeTbd: boolean;
  isMissingLocation: boolean;
  needsDownpayment: boolean;
  missingReasons: string[];
}

export const poleMutationKey = ["schedules", "pole-mutation"] as const;

export function useDailySheets(targetDate?: string) {
  const client = useQueryClient();
  const canRefresh = () => client.isMutating({ mutationKey: poleMutationKey }) === 0;
  return useQuery({
    refetchOnMount: canRefresh,
    refetchOnWindowFocus: canRefresh,
    refetchOnReconnect: canRefresh,
    queryKey: ['schedules', 'daily-sheets', targetDate],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get('/schedules/daily-sheets', {
        signal,
        params: targetDate ? { date: targetDate } : undefined,
      });
      return response.data as DailySheetsResponse;
    },
  });
}

export function useRoastingRoster(date?: string) {
  const client = useQueryClient();
  const canRefresh = () => client.isMutating({ mutationKey: poleMutationKey }) === 0;
  return useQuery({
    refetchOnMount: canRefresh,
    refetchOnWindowFocus: canRefresh,
    refetchOnReconnect: canRefresh,
    queryKey: ['roster', date],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get('/schedules/roster', {
        signal,
        params: date ? { date } : undefined,
      });
      return response.data as RoastingScheduleItem[];
    },
  });
}

export function useAssignHeadRider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ scheduleId, assignedRiderName }: { scheduleId: number; assignedRiderName: string | null }) =>
      (await apiClient.patch(`/schedules/${scheduleId}`, { assignedRiderName })).data,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["schedules"] }),
        queryClient.invalidateQueries({ queryKey: ["roster"] }),
        queryClient.invalidateQueries({ queryKey: ["order"] }),
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
      ]);
    },
  });
}

export const useOverrideScheduleMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ orderItemId, ...data }: OverrideSchedulePayload) => {
      const response = await apiClient.put(`/schedules/items/${orderItemId}/override`, data);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["riders"] });
      queryClient.invalidateQueries({ queryKey: ["roster"] });
      queryClient.invalidateQueries({ queryKey: ["logistics", "unassigned-orders"] });
      queryClient.invalidateQueries({ queryKey: ["schedules"] });
      queryClient.invalidateQueries({ queryKey: ["logistics"] });
      queryClient.invalidateQueries({ queryKey: ["order"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["daily-sheets"] });
      queryClient.invalidateQueries({ queryKey: ["kitchen-capacity"] });
    },
  });
};

export const useResetSchedulesToAutoMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: ResetScheduleAutoPayload) => {
      const response = await apiClient.post<ResetScheduleAutoResponse>('/schedules/items/reset-auto', payload);
      return response.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["riders"] });
      queryClient.invalidateQueries({ queryKey: ["logistics", "unassigned-orders"] });
      queryClient.invalidateQueries({ queryKey: ["logistics"] });
      return invalidateDispatchAndCapacity(queryClient);
    },
  });
};

const invalidateDispatchAndCapacity = (queryClient: ReturnType<typeof useQueryClient>) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: ["schedules"] }),
    queryClient.invalidateQueries({ queryKey: ["roster"] }),
    queryClient.invalidateQueries({ queryKey: ["daily-sheets"] }),
    queryClient.invalidateQueries({ queryKey: ["kitchen-capacity"] }),
    queryClient.invalidateQueries({ queryKey: ["order"] }),
    queryClient.invalidateQueries({ queryKey: ["orders"] }),
  ]);

export function useCookingStationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ scheduleId, ...data }: { scheduleId: number; station: CookingStation | null; allowOverCapacityOverride?: boolean }) =>
      apiClient.post(`/schedules/items/${scheduleId}/cooking-station`, data),
    onSuccess: () => invalidateDispatchAndCapacity(queryClient),
  });
}

export function useSyncOvenWaveSalangMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { date: string; branchCode: string; waveCode: string }) =>
      apiClient.post("/schedules/oven/sync-salang", data),
    onSuccess: () => invalidateDispatchAndCapacity(queryClient),
  });
}

function poleMutationOptions(client: ReturnType<typeof useQueryClient>) {
  return {
    mutationKey: poleMutationKey,
    onMutate: () => Promise.all([
      client.cancelQueries({ queryKey: ["schedules"] }),
      client.cancelQueries({ queryKey: ["roster"] }),
      client.cancelQueries({ queryKey: ["kitchen-capacity"] }),
    ]),
    onSuccess: () => invalidateDispatchAndCapacity(client),
  };
}

export interface CreatePiggybackLinkPayload {
  scheduleDate: string;
  hostOrderId: number;
  hostHeadIndex: number;
  bellyOrderId: number;
  bellyUnitIndex: number;
  hostScheduleId?: number;
  bellyScheduleId?: number;
}

export function useCreatePiggybackLinkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...poleMutationOptions(queryClient),
    mutationFn: async (payload: CreatePiggybackLinkPayload) =>
      (await apiClient.post<PiggybackPoleLink>("/schedules/piggyback-links", payload)).data,
  });
}

export function useDeletePiggybackLinkMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...poleMutationOptions(queryClient),
    mutationFn: async (linkId: number) =>
      (await apiClient.delete(`/schedules/piggyback-links/${linkId}`)).data,
  });
}

export interface SetStandaloneBellyPayload {
  scheduleDate: string;
  bellyOrderId: number;
  bellyUnitIndex: number;
  isStandalone: boolean;
  bellyScheduleId?: number;
}

export function useSetStandaloneBellyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...poleMutationOptions(queryClient),
    mutationFn: async (payload: SetStandaloneBellyPayload) =>
      (await apiClient.post("/schedules/piggyback-standalone", payload)).data,
  });
}

export interface BellyUnitRefPayload {
  orderId: number;
  unitIndex: number;
  scheduleId?: number | null;
}

export interface UpsertBellyPoleGroupPayload {
  scheduleDate: string;
  groupId?: number | null;
  members: BellyUnitRefPayload[];
}

export interface SetBellyAutoGroupOptOutPayload {
  scheduleDate: string;
  bellyOrderId: number;
  bellyUnitIndex: number;
  isOptedOut: boolean;
  bellyScheduleId?: number | null;
  units?: BellyUnitRefPayload[] | null;
}

export function useUpsertBellyPoleGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...poleMutationOptions(queryClient),
    mutationFn: async (payload: UpsertBellyPoleGroupPayload) =>
      (await apiClient.post<BellyPoleGroupDto>("/schedules/belly-pole-groups", payload)).data,
  });
}

export function useDeleteBellyPoleGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...poleMutationOptions(queryClient),
    mutationFn: async ({ groupId, optOutAutoGroup = true }: { groupId: number; optOutAutoGroup?: boolean }) =>
      (await apiClient.delete(`/schedules/belly-pole-groups/${groupId}`, { params: { optOutAutoGroup } })).data,
  });
}

export function useRemoveBellyFromPoleGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...poleMutationOptions(queryClient),
    mutationFn: async ({
      groupId,
      bellyOrderId,
      bellyUnitIndex,
      optOutAutoGroup = true,
    }: {
      groupId: number;
      bellyOrderId: number;
      bellyUnitIndex: number;
      optOutAutoGroup?: boolean;
    }) =>
      (
        await apiClient.delete(
          `/schedules/belly-pole-groups/${groupId}/members/${bellyOrderId}/${bellyUnitIndex}`,
          { params: { optOutAutoGroup } }
        )
      ).data,
  });
}

export function useSetBellyAutoGroupOptOutMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    ...poleMutationOptions(queryClient),
    mutationFn: async (payload: SetBellyAutoGroupOptOutPayload) =>
      (await apiClient.post("/schedules/belly-auto-group-opt-out", payload)).data,
  });
}
