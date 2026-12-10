import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '../services/apiClient';
import type { SupportRiderPlan } from '../utils/riderAssignment';

interface OrderDirectoryItem {
  quantity: number;
  categoryName: string;
  fulfilledCategoryName?: string | null;
}

export interface OrderDirectoryDto extends SupportRiderPlan {
  createdAt?: string;
  id: number;
  orderReference?: string;
  isDraft?: boolean;
  isTimeTbd?: boolean;
  customerName: string;
  facebookName?: string | null;
  contactNumber: string;
  source?: string;
  eventType?: string | null;
  deliveryAddress?: string | null;
  landmark?: string | null;
  remarks?: string | null;
  fulfillment: number; // 0 = Pickup, 1 = Delivery, 2 = Lalamove
  routingStatus: string; // "Unassigned", "Assigned", "Delivered"
  targetDeliveryTime?: string | null;
  riderDepartureTime?: string | null;
  itemsCount?: number;
  items?: OrderDirectoryItem[];
  hasRoastItems?: boolean;
  grandTotal: number;
  deliveryFee?: number;
  downpayment: number;
  downpaymentMethod: string;
  freebiesSummary?: string | null;
  freebiesConfigJson?: string | null;
  promoPackageCode?: string | null;
  promoPackageLabel?: string | null;
  balanceDue: number;
  isTrustedCustomer: boolean;
  needsDownpayment?: boolean;
  isCancelled: boolean;
  cancellationReason?: string | null;
  createdBy: string;
  assistedByAdmin?: string | null;
  updatedAt?: string | null;
  hasRecentEdits: boolean;
  settlementCustodyStatus?: string; // "Uncollected", "InStaffDrawer", "Settled"
  heldByStaffAmount?: number | null;
  heldPaymentMethod?: string | null;
  expectedNetRemittance?: number;
  remittanceVariance?: number;
  remittanceVarianceNote?: string | null;
  riderShortageCollected?: boolean;
  riderShortageCollectedAt?: string | null;
  riderShortageCollectedBy?: string | null;
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  digitalReferenceNote?: string | null;
  riderName?: string | null;
  isRemittedToOwner?: boolean;
  isOwnerConfirmed: boolean;
  ownerConfirmedAt?: string | null;
  ownerConfirmedBy?: string | null;
  paymentChannelsSummary: PaymentChannelTotalDto[];
}

export interface PaymentChannelTotalDto {
  paymentMethod: string;
  amount: number;
}

export interface OrderDetailCategoryDto {
  id: number;
  name: string;
  basePrice: number;
  minimumWeightKg: number;
  maximumWeightKg: number;
}

export interface OrderDetailItemDto {
  id: number;
  orderId: number;
  itemCategoryId: number;
  fulfilledItemCategoryId?: number | null;
  fulfilledCategoryName?: string | null;
  fulfilledMinimumWeightKg?: number | null;
  fulfilledMaximumWeightKg?: number | null;
  quantity: number;
  price: number;
  totalPrice: number;
  itemCategory?: OrderDetailCategoryDto | null;
  fulfilledItemCategory?: OrderDetailCategoryDto | null;
}

export interface OrderDetailsDto extends SupportRiderPlan {
  requiresRoastItemReview?: boolean;
  id: number;
  orderReference?: string;
  isDraft?: boolean;
  isTimeTbd?: boolean;
  customerName: string;
  facebookName?: string | null;
  contactNumber: string;
  source: string;
  eventType?: string | null;
  deliveryAddress?: string | null;
  landmark?: string | null;
  remarks?: string | null;
  price: number;
  addOns?: string | null;
  deliveryFee: number;
  downpayment: number;
  downpaymentMethod: string;
  freebiesSummary?: string | null;
  freebiesConfigJson?: string | null;
  promoPackageCode?: string | null;
  promoPackageLabel?: string | null;
  editSnapshot?: {
    isTentativeDraft: boolean;
    freebiesSummary: string | null;
    freebiesConfigJson: string | null;
    promoPackageLabel: string | null;
  };
  discount: number;
  grandTotal: number;
  balanceDue: number;
  riderFeeSettledAtDoor?: number;
  isTrustedCustomer: boolean;
  targetDeliveryTime?: string | null;
  riderDepartureTime?: string | null;
  kitchenBranch?: string | null;
  kitchenBatchCode?: string | null;
  capacityOverrideApproved?: boolean;
  capacityOverrideReason?: string | null;
  isDeliveryDetailsConfirmed: boolean;
  isCancelled: boolean;
  cancellationReason?: string | null;
  isPriceWaived: boolean;
  createdBy: string;
  assistedByAdmin?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  fulfillment: number; // 0 = Pickup, 1 = Delivery, 2 = Lalamove
  routingStatus: string; // "Unassigned", "Assigned", "Delivered"
  deliveryTripId?: number | null;
  assignedRiderName?: string | null;
  assignedRiderPhone?: string | null;
  customerProfileId?: number | null;
  customerTotalOrdersCount?: number;
  customerPreferences?: string | null;
  customerComplaintHistory?: string | null;
  settlementCustodyStatus?: string; // "Uncollected", "InStaffDrawer", "Settled"
  heldByStaffAmount?: number | null;
  heldPaymentMethod?: string | null;
  riderRemittedAmount?: number | null;
  riderSignedBy?: string | null;
  expectedNetRemittance?: number;
  remittanceVariance?: number;
  remittanceVarianceNote?: string | null;
  riderShortageCollected?: boolean;
  riderShortageCollectedAt?: string | null;
  riderShortageCollectedBy?: string | null;
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  digitalReferenceNote?: string | null;
  isOwnerConfirmed: boolean;
  ownerConfirmedAt?: string | null;
  ownerConfirmedBy?: string | null;
  orderItems: OrderDetailItemDto[];
  paymentLogs: PaymentLogDto[];
  paymentChannelsSummary: PaymentChannelTotalDto[];
}

