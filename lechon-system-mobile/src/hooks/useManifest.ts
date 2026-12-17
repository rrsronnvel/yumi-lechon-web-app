import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '../services/apiClient';
import type { SupportRiderPlan } from '../utils/riderAssignment';

export interface PendingSettlementDrop extends SupportRiderPlan {
  id: number;
  orderId: number;
  orderReference: string;
  riderName: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  isTrustedCustomer: boolean;
  deliveryAddress: string;
  totalCollected: number;
  riderDeliveryFee: number;
  netRemittance: number;
  expectedNetRemittance?: number;
  remittanceVariance?: number;
  remittanceVarianceNote?: string | null;
  riderShortageCollected?: boolean;
  custodyStatus?: 'Uncollected' | 'InStaffDrawer' | 'Settled' | string;
  riderSignedBy?: string | null;
  heldByStaffName?: string | null;
  heldPaymentMethod?: string | null;
  heldByStaffAmount?: number | null;
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  pendingDigitalMethod?: string | null;
  pendingDigitalAmount?: number | null;
  digitalReferenceNote?: string | null;
  createdAt?: string;
  targetDeliveryTime?: string;
  riderDepartureTime?: string | null;
  dispatchTime?: string | null;
}

export interface PendingPickupSettlement {
  orderId: number;
  orderReference: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  contactNumber: string;
  targetDeliveryTime: string;
  riderDepartureTime?: string | null;
  grandTotal: number;
  downpayment: number;
  balanceDue: number;
  isPaidInFull: boolean;
  isTrustedCustomer: boolean;
  address?: string;
  remarks?: string;
  custodyStatus?: 'Uncollected' | 'InStaffDrawer' | 'Settled' | string;
  riderSignedBy?: string | null;
  heldByStaffName?: string | null;
  heldPaymentMethod?: string | null;
  heldByStaffAmount?: number | null;
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  pendingDigitalMethod?: string | null;
  pendingDigitalAmount?: number | null;
  digitalReferenceNote?: string | null;
}

export interface PendingLalamoveSettlement {
  id?: number;
  orderId: number;
  orderReference: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  isTrustedCustomer: boolean;
  contactNumber: string;
  deliveryAddress: string;
  targetDeliveryTime: string;
  riderDepartureTime?: string | null;
  grandTotal: number;
  downpayment: number;
  balanceDue: number;
  isClearedForRelease: boolean;
  isReleased: boolean;
  remarks?: string;
}

export interface DownpaymentTrackerItem {
  paymentLogId?: number | null;
  orderId: number;
  orderReference: string;
  customerName: string;
  phoneNumber?: string | null;
  bookingSource?: string | null;
  amount?: number;
  downpaymentAmount?: number;
  paymentMethod?: string | null;
  downpaymentMethod?: string | null;
  receivedAtStore?: boolean;
  targetDeliveryTime?: string | null;
  eventDate?: string | null;
  paidAt?: string | null;
  referenceNumber?: string | null;
  isDateTbd?: boolean;
  isDraft?: boolean;
  createdAt: string;
  encodedBy?: string | null;
  installmentIndex?: number | null;
  installmentCount?: number | null;
  isRemittedToOwner?: boolean;
  isDpRemittedToOwner?: boolean;
  remittedAt?: string | null;
  dpRemittedAt?: string | null;
  remittedBy?: string | null;
  dpRemittedBy?: string | null;
}

export interface CreateQrSessionPayload {
  orderId: number;
  hopStage: 'RiderToStaff' | 'StaffToOwner';
  paymentMethod: 'Cash' | 'ManualGCash' | 'GCash' | string;
  expectedAmount: number;
  referenceNumber?: string;
}

export interface QrSessionStatus {
  token: string;
  orderId: number;
  customerName: string;
  assignedRiderName: string;
  hopStage: 'RiderToStaff' | 'StaffToOwner' | string;
  paymentMethod: string;
  expectedAmount: number;
  status:
    | 'PendingScan'
    | 'SignedByRider'
    | 'ValidatedByStaff'
    | 'ApprovedByOwner'
    | 'Expired'
    | string;
  riderSignedBy?: string | null;
  riderRemittedAmount?: number | null;
  riderSignedAt?: string | null;
  staffValidatedBy?: string | null;
  staffValidatedAt?: string | null;
  ownerApprovedBy?: string | null;
  ownerApprovedAt?: string | null;
  expiresAt: string;
  isExpired: boolean;
  isUsed: boolean;
  wasRejected?: boolean;
}

export interface StaffValidatePayload {
  token: string;
  manualOverrideRiderName?: string;
  manualOverrideAmount?: number;
  actualAmountReceived?: number;
  varianceNote?: string;
  staffName?: string;
  cashAmount?: number;
  digitalAmount?: number;
  digitalMethod?: string;
  digitalReferenceNumber?: string;
  logSupportRiderExpense?: boolean;
}

