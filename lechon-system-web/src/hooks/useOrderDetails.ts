import { useQuery } from "@tanstack/react-query";
import apiClient from '../services/apiClient';
import type { PaymentChannelTotalDto } from "./useOrdersDirectory";

interface OrderDetailCategoryDto {
  id: number;
  name: string;
  basePrice: number;
  minimumWeightKg: number;
  maximumWeightKg: number;
}

interface OrderDetailItemDto {
  id: number;
  orderId: number;
  itemCategoryId: number;
  fulfilledItemCategoryId: number | null;
  fulfilledCategoryName: string | null;
  fulfilledMinimumWeightKg: number | null;
  fulfilledMaximumWeightKg: number | null;
  quantity: number;
  price: number;
  totalPrice: number;
  itemCategory: OrderDetailCategoryDto | null;
  fulfilledItemCategory: OrderDetailCategoryDto | null;
}

export interface PaymentLogDto extends PaymentChannelTotalDto {
  id: number;
  status: string;
  gatewayReferenceId: string;
  referenceNumber: string;
  createdAt: string;
  recordedBy: string | null;
  isVoided: boolean;
  voidedAt: string | null;
  voidedBy: string | null;
  voidReason: string | null;
}

interface OrderDetailsDto {
  requiresRoastItemReview: boolean;
  id: number;
  orderReference: string;
  isDraft: boolean;
  isTimeTbd: boolean;
  customerName: string;
  facebookName: string | null;
  contactNumber: string;
  source: string;
  eventType: string | null;
  deliveryAddress: string | null;
  location?: string;
  landmark: string | null;
  remarks: string | null;
  price: number;
  addOns: string | null;
  deliveryFee: number;
  downpayment: number;
  downpaymentMethod: string;
  freebiesSummary: string | null;
  freebiesConfigJson: string | null;
  promoPackageCode: string | null;
  promoPackageLabel: string | null;
  editSnapshot: {
    isTentativeDraft: boolean;
    freebiesSummary: string | null;
    freebiesConfigJson: string | null;
    promoPackageLabel: string | null;
  } | null;
  discount: number;
  grandTotal: number;
  balanceDue: number;
  riderFeeSettledAtDoor: number;
  isTrustedCustomer: boolean;
  needsDownpayment: boolean;
  targetDeliveryTime: string | null;
  riderDepartureTime: string | null;
  kitchenBranch: string;
  kitchenBatchCode: string | null;
  capacityOverrideApproved: boolean;
  capacityOverrideReason: string | null;
  isDeliveryDetailsConfirmed: boolean;
  isCancelled: boolean;
  cancellationReason: string | null;
  isPriceWaived: boolean;
  createdBy: string;
  assistedByAdmin: string | null;
  createdAt: string;
  updatedAt: string | null;
  fulfillment: number;
  routingStatus: string;
  deliveryTripId: number | null;
  assignedRiderName: string | null;
  assignedRiderPhone: string | null;
  supportRiderName: string | null;
  supportRiderFee: number;
  supportRiderHeads: number;
  supportRiderExpenseLogged: boolean;
  customerProfileId: number | null;
  customerTotalOrdersCount: number;
  customerPreferences: string | null;
  customerComplaintHistory: string | null;
  settlementCustodyStatus: string;
  heldByStaffAmount: number | null;
  heldPaymentMethod: string | null;
  digitalTransferMethod: string | null;
  digitalTransferAmount: number | null;
  digitalReferenceNote: string | null;
  expectedNetRemittance: number;
  riderSignedBy: string | null;
  riderRemittedAmount: number | null;
  remittanceVariance: number;
  remittanceVarianceNote: string | null;
  riderShortageCollected: boolean;
  riderShortageCollectedAt: string | null;
  riderShortageCollectedBy: string | null;
  isOwnerConfirmed: boolean;
  ownerConfirmedAt: string | null;
  ownerConfirmedBy: string | null;
  orderItems: OrderDetailItemDto[];
  paymentLogs: PaymentLogDto[];
  paymentChannelsSummary: PaymentChannelTotalDto[];
}

export const useOrderDetails = (orderId: number | null) => {
    return useQuery({
        // We create a unique cache key for EVERY specific order we click
        queryKey: ["order", orderId],

        // The actual network request to your C# backend
        queryFn: async () => {
            const { data } = await apiClient.get<OrderDetailsDto>(`/orders/${orderId}`);
            return data;
        },

        // THE SAFETY SWITCH: Only run this query if orderId is NOT null
        enabled: !!orderId,
    });
};