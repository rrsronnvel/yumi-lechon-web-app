import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import apiClient from "@/services/apiClient";

export interface SalesAdmin {
  id: number;
  name: string;
  aliasesCsv: string | null;
  isActive: boolean;
  sortOrder: number;
}

type SalesAdminInput = Omit<SalesAdmin, "id">;

export function useSalesAdmins(enabled = true) {
  return useQuery({
    queryKey: ["sales-admins"],
    enabled,
    queryFn: async () => (await apiClient.get<SalesAdmin[]>("/cms/sales-admins")).data,
  });
}

export function useSaveSalesAdmin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, deactivate, ...input }: SalesAdminInput & { id?: number; deactivate?: boolean }) => {
      if (id == null) {
        await apiClient.post("/cms/sales-admins", input);
      } else if (deactivate) {
        await apiClient.delete(`/cms/sales-admins/${id}`);
      } else {
        await apiClient.put(`/cms/sales-admins/${id}`, input);
      }
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sales-admins"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
      ]);
    },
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
      queryClient.setQueryData<Record<string, unknown>>(["order", orderId], (order) =>
        order ? { ...order, assistedByAdmin: result.assistedByAdmin } : order,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["order", orderId] }),
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
      ]);
    },
  });
}
