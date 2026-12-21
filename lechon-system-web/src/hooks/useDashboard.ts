import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/services/apiClient';
import { useAuth } from '@/context/AuthContext';
import { getRadarAttentionFlags, type AttentionFlag } from '@/utils/orderAttention';

export interface OrderCalendarWholeSize {
  sizeLabel: string;
  count: number;
  sortOrder: number;
  isHeavyweight: boolean;
}

export interface OrderCalendarBellySize {
  sizeLabel: string;
  count: number;
  sortOrder: number;
}

export interface OrderCalendarSlot {
  label: string;
  status: "open" | "limited" | "full";
  usedPits: number;
  totalPits: number;
  remainingPits?: number;
  peakOvenEnabled: boolean;
  ovenUsedBellies: number;
  ovenCapacityBellies: number;
  ovenUsed?: number | null;
  ovenTotal?: number | null;
  ovenRemaining?: number | null;
}

export interface OrderCalendarDay {
  date: string;
  wholeHeadsCount: number;
  bellyCount: number;
  heavyweightCount: number;
  orderCount: number;
  draftCount: number;
  timeTbdCount?: number;
  isPeakHoliday: boolean;
  fullSlotCount?: number;
  totalSlotCount?: number;
  isFullyBooked?: boolean;
  hasFullSlot?: boolean;
  slotStatuses?: OrderCalendarSlot[];
  wholeSizeBreakdown?: OrderCalendarWholeSize[];
  bellySizeBreakdown?: OrderCalendarBellySize[];
}

export interface OrderCalendarMonth {
  days: OrderCalendarDay[];
  totalWholeHeads: number;
  totalBellies: number;
  totalHeavyweight: number;
  totalOrders: number;
  busiestDate: string | null;
  busiestWholeHeads: number;
}

export function useOrderCalendar(year: number, month: number) {
  return useQuery({
    queryKey: ['dashboard', 'order-calendar', year, month],
    queryFn: async ({ signal }) => (await apiClient.get<OrderCalendarMonth>('/dashboard/order-calendar', {
      params: { year, month },
      signal,
    })).data,
  });
}

// 1. TypeScript Contracts (Matching your .NET DTO models)
export interface PendingConfirmationDto {
  id: number;
  orderReference?: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  targetDeliveryTime: string;
  phoneNumber: string;
  totalAmount: number;
  balanceDue: number;
  itemsSummary: string;
  daysUntil: number;
  attentionFlags: AttentionFlag[];
}

export interface DeliveryVerificationDto {
  id: number;
  orderReference?: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  deliveryAddress: string;
  landmark?: string | null;
  phoneNumber: string;
  targetDeliveryTime: string;
}

export interface DefrostRosterDto {
  id: number;
  orderId: number;
  orderReference?: string;
  weightCategory: string;
  categoryName?: string;
  weightRange?: string;
  customWeightDisplay?: string | null;
  minimumWeightKg?: number;
  maximumWeightKg?: number;
  quantity: number;
  tahiStartTime: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  targetDeliveryTime: string;
  riderDepartureTime?: string | null;
  isTrustedCustomer: boolean;
  isDraft?: boolean;
  hasNoDownpayment?: boolean;
  hasScheduledTahi?: boolean;
  isTimeTbd?: boolean;
  deliveryAddress: string;
  landmark?: string | null;
  fulfillment?: number;
  grandTotal?: number;
  downpayment?: number;
  balanceDue?: number;
}

export interface PendingOwnerConfirmationDto {
  id: number;
  orderId: number;
  orderReference: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  targetDeliveryTime?: string | null;
  isTimeTbd?: boolean;
  contactNumber?: string;
  riderDepartureTime?: string | null;
  fulfillment?: number;
  deliveryAddress?: string | null;
  balanceDue?: number;
  promoPackageLabel?: string | null;
  assistedByAdmin?: string | null;
  itemsSummary: string;
  freebiesSummary?: string | null;
  freebiesConfigJson?: string | null;
  deliveryFee: number;
  grandTotal: number;
  downpayment: number;
  downpaymentMethod: string;
  createdBy: string;
  createdAt: string;
  isOwnerConfirmed: boolean;
  ownerConfirmedAt?: string | null;
  ownerConfirmedBy?: string | null;
}

