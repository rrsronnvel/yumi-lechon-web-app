import { useAuth } from '../context/AuthContext';
import { useQuery } from '@tanstack/react-query';
import apiClient from '../services/apiClient';
import type { AttentionFlag } from '../utils/orderAttention';

export interface DefrostRosterItemDto {
  id: number;
  orderId: number;
  orderReference: string;
  itemCategoryId: number;
  weightCategory: string;
  categoryName?: string;
  weightRange?: string;
  minimumWeightKg?: number;
  maximumWeightKg?: number;
  quantity: number;
  tahiStartTime: string;
  targetDeliveryTime: string;
  riderDepartureTime?: string | null;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  eventType?: string | null;
  landmark?: string | null;
  deliveryAddress: string;
  fulfillment: number; // 0 = Pickup, 1 = Delivery, 2 = Lalamove
  isTrustedCustomer: boolean;
  isRushDefrost: boolean;
  isDraft?: boolean;
  hasNoDownpayment?: boolean;
  hasScheduledTahi?: boolean;
  isTimeTbd?: boolean;
  customWeightDisplay?: string | null;
  grandTotal: number;
  downpayment: number;
  balanceDue: number;
}

export interface PendingConfirmationItemDto {
  id: number;
  orderId: number;
  orderReference: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  contactNumber: string;
  phoneNumber?: string;
  targetDeliveryTime: string;
  grandTotal: number;
  totalAmount?: number;
  balanceDue: number;
  itemsSummary: string;
  daysUntil: number;
  attentionFlags: AttentionFlag[];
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

export const useDefrostRosterQuery = () => {
  return useQuery<DefrostRosterItemDto[]>({
    queryKey: ['dashboard', 'roster'],
    queryFn: async () => {
      const response = await apiClient.get<DefrostRosterItemDto[]>('/dashboard/roster');
      return response.data;
    },
    staleTime: 1000 * 30,
  });
};

export const usePendingConfirmationsQuery = () => {
  return useQuery<PendingConfirmationItemDto[]>({
    queryKey: ['dashboard', 'pending-confirmations'],
    queryFn: async () => {
      const response = await apiClient.get<PendingConfirmationItemDto[]>('/dashboard/pending-confirmations');
      return response.data.flatMap((order) => {
        const flags: AttentionFlag[] = order.attentionFlags ?? ['No DP'];
        const total = order.totalAmount ?? order.grandTotal;
        const canOweDeposit = total > 0 && (order.balanceDue ?? total) > 0;
        const attentionFlags = canOweDeposit ? flags : flags.filter((flag) => flag !== 'No DP');
        return attentionFlags.length ? [{ ...order, attentionFlags }] : [];
      });
    },
    staleTime: 1000 * 30,
  });
};

export const usePendingOwnerConfirmationsQuery = () => {
  return useQuery<PendingOwnerConfirmationDto[]>({
    queryKey: ['dashboard', 'pending-owner-confirmations'],
    queryFn: async () => {
      const response = await apiClient.get<PendingOwnerConfirmationDto[]>(
        '/dashboard/pending-owner-confirmations'
      );
      return response.data;
    },
    staleTime: 1000 * 30,
  });
};

export interface UnverifiedDigitalDpStatus {
  unverifiedDigitalDpCount: number;
  latestPaymentLogId: number | null;
  latestUnverifiedStaffPaymentLogId?: number | null;
  latestStaffPaymentLogId?: number | null;
}

export function useUnverifiedDigitalDpStatusQuery() {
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