export interface OwnerApprovePayload {
  token: string;
  countedAmount: number;
  ownerUsername?: string;
  ownerPinOrPassword?: string;
}

export interface CounterCollectPickupPayload {
  orderId: number;
  paymentMethod: string;
  amount?: number;
  referenceNumber?: string;
  staffName?: string;
  cashAmount?: number;
  digitalAmount?: number;
  digitalMethod?: string;
  digitalReferenceNumber?: string;
}

export interface DirectGcashPayload {
  orderId: number;
  amount: number;
  referenceNumber: string;
}

export interface VerifyDigitalSettlementResponse {
  success: boolean;
  message: string;
  orderId?: number;
  settlementStatus?: string;
  balanceDue?: number;
}

export interface RiderShortage {
  orderId: number;
  orderReference: string;
  customerName: string;
  source?: string;
  riderName: string;
  expectedNetRemittance: number;
  actualRemittedAmount: number;
  shortageAmount: number;
  remittanceVarianceNote?: string | null;
}

export interface CollectRiderShortagePayload {
  orderId: number;
  paymentMethod: string;
  note?: string;
}

const manifestStaleTime = 25_000;

export const useOpenRiderShortages = (enabled = true) => {
  return useQuery<RiderShortage[]>({
    queryKey: ['manifest', 'rider-shortages'],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<RiderShortage[]>('/logistics/rider-shortages', { signal });
      return response.data;
    },
    enabled,
    staleTime: manifestStaleTime,
  });
};

export const usePendingRiderSettlements = (enabled = true) => {
  return useQuery<PendingSettlementDrop[]>({
    queryKey: ['manifest', 'pending-settlement'],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<PendingSettlementDrop[]>(
        '/logistics/trips/pending-settlement', { signal }
      );
      return response.data;
    },
    enabled,
    staleTime: manifestStaleTime,
  });
};

export const usePendingPickupSettlements = (enabled = true) => {
  return useQuery<PendingPickupSettlement[]>({
    queryKey: ['manifest', 'pickups'],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<PendingPickupSettlement[]>(
        '/logistics/settlements/pickups', { signal }
      );
      return response.data;
    },
    enabled,
    staleTime: manifestStaleTime,
  });
};

export const usePendingLalamoveSettlements = (enabled = true) => {
  return useQuery<PendingLalamoveSettlement[]>({
    queryKey: ['manifest', 'lalamove'],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<PendingLalamoveSettlement[]>(
        '/logistics/settlements/lalamove', { signal }
      );
      return response.data;
    },
    enabled,
    staleTime: manifestStaleTime,
  });
};

export const useDownpaymentTracker = (enabled = true) => {
  return useQuery<DownpaymentTrackerItem[]>({
    queryKey: ['manifest', 'downpayments'],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get<DownpaymentTrackerItem[]>(
        '/logistics/downpayments', { signal }
      );
      return response.data;
    },
    enabled,
    staleTime: manifestStaleTime,
  });
};

export const useQrSessionStatus = (token: string | null, enabled: boolean = true) => {
  return useQuery<QrSessionStatus>({
    queryKey: ['manifest', 'qr-session', token],
    queryFn: async () => {
      if (!token) throw new Error('Token is required');
      const response = await apiClient.get<QrSessionStatus>(
        `/logistics/settlements/qr-session/${token}`
      );
      return response.data;
    },
    enabled: Boolean(token) && enabled,
    refetchInterval: 2000,
  });
};

const invalidateAllSettlementCaches = async (
  queryClient: ReturnType<typeof useQueryClient>
) => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['riders'] }),
    queryClient.invalidateQueries({ queryKey: ['manifest'] }),
    queryClient.invalidateQueries({ queryKey: ['order'] }),
    queryClient.invalidateQueries({ queryKey: ['orders'] }),
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    queryClient.invalidateQueries({ queryKey: ['logistics'] }),
    queryClient.invalidateQueries({ queryKey: ['expenses'] }),
  ]);
};

export const useCollectRiderShortageMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ orderId, paymentMethod, note }: CollectRiderShortagePayload) => {
      await apiClient.post(`/logistics/rider-shortages/${orderId}/collect`, { paymentMethod, note });
    },
    onSuccess: async (_, { orderId }) => {
      queryClient.setQueryData<RiderShortage[]>(['manifest', 'rider-shortages'], (rows) =>
        rows?.filter((row) => row.orderId !== orderId)
      );
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useCreateQrSessionMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CreateQrSessionPayload) => {
      const response = await apiClient.post<QrSessionStatus>(
        '/logistics/settlements/qr-session',
        payload
      );
      return response.data;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['manifest', 'qr-session', data.token], data);
    },
  });
};

