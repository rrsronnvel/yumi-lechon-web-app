import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import apiClient from "@/services/apiClient";

export type LiveFloorStage =
  | "Queued"
  | "Tahi"
  | "WaitingForSalang"
  | "Salang"
  | "Packing"
  | "Finished"
  | "Out";

export interface LiveFloorStageCounts {
  queued: number;
  tahi: number;
  waitingForSalang: number;
  salang: number;
  packing: number;
  finished: number;
  out: number;
  activeTotal: number;
}

export interface LiveFloorItem {
  scheduleId: number;
  orderId: number;
  orderReference: string;
  orderItemId: number;
  unitIndex: number;
  unitTotal: number;
  tagCode: string;
  isRushTag: boolean;
  priorityIndex: number;
  customerName: string;
  customerFirstName: string;
  sizeName: string;
  weightRange: string;
  isBelly: boolean;
  cookMinutes: number;
  fulfillmentMethod: "Delivery" | "Pickup" | "Lalamove" | string;
  assignedRiderName?: string | null;
  source: string;
  isTrustedCustomer: boolean;
  freebiesSummary?: string | null;
  remarks?: string | null;
  scheduledTahiTime?: string | null;
  scheduledSalangTime?: string | null;
  scheduledDepartureTime?: string | null;
  poleLabel?: string | null;
  poleGroupKey?: string | null;
  isPeakOvenPlanned: boolean;
  floorStage: LiveFloorStage;
  assignedPitNumber?: number | null;
  isPeakOvenFloor: boolean;
  tahiActualStartedAt?: string | null;
  waitingForSalangAt?: string | null;
  salangActualStartedAt?: string | null;
  packingActualStartedAt?: string | null;
  finishedActualAt?: string | null;
  dispatchedOutAt?: string | null;
  floorUpdatedAt?: string | null;
  floorUpdatedBy?: string | null;
  estimatedPullTime?: string | null;
  orderTotalRoastUnits: number;
  orderFinishedOrOutUnits: number;
  orderSiblingSummary?: string | null;
}

export interface LiveFloorDayResponse {
  scheduleDate: string;
  branchCode: string;
  branchName: string;
  pitCount: number;
  peakOvenEnabled: boolean;
  peakOvenCapacity: number;
  isTagLocked: boolean;
  lockedAt?: string | null;
  lockedBy?: string | null;
  stageCounts: LiveFloorStageCounts;
  serverTimeUtc: string;
  items: LiveFloorItem[];
}

export interface UpdateFloorStagePayload {
  scheduleId: number;
  floorStage: LiveFloorStage;
  assignedPitNumber?: number | null;
  isPeakOvenFloor?: boolean;
  applyToWholePole?: boolean;
  salangActualStartedAtUtc?: string | null;
}

export const liveFloorQueryKey = (date: string, branch?: string) =>
  ["live-floor", "day", date, (branch ?? "CARMONA").toUpperCase()] as const;

export function useLiveFloorDay(date: string, branch?: string, enabled = true) {
  return useQuery<LiveFloorDayResponse>({
    queryKey: liveFloorQueryKey(date, branch),
    queryFn: async () => {
      const params: Record<string, string> = { date };
      if (branch) params.branch = branch;
      const { data } = await apiClient.get<LiveFloorDayResponse>("/api/live-floor/day", { params });
      return data;
    },
    enabled: Boolean(date) && enabled,
    refetchInterval: enabled ? 10_000 : false,
    refetchIntervalInBackground: true,
    placeholderData: keepPreviousData,
  });
}

export function useLockFloorTagsMutation(date: string, branch?: string) {
  const queryClient = useQueryClient();
  return useMutation<LiveFloorDayResponse, unknown, void>({
    mutationFn: async () => {
      const { data } = await apiClient.post<LiveFloorDayResponse>("/api/live-floor/lock-tags", {
        scheduleDate: date,
        branch: branch ?? "CARMONA",
      });
      return data;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(liveFloorQueryKey(date, branch), updated);
    },
  });
}

export function useUnlockFloorTagsMutation(date: string, branch?: string) {
  const queryClient = useQueryClient();
  return useMutation<LiveFloorDayResponse, unknown, void>({
    mutationFn: async () => {
      const { data } = await apiClient.post<LiveFloorDayResponse>("/api/live-floor/unlock-tags", {
        scheduleDate: date,
        branch: branch ?? "CARMONA",
      });
      return data;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(liveFloorQueryKey(date, branch), updated);
    },
  });
}

export function useUpdateFloorStageMutation(date: string, branch?: string) {
  const queryClient = useQueryClient();
  return useMutation<LiveFloorDayResponse, unknown, UpdateFloorStagePayload>({
    mutationFn: async ({ scheduleId, ...body }) => {
      const { data } = await apiClient.patch<LiveFloorDayResponse>(
        `/api/live-floor/items/${scheduleId}/stage`,
        body,
      );
      return data;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(liveFloorQueryKey(date, branch), updated);
    },
  });
}
