import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import apiClient from "@/services/apiClient";

export type ShiftStationCode =
  | "TagaChop"
  | "TagaTahi"
  | "TagaLechon"
  | "KitchenFreebies"
  | "TagaPack";

export type TahiHourStatus = "Idle" | "Unstaffed" | "Balanced" | "Tight" | "Bottleneck";

export interface DailyShiftSettingsDto {
  wholePigTahiMinutes: number;
  bellyTahiMinutes: number;
  updatedBy?: string | null;
  updatedAt?: string | null;
}

export interface HourlyTahiRoastItemDto {
  scheduleId: number;
  orderId: number;
  orderReference: string;
  priority?: number | null;
  priorityLabel: string;
  customerName: string;
  size: string;
  isBelly: boolean;
  isHeavyweight: boolean;
  isDraft: boolean;
  effectiveCookingStation: string;
  tahiTimeLabel: string;
  salangTimeLabel: string;
  departureTimeLabel: string;
  poleLabel?: string | null;
}

export interface HourlyTahiLoadDto {
  hourOffsetMinutes: number;
  label: string;
  wholeCount: number;
  heavyweightCount: number;
  bellyCount: number;
  requiredTahiMinutes: number;
  recommendedTagaTahi: number;
  scheduledTagaTahi: number;
  availableTahiMinutes: number;
  utilizationPercent: number;
  status: TahiHourStatus;
  overloadMinutes: number;
  suggestion?: string | null;
  roastItems: HourlyTahiRoastItemDto[];
}

export interface WaveTahiSummaryDto {
  waveCode: string;
  label: string;
  rangeLabel: string;
  tahiWindowStart?: string | null;
  tahiWindowEnd?: string | null;
  wholeCount: number;
  heavyweightCount: number;
  bellyCount: number;
  totalTahiMinutes: number;
  peakRecommendedTagaTahi: number;
}

export interface ShiftWorkloadDto {
  tahiWholeCount: number;
  tahiBellyCount: number;
  tahiTotalMinutes: number;
  peakConcurrentPits: number;
  maxPits: number;
  ovenBellyCount: number;
  departingOrdersCount: number;
  freebiesItemTotal: number;
  topFreebiesSummary?: string | null;
  tagaTahiAssignedCount: number;
  minutesPerTagaTahi: number;
}

export interface DailyShiftAssignmentDto {
  id: number;
  shiftBlockId: number;
  crewMemberId: number;
  crewFullName: string;
  station: ShiftStationCode | string;
  subGroup?: string | null;
  customTimeNote?: string | null;
  sortOrder: number;
}

export interface DailyShiftBlockDto {
  id: number;
  scheduleDate: string;
  label: string;
  startOffsetMinutes: number;
  endOffsetMinutes: number;
  startLabel: string;
  endLabel: string;
  durationMinutes: number;
  durationLabel: string;
  sortOrder: number;
  notes?: string | null;
  workload: ShiftWorkloadDto;
  assignments: DailyShiftAssignmentDto[];
}

export interface ShiftOverlapSummaryDto {
  shiftAId: number;
  shiftALabel: string;
  shiftBId: number;
  shiftBLabel: string;
  overlapStartOffsetMinutes: number;
  overlapEndOffsetMinutes: number;
  overlapLabel: string;
  durationMinutes: number;
}