export const useStaffValidateQrMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: StaffValidatePayload) => {
      const response = await apiClient.post<QrSessionStatus>(
        `/logistics/settlements/qr-session/${payload.token}/staff-validate`,
        {
          manualOverrideRiderName: payload.manualOverrideRiderName,
          manualOverrideAmount: payload.manualOverrideAmount,
          actualAmountReceived: payload.actualAmountReceived,
          varianceNote: payload.varianceNote,
          staffName: payload.staffName,
          cashAmount: payload.cashAmount,
          digitalAmount: payload.digitalAmount,
          digitalMethod: payload.digitalMethod,
          digitalReferenceNumber: payload.digitalReferenceNumber,
          logSupportRiderExpense: payload.logSupportRiderExpense,
        }
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useRejectRiderSignatureMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (token: string) => {
      const response = await apiClient.post<QrSessionStatus>(
        `/logistics/settlements/qr-session/${token}/reject`
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useOwnerApproveQrMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: OwnerApprovePayload) => {
      const response = await apiClient.post<QrSessionStatus>(
        `/logistics/settlements/qr-session/${payload.token}/owner-approve`,
        {
          countedAmount: payload.countedAmount,
          ownerUsername: payload.ownerUsername,
          ownerPinOrPassword: payload.ownerPinOrPassword,
        }
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useRevertCustodyMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: number) => {
      const response = await apiClient.post(
        `/logistics/settlements/orders/${orderId}/revert-custody`
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useCounterCollectPickupMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: CounterCollectPickupPayload) => {
      const response = await apiClient.post(
        '/logistics/settlements/counter-collect',
        payload
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useDirectGcashSettlementMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: DirectGcashPayload) => {
      const response = await apiClient.post(
        '/logistics/settlements/direct-gcash',
        payload
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useReleaseLalamoveMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: number) => {
      const response = await apiClient.post(
        `/logistics/settlements/lalamove/${orderId}/release`
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useSettleManualPaymentMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: {
      orderId: number;
      amount: number;
      paymentMethod: string;
      referenceNumber?: string;
    }) => {
      const response = await apiClient.post('/internal/payments/manual', {
        orderId: payload.orderId,
        amount: payload.amount,
        paymentMethod: payload.paymentMethod,
        referenceNumber: payload.referenceNumber?.trim() || undefined,
        referenceId: payload.referenceNumber?.trim() || '',
      });
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export interface ToggleDownpaymentPayload {
  paymentLogId?: number | null;
  orderId: number;
}

export type BulkDpChannelScope = 'All' | 'Digital' | 'Cash';
export type BulkDpRemitRequest = { cutoffDate: string; channelScope: BulkDpChannelScope };
export type BulkDpRemitResult = BulkDpRemitRequest & {
  matchedInstallmentCount: number;
  matchedOrderCount: number;
  totalAmount: number;
  cashAmount: number;
  digitalAmount: number;
};

export function useBulkDpRemitPreview(payload: BulkDpRemitRequest) {
  return useQuery({
    queryKey: ['downpayments', 'bulk-remit-preview', payload],
    queryFn: async ({ signal }) =>
      (await apiClient.post<BulkDpRemitResult>('/logistics/downpayments/bulk-remit/preview', payload, { signal })).data,
    enabled: Boolean(payload.cutoffDate),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export function useBulkDpRemit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: BulkDpRemitRequest) =>
      (await apiClient.post<BulkDpRemitResult>('/logistics/downpayments/bulk-remit', payload)).data,
    onSuccess: async () => {
      await Promise.all([
        invalidateAllSettlementCaches(queryClient),
        queryClient.invalidateQueries({ queryKey: ['downpayments'] }),
      ]);
    },
  });
}

export const useToggleDownpaymentRemittanceMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (payload: ToggleDownpaymentPayload | number) => {
      const isObj = typeof payload === 'object' && payload !== null;
      const paymentLogId = isObj ? payload.paymentLogId : null;
      const orderId = isObj ? payload.orderId : payload;

      if (paymentLogId != null) {
        const response = await apiClient.post<DownpaymentTrackerItem>(
          `/logistics/downpayments/logs/${paymentLogId}/toggle-remittance`
        );
        return response.data;
      }
      const response = await apiClient.post<DownpaymentTrackerItem>(
        `/logistics/downpayments/${orderId}/verify`
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};

export const useVerifyDigitalSettlementMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderId: number) => {
      const response = await apiClient.post<VerifyDigitalSettlementResponse>(
        `/logistics/settlements/orders/${orderId}/verify-digital`
      );
      return response.data;
    },
    onSuccess: async () => {
      await invalidateAllSettlementCaches(queryClient);
    },
  });
};
