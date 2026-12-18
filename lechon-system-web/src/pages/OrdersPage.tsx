import { hasRole, roleAccess } from "@/utils/roles";
import { isAxiosError } from "axios";
import { formatCreatedTime, getCreatedOrderTally, matchesCreatedOrderSearch } from "@/utils/createdOrders";
import { useState, useEffect, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useDebounce } from "@/hooks/useDebounce";
import {
  useOrdersDirectory,
  OrderDirectoryDto,
} from "@/hooks/useOrdersDirectory";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Plus, Search } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import EditOrderForm from "@/components/ui/orders/EditOrderForm";
import { Button } from "@/components/ui/button";
import OrderForm from "@/components/ui/orders/OrderForm";
import { useOrderDetails, type PaymentLogDto } from "@/hooks/useOrderDetails";
import { useVoidPaymentMutation } from "@/hooks/useVoidPayment";
import { useLogPayment } from "@/hooks/useLogPayment";
import { useOrderAuditLogs } from "@/hooks/useOrderAuditLogs";
import { isCashInStaffCustody } from "@/hooks/useManifest";
import { needsDownpayment } from "@/utils/orderAttention";
import { useUpdateCustomerNotesMutation } from "@/hooks/useCustomers";
import { toast } from "sonner";
import { WalkInBadge } from "@/components/WalkInBadge";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import apiClient from "@/services/apiClient";
import { useAuth } from "@/context/AuthContext";
import { useConfirmOwnerOrderMutation } from "@/hooks/useDashboard";
import { RiderAssignmentDialog } from "@/components/ui/orders/RiderAssignmentDialog";
import { RiderRemittanceDetails } from "@/components/manifest/RiderRemittanceDetails";
import { backupRiderLabel, peso } from "@/utils/splitMoto";
import {
  generateBookingConfirmation,
  TemplateOrderData,
} from "@/utils/messengerTemplates";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useDeliveryPricing } from "@/hooks/useCms";
import { usePromos } from "@/hooks/usePromos";
import { getHeavyweightSize } from "@/utils/heavyweightSizes";
import {
  type BellyFreebieSource,
  formatPromoBadge,
  parsePromoCustomization,
  parsePromoSplits,
  resolveDossierPromoPills,
  resolveOrderFreebiesSummary,
} from "@/utils/freebiesHelper";
import { resolveDisplayedBalanceDue } from "@/utils/orderBalance";
import { formatPhilippineTimestamp } from "@/utils/philippineTimestamp";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const PRESET_CANCEL_REASONS = [
  "Customer Change of Mind",
  "Event Postponed",
  "Weather / Flooded Access",
  "Duplicate Entry",
];

const ORDERS_PER_PAGE = 30;

const philippineDateFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const formatLocalDate = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const formatPhilippineDateKey = (value: Date | string): string => {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) {
    return value.slice(0, 10);
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  const parts = philippineDateFormatter.formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};

const philippineDateFromNow = (days = 0): string =>
  formatPhilippineDateKey(new Date(Date.now() + days * 86_400_000));

const hasValidTargetDate = (order: Pick<OrderDirectoryDto, "targetDeliveryTime">): boolean => {
  if (!order.targetDeliveryTime) return false;
  const dateKey = formatPhilippineDateKey(order.targetDeliveryTime);
  const year = Number(dateKey.slice(0, 4));
  return Boolean(dateKey) && Number.isFinite(year) && year >= 2025;
};

const getDaysUntilDelivery = (targetDeliveryTime?: string | Date | null): number => {
  if (!targetDeliveryTime) return 999;
  const targetKey = formatPhilippineDateKey(targetDeliveryTime);
  const todayKey = philippineDateFromNow(0);
  const targetDate = new Date(`${targetKey}T00:00:00Z`).getTime();
  const todayDate = new Date(`${todayKey}T00:00:00Z`).getTime();
  return Math.round((targetDate - todayDate) / 86_400_000);
};

const shiftDate = (date: string, days: number) => {
  const anchor = date ? new Date(`${date}T12:00:00`) : new Date();
  anchor.setDate(anchor.getDate() + days);
  return formatLocalDate(anchor);
};