export interface DispatchCrewMemberDto {
  id: number;
  fullName: string;
  defaultStation: ShiftStationCode | string;
  defaultSubGroup?: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface ShiftPlannerDayResponseDto {
  scheduleDate: string;
  formattedDate: string;
  branchCode: string;
  isPeakDate: boolean;
  hasOven: boolean;
  totalWhole: number;
  totalBellies: number;
  totalOrders: number;
  draftRoastCount: number;
  firstTahiOffsetMinutes?: number | null;
  firstTahiLabel?: string | null;
  lastTahiOffsetMinutes?: number | null;
  lastTahiLabel?: string | null;
  settings: DailyShiftSettingsDto;
  hourlyTahiLoads: HourlyTahiLoadDto[];
  waveSummaries: WaveTahiSummaryDto[];
  shifts: DailyShiftBlockDto[];
  overlapSummaries: ShiftOverlapSummaryDto[];
  crewDirectory: DispatchCrewMemberDto[];
}

export const shiftPlannerQueryKey = (date?: string, branch?: string) =>
  ["shift-planner", "day", date ?? "", branch ?? ""] as const;

export function useShiftPlannerDay(date: string, branch?: string, enabled = true) {
  return useQuery({
    queryKey: shiftPlannerQueryKey(date, branch),
    enabled: enabled && Boolean(date),
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<ShiftPlannerDayResponseDto>("/shift-planner/day", {
        signal,
        params: {
          date,
          ...(branch ? { branch } : {}),
        },
      });
      return response.data;
    },
  });
}

function invalidateShiftPlanner(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries({ queryKey: ["shift-planner"] });
}

export function useUpdateShiftSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      scheduleDate: string;
      wholePigTahiMinutes: number;
      bellyTahiMinutes: number;
    }) => (await apiClient.put<DailyShiftSettingsDto>("/shift-planner/day/settings", payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useApplyShiftPresetMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { scheduleDate: string; replaceExisting?: boolean }) =>
      (await apiClient.post<ShiftPlannerDayResponseDto>("/shift-planner/day/preset", payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useCopyShiftsFromDateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      sourceDate: string;
      targetDate: string;
      replaceExisting?: boolean;
    }) =>
      (await apiClient.post<ShiftPlannerDayResponseDto>("/shift-planner/day/copy-from", payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useCreateShiftBlockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      scheduleDate: string;
      label: string;
      startOffsetMinutes: number;
      endOffsetMinutes: number;
      sortOrder?: number;
      notes?: string | null;
    }) => (await apiClient.post<DailyShiftBlockDto>("/shift-planner/shifts", payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useUpdateShiftBlockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...payload
    }: {
      id: number;
      label: string;
      startOffsetMinutes: number;
      endOffsetMinutes: number;
      sortOrder?: number;
      notes?: string | null;
    }) => (await apiClient.put<DailyShiftBlockDto>(`/shift-planner/shifts/${id}`, payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useDeleteShiftBlockMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await apiClient.delete(`/shift-planner/shifts/${id}`);
      return id;
    },
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useCreateShiftAssignmentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      shiftId,
      ...payload
    }: {
      shiftId: number;
      crewMemberId: number;
      station: ShiftStationCode | string;
      subGroup?: string | null;
      customTimeNote?: string | null;
      sortOrder?: number;
    }) =>
      (
        await apiClient.post<DailyShiftAssignmentDto>(
          `/shift-planner/shifts/${shiftId}/assignments`,
          payload,
        )
      ).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useUpdateShiftAssignmentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...payload
    }: {
      id: number;
      station?: string;
      subGroup?: string | null;
      customTimeNote?: string | null;
      sortOrder?: number;
    }) => (await apiClient.put<DailyShiftAssignmentDto>(`/shift-planner/assignments/${id}`, payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useDeleteShiftAssignmentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: number) => {
      await apiClient.delete(`/shift-planner/assignments/${id}`);
      return id;
    },
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useCreateDispatchCrewMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: {
      fullName: string;
      defaultStation: ShiftStationCode | string;
      defaultSubGroup?: string | null;
    }) => (await apiClient.post<DispatchCrewMemberDto>("/shift-planner/crew", payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}

export function useUpdateDispatchCrewMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...payload
    }: {
      id: number;
      fullName?: string;
      defaultStation?: string;
      defaultSubGroup?: string | null;
      isActive?: boolean;
    }) => (await apiClient.patch<DispatchCrewMemberDto>(`/shift-planner/crew/${id}`, payload)).data,
    onSuccess: () => invalidateShiftPlanner(queryClient),
  });
}