// 2. Hook #1: The Downpayment Chase List
export function usePendingConfirmations() {
  const { isAuthenticated } = useAuth();
  return useQuery<PendingConfirmationDto[]>({
    enabled: isAuthenticated,
    queryKey: ['dashboard', 'pending-confirmations'],
    queryFn: async () => {
      const response = await apiClient.get<PendingConfirmationDto[]>('/dashboard/tasks/pending-confirmations');
      return response.data.flatMap((order) => {
        const attentionFlags = getRadarAttentionFlags(order);
        return attentionFlags.length ? [{ ...order, attentionFlags }] : [];
      });
    },
  });
}

// 3. Hook #2: The Human-Error Double-Check List
export function useDeliveryVerifications() {
  const { isAuthenticated } = useAuth();
  return useQuery<DeliveryVerificationDto[]>({
    enabled: isAuthenticated,
    queryKey: ['dashboard', 'delivery-verifications'],
    queryFn: async () => {
      const response = await apiClient.get('/dashboard/tasks/delivery-verifications');
      return response.data;
    },
  });
}

// 4. Hook #3: The Tonight's Freezer Roster
export function useDefrostRoster() {
  const { isAuthenticated } = useAuth();
  return useQuery<DefrostRosterDto[]>({
    enabled: isAuthenticated,
    queryKey: ['dashboard', 'defrost-roster'],
    queryFn: async () => {
      const response = await apiClient.get('/dashboard/tasks/defrost-roster');
      return response.data;
    },
  });
}

export function usePendingOwnerConfirmations() {
  const { isAuthenticated, isOwner } = useAuth();
  return useQuery<PendingOwnerConfirmationDto[]>({
    enabled: isAuthenticated && isOwner,
    queryKey: ['dashboard', 'pending-owner-confirmations'],
    queryFn: async () => {
      const response = await apiClient.get('/dashboard/pending-owner-confirmations');
      return response.data;
    },
  });
}

export function useConfirmOwnerOrderMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: number) => {
      const response = await apiClient.post(`/orders/${orderId}/confirm-owner`);
      return response.data;
    },
    onSuccess: async (_data, orderId) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['orders'] }),
        queryClient.invalidateQueries({ queryKey: ['order', orderId] }),
      ]);
    },
  });
}

export interface RenegotiationTask {
  orderId: number;
  orderReference?: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  targetDeliveryTime: string;
  priceGap: number;
}

export const useRenegotiationTasks = () => {
  const { isAuthenticated } = useAuth();
  return useQuery<RenegotiationTask[]>({
    enabled: isAuthenticated,
    queryKey: ['dashboard', 'renegotiations'],
    queryFn: async () => {
      const response = await apiClient.get('/dashboard/tasks/renegotiations');
      return response.data;
    },
  });
};

export interface UnverifiedDigitalDpStatus {
  unverifiedDigitalDpCount: number;
  latestPaymentLogId: number | null;
  latestUnverifiedStaffPaymentLogId?: number | null;
  latestStaffPaymentLogId?: number | null;
}

export function useUnverifiedDigitalDpStatus() {
  const { isAuthenticated, isOwner, apiEnv } = useAuth();
  return useQuery({
    queryKey: ["dashboard", "unverified-digital-dp", apiEnv],
    enabled: isAuthenticated && isOwner,
    queryFn: async ({ signal }) => (await apiClient.get<UnverifiedDigitalDpStatus>(
      "/logistics/downpayments/unverified-digital-status", { signal },
    )).data,
    refetchInterval: 15_000,
  });
}