export interface PaymentLogDto {
  id: number;
  amount: number;
  paymentMethod: string;
  status: string;
  gatewayReferenceId: string;
  referenceNumber: string;
  createdAt: string;
  recordedBy?: string | null;
  isVoided: boolean;
  voidedAt?: string | null;
  voidedBy?: string | null;
  voidReason?: string | null;
}

export interface OrderAuditLogDto {
  id: number;
  orderId: number;
  actionType: string;
  changes: string;
  changeDescription?: string;
  changedBy: string;
  timestamp: string;
}

export interface RecordManualPaymentPayload {
  orderId: number;
  amount?: number;
  paymentMethod?: 'GCash' | 'Cash' | 'Maya' | 'Bank Transfer' | string;
  referenceNumber?: string;
  splits?: {
    amount: number;
    paymentMethod: string;
    referenceNumber?: string;
  }[];
}

export interface VoidPaymentPayload {
  orderId: number;
  paymentLogId: number;
  reason: string;
  voidedBy?: string;
}

export interface CancelOrderPayload {
  id: number;
  reason: string;
}

export const useOrdersDirectory = (
  searchTerm: string = '',
  filterTab: string = 'upcoming',
  selectedDate: string = '',
  enabled: boolean = true
) => {
  return useQuery<OrderDirectoryDto[]>({
    queryKey: ['orders', 'directory', { searchTerm, filterTab, selectedDate }],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<OrderDirectoryDto[]>('/orders/directory', {
        signal,
        params: {
          searchTerm: searchTerm.trim() || undefined,
          filterTab: filterTab || undefined,
          date: filterTab === 'created-date' ? undefined : selectedDate || undefined,
          createdDate: filterTab === 'created-date' ? selectedDate || undefined : undefined,
        },
      });
      return response.data;
    },
    enabled,
    staleTime: 1000 * 30,
  });
};

export const useOrderDetails = (orderId: number | null) => {
  return useQuery<OrderDetailsDto>({
    queryKey: ['orders', 'details', orderId],
    queryFn: async () => {
      const response = await apiClient.get<OrderDetailsDto>(`/orders/${orderId}`);
      return response.data;
    },
    enabled: orderId !== null,
  });
};

export const useOrderAuditLogs = (orderId: number | null) => {
  return useQuery<OrderAuditLogDto[]>({
    queryKey: ['orders', 'audit-logs', orderId],
    queryFn: async () => {
      const response = await apiClient.get<OrderAuditLogDto[]>(
        `/orders/${orderId}/audit-logs`
      );
      return response.data;
    },
    enabled: orderId !== null,
  });
};

export const useRecordManualPaymentMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: RecordManualPaymentPayload) => {
      const response = await apiClient.post(`/orders/${payload.orderId}/payments`, {
        orderId: payload.orderId,
        amount: payload.amount,
        paymentMethod: payload.paymentMethod,
        referenceNumber: payload.referenceNumber?.trim() || undefined,
        referenceId: payload.referenceNumber?.trim() || '',
        splits: payload.splits,
      });
      return response.data;
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['orders'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['manifest'] }),
        queryClient.invalidateQueries({ queryKey: ['drawer'] }),
      ]);
    },
  });
};

export const useVoidPaymentMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      orderId,
      paymentLogId,
      reason,
      voidedBy,
    }: VoidPaymentPayload) => {
      const response = await apiClient.post<OrderDetailsDto>(
        `/orders/${orderId}/payments/${paymentLogId}/void`,
        { reason: reason.trim(), voidedBy }
      );
      return response.data;
    },
    onSuccess: async (_, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['orders'] }),
        queryClient.invalidateQueries({ queryKey: ['order', variables.orderId] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['manifest'] }),
        queryClient.invalidateQueries({ queryKey: ['logistics'] }),
        queryClient.invalidateQueries({ queryKey: ['drawer'] }),
        queryClient.invalidateQueries({ queryKey: ['orders', 'audit-logs'] }),
      ]);
    },
  });
};

export const useCancelOrderMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, reason }: CancelOrderPayload) => {
      const response = await apiClient.patch(`/orders/${id}/cancel`, {
        reason: reason.trim(),
      });
      return response.data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['orders', 'directory'] });
      await queryClient.invalidateQueries({ queryKey: ['orders', 'details'] });
      await queryClient.invalidateQueries({ queryKey: ['orders', 'audit-logs'] });
      await queryClient.invalidateQueries({ queryKey: ['kitchen-capacity'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      await queryClient.invalidateQueries({ queryKey: ['manifest'] });
    },
  });
};

export const useConfirmOwnerOrderMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: number) => {
      const response = await apiClient.post(`/orders/${orderId}/confirm-owner`);
      return response.data;
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['orders'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
    },
  });
};
