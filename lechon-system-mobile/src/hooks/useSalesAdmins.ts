import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '../services/apiClient';
import type { OrderDetailsDto } from './useOrders';

interface SalesAdmin {
  id: number;
  name: string;
  aliasesCsv: string | null;
  isActive: boolean;
}

export function useSalesAdmins() {
  return useQuery({
    queryKey: ['sales-admins'],
    queryFn: async () => (await apiClient.get<SalesAdmin[]>('/cms/sales-admins')).data,
  });
}

export function useUpdateAssistedAdmin(orderId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (assistedByAdmin: string | null) =>
      (await apiClient.patch<{ assistedByAdmin: string | null }>(`/orders/${orderId}/assisted-admin`, {
        assistedByAdmin,
      })).data,
    onSuccess: async (result) => {
      queryClient.setQueryData<OrderDetailsDto>(['orders', 'details', orderId], (order) =>
        order ? { ...order, assistedByAdmin: result.assistedByAdmin } : order,
      );
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}
