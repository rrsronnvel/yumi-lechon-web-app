import { useQuery } from '@tanstack/react-query';
import apiClient from '../services/apiClient';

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
  status: 'open' | 'limited' | 'full';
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

export function useOrderCalendarQuery(year: number, month: number, enabled = true) {
  return useQuery({
    queryKey: ['dashboard', 'order-calendar', year, month],
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<OrderCalendarMonth>('/dashboard/order-calendar', {
          params: { year, month },
          signal,
        })
      ).data,
    enabled: enabled && year >= 1 && year <= 9999 && month >= 1 && month <= 12,
    staleTime: 30_000,
    retry: 1,
  });
}
