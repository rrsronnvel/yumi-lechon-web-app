import { useQuery } from "@tanstack/react-query";
import apiClient from "@/services/apiClient";

export interface PaymentChannelTotalDto {
  paymentMethod: string;
  amount: number;
}

export interface OrderDirectoryItemDto {
  quantity: number;
  categoryName: string;
  minimumWeightKg: number;
  maximumWeightKg: number;
  fulfilledCategoryName?: string | null;
  isRoastItem: boolean;
  customWeightDisplay?: string | null;
}

export interface OrderDirectoryDto {
  createdAt?: string;
  id: number;
  orderReference?: string;
  isDraft?: boolean;
  isTimeTbd?: boolean;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  eventType?: string | null;
  contactNumber: string;
  deliveryAddress?: string | null;
  landmark?: string | null;
  remarks?: string | null;
  fulfillment: number; // 0 = Pickup, 1 = Delivery, 2 = Lalamove
  routingStatus: string; // "Unassigned", "Assigned", "Delivered"
  targetDeliveryTime?: string | null;
  riderDepartureTime?: string | null;
  itemsCount?: number;
  hasRoastItems?: boolean;
  items?: OrderDirectoryItemDto[];
  grandTotal: number;
  downpayment: number;
  downpaymentMethod: string;
  freebiesSummary?: string | null;
  freebiesConfigJson?: string | null;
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
  riderName?: string | null;
  isRemittedToOwner?: boolean;
  isOwnerConfirmed: boolean;
  ownerConfirmedAt?: string | null;
  ownerConfirmedBy?: string | null;
  paymentChannelsSummary: PaymentChannelTotalDto[];
}

export const useOrdersDirectory = (
  searchTerm: string = "",
  filterTab: string = "upcoming",
  selectedDate: string = ""
) => {
  return useQuery<OrderDirectoryDto[]>({
    queryKey: ["orders", "directory", { searchTerm, filterTab, selectedDate }],
    queryFn: async () => {
      const response = await apiClient.get("/orders/directory", {
        params: {
          searchTerm: searchTerm.trim() || undefined,
          filterTab: filterTab || undefined,
          date: filterTab === "created-date" ? undefined : selectedDate || undefined,
          createdDate: filterTab === "created-date" ? selectedDate || undefined : undefined,
        },
      });
      return response.data;
    },
    staleTime: 1000 * 30, // 30 seconds
  });
};