export default function OrdersPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { isOwner, user } = useAuth();
  const confirmOwnerMutation = useConfirmOwnerOrderMutation();
  const { data: deliveryPricing } = useDeliveryPricing();
  const [filterTab, setFilterTab] = useState("upcoming");
  const [balanceSubFilter, setBalanceSubFilter] = useState<'due-today' | 'drawer' | 'future' | 'all'>('due-today');
  const [rawSearch, setRawSearch] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [createdDate, setCreatedDate] = useState("");
  const isCreatedView = filterTab === "created-date";
  const creationDay = createdDate || philippineDateFromNow();
  const [heavyweightOnly, setHeavyweightOnly] = useState(false);
  const debouncedSearch = useDebounce(rawSearch, 300);

  const { data: orders, isLoading } = useOrdersDirectory(
    isCreatedView ? "" : debouncedSearch,
    filterTab,
    isCreatedView ? creationDay : selectedDate,
  );

  const { data: draftOrders } = useOrdersDirectory("", "drafts");
  const draftsCount = draftOrders?.length ?? 0;
  const createdTally = useMemo(() => getCreatedOrderTally(isCreatedView ? orders ?? [] : []), [isCreatedView, orders]);
  const filteredOrders = useMemo(() => orders?.filter(order =>
    (!isCreatedView || matchesCreatedOrderSearch(order, debouncedSearch)) &&
    (!heavyweightOnly || order.items?.some(item => getHeavyweightSize(item.fulfilledCategoryName || item.categoryName)))),
  [orders, heavyweightOnly, isCreatedView, debouncedSearch]);

  // Reset sub-filter when leaving balance-due tab
  useEffect(() => {
    if (filterTab !== "balance-due") {
      setBalanceSubFilter("due-today");
    }
  }, [filterTab]);

  // Dynamic calculation for Balance Due custody counts
  const unpaidOrders = useMemo(() => {
    return (filteredOrders || []).filter(
      (o) =>
        (Number(o.balanceDue || 0) > 0 ||
          isCashInStaffCustody(o.settlementCustodyStatus)) &&
        !o.isCancelled,
    );
  }, [filteredOrders]);

  const custodyCounts = useMemo(() => {
    const todayDatePh = philippineDateFromNow();
    let dueToday = 0;
    let drawer = 0;
    let future = 0;

    unpaidOrders.forEach((o) => {
      const isDrawer =
        isCashInStaffCustody(o.settlementCustodyStatus) && !o.isRemittedToOwner;
      if (isDrawer) {
        drawer++;
        return;
      }

      const orderDatePh = o.targetDeliveryTime
        ? formatPhilippineDateKey(o.targetDeliveryTime)
        : "";

      if (!orderDatePh || orderDatePh <= todayDatePh) {
        dueToday++;
      } else {
        future++;
      }
    });

    return {
      all: unpaidOrders.length,
      dueToday,
      drawer,
      future,
    };
  }, [unpaidOrders]);

  const displayedOrders = useMemo(() => {
    if (!filteredOrders) return [];
    if (filterTab === "upcoming") {
      const todayDatePh = philippineDateFromNow();
      return filteredOrders.filter(
        (order) =>
          !order.isCancelled &&
          hasValidTargetDate(order) &&
          formatPhilippineDateKey(order.targetDeliveryTime!) >= todayDatePh,
      );
    }
    if (filterTab !== "balance-due") return filteredOrders;

    if (balanceSubFilter === "all") return unpaidOrders;

    const todayDatePh = philippineDateFromNow();
    return unpaidOrders.filter((o) => {
      const isDrawer =
        isCashInStaffCustody(o.settlementCustodyStatus) && !o.isRemittedToOwner;
      if (balanceSubFilter === "drawer") {
        return isDrawer;
      }
      const orderDatePh = o.targetDeliveryTime
        ? formatPhilippineDateKey(o.targetDeliveryTime)
        : "";
      if (balanceSubFilter === "due-today") {
        return !isDrawer && (!orderDatePh || orderDatePh <= todayDatePh);
      }
      if (balanceSubFilter === "future") {
        return !isDrawer && orderDatePh > todayDatePh;
      }
      return true;
    });
  }, [filteredOrders, filterTab, balanceSubFilter, unpaidOrders]);

  const filterKey = JSON.stringify([rawSearch, filterTab, heavyweightOnly, selectedDate, creationDay, balanceSubFilter]);
  const [pagination, setPagination] = useState({ filterKey, limit: ORDERS_PER_PAGE });
  if (pagination.filterKey !== filterKey) {
    setPagination({ filterKey, limit: ORDERS_PER_PAGE });
  }
  const visibleLimit = pagination.filterKey === filterKey ? pagination.limit : ORDERS_PER_PAGE;
  const visibleOrders = useMemo(() => displayedOrders.slice(0, visibleLimit), [displayedOrders, visibleLimit]);

  const paymentChannelTotals = useMemo(() => {
    const totals: Record<string, number> = {
      Cash: 0,
      GCash: 0,
      Maya: 0,
      "Bank Transfer": 0,
    };
    displayedOrders.forEach((order) => {
      (order.paymentChannelsSummary || []).forEach((channel) => {
        if (channel.paymentMethod in totals) {
          totals[channel.paymentMethod] += Number(channel.amount) || 0;
        }
      });
    });
    return totals;
  }, [displayedOrders]);

  const [selectedOrder, setSelectedOrder] = useState<OrderDirectoryDto | null>(
    null
  );
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isCancelDialogOpen, setIsCancelDialogOpen] = useState(false);
  const [cancellationReason, setCancellationReason] = useState("");
  const [isNotesEditorOpen, setIsNotesEditorOpen] = useState(false);
  const [isRiderAssignmentOpen, setIsRiderAssignmentOpen] = useState(false);
  const [draftPreferences, setDraftPreferences] = useState("");
  const [draftComplaints, setDraftComplaints] = useState("");
  const paymentMutation = useLogPayment();
  const voidPaymentMutation = useVoidPaymentMutation();
  const updateCustomerNotesMutation = useUpdateCustomerNotesMutation();

  const { data: orderDetails, isLoading: isDetailsLoading } = useOrderDetails(
    selectedOrder?.id || null
  );

  const { data: auditLogs, isLoading: isAuditLoading } = useOrderAuditLogs(
    selectedOrder?.id || null
  );
  const detailCustodyStatus = orderDetails?.settlementCustodyStatus || selectedOrder?.settlementCustodyStatus || "Uncollected";
  const detailHasCashCustody = isCashInStaffCustody(detailCustodyStatus);
  const { data: promos } = usePromos(Boolean(orderDetails?.promoPackageCode));
  const backupLabel = orderDetails ? backupRiderLabel(orderDetails, "settlement") : null;
  const promoPackage = promos?.find((promo) => promo.code === orderDetails?.promoPackageCode);
  const promoCustomization = useMemo(
    () => parsePromoCustomization(orderDetails?.freebiesConfigJson),
    [orderDetails?.freebiesConfigJson],
  );
  const promoSplits = useMemo(
    () => parsePromoSplits(orderDetails?.freebiesConfigJson),
    [orderDetails?.freebiesConfigJson],
  );
  const isDiscountPromo =
    (promoPackage?.discountAmount ?? 0) > 0 ||
    orderDetails?.promoPackageCode === "DEC_OPT3_LESS_2K" ||
    orderDetails?.promoPackageCode === "REGULAR_LESS_2K" ||
    (promoSplits.length > 0 && promoSplits.every((row) => row.discountAmount > 0));
  const promoBadge = formatPromoBadge(
    orderDetails?.promoPackageCode,
    orderDetails?.promoPackageLabel || promoPackage?.name,
    promoCustomization.customized,
    isDiscountPromo ? (promoPackage?.discountAmount || 2000) : 0,
  );
  const displayedFreebiesSummary = useMemo(() => {
    if (!orderDetails) return null;

    const wholePigCount = (orderDetails.orderItems || []).reduce(
      (total: number, item) =>
        Number(item.itemCategory?.minimumWeightKg) >= 13
          ? total + (Number(item.quantity) || 0)
          : total,
      0,
    );
    const groupedBelly = new Map<number, number>();
    (orderDetails.orderItems || []).forEach((item) => {
      const catName = String(item.itemCategory?.name || "");
      const minW = Number(item.itemCategory?.minimumWeightKg || 0);
      if (!/belly/i.test(catName) && !(minW >= 2 && minW <= 5)) return;
      const nameWeight = Number(catName.match(/([2-5])\s*kg/i)?.[1]);
      const kg = nameWeight || Math.round(minW);
      if (kg < 2 || kg > 5) return;
      groupedBelly.set(kg, (groupedBelly.get(kg) || 0) + (Number(item.quantity) || 0));
    });
    const bellyItems: BellyFreebieSource[] = Array.from(groupedBelly, ([kg, quantity]) => ({
      kg,
      quantity,
    }));

    return resolveOrderFreebiesSummary({
      freebiesSummary: orderDetails.freebiesSummary,
      freebiesConfigJson: orderDetails.freebiesConfigJson,
      promoPackageCode: orderDetails.promoPackageCode,
      promoPackageLabel: orderDetails.promoPackageLabel,
      promoPackage,
      promos,
      wholePigCount,
      bellyItems,
      noFreebiesDiscountPerPig: deliveryPricing?.noFreebiesDiscountPerPig ?? 2000,
    });
  }, [orderDetails, promoPackage, promos, deliveryPricing?.noFreebiesDiscountPerPig]);

  const cancelOrderMutation = useMutation({
    mutationFn: async ({
      orderId,
      reason,
    }: {
      orderId: number;
      reason: string;
    }) => {
      const response = await apiClient.patch(`/orders/${orderId}/cancel`, {
        reason,
      });
      return response.data;
    },
    onSuccess: (_, variables) => {
      setIsCancelDialogOpen(false);
      setCancellationReason("");
      toast.success(`Order #${variables.orderId} has been cancelled.`);
      queryClient.invalidateQueries({ queryKey: ["kitchen-capacity"] });
      queryClient.invalidateQueries({ queryKey: ["schedules"] });
      queryClient.invalidateQueries({ queryKey: ["manifest", "downpayments"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "directory"] });
      queryClient.invalidateQueries({
        queryKey: ["orders", variables.orderId],
      });
      queryClient.invalidateQueries({
        queryKey: ["order", variables.orderId],
      });
      queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (error) => {
      const message = isAxiosError<{ message?: string }>(error) && error.response?.data?.message;
      toast.error(message || "Failed to cancel order.");
    },
  });

  const handleShareDetails = () => {
    if (!orderDetails) return;
    const bookingData: TemplateOrderData = {
      orderNumber: orderDetails.id,
      customerName: orderDetails.customerName || "Customer",
      targetDeliveryTime: orderDetails.targetDeliveryTime,
      fulfillment: Number(orderDetails.fulfillment ?? 1),
      deliveryAddress: orderDetails.deliveryAddress || "",
      landmark: orderDetails.landmark || undefined,
      items: (orderDetails.orderItems || []).map((item) => ({
        categoryName: item.itemCategory?.name || "Lechon Size",
        quantity: item.quantity || 1,
      })),
      freebiesSummary: displayedFreebiesSummary || null,
      subtotal: Number(orderDetails.price || 0),
      deliveryFee: Number(orderDetails.deliveryFee || 0),
      grandTotal: Number(orderDetails.grandTotal || 0),
      downpayment: Number(orderDetails.downpayment || 0),
      balanceDue: Number(
        orderDetails.balanceDue ??
          (Number(orderDetails.grandTotal || 0) -
            Number(orderDetails.downpayment || 0))
      ),
      remarks: orderDetails.remarks || "",
    };

    const text = generateBookingConfirmation(bookingData);
    navigator.clipboard.writeText(text);
    toast.success("Booking receipt copied for Messenger!");
  };

  const [isNewOrderOpen, setIsNewOrderOpen] = useState(false);

  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number | "">("");
  const [paymentMethod, setPaymentMethod] = useState("GCash");
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentAmount2, setPaymentAmount2] = useState<number | "">("");
  const [paymentMethod2, setPaymentMethod2] = useState("Cash");
  const [paymentReference2, setPaymentReference2] = useState("");
  const [paymentToVoid, setPaymentToVoid] = useState<PaymentLogDto | null>(null);
  const [voidReason, setVoidReason] = useState("");

  const handleRowClick = (order: OrderDirectoryDto) => {
    setSelectedOrder(order);
    setIsEditing(false);
    setIsNotesEditorOpen(false);
    setIsSheetOpen(true);
  };

  useEffect(() => {
    const openOrderId = Number(searchParams.get("openOrderId"));
    if (!Number.isFinite(openOrderId) || openOrderId <= 0) return;

    if (filterTab !== "all") setFilterTab("all");
    setHeavyweightOnly(false);
    if (rawSearch !== String(openOrderId)) setRawSearch(String(openOrderId));

    const requestedOrder = orders?.find((order) => order.id === openOrderId);
    if (!requestedOrder) return;

    setSelectedOrder(requestedOrder);
    setIsEditing(false);
    setIsNotesEditorOpen(false);
    setIsSheetOpen(true);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("openOrderId");
    setSearchParams(nextParams, { replace: true });
  }, [filterTab, orders, rawSearch, searchParams, setSearchParams]);

  const renderOrderItemsSummary = (order: OrderDirectoryDto) => {
    const items = order.items || [];
    if (!items || items.length === 0) {
      return <span className="text-stone-400 text-xs">—</span>;
    }

    const wholeLechons: React.ReactNode[] = [];
    const bellies: React.ReactNode[] = [];
    let addOnsCount = 0;

    items.forEach((item, idx) => {
      const heavyweight = getHeavyweightSize(item.fulfilledCategoryName || item.categoryName);
      const isBelly =
        item.categoryName.toLowerCase().includes("belly") ||
        (item.minimumWeightKg >= 2 && item.minimumWeightKg <= 5);
      const isWholeLechon =
        !isBelly && (item.isRoastItem || item.minimumWeightKg >= 13);

      if (isWholeLechon || heavyweight) {
        const isUpgraded =
          Boolean(item.fulfilledCategoryName) &&
          item.fulfilledCategoryName?.trim().toLowerCase() !==
            item.categoryName.trim().toLowerCase();

        if (heavyweight) {
          wholeLechons.push(
            <span
              key={`wl-${idx}`}
              className={cn("inline-flex max-w-full rounded-full border px-1.5 py-0.5 text-xs font-bold", heavyweight.color)}
              title={isUpgraded ? `Upgraded from ${item.categoryName} to ${item.fulfilledCategoryName}` : undefined}
            >
              {item.quantity}x {isUpgraded ? `${item.categoryName} → ${heavyweight.name} (Upgrade)` : heavyweight.name}
            </span>
          );
        } else if (isUpgraded) {
          wholeLechons.push(
            <span
              key={`wl-${idx}`}
              className="bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap inline-flex items-center"
              title={`Upgraded from ${item.categoryName} to ${item.fulfilledCategoryName}`}
            >
              {item.quantity}x {item.categoryName} → {item.fulfilledCategoryName} (Upgrade)
            </span>
          );
        } else {
          wholeLechons.push(
            <span
              key={`wl-${idx}`}
              className="bg-amber-50 text-amber-900 border border-amber-300 font-bold px-1.5 py-0.5 rounded text-xs whitespace-nowrap inline-flex items-center"
            >
              {item.quantity}x {item.categoryName}
            </span>
          );
        }
      } else if (isBelly) {
        bellies.push(
          <span
            key={`belly-${idx}`}
            className="bg-orange-50 text-orange-800 border border-orange-200 font-medium px-1.5 py-0.5 rounded text-xs whitespace-nowrap inline-flex items-center"
          >
            {item.quantity}x {item.categoryName}
          </span>
        );
      } else {
        addOnsCount += item.quantity;
      }
    });

    return (
      <div className="flex flex-wrap items-center gap-1 max-w-[200px] leading-tight">
        {wholeLechons}
        {bellies}
        {addOnsCount > 0 && (
          <span
            className="bg-stone-100 text-stone-600 border border-stone-200 font-medium px-1.5 py-0.5 rounded text-[11px] whitespace-nowrap inline-flex items-center"
            title={`${addOnsCount} extra add-on item${addOnsCount > 1 ? "s" : ""}`}
          >
            + {addOnsCount} Add-on{addOnsCount > 1 ? "s" : ""}
          </span>
        )}
        {wholeLechons.length === 0 && bellies.length === 0 && addOnsCount === 0 && (
          <span className="text-stone-400 text-xs">—</span>
        )}
      </div>
    );
  };

  const renderLocation = (order: OrderDirectoryDto) => {
    const fulfillment = Number(order.fulfillment);
    const address = (order.deliveryAddress || "").trim();

    if (fulfillment === 0) {
      return (
        <Badge
          variant="outline"
          className="bg-slate-50 text-slate-600 border-slate-200 shadow-xs font-normal"
        >
          🏪 Store Pickup
        </Badge>
      );
    }

    if (!address) {
      return (
        <span className="text-xs text-purple-700 font-medium italic flex items-center gap-1">
          📍 Venue TBD / Unset
        </span>
      );
    }

    if (fulfillment === 2) {
      return (
        <div className="flex flex-col items-start gap-1">
          <Badge
            variant="outline"
            className="bg-orange-50 text-orange-700 border-orange-200 text-xs font-medium"
          >
            📦 Lalamove
          </Badge>
          <span
            className="text-xs text-slate-600 line-clamp-2 break-words leading-tight"
            title={address}
          >
            {address || (
              <span className="italic text-slate-400">No Address</span>
            )}
          </span>
        </div>
      );
    }

    // fulfillment === 1 (Delivery) or default
    return (
      <div className="space-y-0.5">
        <span className="text-xs text-slate-700 block line-clamp-2 break-words leading-tight" title={address}>
          {address || (
            <span className="italic text-slate-400">No Address Provided</span>
          )}
        </span>
        {order.landmark && (
          <span className="text-[10.5px] text-amber-800 block line-clamp-1 truncate max-w-full" title={order.landmark}>
            🧭 {order.landmark}
          </span>
        )}
      </div>
    );
  };

  const renderBookedTime = (order: OrderDirectoryDto) => {
    const time = isCreatedView && formatCreatedTime(order.createdAt);
    return time ? <span className="inline-block rounded bg-sky-50 px-1.5 text-[10px] font-bold text-sky-900">Booked {time} PH</span> : null;
  };

  const renderTargetSchedule = (order: OrderDirectoryDto) => {
    if (!order.targetDeliveryTime) {
      return (
        <div className="space-y-0.5">
          <span className="text-xs font-semibold text-purple-700 flex items-center gap-1">
            📅 Date Pending
          </span>
          {order.remarks && (
            <span
              className="font-mono text-[10px] text-stone-500 block truncate max-w-[160px]"
              title={order.remarks}
            >
              {order.remarks}
            </span>
          )}
        </div>
      );
    }

    const targetDate = new Date(order.targetDeliveryTime);
    if (isNaN(targetDate.getTime())) {
      return <span className="text-sm text-purple-700 font-semibold">📅 Date Pending</span>;
    }

    const now = new Date();
    const isToday =
      targetDate.getFullYear() === now.getFullYear() &&
      targetDate.getMonth() === now.getMonth() &&
      targetDate.getDate() === now.getDate();

    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const isTomorrow =
      targetDate.getFullYear() === tomorrow.getFullYear() &&
      targetDate.getMonth() === tomorrow.getMonth() &&
      targetDate.getDate() === tomorrow.getDate();

    const formattedDate = targetDate.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });

    const formattedTime = targetDate.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

    return (
      <div className="space-y-0.5">
        <div className="flex items-center gap-1.5 text-sm font-medium text-slate-900">
          <span>{formattedDate}</span>
          {isToday && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
              Today
            </span>
          )}
          {isTomorrow && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
              Tomorrow
            </span>
          )}
        </div>
        {order.isTimeTbd ? (
          <Badge className="bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-100 text-[10px]">
            🕒 Time TBD
          </Badge>
        ) : (
          <div className="text-xs font-medium text-slate-700">
            {formattedTime}
          </div>
        )}
      </div>
    );
  };

  const renderCustodyBadge = (order: OrderDirectoryDto) => {
    if (isCashInStaffCustody(order.settlementCustodyStatus)) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded font-sans">
          🟡 In Drawer
        </span>
      );
    }
    if (
      Number(order.fulfillment) === 1 &&
      (order.routingStatus === "Assigned" || order.routingStatus === "OutForDelivery")
    ) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-sans">
          🛵 Road Cash
        </span>
      );
    }
    const targetMidnight = order.targetDeliveryTime
      ? new Date(order.targetDeliveryTime).setHours(0, 0, 0, 0)
      : 0;
    const todayMidnight = new Date().setHours(0, 0, 0, 0);
    if (targetMidnight > todayMidnight) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded font-sans">
          📅 Advance
        </span>
      );
    }
    if (Number(order.fulfillment) === 0) {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded font-sans">
          🏪 Store Pickup
        </span>
      );
    }
    return null;
  };

  const renderFinancialGrid = (order: OrderDirectoryDto) => {
    if (order.isDraft) {
      return (
        <div className="tabular-nums font-mono text-right space-y-0.5">
          <div className="font-bold text-purple-900 text-sm">
            Est. ₱{Number(order.grandTotal || 0).toLocaleString()}
          </div>
          <div>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-stone-100 text-stone-600 border border-stone-200">
              ₱{Number(order.downpayment || 0).toLocaleString()} DP
            </span>
          </div>
        </div>
      );
    }

    const isInStaffDrawer = isCashInStaffCustody(order.settlementCustodyStatus);
    const isPaid = Number(order.balanceDue || 0) <= 0;
    return (
      <div className="tabular-nums font-mono text-right space-y-0.5">
        <div className="font-bold text-slate-900 text-xs sm:text-sm">
          ₱{Number(order.grandTotal || 0).toLocaleString()}
        </div>
        <div className="text-xs font-medium">
          {isInStaffDrawer ? (
            <div className="text-amber-700 font-semibold text-[11px] leading-tight">
              <span>🟡 {peso(order.heldByStaffAmount ?? order.balanceDue)} In Drawer</span>
              <span className="block text-[10px] text-amber-600 font-normal font-sans">
                ({order.heldPaymentMethod || "Cash"})
              </span>
            </div>
          ) : isPaid ? (
            <span className="text-emerald-700">🟢 Paid in Full</span>
          ) : (
            <div className="flex flex-col items-end gap-1">
              <span className="text-red-600 font-semibold">
                🔴 ₱{Number(order.balanceDue || 0).toLocaleString()} Due
              </span>
              {renderCustodyBadge(order)}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderStatus = (order: OrderDirectoryDto) => {
    if (order.isDraft) {
      return (
        <Badge
          variant="outline"
          className={cn(
            "font-medium",
            hasValidTargetDate(order)
              ? "bg-amber-100 text-amber-900 border-amber-300"
              : "bg-purple-100 text-purple-800 border-purple-300",
          )}
        >
          ⚠️ Incomplete Draft
        </Badge>
      );
    }

    if (order.isCancelled) {
      return (
        <Badge
          variant="outline"
          className="bg-red-50 text-red-700 border-red-200 font-medium"
        >
          🛑 Cancelled
        </Badge>
      );
    }

    if (isCashInStaffCustody(order.settlementCustodyStatus)) {
      return (
        <Badge
          variant="outline"
          className="bg-amber-50 text-amber-800 border-amber-300 font-semibold"
        >
          {Number(order.fulfillment) === 0 ? "Picked Up" : "Delivered"}
        </Badge>
      );
    }

    if (!order.isOwnerConfirmed) {
      return (
        <Badge
          variant="outline"
          className="bg-amber-100 text-amber-900 border-amber-300 font-semibold"
        >
          ⏳ Needs Owner Review
        </Badge>
      );
    }

    const status = (order.routingStatus || "").trim();
    if (status === "Assigned") {
      return (
        <Badge
          variant="outline"
          className="bg-blue-50 text-blue-700 border-blue-200 font-medium"
        >
          🛵 Assigned
        </Badge>
      );
    }
    if (status === "Delivered") {
      return (
        <Badge
          variant="outline"
          className="bg-emerald-50 text-emerald-700 border-emerald-200 font-medium"
        >
          🟢 Delivered
        </Badge>
      );
    }
    return (
      <Badge
        variant="outline"
        className="bg-slate-50 text-slate-700 border-slate-200 font-medium"
      >
        ⚪ Unassigned
      </Badge>
    );
  };

  const renderDataGrid = () => (
    <Card className="overflow-hidden rounded-xl border border-stone-200/90 bg-white shadow-sm">
      <CardHeader className="flex flex-col items-start justify-between gap-2 border-b border-stone-200 bg-stone-50/80 px-4 py-3 sm:flex-row sm:items-center">
        <CardTitle className="text-sm font-semibold text-stone-900">
          Order Directory Records
        </CardTitle>
        <div aria-live="polite" className="text-xs font-mono font-medium text-stone-600 bg-white px-2.5 py-1 rounded-md border border-stone-200 shadow-2xs">
          Showing{" "}
          <strong className="text-stone-900">{visibleOrders.length}</strong> of {displayedOrders.length} orders
        </div>
      </CardHeader>
      <CardContent className="w-full p-0">
        <div className="block space-y-3 p-3 md:hidden">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-stone-500">
              <div className="h-6 w-6 animate-spin rounded-full border-b-2 border-[#C81E1E]" />
              Loading orders...
            </div>
          ) : displayedOrders.length === 0 ? (
            <div className="py-12 text-center">
              <p className="font-medium text-stone-700">No orders found.</p>
              <p className="mt-1 text-xs text-stone-400">Try adjusting your search terms or active tab filter.</p>
            </div>
          ) : (
            visibleOrders.map((order) => {
              const daysUntilDelivery = getDaysUntilDelivery(order.targetDeliveryTime);
              const isNoDp = needsDownpayment(order);
              const isCriticalNoDp = isNoDp && daysUntilDelivery <= 2;
              const isTimeAlert = Boolean(
                order.isTimeTbd ||
                !hasValidTargetDate(order) ||
                (Number(order.fulfillment) === 1 && !order.deliveryAddress?.trim()),
              );
              const location = Number(order.fulfillment) === 0
                ? "🏪 Store Pickup"
                : `${Number(order.fulfillment) === 2 ? "📦 Lalamove • " : "📍 "}${order.deliveryAddress?.trim() || "Venue TBD / Unset"}`;

              return (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => handleRowClick(order)}
                  className={cn(
                    "w-full rounded-xl border bg-white p-4 text-left shadow-sm transition-colors",
                    isCriticalNoDp
                      ? "border-rose-400 bg-rose-50/50"
                      : isNoDp
                        ? "border-orange-300 bg-orange-50/30"
                        : isTimeAlert
                          ? "border-amber-300 bg-amber-50/30"
                          : "border-stone-200",
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-black text-stone-950">
                        #{order.orderReference || order.id}
                      </span>
                      {renderStatus(order)}
                      {isNoDp && (
                        <span className={cn(
                          "rounded border px-2 py-0.5 text-[10px] font-black",
                          isCriticalNoDp
                            ? "border-rose-500 bg-rose-100 text-rose-950"
                            : "border-orange-300 bg-orange-100 text-orange-950",
                        )}>
                          ⚠️ NO DP
                        </span>
                      )}
                    </div>
                    {order.hasRecentEdits && (
                      <span className="shrink-0 text-[10px] font-bold text-amber-800">✏️ Edited</span>
                    )}
                  </div>

                  <div className="mt-3 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-base font-black text-stone-950">{order.customerName}</span>
                      {order.isTrustedCustomer && <span className="text-xs font-bold text-amber-800">👑 VIP</span>}
                    </div>
                    <p className="font-mono text-xs text-stone-600">📞 {order.contactNumber || "N/A"}</p>
                    {order.facebookName && <p className="text-xs text-blue-700">💬 {order.facebookName}</p>}
                    <div className="pt-1 [&>div]:max-w-none">{renderOrderItemsSummary(order)}</div>
                  </div>

                  <div className="mt-3 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-stone-500">Location</p>
                    <p className="mt-1 whitespace-normal break-words text-sm leading-5 text-stone-800">{location}</p>
                    {order.landmark && <p className="mt-1 whitespace-normal break-words text-xs text-amber-800">🧭 {order.landmark}</p>}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3 border-t border-stone-200 pt-3">
                    <div className="min-w-0">{renderTargetSchedule(order)}{renderBookedTime(order)}</div>
                    <div className="min-w-0 text-right">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-stone-500">Total / Balance</p>
                      <p className="mt-1 font-mono text-sm font-black text-stone-950">₱{Number(order.grandTotal || 0).toLocaleString()}</p>
                      <p className={cn(
                        "font-mono text-xs font-bold",
                        Number(order.balanceDue || 0) > 0 ? "text-rose-700" : "text-emerald-700",
                      )}>
                        {Number(order.balanceDue || 0) > 0
                          ? `₱${Number(order.balanceDue).toLocaleString()} Due`
                          : "Paid in Full"}
                      </p>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="hidden w-full overflow-x-auto [-webkit-overflow-scrolling:touch] md:block">
        <Table className="table-fixed w-full border-collapse">
          <colgroup>
            <col className="w-[13%]" />
            <col className="w-[18%]" />
            <col className="w-[14%]" />
            <col className="w-[16%]" />
            <col className="w-[14%]" />
            <col className="w-[13%]" />
            <col className="w-[12%]" />
          </colgroup>
          <TableHeader>
            <TableRow className="bg-stone-100/70 border-b border-stone-200">
              <TableHead className="text-stone-600 font-semibold uppercase tracking-wider text-xs px-2.5">Order</TableHead>
              <TableHead className="text-stone-600 font-semibold uppercase tracking-wider text-xs px-2.5">Customer</TableHead>
              <TableHead className="text-stone-600 font-semibold uppercase tracking-wider text-xs px-2.5">Items / Sizes</TableHead>
              <TableHead className="text-stone-600 font-semibold uppercase tracking-wider text-xs px-2.5">Location</TableHead>
              <TableHead className="text-stone-600 font-semibold uppercase tracking-wider text-xs px-2.5">Target Schedule</TableHead>
              <TableHead className="text-right text-stone-600 font-semibold uppercase tracking-wider text-xs px-2.5">Total / Balance</TableHead>
              <TableHead className="text-stone-600 font-semibold uppercase tracking-wider text-xs px-2.5">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-12 text-stone-500">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-[#C81E1E]"></div>
                    <span className="text-sm">Loading orders...</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : displayedOrders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-12 text-stone-500">
                  <div className="flex flex-col items-center justify-center gap-1">
                    <p className="font-medium text-stone-700">No orders found.</p>
                    <p className="text-xs text-stone-400">
                      Try adjusting your search terms or active tab filter.
                    </p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              visibleOrders.map((order) => {
                const isTimeAlert = Boolean(
                  order.isTimeTbd ||
                  !order.targetDeliveryTime ||
                  (Number(order.fulfillment) === 1 && !order.deliveryAddress?.trim())
                );

                const daysUntilDelivery = getDaysUntilDelivery(order.targetDeliveryTime);
                const isNoDp = needsDownpayment(order);

                const isCriticalNoDp = isNoDp && daysUntilDelivery <= 2;
                const isAdvanceNoDp = isNoDp && daysUntilDelivery > 2;

                const rowAccentClass = isCriticalNoDp
                  ? "bg-rose-50/60 hover:bg-rose-100/60 border-l-4 border-l-rose-500"
                  : isAdvanceNoDp
                  ? "bg-orange-50/30 hover:bg-orange-100/40 border-l-4 border-l-orange-400"
                  : isTimeAlert
                  ? "bg-amber-50/30 hover:bg-amber-100/50 border-l-4 border-l-amber-400"
                  : "hover:bg-amber-50/40";

                return <TableRow
                  key={order.id}
                  className={cn(
                    "cursor-pointer transition-colors border-b border-stone-100",
                    rowAccentClass,
                  )}
                  onClick={() => handleRowClick(order)}
                >
                  {/* Order Column */}
                  <TableCell className="whitespace-normal break-words align-top px-2.5 py-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-bold text-stone-900 text-xs sm:text-sm">
                          #{order.orderReference || order.id}
                        </span>
                        {order.hasRecentEdits && (
                          <Badge
                            variant="outline"
                            className="bg-amber-50 text-amber-800 border-amber-300 font-medium text-[10px] h-4.5 px-1.5"
                          >
                            ✏️ Edited
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {isTimeAlert && (
                          <span className="bg-amber-100 text-amber-900 border border-amber-300 font-semibold px-1.5 py-0.5 rounded text-[10px] sm:text-[10.5px] inline-flex items-center">
                            ⏳ TIME TBD
                          </span>
                        )}
                        {isAdvanceNoDp && (
                          <span
                            className="bg-orange-100 text-orange-900 border border-orange-300 font-medium px-1.5 py-0.5 rounded text-[10px] sm:text-[10.5px] inline-flex items-center"
                            title="Advance deposit pending"
                          >
                            ⚠️ PENDING DP
                          </span>
                        )}
                        {isCriticalNoDp && (
                          <span
                            className="bg-rose-100 text-rose-900 border border-rose-500 font-bold px-1.5 py-0.5 rounded text-[10px] sm:text-[10.5px] inline-flex items-center animate-pulse"
                            title="Critical: Delivery within 48h (Confirm or Cancel)"
                          >
                            🚨 URGENT: NO DP
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-stone-500 font-normal">
                        by {order.createdBy || "System"}
                      </div>
                    </div>
                  </TableCell>

                  {/* Customer Column */}
                  <TableCell className="whitespace-normal break-words align-top px-2.5 py-2.5">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-medium text-stone-900 text-xs sm:text-sm line-clamp-1" title={order.customerName}>
                          {order.customerName}
                        </span>
                        <WalkInBadge
                          source={order.source}
                          customerName={order.customerName}
                          facebookName={order.facebookName}
                        />
                        <PersonalFbBadge source={order.source} />
                        {order.isTrustedCustomer && (
                          <Badge
                            variant="outline"
                            className="bg-gradient-to-r from-orange-100 to-amber-100 text-amber-800 border-amber-300 font-bold text-[10px] h-4.5 px-1.5 uppercase tracking-wider shadow-2xs"
                          >
                            👑 VIP
                          </Badge>
                        )}
                        {order.eventType && (
                          <Badge
                            variant="outline"
                            className="bg-stone-50 text-stone-600 border-stone-200 text-[10px] h-4 px-1"
                          >
                            🎉 {order.eventType}
                          </Badge>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-stone-500 flex flex-wrap items-center gap-1.5">
                        <span>{order.contactNumber || "N/A"}</span>
                        {order.facebookName && (
                          <span className="text-blue-700 font-sans truncate max-w-[130px]" title={order.facebookName}>
                            • 💬 {order.facebookName}
                          </span>
                        )}
                      </div>
                    </div>
                  </TableCell>

                  {/* Items / Sizes Column */}
                  <TableCell className="whitespace-normal break-words align-top px-2.5 py-2.5">
                    {renderOrderItemsSummary(order)}
                  </TableCell>

                  {/* Location Column */}
                  <TableCell className="whitespace-normal break-words align-top px-2.5 py-2.5">
                    {renderLocation(order)}
                  </TableCell>

                  {/* Target Schedule Column */}
                  <TableCell className="whitespace-normal break-words align-top px-2.5 py-2.5">
                    {renderTargetSchedule(order)}
                    {renderBookedTime(order)}
                  </TableCell>

                  {/* Total / Balance Column */}
                  <TableCell className="whitespace-normal break-words align-top px-2.5 py-2.5">
                    {renderFinancialGrid(order)}
                  </TableCell>

                  {/* Status Column */}
                  <TableCell className="whitespace-normal break-words align-top px-2.5 py-2.5">
                    <div className="flex flex-col items-start gap-1.5">
                      {renderStatus(order)}
                      {order.isDraft && hasValidTargetDate(order) && (
                        <div className="flex flex-wrap gap-1">
                          {order.isTimeTbd && (
                            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-900">
                              ⚠️ Time TBD
                            </span>
                          )}
                          {Number(order.fulfillment) === 1 && !order.deliveryAddress?.trim() && (
                            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-900">
                              ⚠️ Venue TBD
                            </span>
                          )}
                          {(order.itemsCount ?? 0) === 0 && (
                            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-900">
                              ⚠️ Size TBD
                            </span>
                          )}
                        </div>
                      )}
                      {isOwner && !order.isOwnerConfirmed && !order.isDraft && (
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px]"
                          disabled={confirmOwnerMutation.isPending}
                          onClick={(event) => {
                            event.stopPropagation();
                            confirmOwnerMutation.mutate(order.id, {
                              onSuccess: () => toast.success("Order confirmed by Owner."),
                              onError: () => toast.error("Could not confirm this order."),
                            });
                          }}
                        >
                          ✅ Confirm Order
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>;
              })
            )}
          </TableBody>
        </Table>
        </div>
        {visibleOrders.length < displayedOrders.length && (
          <div className="flex flex-wrap items-center justify-center gap-2 border-t border-stone-200 p-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPagination((current) => ({ ...current, limit: current.limit + ORDERS_PER_PAGE }))}
            >
              Show {Math.min(ORDERS_PER_PAGE, displayedOrders.length - visibleOrders.length)} More ({visibleOrders.length} of {displayedOrders.length} shown)
            </Button>
            <Button type="button" variant="ghost" onClick={() => setPagination({ filterKey, limit: Infinity })}>
              Show All
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="w-full max-w-[1680px] mx-auto space-y-4 sm:space-y-6">
      {/* Header with New Order Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-stone-200/90 pb-5">
        <div>
          <h1 className="text-2xl font-bold text-stone-900 tracking-tight">
            Master Order Directory
          </h1>
          <p className="text-sm text-stone-500 mt-1">
            Search, filter, and inspect financial balances across all active and historical bookings.
          </p>
        </div>

        {/* The New Order Modal */}
        <Dialog open={isNewOrderOpen} onOpenChange={setIsNewOrderOpen}>
          <DialogTrigger className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#C81E1E] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#A81818] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 sm:w-auto [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0">
            <Plus className="h-4 w-4" /> New Order
          </DialogTrigger>
          {/* Widescreen POS Terminal Modal Shell */}
          <DialogContent className="max-h-[92dvh] w-full max-w-5xl gap-0 overflow-hidden rounded-xl border-stone-200 p-0 lg:max-h-[92vh] xl:max-w-6xl">
            <DialogHeader className="sr-only">
              <DialogTitle>New POS Order Entry</DialogTitle>
            </DialogHeader>

            {/* Two-Column Ergonomic POS Form */}
            <OrderForm onClose={() => setIsNewOrderOpen(false)} />
          </DialogContent>
        </Dialog>
      </div>

      {/* Search + Master Date Filter */}
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-start lg:items-center">
        <div className="relative w-full sm:min-w-0 sm:flex-1 lg:max-w-md">
          <Search className="absolute left-3 top-3 h-4 w-4 text-stone-400" />
          <Input
            placeholder="Search by customer name, FB name, phone, or #OrderRef..."
            value={rawSearch}
            onChange={(e) => setRawSearch(e.target.value)}
            className="bg-white pl-9 h-10 border-stone-300"
          />
        </div>
        {!isCreatedView && <div className="flex w-full flex-wrap items-center gap-1.5 rounded-lg border border-stone-200 bg-white p-1.5 shadow-xs sm:w-auto">
          <Button type="button" variant="outline" size="sm" className="h-8 px-2" onClick={() => setSelectedDate(shiftDate(selectedDate, -1))} aria-label="Previous day">
            &lt;
          </Button>
          <Input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} className="h-8 min-w-[140px] flex-1 border-stone-300 text-xs sm:w-[155px] sm:flex-none" aria-label="Select order date" />
          <Button type="button" variant="outline" size="sm" className="h-8 px-2" onClick={() => setSelectedDate(shiftDate(selectedDate, 1))} aria-label="Next day">
            &gt;
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => setSelectedDate(philippineDateFromNow())}>Today</Button>
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => setSelectedDate(philippineDateFromNow(1))}>Tomorrow</Button>
          {selectedDate && (
            <Button type="button" variant="ghost" size="sm" className="h-8 text-xs text-rose-700" onClick={() => setSelectedDate("")}>✕ Clear</Button>
          )}
        </div>}
      </div>

      <button
        type="button"
        aria-pressed={heavyweightOnly}
        onClick={() => setHeavyweightOnly((active) => !active)}
        className={cn(
          "w-fit rounded-full border px-3 py-1.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-800",
          heavyweightOnly ? "border-rose-900 bg-[#671932] text-white" : "border-rose-200 bg-rose-50 text-rose-950 hover:bg-rose-100",
        )}
      >
        🔥 Jumbo / S. Jumbo
      </button>

      {/* 6-Tab Switch Slicing */}
      <Tabs
        value={filterTab}
        onValueChange={(val) => {
          setFilterTab(val);
          if (val !== "balance-due") setBalanceSubFilter("due-today");
        }}
        className="w-full"
      >
        <TabsList className="flex flex-wrap gap-1 h-auto p-1 bg-stone-200/60 border border-stone-200 rounded-lg">
          <TabsTrigger
            value="upcoming"
            className="data-[state=active]:bg-white data-[state=active]:text-stone-900 data-[state=active]:shadow-xs"
          >
            📅 Upcoming
          </TabsTrigger>
          <TabsTrigger value="created-date">🆕 Created Today</TabsTrigger>
          <TabsTrigger
            value="drafts"
            className="data-[state=active]:bg-white data-[state=active]:text-purple-900 data-[state=active]:shadow-xs flex items-center gap-1.5"
          >
            <span>📝 Drafts</span>
            {draftsCount > 0 && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300">
                {draftsCount}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger
            value="recent"
            className="data-[state=active]:bg-white data-[state=active]:text-stone-900 data-[state=active]:shadow-xs"
          >
            ✏️ Recently Modified
          </TabsTrigger>
          <TabsTrigger
            value="balance-due"
            className="data-[state=active]:bg-white data-[state=active]:text-stone-900 data-[state=active]:shadow-xs"
          >
            💵 Balance Due
          </TabsTrigger>
          <TabsTrigger
            value="past-30"
            className="data-[state=active]:bg-white data-[state=active]:text-stone-900 data-[state=active]:shadow-xs"
          >
            ⏳ Past 30 Days
          </TabsTrigger>
          <TabsTrigger
            value="cancelled"
            className="data-[state=active]:bg-white data-[state=active]:text-stone-900 data-[state=active]:shadow-xs"
          >
            🚫 Cancelled
          </TabsTrigger>
          <TabsTrigger
            value="all"
            className="data-[state=active]:bg-white data-[state=active]:text-stone-900 data-[state=active]:shadow-xs"
          >
            📚 All Time
          </TabsTrigger>
        </TabsList>

        {isCreatedView && (
          <section aria-label="Daily encoding tally" className="mt-2 space-y-2 rounded-lg border border-sky-200 bg-sky-50 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <Input type="date" aria-label="Created date (PH)" value={creationDay}
                onChange={event => setCreatedDate(event.target.value)} className="h-8 w-auto bg-white" />
              <Button type="button" variant="outline" size="sm" onClick={() => setCreatedDate("")}>Today</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setCreatedDate(philippineDateFromNow(-1))}>Yesterday</Button>
            </div>
            {!isLoading && <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
              <strong>Total {createdTally.total} · Whole {createdTally.whole} · Bellies {createdTally.bellies}</strong>
              {createdTally.admins.map(([admin, count]) => (
                <span key={admin} className="rounded-full border border-sky-200 bg-white px-2 py-0.5">{admin} · {count}</span>
              ))}
            </div>}
          </section>
        )}

        {/* Secondary Sub-Pill Bar for Balance Due */}
        {filterTab === "balance-due" && (
          <div
            className="flex flex-wrap items-center gap-2 pt-3 pb-1"
            role="group"
            aria-label="Balance due sub-filters"
          >
            <button
              type="button"
              aria-pressed={balanceSubFilter === "due-today"}
              onClick={() => setBalanceSubFilter("due-today")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                balanceSubFilter === "due-today"
                  ? "bg-amber-600 text-white font-medium shadow-sm"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              )}
            >
              <span>⚡ Due Today / Overdue</span>
              <span
                className={cn(
                  "px-1.5 py-0.2 rounded-full text-[10px] font-bold",
                  balanceSubFilter === "due-today"
                    ? "bg-amber-700 text-amber-100"
                    : "bg-slate-200 text-slate-700"
                )}
              >
                {custodyCounts.dueToday}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={balanceSubFilter === "drawer"}
              onClick={() => setBalanceSubFilter("drawer")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                balanceSubFilter === "drawer"
                  ? "bg-amber-600 text-white font-medium shadow-sm"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              )}
            >
              <span>🟡 In Staff Drawer</span>
              <span
                className={cn(
                  "px-1.5 py-0.2 rounded-full text-[10px] font-bold",
                  balanceSubFilter === "drawer"
                    ? "bg-amber-700 text-amber-100"
                    : "bg-slate-200 text-slate-700"
                )}
              >
                {custodyCounts.drawer}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={balanceSubFilter === "future"}
              onClick={() => setBalanceSubFilter("future")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                balanceSubFilter === "future"
                  ? "bg-amber-600 text-white font-medium shadow-sm"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              )}
            >
              <span>📅 Future Receivables</span>
              <span
                className={cn(
                  "px-1.5 py-0.2 rounded-full text-[10px] font-bold",
                  balanceSubFilter === "future"
                    ? "bg-amber-700 text-amber-100"
                    : "bg-slate-200 text-slate-700"
                )}
              >
                {custodyCounts.future}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={balanceSubFilter === "all"}
              onClick={() => setBalanceSubFilter("all")}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs transition-colors cursor-pointer",
                balanceSubFilter === "all"
                  ? "bg-amber-600 text-white font-medium shadow-sm"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              )}
            >
              <span>📋 All Unpaid</span>
              <span
                className={cn(
                  "px-1.5 py-0.2 rounded-full text-[10px] font-bold",
                  balanceSubFilter === "all"
                    ? "bg-amber-700 text-amber-100"
                    : "bg-slate-200 text-slate-700"
                )}
              >
                {custodyCounts.all}
              </span>
            </button>
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-2 rounded-xl border border-stone-200 bg-white p-2 shadow-xs">
          {[
            ["Cash", "💵 Cash"],
            ["GCash", "📱 GCash"],
            ["Maya", "💚 Maya"],
            ["Bank Transfer", "🏦 Bank Transfer"],
          ].map(([key, label]) => (
            <div
              key={key}
              className="rounded-lg border border-stone-200 bg-stone-50 px-3 py-2"
            >
              <div className="text-[10px] font-semibold text-stone-500 uppercase tracking-wide">
                {label}
              </div>
              <div className="font-mono font-bold text-sm text-stone-900">
                ₱{paymentChannelTotals[key].toLocaleString()}
              </div>
            </div>
          ))}
        </div>

        <TabsContent value={filterTab} className="mt-4">
          {renderDataGrid()}
        </TabsContent>
      </Tabs>

      {/* The Slide-Out Safety Drawer */}
      <Sheet open={isSheetOpen} onOpenChange={(open) => {
        setIsSheetOpen(open);
        if (!open) setIsRiderAssignmentOpen(false);
      }}>
        <SheetContent className="w-full sm:max-w-xl md:max-w-2xl overflow-y-auto overflow-x-hidden bg-[#FAF6F4] p-4 sm:p-6">
          <SheetHeader className="mb-4 p-0">
            <div className="flex flex-col gap-3 pb-3 border-b border-stone-200">
              <div className="space-y-1 min-w-0 pr-8">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-2xl font-bold font-mono text-stone-900">
                    #{orderDetails?.orderReference || selectedOrder?.orderReference || orderDetails?.id || selectedOrder?.id}
                  </SheetTitle>
                  <WalkInBadge
                    source={orderDetails?.source ?? selectedOrder?.source}
                    customerName={orderDetails?.customerName ?? selectedOrder?.customerName}
                    facebookName={orderDetails?.facebookName ?? selectedOrder?.facebookName}
                  />
                  <PersonalFbBadge source={orderDetails?.source ?? selectedOrder?.source} />
                  {/* Semantic Status Pill */}
                  {orderDetails?.isDraft || selectedOrder?.isDraft ? (
                    <Badge
                      variant="outline"
                      className="bg-purple-100 text-purple-800 border-purple-300 font-semibold text-xs"
                    >
                      📝 Incomplete Draft
                    </Badge>
                  ) : orderDetails?.isCancelled || selectedOrder?.isCancelled ? (
                    <Badge
                      variant="outline"
                      className="bg-rose-50 text-rose-700 border-rose-300 font-semibold text-xs"
                    >
                      🛑 Cancelled
                    </Badge>
                  ) : (orderDetails?.routingStatus || selectedOrder?.routingStatus) ===
                    "Delivered" ? (
                    <Badge
                      variant="outline"
                      className="bg-emerald-50 text-emerald-700 border-emerald-300 font-semibold text-xs"
                    >
                      🟢 Delivered
                    </Badge>
                  ) : (orderDetails?.routingStatus || selectedOrder?.routingStatus) ===
                    "Assigned" ? (
                    <Badge
                      variant="outline"
                      className="bg-blue-50 text-blue-700 border-blue-300 font-semibold text-xs"
                    >
                      🛵 Assigned
                    </Badge>
                  ) : (
                    <Badge
                      variant="outline"
                      className="bg-stone-100 text-stone-700 border-stone-300 font-semibold text-xs"
                    >
                      ⚪ Unassigned
                    </Badge>
                  )}

                  {/* VIP Badge */}
                  {(orderDetails?.isTrustedCustomer ||
                    selectedOrder?.isTrustedCustomer) && (
                    <Badge
                      variant="outline"
                      className="bg-gradient-to-r from-orange-100 to-amber-100 text-amber-800 border-amber-300 font-bold text-[10px] h-5 px-2 uppercase tracking-widest shadow-xs"
                    >
                      👑 VIP
                    </Badge>
                  )}
                </div>
                <SheetDescription className="mt-1 text-xs text-stone-500">
                  {isEditing
                    ? "Modifying the Delivery Time or Item Size will recalculate the kitchen schedule."
                    : "Read-only view. Click 'Edit Details' to unlock modifications."}
                </SheetDescription>
              </div>

              {/* Action Buttons: Responsive row that wraps naturally without side scrolling */}
              <div className="flex items-center gap-2 flex-wrap pt-0.5">
                {isOwner &&
                  orderDetails &&
                  !orderDetails.isOwnerConfirmed &&
                  !orderDetails.isDraft && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={confirmOwnerMutation.isPending}
                      className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                      onClick={() =>
                        confirmOwnerMutation.mutate(orderDetails.id, {
                          onSuccess: () => toast.success("Order confirmed by Owner."),
                          onError: () => toast.error("Could not confirm this order."),
                        })
                      }
                    >
                      ✅ Confirm Order
                    </Button>
                  )}
                {orderDetails && !isEditing && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs h-9 gap-1.5 border-stone-300 bg-white text-stone-700 hover:bg-stone-100 shadow-2xs"
                    onClick={handleShareDetails}
                  >
                    📋 Share Details
                  </Button>
                )}
                {selectedOrder && (
                  <>
                    <Button
                      className="bg-emerald-600 hover:bg-emerald-700 text-white h-9 text-xs"
                      size="sm"
                      onClick={() => setIsPaymentOpen(true)}
                    >
                      💳 Log Payment
                    </Button>
                    <Button
                      variant={isEditing ? "outline" : "default"}
                      size="sm"
                      className={cn(
                        "h-9 text-xs",
                        !isEditing && "bg-[#C81E1E] hover:bg-[#A81818] text-white"
                      )}
                      onClick={() => setIsEditing(!isEditing)}
                    >
                      {isEditing ? "Cancel Edit" : "Edit Details"}
                    </Button>
                  </>
                )}
              </div>
            </div>
          </SheetHeader>

          {selectedOrder && (
            <div className="mt-4">
              {isEditing ? (
                <EditOrderForm
                  order={orderDetails}
                  onClose={() => setIsSheetOpen(false)}
                />
              ) : isDetailsLoading ? (
                <div className="py-16 text-center text-stone-500 animate-pulse">
                  Pulling heavy dossier from the vault...
                </div>
              ) : orderDetails ? (
                <div className="space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
                  {/* Draft Inquiry Informational Banner */}
                  {(orderDetails?.isDraft || selectedOrder?.isDraft) && (
                    <div className="bg-purple-50 border border-purple-300 text-purple-900 rounded-lg p-3.5 text-xs flex items-start gap-2.5 shadow-xs">
                      <span className="text-base shrink-0">📝</span>
                      <div className="space-y-0.5">
                        <div className="font-bold text-purple-950">Tentative Inquiry</div>
                        <div className="leading-relaxed text-purple-800">
                          This order is an unconfirmed draft. No kitchen schedule has been generated and no freezer inventory is locked.
                        </div>
                      </div>
                    </div>
                  )}

                  {!orderDetails.isDraft && !orderDetails.isOwnerConfirmed && (
                    <div className="bg-amber-100 border border-amber-300 text-amber-950 rounded-lg p-3 text-xs font-semibold flex items-center justify-between gap-3">
                      <span>⏳ Needs Owner Review</span>
                      {isOwner && (
                        <Button
                          type="button"
                          size="sm"
                          className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                          disabled={confirmOwnerMutation.isPending}
                          onClick={() => confirmOwnerMutation.mutate(orderDetails.id)}
                        >
                          ✅ Confirm Order
                        </Button>
                      )}
                    </div>
                  )}

                  {/* Card 1: Logistics & Contact */}
                  <div className="bg-white p-5 rounded-xl border border-stone-200/90 shadow-xs">
                    <h3 className="font-semibold text-lg border-b border-stone-200 pb-2 mb-3 text-stone-900">
                      Customer & Logistics
                    </h3>
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div className="col-span-2">
                        <p className="text-stone-500">Name</p>
                        <div className="font-medium text-base text-stone-900 flex items-center gap-2 flex-wrap">
                          {orderDetails.customerName}
                          <WalkInBadge
                            source={orderDetails.source}
                            customerName={orderDetails.customerName}
                            facebookName={orderDetails.facebookName}
                          />
                          <PersonalFbBadge source={orderDetails.source} />
                          {orderDetails.isTrustedCustomer && (
                            <Badge
                              variant="outline"
                              className="bg-gradient-to-r from-orange-100 to-amber-100 text-amber-800 border-amber-300 font-bold text-[10px] h-5 px-2 uppercase tracking-widest shadow-xs"
                            >
                              👑 VIP
                            </Badge>
                          )}
                          {orderDetails.eventType && (
                            <Badge
                              variant="outline"
                              className="bg-amber-50 text-amber-900 border-amber-200 text-xs"
                            >
                              🎉 {orderDetails.eventType}
                            </Badge>
                          )}
                          {orderDetails.source && (
                            <Badge
                              variant="outline"
                              className="bg-stone-50 text-stone-600 border-stone-200 text-xs"
                            >
                              📥 {orderDetails.source}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <div>
                        <p className="text-stone-500">Contact Number</p>
                        <p className="font-medium text-stone-800">
                          {orderDetails.contactNumber || "N/A"}
                        </p>
                      </div>
                      <div>
                        <p className="text-stone-500">FB / Messenger Name</p>
                        <p className="font-medium text-blue-800">
                          {orderDetails.facebookName || "—"}
                        </p>
                      </div>
                      <div>
                        <p className="text-stone-500">Delivery Target</p>
                        <p className="font-medium text-amber-900">
                          {orderDetails.targetDeliveryTime
                            ? new Date(
                                orderDetails.targetDeliveryTime
                              ).toLocaleString()
                            : "📅 Date Pending"}
                        </p>
                      </div>
                      <div>
                        <p className="text-stone-500">Rider Departure (Anchor)</p>
                        <p className="font-medium text-stone-800 font-mono text-xs">
                          {orderDetails.riderDepartureTime
                            ? new Date(
                                orderDetails.riderDepartureTime
                              ).toLocaleString()
                            : orderDetails.targetDeliveryTime
                              ? new Date(
                                  orderDetails.targetDeliveryTime
                                ).toLocaleString()
                              : "📅 Anchor Pending"}
                        </p>
                      </div>
                      <div>
                        <p className="text-stone-500">Delivery Method</p>
                        <p className="font-medium text-stone-800 flex items-center gap-1">
                          {Number(orderDetails?.fulfillment) === 0 ||
                          String(orderDetails?.fulfillment).toLowerCase() === "pickup"
                            ? "🏪 Walk-in Store Pickup"
                            : Number(orderDetails?.fulfillment) === 2 ||
                              String(orderDetails?.fulfillment).toLowerCase() === "lalamove"
                            ? "📦 Lalamove Courier"
                            : "🚚 Standard Delivery"}
                        </p>
                      </div>

                      <div>
                        <p className="text-stone-500">Address / Location</p>
                        <p className="font-medium text-stone-800">
                          {orderDetails?.deliveryAddress ||
                            orderDetails?.location || (
                              Number(orderDetails?.fulfillment) === 0 ? (
                                <span className="text-stone-500">Store Pickup</span>
                              ) : (
                                <span className="text-purple-700 italic font-medium">
                                  📍 Venue TBD / Unset
                                </span>
                              )
                            )}
                        </p>
                        {orderDetails?.landmark && (
                          <p className="text-xs text-amber-800 font-medium mt-0.5">
                            🧭 Landmark: {orderDetails.landmark}
                          </p>
                        )}
                      </div>

                      {/* Dedicated Courier / Handover Status section */}
                      <div className="col-span-2 mt-1 pt-3 border-t border-stone-100">
                        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500 mb-2">
                          Courier / Handover Status
                        </p>
                        {Number(orderDetails.fulfillment) === 1 ? (
                          <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-stone-50 rounded-lg border border-stone-200">
                            <div className="space-y-0.5">
                              <p className="text-sm font-semibold text-stone-900">
                                {orderDetails.assignedRiderName ? (
                                  <>
                                    🛵 {orderDetails.assignedRiderName}
                                    {orderDetails.assignedRiderPhone ? (
                                      <span className="text-stone-500 font-normal">
                                        {" "}
                                        • {orderDetails.assignedRiderPhone}
                                      </span>
                                    ) : null}
                                  </>
                                ) : (
                                  <span className="text-stone-600 font-medium">
                                    Pending Rider Assignment
                                  </span>
                                )}
                              </p>
                              <p className="text-xs text-stone-500">
                                {backupLabel ? "Lead Rider · Collects Cash" : "Freelance Delivery Courier"}
                              </p>
                              {backupLabel && <p className="text-xs font-bold text-amber-900">{backupLabel}</p>}
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              {orderDetails.assignedRiderName ? (
                                orderDetails.routingStatus === "Assigned" ||
                                orderDetails.routingStatus === "Delivered" ? (
                                  <Badge
                                    variant="outline"
                                    className="bg-blue-50 text-blue-700 border-blue-300 font-medium"
                                  >
                                    🛵 Out for Delivery
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="bg-stone-100 text-stone-700 border-stone-300 font-medium"
                                  >
                                    ⚪ Pending Dispatch
                                  </Badge>
                                )
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="bg-amber-50 text-amber-700 border-amber-300 font-medium"
                                >
                                  ⚪ Pending Rider Assignment
                                </Badge>
                              )}
                              {hasRole(user?.role, roleAccess.dispatch) && !orderDetails.isCancelled && !orderDetails.isDraft && !orderDetails.isTimeTbd && <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 border-blue-300 bg-white text-xs font-bold text-blue-800 hover:bg-blue-50"
                                onClick={() => setIsRiderAssignmentOpen(true)}
                              >
                                🛵 Assign / Change Rider
                              </Button>}
                            </div>
                          </div>
                          </div>
                        ) : Number(orderDetails.fulfillment) === 2 ? (
                          <div className="flex items-center justify-between p-3 bg-amber-50/60 rounded-lg border border-amber-200">
                            <div className="space-y-0.5">
                              <p className="text-sm font-semibold text-stone-900">
                                📦 Customer-Booked Lalamove Courier
                              </p>
                              <p className="text-xs text-stone-500">
                                Third-Party Courier App Handover
                              </p>
                            </div>
                            <div>
                              {Number(
                                orderDetails.balanceDue ??
                                  (Number(orderDetails.grandTotal || 0) -
                                    Number(orderDetails.downpayment || 0))
                              ) <= 0 ? (
                                <Badge
                                  variant="outline"
                                  className="bg-emerald-100 text-emerald-800 border-emerald-300 font-semibold"
                                >
                                  🟢 Cleared for Release
                                </Badge>
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="bg-rose-100 text-rose-800 border-rose-300 font-semibold"
                                >
                                  🛑 Hold: Unpaid Balance
                                </Badge>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between p-3 bg-stone-50 rounded-lg border border-stone-200">
                            <div className="space-y-0.5">
                              <p className="text-sm font-semibold text-stone-900">
                                🏪 Walk-in Store Pickup
                              </p>
                              <p className="text-xs text-stone-500">
                                Direct Counter Handover
                              </p>
                            </div>
                            <div>
                              <Badge
                                variant="outline"
                                className="bg-emerald-50 text-emerald-700 border-emerald-300 font-medium"
                              >
                                Ready for Counter Pickup
                              </Badge>
                            </div>
                          </div>
                        )}
                      </div>

                      {orderDetails.isCancelled && (
                        <div className="col-span-2 bg-rose-50 p-3 rounded-lg border border-rose-200 mt-2">
                          <p className="text-xs text-rose-800 font-bold uppercase mb-1">
                            Booking Voided / Cancelled
                          </p>
                          <p className="text-sm text-rose-900 font-medium">
                            Reason: {orderDetails.cancellationReason || "No cancellation reason logged."}
                          </p>
                        </div>
                      )}

                      {orderDetails.remarks && (
                        <div className="col-span-2 bg-amber-50 p-3 rounded-lg border border-amber-200">
                          <p className="text-xs text-amber-800 font-bold uppercase mb-1">
                            Kitchen & Prep Instructions
                          </p>
                          <p className="text-sm text-stone-800">
                            {orderDetails.remarks}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card 1B: Customer Intelligence & Feedback (Preferences & Complaint Radar) */}
                  <div className="bg-white p-5 rounded-xl border border-stone-200/90 shadow-xs space-y-3.5">
                    <div className="flex items-center justify-between border-b border-stone-200 pb-2.5 gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold text-base text-stone-900">
                          🧠 Customer Intelligence & Feedback
                        </h3>
                        <Badge
                          variant="outline"
                          className="bg-amber-50 text-amber-900 border-amber-300 font-semibold text-xs"
                        >
                          ⭐ {orderDetails.customerTotalOrdersCount || 1}{" "}
                          {(orderDetails.customerTotalOrdersCount || 1) === 1
                            ? "Order"
                            : "Orders"}
                        </Badge>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs border-stone-300 text-stone-700 hover:bg-stone-100"
                        onClick={() => {
                          setDraftPreferences(
                            orderDetails.customerPreferences || ""
                          );
                          setDraftComplaints(
                            orderDetails.customerComplaintHistory || ""
                          );
                          setIsNotesEditorOpen((prev) => !prev);
                        }}
                      >
                        {isNotesEditorOpen
                          ? "Close Editor"
                          : "✏️ Update Customer Notes"}
                      </Button>
                    </div>

                    {!isNotesEditorOpen ? (
                      <div className="space-y-2.5 text-sm">
                        <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200/80">
                          <p className="text-xs font-bold uppercase tracking-wider text-blue-900 mb-1">
                            Known Preferences
                          </p>
                          <p className="text-sm text-blue-950 font-medium">
                            💡{" "}
                            {orderDetails.customerPreferences ||
                              "None recorded"}
                          </p>
                        </div>

                        <div
                          className={cn(
                            "p-3 rounded-lg border",
                            orderDetails.customerComplaintHistory
                              ? "bg-rose-50 border-rose-300"
                              : "bg-stone-50 border-stone-200"
                          )}
                        >
                          <p
                            className={cn(
                              "text-xs font-bold uppercase tracking-wider mb-1",
                              orderDetails.customerComplaintHistory
                                ? "text-rose-800"
                                : "text-stone-500"
                            )}
                          >
                            Logged Complaints / Issues
                          </p>
                          <p
                            className={cn(
                              "text-sm font-medium",
                              orderDetails.customerComplaintHistory
                                ? "text-rose-900 font-semibold"
                                : "text-stone-600"
                            )}
                          >
                            ⚠️{" "}
                            {orderDetails.customerComplaintHistory ||
                              "No issues logged"}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3 bg-stone-50 p-3.5 rounded-lg border border-stone-200">
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-blue-900 block">
                            💡 Customer Preferences (e.g. Extra crispy skin, Walang dinuguan, Liver sauce only)
                          </label>
                          <Textarea
                            rows={2}
                            placeholder="Record recurring customer preferences..."
                            value={draftPreferences}
                            onChange={(e) =>
                              setDraftPreferences(e.target.value)
                            }
                            className="bg-white text-xs border-stone-300 resize-none"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-rose-800 block">
                            ⚠️ Logged Complaints / Past Issues (Surfaces high-priority alert on next POS booking)
                          </label>
                          <Textarea
                            rows={2}
                            placeholder="Record past delivery delays, sauce issues, or special handling warnings..."
                            value={draftComplaints}
                            onChange={(e) =>
                              setDraftComplaints(e.target.value)
                            }
                            className="bg-white text-xs border-stone-300 resize-none"
                          />
                        </div>

                        <div className="flex justify-end gap-2 pt-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-8 text-xs"
                            onClick={() => setIsNotesEditorOpen(false)}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={updateCustomerNotesMutation.isPending}
                            className="h-8 text-xs bg-[#C81E1E] hover:bg-[#A81818] text-white"
                            onClick={() => {
                              updateCustomerNotesMutation.mutate(
                                {
                                  id: orderDetails.customerProfileId,
                                  phone: orderDetails.contactNumber,
                                  customerName: orderDetails.customerName,
                                  facebookName: orderDetails.facebookName,
                                  preferences: draftPreferences.trim(),
                                  complaintHistory: draftComplaints.trim(),
                                  isVip: Boolean(orderDetails.isTrustedCustomer),
                                },
                                {
                                  onSuccess: () => {
                                    toast.success(
                                      "Customer intelligence notes updated!"
                                    );
                                    setIsNotesEditorOpen(false);
                                  },
                                  onError: (err) => {
                                    const message = isAxiosError<{ message?: string }>(err) && err.response?.data?.message;
                                    toast.error(message || "Failed to update customer notes.");
                                  },
                                }
                              );
                            }}
                          >
                            {updateCustomerNotesMutation.isPending
                              ? "Saving..."
                              : "Save Notes"}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Card 2: Order Manifest & Add-ons */}
                  <div className="bg-white p-5 rounded-xl border border-stone-200/90 shadow-xs">
                    <h3 className="font-semibold text-lg border-b border-stone-200 pb-2 mb-3 text-stone-900">
                      Order Manifest
                    </h3>
                    {(() => {
                      const { primaryPromoBadge, secondaryFreebiesSummary } =
                        resolveDossierPromoPills(promoBadge, displayedFreebiesSummary);
                      if (!primaryPromoBadge && !secondaryFreebiesSummary && promoSplits.length === 0) {
                        return null;
                      }
                      return (
                        <div className="mb-3 flex flex-wrap gap-1.5">
                          {primaryPromoBadge && (
                            <Badge
                              variant="outline"
                              className={`h-auto max-w-full whitespace-normal break-words py-1 text-left font-semibold leading-snug ${
                                isDiscountPromo
                                  ? "bg-rose-50 text-rose-800 border-rose-300"
                                  : promoSplits.length > 0
                                    ? "bg-amber-50 text-amber-950 border-amber-300"
                                    : "bg-emerald-50 text-emerald-800 border-emerald-300"
                              }`}
                            >
                              {primaryPromoBadge}
                            </Badge>
                          )}
                          {promoSplits.map((split, idx) => (
                            <Badge
                              key={`${split.promoPackageCode}-${idx}`}
                              variant="outline"
                              className={`h-auto max-w-full whitespace-normal py-0.5 text-[11px] font-bold ${
                                split.discountAmount > 0
                                  ? "bg-rose-50 text-rose-800 border-rose-300"
                                  : "bg-emerald-50 text-emerald-900 border-emerald-300"
                              }`}
                            >
                              {split.pigCount}× {split.promoPackageLabel || split.promoPackageCode}
                              {split.rawInnards ? " • 🥩 Raw" : ""}
                            </Badge>
                          ))}
                          {secondaryFreebiesSummary && (
                            <Badge
                              variant="outline"
                              className={`h-auto max-w-full whitespace-normal break-words py-1 text-left font-semibold leading-snug ${
                                secondaryFreebiesSummary.includes("🚫 No")
                                  ? "bg-rose-100 text-rose-800 border-rose-300"
                                  : secondaryFreebiesSummary.includes("Raw Innards") ||
                                      secondaryFreebiesSummary.includes(":")
                                    ? "bg-amber-100 text-amber-900 border-amber-300"
                                    : "bg-emerald-100 text-emerald-800 border-emerald-300"
                              }`}
                            >
                              {secondaryFreebiesSummary}
                            </Badge>
                          )}
                        </div>
                      );
                    })()}
                    <div className="space-y-3">
                      {orderDetails.orderItems?.map(
                        (item, index: number) => (
                          <div
                            key={index}
                            className="flex justify-between items-center bg-stone-50 p-2.5 rounded-lg border border-stone-100"
                          >
                            <div>
                              <p className="font-medium text-sm text-stone-800">
                                {item.quantity}x{" "}
                                {item.itemCategory?.name || "Lechon Size"}
                              </p>
                              {item.fulfilledCategoryName &&
                                item.fulfilledItemCategoryId !== item.itemCategoryId && (
                                  <span className="mt-1 inline-flex rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-xs font-bold text-indigo-800">
                                    🔄 Stock Upgraded: Fulfilling with {item.fulfilledCategoryName} ({item.fulfilledMinimumWeightKg}-{item.fulfilledMaximumWeightKg}kg)
                                  </span>
                                )}
                            </div>

                            <p className="font-semibold text-sm text-stone-900 font-mono">
                              {item.totalPrice > 0 ? (
                                `₱${item.totalPrice.toLocaleString()}`
                              ) : orderDetails.orderItems?.length === 1 ? (
                                `₱${(orderDetails.price || 0).toLocaleString()}`
                              ) : (
                                <span className="text-stone-400 italic text-xs font-sans">
                                  Included in Subtotal
                                </span>
                              )}
                            </p>
                          </div>
                        )
                      )}

                      {orderDetails.addOns && (
                        <div className="pt-3 border-t border-dashed border-stone-200 mt-2">
                          <p className="text-xs text-stone-500 uppercase mb-1 tracking-wider">
                            Add-Ons Requested
                          </p>
                          <p className="text-sm font-medium text-stone-800">
                            {orderDetails.addOns}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card 3: Exact Financial Splits */}
                  <div className="bg-white p-5 rounded-xl border border-stone-200/90 shadow-xs">
                    <h3 className="font-semibold text-lg border-b border-stone-200 pb-2 mb-3 text-stone-900">
                      Financial Splits
                    </h3>
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between text-stone-600">
                        <span>Subtotal (Lechon):</span>
                        <span className="font-mono">
                          ₱{orderDetails.price?.toLocaleString() || 0}
                        </span>
                      </div>

                      {(orderDetails.grandTotal || 0) -
                        (orderDetails.price || 0) -
                        (orderDetails.deliveryFee || 0) +
                        (orderDetails.discount || 0) >
                        0 && (
                        <div className="flex justify-between text-amber-800 font-medium">
                          <span>Add-Ons:</span>
                          <span className="font-mono">
                            ₱
                            {(
                              (orderDetails.grandTotal || 0) -
                              (orderDetails.price || 0) -
                              (orderDetails.deliveryFee || 0) +
                              (orderDetails.discount || 0)
                            ).toLocaleString()}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between text-stone-600 border-b border-stone-200 pb-2">
                        <span>Delivery Fee:</span>
                        <span className="font-mono">
                          ₱{orderDetails.deliveryFee?.toLocaleString() || 0}
                        </span>
                      </div>

                      {orderDetails.discount > 0 && (
                        <div className="flex justify-between text-rose-600 pt-1">
                          <span>Discount Applied:</span>
                          <span className="font-mono">
                            - ₱{orderDetails.discount?.toLocaleString()}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between font-semibold text-stone-900 pt-1">
                        <span>Grand Total:</span>
                        <span className="font-mono">
                          ₱{orderDetails.grandTotal?.toLocaleString() || 0}
                        </span>
                      </div>
                      {(() => {
                        const activeLogs = (orderDetails.paymentLogs || []).filter(
                          (p) => !p.isVoided && Number(p.amount || 0) > 0,
                        );
                        const logChannels = Array.from(
                          new Set(activeLogs.map((p) => (p.paymentMethod || "").trim()).filter(Boolean)),
                        );
                        const summaryChannels = (orderDetails.paymentChannelsSummary || [])
                          .filter((s) => Number(s.amount || 0) > 0)
                          .map((s) => (s.paymentMethod || "").trim())
                          .filter(Boolean);
                        const distinctChannels = logChannels.length > 0 ? logChannels : summaryChannels;
                        const isSplit = distinctChannels.length >= 2 || (orderDetails.downpaymentMethod || "").toLowerCase().startsWith("split");
                        const badgeLabel = isSplit
                          ? (distinctChannels.length >= 2 ? `Split (${distinctChannels.join(" + ")})` : orderDetails.downpaymentMethod!)
                          : (distinctChannels[0] || orderDetails.downpaymentMethod || "GCash");

                        return (
                          <div className="flex justify-between items-center text-emerald-700">
                            <span>Downpayment / Store Paid:</span>
                            <span className="flex items-center gap-2">
                              <span className="font-mono">
                                - ₱{orderDetails.downpayment?.toLocaleString() || 0}
                              </span>
                              {Number(orderDetails.downpayment || 0) > 0 && (
                                <Badge
                                  variant="outline"
                                  className={
                                    isSplit
                                      ? "border-purple-300 bg-purple-50 text-purple-900 font-bold"
                                      : "border-emerald-200 bg-emerald-50 text-emerald-800"
                                  }
                                >
                                  {isSplit ? (
                                    `🔀 ${badgeLabel}`
                                  ) : (
                                    <>
                                      {badgeLabel === "Cash"
                                        ? "💵"
                                        : badgeLabel === "Maya"
                                          ? "💚"
                                          : badgeLabel === "Bank Transfer"
                                            ? "🏦"
                                            : "📱"}{" "}
                                      {badgeLabel}
                                    </>
                                  )}
                                </Badge>
                              )}
                            </span>
                          </div>
                        );
                      })()}
                      {detailHasCashCustody && (
                        <div className="flex justify-between gap-4 font-semibold text-amber-700">
                          <span>
                            Collected by Staff (In Drawer • {orderDetails.heldPaymentMethod || "Cash"}):
                          </span>
                          <span className="shrink-0 font-mono">
                            - {peso(orderDetails.heldByStaffAmount ?? orderDetails.balanceDue)}
                          </span>
                        </div>
                      )}
                      <RiderRemittanceDetails order={orderDetails} />
                      {Number(orderDetails.riderFeeSettledAtDoor || 0) > 0 && (
                        <div className="flex justify-between text-amber-700">
                          <span>Rider Fee (Collected by Rider):</span>
                          <span className="font-mono">
                            - ₱{Number(orderDetails.riderFeeSettledAtDoor).toLocaleString()}
                          </span>
                        </div>
                      )}
                      {orderDetails.paymentLogs?.length > 0 && (
                        <div className="space-y-1 border-t border-stone-100 pt-2 text-xs">
                          <p className="font-semibold uppercase tracking-wide text-stone-500">
                            Payment history
                          </p>
                          {orderDetails.paymentLogs.map((payment) => {
                            const reference =
                              payment.referenceNumber || payment.gatewayReferenceId;
                            return (
                              <div
                                key={payment.id}
                                className={cn(
                                  "rounded-lg border border-stone-200 p-2.5",
                                  payment.isVoided && "border-rose-200 bg-rose-50/70",
                                )}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div
                                    className={cn(
                                      "min-w-0 space-y-0.5 text-stone-600",
                                      payment.isVoided && "line-through opacity-70",
                                    )}
                                  >
                                    <p className="font-semibold text-stone-800">
                                      {payment.paymentMethod === "Cash"
                                        ? "💵"
                                        : payment.paymentMethod === "Maya"
                                          ? "💚"
                                          : payment.paymentMethod === "Bank Transfer"
                                            ? "🏦"
                                            : "📱"}{" "}
                                      {payment.paymentMethod} • ₱
                                      {Number(payment.amount || 0).toLocaleString()}
                                    </p>
                                    <p>
                                      {formatPhilippineTimestamp(payment.createdAt)}
                                    </p>
                                    {reference && <p className="break-all">Ref: {reference}</p>}
                                  </div>

                                  {payment.isVoided ? (
                                    <Badge className="shrink-0 border border-rose-300 bg-rose-100 text-rose-800">
                                      🚫 Voided by {payment.voidedBy || "owner"}
                                    </Badge>
                                  ) : isOwner ? (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-7 shrink-0 border-rose-300 px-2 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
                                      onClick={() => {
                                        setPaymentToVoid(payment);
                                        setVoidReason("");
                                      }}
                                    >
                                      🗑️ Void
                                    </Button>
                                  ) : (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      disabled
                                      title="Owner authorization required to void payments"
                                      className="h-7 shrink-0 px-2 text-[11px]"
                                    >
                                      🗑️ Void
                                    </Button>
                                  )}
                                </div>
                                {payment.isVoided && payment.voidReason && (
                                  <p className="mt-1.5 text-[11px] font-medium text-rose-700">
                                    Reason: {payment.voidReason}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {(() => {
                        const effectiveBalanceDue = resolveDisplayedBalanceDue(orderDetails, selectedOrder);
                        return (
                          <div className={cn(
                            "flex justify-between font-bold text-lg border-t border-stone-200 pt-2 mt-2",
                            effectiveBalanceDue <= 0
                              ? "text-emerald-700"
                              : "text-rose-600",
                          )}>
                            <span>Customer Balance Due:</span>
                            <span className="font-mono">
                              {detailHasCashCustody
                                ? "₱0 (Awaiting Owner Verification)"
                                : effectiveBalanceDue <= 0
                                ? "₱0 (Paid in Full)"
                                : `₱${effectiveBalanceDue.toLocaleString()}`}
                            </span>
                          </div>
                        );
                      })()}

                      {/* Physical Cash Custody / Manifest Deep-Link Action */}
                      {(detailHasCashCustody ||
                        (detailCustodyStatus === "Uncollected" && Number(orderDetails.balanceDue ?? selectedOrder?.balanceDue ?? 0) > 0)) && (
                        <div className="mt-3 pt-3 border-t border-stone-200 flex items-center justify-between bg-amber-50/80 p-3 rounded-lg border border-amber-200">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                              {detailHasCashCustody ? (
                                <>
                                  <span>🟡</span>
                                  <span>In Staff Drawer — Awaiting Owner Turnover</span>
                                </>
                              ) : (
                                <>
                                  <span>🛵</span>
                                  <span>In Rider Custody</span>
                                </>
                              )}
                            </p>
                            <p className="text-[11px] text-amber-800">
                              Physical cash custody is active. Reconcile or settle via Manifest.
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 text-xs font-medium border-amber-300 text-amber-900 hover:bg-amber-100 bg-white shadow-2xs gap-1 cursor-pointer shrink-0"
                            onClick={() => {
                              setIsSheetOpen(false);
                              navigate("/manifest");
                            }}
                          >
                            View in Manifest ➔
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card 4: Security Audit Log */}
                  <div className="bg-white p-5 rounded-xl border border-stone-200/90 shadow-xs">
                    <h3 className="font-semibold text-lg border-b border-stone-200 pb-2 mb-4 text-stone-900 flex items-center gap-2">
                      🛡️ Audit Log
                    </h3>
                    <div className="space-y-4">
                      {isAuditLoading ? (
                        <p className="text-sm text-stone-500 animate-pulse">
                          Decrypting logs...
                        </p>
                      ) : auditLogs?.length === 0 ? (
                        <p className="text-sm text-stone-500 italic">
                          No modifications logged. Order is in its original
                          state.
                        </p>
                      ) : (
                        <div className="relative border-l-2 border-stone-200 ml-3 space-y-6">
                          {auditLogs?.map((log) => (
                            <div key={log.id} className="relative ml-6">
                              <span className="absolute flex items-center justify-center w-3 h-3 bg-stone-400 rounded-full -left-[31px] ring-4 ring-white mt-1"></span>

                              <p className="text-xs text-stone-500 font-semibold tracking-wider uppercase">
                                {formatPhilippineTimestamp(log.timestamp)} •{" "}
                                {log.changedBy}
                              </p>
                              <p className="text-sm text-stone-800 mt-1 font-medium bg-stone-50 p-2 rounded border border-stone-100">
                                {log.changes}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom Actions / In-Dossier Cancellation Gate */}
                  {!orderDetails.isCancelled &&
                    orderDetails.routingStatus !== "Delivered" && (
                      <div className="pt-2 flex justify-end">
                        <Button
                          variant="outline"
                          className="text-rose-600 border-rose-200 hover:bg-rose-50 hover:text-rose-700 shadow-2xs font-medium"
                          onClick={() => {
                            setCancellationReason("");
                            setIsCancelDialogOpen(true);
                          }}
                        >
                          🚫 Cancel Order
                        </Button>
                      </div>
                    )}
                </div>
              ) : (
                <div className="text-center text-rose-600 py-10">
                  Data unavailable.
                </div>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
      {isSheetOpen && isRiderAssignmentOpen && selectedOrder && <RiderAssignmentDialog orderId={selectedOrder.id} onClose={() => setIsRiderAssignmentOpen(false)} />}

      <Dialog open={isPaymentOpen} onOpenChange={setIsPaymentOpen}>
        <DialogContent className="overflow-x-hidden max-w-md w-full p-6 rounded-xl border-stone-200 bg-white">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-stone-900">Log Additional Payment</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <Button
              type="button"
              variant={isSplitPayment ? "default" : "outline"}
              className="w-full"
              onClick={() => {
                const next = !isSplitPayment;
                setIsSplitPayment(next);
                if (next) {
                  setPaymentMethod2(paymentMethod === "Cash" ? "GCash" : "Cash");
                  setPaymentAmount2(
                    Math.max(0, Number(orderDetails?.balanceDue || 0) - Number(paymentAmount || 0)),
                  );
                }
              }}
            >
              {isSplitPayment ? "✓ Split Payment Enabled" : "➕ Split Payment (2 Channels)"}
            </Button>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-stone-700 block">
                {isSplitPayment ? "Payment 1 Amount (₱)" : "Amount Received (₱)"}
              </label>
              <Input
                type="number"
                value={paymentAmount}
                onChange={(e) => {
                  const amount = parseFloat(e.target.value) || "";
                  setPaymentAmount(amount);
                  if (isSplitPayment) {
                    setPaymentAmount2(
                      Math.max(0, Number(orderDetails?.balanceDue || 0) - Number(amount || 0)),
                    );
                  }
                }}
                placeholder="e.g., 3000"
                className="h-10 border-stone-300"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-stone-700 block">
                Payment Method
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => {
                  const nextMethod = e.target.value;
                  setPaymentMethod(nextMethod);
                  if (isSplitPayment) {
                    setPaymentMethod2(nextMethod === "Cash" ? "GCash" : "Cash");
                  }
                }}
                className="w-full h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
              >
                <option value="GCash">GCash</option>
                <option value="Cash">Physical Cash</option>
                <option value="Maya">Maya</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
            </div>
            <Input
              value={paymentReference}
              onChange={(event) => setPaymentReference(event.target.value)}
              placeholder="Payment 1 reference # (optional)"
            />
            {isSplitPayment && (
              <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
                <label className="text-sm font-medium text-stone-700 block">
                  Payment 2 Amount (₱)
                </label>
                <Input
                  type="number"
                  value={paymentAmount2}
                  onChange={(event) => setPaymentAmount2(parseFloat(event.target.value) || "")}
                />
                <select
                  value={paymentMethod2}
                  onChange={(event) => setPaymentMethod2(event.target.value)}
                  className="w-full h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                >
                  <option value="Cash">Cash</option>
                  <option value="GCash">GCash</option>
                  <option value="Maya">Maya</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
                <Input
                  value={paymentReference2}
                  onChange={(event) => setPaymentReference2(event.target.value)}
                  placeholder="Payment 2 reference # (optional)"
                />
              </div>
            )}
            <Button
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white mt-2 h-11 font-semibold"
              disabled={paymentMutation.isPending || !paymentAmount || (isSplitPayment && !paymentAmount2)}
              onClick={() => {
                if (!selectedOrder) return;
                paymentMutation.mutate(
                  isSplitPayment
                    ? {
                        orderId: selectedOrder.id,
                        splits: [
                          { amount: Number(paymentAmount), paymentMethod, referenceNumber: paymentReference || undefined },
                          { amount: Number(paymentAmount2), paymentMethod: paymentMethod2, referenceNumber: paymentReference2 || undefined },
                        ],
                      }
                    : {
                        orderId: selectedOrder.id,
                        amount: Number(paymentAmount),
                        paymentProvider: paymentMethod,
                        referenceNumber: paymentReference || undefined,
                      },
                  {
                    onSuccess: () => {
                      setIsPaymentOpen(false);
                      setPaymentAmount("");
                      setPaymentAmount2("");
                      setPaymentReference("");
                      setPaymentReference2("");
                      setIsSplitPayment(false);
                    },
                  }
                );
              }}
            >
              {paymentMutation.isPending ? "Logging..." : isSplitPayment ? "💾 Record Split Payment" : "Confirm Deposit"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(paymentToVoid)}
        onOpenChange={(open) => {
          if (!open && !voidPaymentMutation.isPending) {
            setPaymentToVoid(null);
            setVoidReason("");
          }
        }}
      >
        <AlertDialogContent className="sm:max-w-md rounded-xl border-stone-200 bg-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-stone-900">
              Are you sure you want to void this ₱
              {Number(paymentToVoid?.amount || 0).toLocaleString()} payment?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-stone-600">
              Pa-void po: only an Owner can reverse this ledger entry. The
              original transaction will remain visible in the audit history.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-1 py-2">
            <label className="block text-xs font-medium text-stone-700">
              Reason for voiding <span className="text-rose-500">*</span>
            </label>
            <Textarea
              placeholder="Typo: meant ₱1,000 instead of ₱10,000"
              value={voidReason}
              onChange={(event) => setVoidReason(event.target.value)}
              rows={3}
              className="resize-none bg-white text-sm border-stone-300"
              required
            />
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={voidPaymentMutation.isPending}>
              Keep Payment
            </AlertDialogCancel>
            <Button
              variant="destructive"
              className="bg-rose-600 text-white hover:bg-rose-700"
              disabled={voidPaymentMutation.isPending || !voidReason.trim()}
              onClick={async () => {
                const targetOrderId = orderDetails?.id || selectedOrder?.id;
                if (!targetOrderId || !paymentToVoid) return;
                try {
                  await voidPaymentMutation.mutateAsync({
                    orderId: targetOrderId,
                    paymentLogId: paymentToVoid.id,
                    reason: voidReason,
                    voidedBy: user ? (user.fullName ? `${user.fullName} (@${user.username})` : user.username) : undefined,
                  });
                  toast.success("Payment voided and balance due restored.");
                  setPaymentToVoid(null);
                  setVoidReason("");
                } catch (error) {
                  const message = isAxiosError<{ message?: string }>(error) && error.response?.data?.message;
                  toast.error(message || "Failed to void payment. Owner authorization is required.");
                }
              }}
            >
              {voidPaymentMutation.isPending ? "Voiding..." : "Confirm Void"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* In-Dossier Cancellation Confirmation Modal */}
      <AlertDialog
        open={isCancelDialogOpen}
        onOpenChange={setIsCancelDialogOpen}
      >
        <AlertDialogContent className="sm:max-w-md rounded-xl border-stone-200 bg-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-stone-900">
              Cancel Order #{orderDetails?.orderReference || selectedOrder?.orderReference || orderDetails?.id || selectedOrder?.id}?
            </AlertDialogTitle>
            <AlertDialogDescription className="text-stone-600">
              This action will void the booking, immediately release the
              reserved pig back into sellable inventory, and log your name in
              the audit ledger.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-3 py-2">
            <p className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
              Select Preset Reason
            </p>
            <div className="flex flex-wrap gap-2">
              {PRESET_CANCEL_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCancellationReason(preset)}
                  className={cn(
                    "text-xs px-2.5 py-1.5 rounded-full border transition-all cursor-pointer font-medium",
                    cancellationReason === preset
                      ? "bg-rose-100 border-rose-300 text-rose-800 shadow-2xs"
                      : "bg-stone-50 border-stone-200 text-stone-600 hover:bg-stone-100"
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-stone-700 block">
                Custom or Adjusted Notes <span className="text-rose-500">*</span>
              </label>
              <Textarea
                placeholder="Enter detailed reason for voiding this booking..."
                value={cancellationReason}
                onChange={(e) => setCancellationReason(e.target.value)}
                rows={3}
                className="resize-none bg-white text-sm border-stone-300"
                required
              />
            </div>
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setIsCancelDialogOpen(false)}>
              Keep Booking
            </AlertDialogCancel>
            <Button
              variant="destructive"
              className="bg-rose-600 hover:bg-rose-700 text-white"
              disabled={
                cancelOrderMutation.isPending || !cancellationReason.trim()
              }
              onClick={() => {
                const targetId = orderDetails?.id || selectedOrder?.id;
                if (!targetId) return;
                cancelOrderMutation.mutate({
                  orderId: targetId,
                  reason: cancellationReason.trim(),
                });
              }}
            >
              {cancelOrderMutation.isPending
                ? "Cancelling..."
                : "Confirm Cancellation"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
