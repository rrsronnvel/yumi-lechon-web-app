import { hasRole, roleAccess } from "@/utils/roles";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, useMemo } from "react";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { useOrderDetails } from "@/hooks/useOrderDetails";
import { useOrderAuditLogs } from "@/hooks/useOrderAuditLogs";
import { QuickAssistedAdmin } from "./AssistedByAdminField";
import { useLogPayment } from "@/hooks/useLogPayment";
import { useVoidPaymentMutation } from "@/hooks/useVoidPayment";
import { isCashInStaffCustody } from "@/hooks/useManifest";
import { usePromos } from "@/hooks/usePromos";
import { RiderRemittanceDetails } from "@/components/manifest/RiderRemittanceDetails";
import { WalkInBadge } from "@/components/WalkInBadge";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import {
  generateBookingConfirmation,
  TemplateOrderData,
} from "@/utils/messengerTemplates";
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
import { sanitizeMojibake } from "@/utils/sanitizeDisplayText";
import EditOrderForm from "@/components/ui/orders/EditOrderForm";
import { RiderAssignmentDialog } from "@/components/ui/orders/RiderAssignmentDialog";
import { backupRiderLabel } from "@/utils/splitMoto";
import { isWalkInOrder } from "@/utils/walkIn";
import apiClient from "@/services/apiClient";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sparkles,
  Bike,
  CreditCard,
  Edit3,
  Copy,
  History,
  AlertTriangle,
} from "lucide-react";

export interface OrderDetailsModalProps {
  orderId: number | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  initiallyEditing?: boolean;
}

export default function OrderDetailsModal({
  orderId,
  isOpen,
  onClose,
  initiallyEditing = false,
}: OrderDetailsModalProps) {
  const { isOwner, user } = useAuth();
  const queryClient = useQueryClient();

  const [isEditing, setIsEditing] = useState(initiallyEditing);
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number | "">("");
  const [paymentMethod, setPaymentMethod] = useState("GCash");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [paymentAmount2, setPaymentAmount2] = useState<number | "">("");
  const [paymentMethod2, setPaymentMethod2] = useState("Cash");
  const [referenceNumber2, setReferenceNumber2] = useState("");

  const [isRiderAssignmentOpen, setIsRiderAssignmentOpen] = useState(false);

  const [paymentToVoid, setPaymentToVoid] = useState<any | null>(null);
  const [voidReason, setVoidReason] = useState("");

  // Data fetching
  const { data: orderDetails, isLoading: isDetailsLoading } = useOrderDetails(orderId);
  const { data: promos } = usePromos(isOpen && Boolean(orderDetails?.promoPackageCode));
  const { data: auditLogs, isLoading: isAuditLoading } = useOrderAuditLogs(orderId);

  // Mutations
  const paymentMutation = useLogPayment();
  const voidPaymentMutation = useVoidPaymentMutation();

  const confirmOwnerMutation = useMutation({
    mutationFn: async (id: number) => {
      const response = await apiClient.patch(`/orders/${id}/owner-confirm`);
      return response.data;
    },
    onSuccess: () => {
      toast.success("Order confirmed by Owner!");
      queryClient.invalidateQueries({ queryKey: ["order", orderId] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["manifest"] });
    },
    onError: () => toast.error("Failed to confirm order."),
  });

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["order", orderId] }),
      queryClient.invalidateQueries({ queryKey: ["orders"] }),
      queryClient.invalidateQueries({ queryKey: ["manifest"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      queryClient.invalidateQueries({ queryKey: ["riders"] }),
      queryClient.invalidateQueries({ queryKey: ["orders", orderId, "audit-logs"] }),
    ]);
  };

  const promoCustomization = useMemo(
    () => parsePromoCustomization(orderDetails?.freebiesConfigJson),
    [orderDetails?.freebiesConfigJson],
  );
  const promoSplits = useMemo(
    () => parsePromoSplits(orderDetails?.freebiesConfigJson),
    [orderDetails?.freebiesConfigJson],
  );
  const promoPackage = promos?.find((promo) => promo.code === orderDetails?.promoPackageCode);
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
  const wholePigCount = useMemo(
    () =>
      (orderDetails?.orderItems || []).reduce((total: number, item: any) => (
        Number(item.itemCategory?.minimumWeightKg) >= 13 ? total + Number(item.quantity || 0) : total
      ), 0),
    [orderDetails?.orderItems],
  );
  const bellyItems = useMemo<BellyFreebieSource[]>(() => {
    const grouped = new Map<number, number>();
    (orderDetails?.orderItems || []).forEach((item: any) => {
      const catName = String(item.itemCategory?.name || "");
      const minW = Number(item.itemCategory?.minimumWeightKg || 0);
      if (!/belly/i.test(catName) && !(minW >= 2 && minW <= 5)) return;
      const nameWeight = Number(catName.match(/([2-5])\s*kg/i)?.[1]);
      const kg = nameWeight || Math.round(minW);
      if (kg < 2 || kg > 5) return;
      grouped.set(kg, (grouped.get(kg) || 0) + Number(item.quantity || 0));
    });
    return Array.from(grouped, ([kg, quantity]) => ({ kg, quantity }));
  }, [orderDetails?.orderItems]);
  const freebiesSummary = useMemo(() => {
    if (!orderDetails) return "";
    return (
      resolveOrderFreebiesSummary({
        freebiesSummary: orderDetails.freebiesSummary,
        freebiesConfigJson: orderDetails.freebiesConfigJson,
        promoPackageCode: orderDetails.promoPackageCode,
        promoPackageLabel: orderDetails.promoPackageLabel,
        promoPackage,
        promos,
        wholePigCount,
        bellyItems,
      }) || ""
    );
  }, [orderDetails, promoPackage, promos, wholePigCount, bellyItems]);

  const {
    primaryPromoBadge,
    secondaryFreebiesSummary,
  } = useMemo(
    () => resolveDossierPromoPills(promoBadge, freebiesSummary),
    [promoBadge, freebiesSummary],
  );
  const displayedBalanceDue = useMemo(
    () => resolveDisplayedBalanceDue(orderDetails),
    [orderDetails],
  );

  const handleShareDetails = () => {
    if (!orderDetails) return;
    const subtotal = Number(orderDetails.price || 0);
    const deliveryFee = Number(orderDetails.deliveryFee || 0);
    const grandTotal = Number(orderDetails.grandTotal || 0);
    const downpayment = Number(orderDetails.downpayment || 0);
    const bookingData: TemplateOrderData = {
      orderNumber: orderDetails.orderReference || orderDetails.id,
      customerName: orderDetails.customerName || "Customer",
      targetDeliveryTime: orderDetails.targetDeliveryTime,
      fulfillment: Number(orderDetails.fulfillment ?? 1),
      deliveryAddress: orderDetails.deliveryAddress || "",
      landmark: orderDetails.landmark || undefined,
      items: (orderDetails.orderItems || []).map((item: any) => ({
        categoryName: item.itemCategory?.name || "Lechon Size",
        quantity: Number(item.quantity || 1),
      })),
      freebiesSummary: freebiesSummary || null,
      subtotal,
      deliveryFee,
      grandTotal,
      downpayment,
      balanceDue: displayedBalanceDue,
      remarks: orderDetails.remarks || "",
    };
    const msg = generateBookingConfirmation(bookingData);
    navigator.clipboard.writeText(msg).then(() => {
      toast.success("Booking details copied to clipboard!");
    });
  };

  const { isSplitPaymentChannel, paymentBadgeLabel, displayMethod } = useMemo(() => {
    if (!orderDetails) return { isSplitPaymentChannel: false, paymentBadgeLabel: "", displayMethod: "None" };

    const activeLogs = (orderDetails.paymentLogs || []).filter(
      (p: any) => !p.isVoided && Number(p.amount || 0) > 0,
    );
    const logChannels = Array.from(
      new Set(activeLogs.map((p: any) => (p.paymentMethod || "").trim()).filter(Boolean)),
    );
    const summaryChannels = (orderDetails.paymentChannelsSummary || [])
      .filter((s: any) => Number(s.amount || 0) > 0)
      .map((s: any) => (s.paymentMethod || "").trim())
      .filter(Boolean);

    const distinctChannels = logChannels.length > 0 ? logChannels : summaryChannels;

    if (distinctChannels.length >= 2) {
      return {
        isSplitPaymentChannel: true,
        paymentBadgeLabel: `Split (${distinctChannels.join(" + ")})`,
        displayMethod: "Split",
      };
    }

    const dpMethod = (orderDetails.downpaymentMethod || "").trim();
    if (dpMethod.toLowerCase().startsWith("split")) {
      return {
        isSplitPaymentChannel: true,
        paymentBadgeLabel: dpMethod,
        displayMethod: "Split",
      };
    }

    const single = distinctChannels[0] || dpMethod || "Cash";
    return {
      isSplitPaymentChannel: false,
      paymentBadgeLabel: single,
      displayMethod: single,
    };
  }, [orderDetails]);

  const handlePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderId) return;

    if (isSplitPayment) {
      const amt1 = Number(paymentAmount);
      const amt2 = Number(paymentAmount2);
      if (!amt1 || amt1 <= 0 || !amt2 || amt2 <= 0) {
        toast.error("Please enter valid amounts for both split payments.");
        return;
      }
      paymentMutation.mutate(
        {
          orderId,
          splits: [
            { amount: amt1, paymentMethod, referenceNumber },
            { amount: amt2, paymentMethod: paymentMethod2, referenceNumber: referenceNumber2 },
          ],
        },
        {
          onSuccess: async () => {
            await invalidateAll();
            setIsPaymentOpen(false);
            setPaymentAmount("");
            setPaymentAmount2("");
            setReferenceNumber("");
            setReferenceNumber2("");
          },
        }
      );
    } else {
      const amt = Number(paymentAmount);
      if (!amt || amt <= 0) {
        toast.error("Please enter a valid payment amount.");
        return;
      }
      paymentMutation.mutate(
        {
          orderId,
          amount: amt,
          paymentProvider: paymentMethod,
          referenceNumber,
        },
        {
          onSuccess: async () => {
            await invalidateAll();
            setIsPaymentOpen(false);
            setPaymentAmount("");
            setReferenceNumber("");
          },
        }
      );
    }
  };

  const handleVoidPaymentSubmit = () => {
    if (!paymentToVoid || !orderId) return;
    if (!voidReason.trim()) {
      toast.error("Please provide a reason for voiding this payment.");
      return;
    }

    voidPaymentMutation.mutate(
      {
        orderId,
        paymentLogId: paymentToVoid.id,
        reason: voidReason.trim(),
        voidedBy: user?.username || "owner",
      },
      {
        onSuccess: async () => {
          toast.success("Payment voided successfully.");
          await invalidateAll();
          setPaymentToVoid(null);
          setVoidReason("");
        },
        onError: (err: any) => {
          toast.error(err?.response?.data?.message || "Failed to void payment.");
        },
      }
    );
  };

  const backupLabel = orderDetails ? backupRiderLabel(orderDetails, "settlement") : null;
  const sanitizedRemarks = sanitizeMojibake(orderDetails?.remarks);
  const heldByStaffAmount = Number(orderDetails?.heldByStaffAmount || 0);
  const heldPaymentMethod = String(orderDetails?.heldPaymentMethod || "")
    .trim()
    .toLowerCase();
  const hasPhysicalStaffCustody =
    isCashInStaffCustody(orderDetails?.settlementCustodyStatus) &&
    orderDetails?.heldByStaffAmount != null &&
    (heldPaymentMethod === "" || heldPaymentMethod === "cash");

  return (
    <>
      <Sheet open={isOpen} onOpenChange={(open) => { if (!open) { setIsEditing(false); setIsRiderAssignmentOpen(false); onClose(); } }}>
        <SheetContent portalClassName="print:hidden" className="w-full sm:max-w-xl md:max-w-2xl lg:max-w-3xl overflow-y-auto overflow-x-hidden bg-[#FAF6F4] p-4 sm:p-6">
          <SheetHeader className="mb-4 p-0">
            <div className="flex flex-col gap-3 pb-3 border-b border-stone-200">
              <div className="space-y-1 min-w-0 pr-8">
                <div className="flex items-center gap-2 flex-wrap">
                  <SheetTitle className="text-2xl font-black font-mono text-stone-900">
                    #{orderDetails?.orderReference || orderId}
                  </SheetTitle>
                  <WalkInBadge
                    source={orderDetails?.source}
                    customerName={orderDetails?.customerName}
                    facebookName={orderDetails?.facebookName}
                  />
                  <PersonalFbBadge source={orderDetails?.source} />
                  {orderDetails?.isTrustedCustomer && (
                    <Badge
                      variant="outline"
                      className="bg-amber-50 text-amber-800 border-amber-300 text-[10px] px-1.5 py-0 font-bold"
                    >
                      👑 VIP
                    </Badge>
                  )}
                  {orderDetails?.isDraft ? (
                    <Badge variant="outline" className="bg-purple-100 text-purple-800 border-purple-300 text-xs font-semibold">
                      📝 Draft
                    </Badge>
                  ) : orderDetails?.isCancelled ? (
                    <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-300 text-xs font-semibold">
                      🛑 Cancelled
                    </Badge>
                  ) : orderDetails?.routingStatus === "Delivered" ? (
                    <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 text-xs font-semibold">
                      🟢 Delivered
                    </Badge>
                  ) : orderDetails?.routingStatus === "Assigned" ? (
                    <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-300 text-xs font-semibold">
                      🛵 Assigned
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="bg-stone-100 text-stone-700 border-stone-300 text-xs font-semibold">
                      ⚪ Unassigned
                    </Badge>
                  )}
                </div>
                <SheetDescription className="text-xs text-stone-500">
                  {isEditing
                    ? "Editing order properties and recalculating schedule."
                    : "Complete customer booking dossier, payment history, and fulfillment tracking."}
                </SheetDescription>
              </div>

              {/* Action Buttons Toolbar */}
              <div className="flex items-center gap-2 flex-wrap pt-0.5">
                {isOwner && orderDetails && !orderDetails.isOwnerConfirmed && !orderDetails.isDraft && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={confirmOwnerMutation.isPending}
                    className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs"
                    onClick={() => confirmOwnerMutation.mutate(orderDetails.id)}
                  >
                    ✅ Confirm Order
                  </Button>
                )}
                {orderDetails && !isEditing && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs h-8 gap-1.5 border-stone-300 bg-white text-stone-700 hover:bg-stone-100 shadow-2xs font-semibold cursor-pointer"
                    onClick={handleShareDetails}
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy for Messenger</span>
                  </Button>
                )}
                {orderDetails && !orderDetails.isCancelled && (
                  <Button
                    className="bg-emerald-600 hover:bg-emerald-700 text-white h-8 text-xs font-semibold shadow-2xs cursor-pointer inline-flex items-center gap-1.5"
                    size="sm"
                    onClick={() => {
                      setPaymentAmount(displayedBalanceDue > 0 ? displayedBalanceDue : "");
                      setIsPaymentOpen(true);
                    }}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>{displayedBalanceDue > 0 ? "+ Record Payment" : "Log Payment"}</span>
                  </Button>
                )}
                {orderDetails && (
                  <Button
                    variant={isEditing ? "outline" : "default"}
                    size="sm"
                    className={`h-8 text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 ${
                      !isEditing ? "bg-[#C81E1E] hover:bg-[#A81818] text-white" : ""
                    }`}
                    onClick={() => setIsEditing(!isEditing)}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{isEditing ? "Close Editor" : "Edit Details"}</span>
                  </Button>
                )}
              </div>
            </div>
          </SheetHeader>

          {/* Body Content */}
          {isDetailsLoading ? (
            <div className="py-20 text-center text-stone-500 animate-pulse space-y-2">
              <div className="text-2xl">📋</div>
              <div className="font-medium text-sm">Pulling dossier from vault...</div>
            </div>
          ) : isEditing && orderDetails ? (
            <div className="mt-2">
              <EditOrderForm
                order={orderDetails}
                onClose={() => {
                  setIsEditing(false);
                  invalidateAll();
                }}
              />
            </div>
          ) : orderDetails ? (
            <div className="space-y-4 text-xs sm:text-sm animate-in fade-in duration-200">
              {/* CARD 1: CUSTOMER & LOGISTICS */}
              <div className="bg-white p-4 sm:p-5 rounded-xl border border-stone-200/90 shadow-2xs space-y-3">
                <h3 className="font-bold text-base border-b border-stone-200 pb-2 text-stone-900 flex items-center gap-2">
                  <span>📍</span>
                  <span>Customer &amp; Logistics</span>
                </h3>
                <div className="grid grid-cols-2 gap-3 text-xs sm:text-sm">
                  <div className="col-span-2 sm:col-span-1">
                    <p className="text-stone-500 text-[11px] font-semibold uppercase">Customer Name</p>
                    <p className="font-bold text-stone-900 text-sm mt-0.5">{orderDetails.customerName}</p>
                  </div>
                  <div>
                    <p className="text-stone-500 text-[11px] font-semibold uppercase">Contact Number</p>
                    <p className="font-mono font-medium text-stone-800 mt-0.5">{orderDetails.contactNumber || "N/A"}</p>
                  </div>
                  <div>
                    <p className="text-stone-500 text-[11px] font-semibold uppercase">FB / Messenger Name</p>
                    <p className="font-medium text-blue-800 mt-0.5">{orderDetails.facebookName || "—"}</p>
                  </div>
                  <div>
                    <p className="text-stone-500 text-[11px] font-semibold uppercase">Target Schedule</p>
                    <p className="font-semibold text-amber-900 mt-0.5">
                      {orderDetails.targetDeliveryTime
                        ? new Date(orderDetails.targetDeliveryTime).toLocaleString("en-PH", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                            hour12: true,
                          })
                        : "📅 Date Pending"}
                    </p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-stone-500 text-[11px] font-semibold uppercase">Delivery Address</p>
                    <p className="font-medium text-stone-800 mt-0.5">
                      {orderDetails.deliveryAddress || (
                        Number(orderDetails.fulfillment) === 0 ? "Store Counter Pickup" : "Venue TBD"
                      )}
                    </p>
                    {orderDetails.landmark && (
                      <p className="text-xs text-amber-800 font-medium mt-1">
                        🧭 Landmark: {orderDetails.landmark}
                      </p>
                    )}
                  </div>
                </div>

                {orderId != null && <QuickAssistedAdmin
                  key={orderId}
                  orderId={orderId}
                  value={orderDetails.assistedByAdmin}
                  canEdit={hasRole(user?.role, roleAccess.operations)}
                />}

                {/* Courier / Dispatch Status */}
                <div className="pt-2 border-t border-stone-100">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-stone-50 rounded-lg border border-stone-200">
                    <div>
                      <p className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
                        <Bike className="w-3.5 h-3.5 text-amber-700" />
                        <span>
                          {orderDetails.assignedRiderName
                            ? `${backupLabel ? "Lead Rider" : "Rider"}: ${orderDetails.assignedRiderName}`
                            : Number(orderDetails.fulfillment) === 0
                              ? "🏪 Store Counter Pickup"
                              : Number(orderDetails.fulfillment) === 2
                                ? "📦 Lalamove Courier"
                                : "Unassigned Rider"}
                        </span>
                      </p>
                      {backupLabel && <p className="mt-1 text-xs font-bold text-amber-900">{backupLabel}</p>}
                    </div>
                    {Number(orderDetails.fulfillment) === 1 && hasRole(user?.role, roleAccess.dispatch) && !orderDetails.isCancelled && !orderDetails.isDraft && !orderDetails.isTimeTbd && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs border-blue-300 text-blue-800 hover:bg-blue-50 font-semibold cursor-pointer"
                        onClick={() => setIsRiderAssignmentOpen(true)}
                      >
                        Assign / Change Rider
                      </Button>
                    )}
                  </div>

                </div>

                {sanitizedRemarks && (
                  <div className="p-2.5 bg-amber-50/80 border border-amber-200 rounded-lg text-xs">
                    <p className="font-bold text-amber-900 uppercase tracking-wide text-[10px]">Prep Remarks</p>
                    <p className="text-stone-800 mt-0.5">{sanitizedRemarks}</p>
                  </div>
                )}
              </div>

              {/* CARD 2: ITEMS ORDERED & MANIFEST */}
              <div className="bg-white p-4 sm:p-5 rounded-xl border border-stone-200/90 shadow-2xs space-y-3">
                <h3 className="font-bold text-base border-b border-stone-200 pb-2 text-stone-900 flex items-center gap-2">
                  <span>🍖</span>
                  <span>Order Items</span>
                </h3>

                <div className="flex flex-wrap gap-1.5">
                  {primaryPromoBadge && (
                    <Badge
                      variant="outline"
                      className={`h-auto max-w-full whitespace-normal text-xs font-semibold py-1 ${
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
                      className={`h-auto max-w-full whitespace-normal text-[11px] font-bold py-0.5 ${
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
                      className={`h-auto max-w-full whitespace-normal text-xs font-semibold py-1 ${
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

                <div className="space-y-2">
                  {orderDetails.orderItems?.map((item: any, idx: number) => {
                    const isUpgraded = item.fulfilledCategoryName && item.fulfilledItemCategoryId !== item.itemCategoryId;
                    return (
                      <div key={idx} className="flex justify-between items-center p-2.5 bg-stone-50 rounded-lg border border-stone-100">
                        <div>
                          <p className="font-bold text-stone-900 text-sm">
                            {item.quantity}x {item.itemCategory?.name || "Lechon"}
                          </p>
                          {item.customWeightDisplay && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-700 bg-purple-50 border border-purple-200 px-1.5 py-0.2 rounded mt-0.5">
                              <Sparkles className="w-2.5 h-2.5" />
                              Custom: {item.customWeightDisplay}
                            </span>
                          )}
                          {isUpgraded && (
                            <span className="block text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded mt-1">
                              🔄 Fulfilled as: {item.fulfilledCategoryName}
                            </span>
                          )}
                        </div>
                        <div className="text-right font-mono font-bold text-stone-900 text-sm">
                          ₱{Number(item.totalPrice || orderDetails.price || 0).toLocaleString()}
                        </div>
                      </div>
                    );
                  })}

                  {orderDetails.addOns && (
                    <div className="pt-2 border-t border-dashed border-stone-200 text-xs text-stone-700">
                      <span className="font-bold text-stone-900">Add-Ons: </span>
                      <span>{orderDetails.addOns}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* CARD 3: FINANCIAL LEDGER & PAYMENT HISTORY */}
              <div className="bg-white p-4 sm:p-5 rounded-xl border border-stone-200/90 shadow-2xs space-y-3">
                <h3 className="font-bold text-base border-b border-stone-200 pb-2 text-stone-900 flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span>💵</span>
                    <span>Financial Ledger</span>
                  </span>
                  <span className="font-mono text-sm text-stone-500">
                    Grand Total: ₱{Number(orderDetails.grandTotal || 0).toLocaleString()}
                  </span>
                </h3>

                <div className="space-y-1.5 text-xs sm:text-sm">
                  <div className="flex justify-between text-stone-600">
                    <span>Lechon Subtotal:</span>
                    <span className="font-mono font-medium">₱{Number(orderDetails.price || 0).toLocaleString()}</span>
                  </div>
                  {Number(orderDetails.deliveryFee || 0) > 0 && (
                    <div className="flex justify-between text-stone-600">
                      <span>Delivery Fee:</span>
                      <span className="font-mono font-medium">₱{Number(orderDetails.deliveryFee).toLocaleString()}</span>
                    </div>
                  )}
                  {Number(orderDetails.discount || 0) > 0 && (
                    <div className="flex justify-between text-rose-600 font-medium">
                      <span>Discount:</span>
                      <span className="font-mono">- ₱{Number(orderDetails.discount).toLocaleString()}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center text-emerald-700 font-semibold border-t border-stone-100 pt-1">
                    <span>Downpayment / Store Paid:</span>
                    <span className="flex items-center gap-2">
                      <span className="font-mono">- ₱{Number(orderDetails.downpayment || 0).toLocaleString()}</span>
                      {Number(orderDetails.downpayment || 0) > 0 && (
                        <Badge
                          variant="outline"
                          className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                            isSplitPaymentChannel
                              ? "border-purple-300 bg-purple-50 text-purple-900 font-bold"
                              : "border-emerald-200 bg-emerald-50 text-emerald-800"
                          }`}
                        >
                          {isSplitPaymentChannel ? (
                            `🔀 ${paymentBadgeLabel}`
                          ) : (
                            <>
                              {displayMethod === "Cash"
                                ? "💵"
                                : displayMethod === "Maya"
                                  ? "💚"
                                  : displayMethod === "Bank Transfer"
                                    ? "🏦"
                                    : "📱"}{" "}
                              {displayMethod}
                            </>
                          )}
                        </Badge>
                      )}
                    </span>
                  </div>
                  {hasPhysicalStaffCustody && (
                    <div className="flex justify-between text-amber-800 font-bold bg-amber-50 p-1.5 rounded">
                      <span>Held in Staff Drawer ({orderDetails.heldPaymentMethod || "Cash"}):</span>
                      <span className="font-mono">
                        ₱{heldByStaffAmount.toLocaleString()}
                      </span>
                    </div>
                  )}
                  <RiderRemittanceDetails order={orderDetails} />
                  {Number(orderDetails.digitalTransferAmount || 0) > 0 &&
                    orderDetails.settlementCustodyStatus !== "Settled" && (
                    <div className="space-y-1 rounded-lg border border-sky-300 bg-sky-50 p-2 text-sky-950">
                      <div className="flex justify-between font-bold gap-3">
                        <span>🏦 Awaiting Owner Digital Check ({orderDetails.digitalTransferMethod || orderDetails.heldPaymentMethod || "Digital"}):</span>
                        <span className="font-mono shrink-0">
                          ₱{Number(orderDetails.digitalTransferAmount).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[11px] font-mono break-words">
                        Bank / Reference Note: {orderDetails.digitalReferenceNote || "Not recorded"}
                      </p>
                    </div>
                  )}
                  {orderDetails.settlementCustodyStatus === "AwaitingOwnerDigitalVerification" &&
                    Number(orderDetails.deliveryFee || 0) > 0 && (
                    <div className="rounded-lg border-2 border-amber-400 bg-amber-100 p-2.5 text-xs font-black text-amber-950">
                      💸 Rider Fee Payout: Owner to send ₱{Number(orderDetails.deliveryFee).toLocaleString()} to {orderDetails.assignedRiderName || "the assigned rider"} via GCash (Customer paid full balance digitally)
                    </div>
                  )}
                  <div className="flex justify-between text-base font-black text-stone-900 border-t border-stone-200 pt-1.5">
                    <span>Customer Balance Due:</span>
                    <span className={`font-mono ${displayedBalanceDue > 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {hasPhysicalStaffCustody
                        ? "₱0 (Awaiting Owner Verification)"
                        : orderDetails.settlementCustodyStatus === "AwaitingOwnerDigitalVerification"
                          ? "₱0 (Awaiting Owner Digital Check)"
                          : displayedBalanceDue <= 0
                            ? "₱0 (Paid in Full)"
                            : `₱${displayedBalanceDue.toLocaleString()}`}
                    </span>
                  </div>
                </div>

                {/* Payment History Logs */}
                {orderDetails.paymentLogs?.length > 0 && (
                  <div className="pt-3 border-t border-stone-200 space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-stone-500">Payment History Logs</p>
                    <div className="space-y-1.5">
                      {orderDetails.paymentLogs.map((p: any) => (
                        <div key={p.id} className={`p-2 rounded-lg border text-xs flex items-center justify-between ${
                          p.isVoided ? "bg-rose-50 border-rose-200 opacity-60 line-through" : "bg-stone-50 border-stone-200"
                        }`}>
                          <div>
                            <span className="font-bold text-stone-900">{p.paymentMethod}</span>
                            <span className="font-mono font-semibold text-emerald-800 ml-1.5">
                              ₱{Number(p.amount || 0).toLocaleString()}
                            </span>
                            {p.referenceNumber && (
                              <span className="text-stone-500 text-[11px] block">Ref: {p.referenceNumber}</span>
                            )}
                            <span className="text-stone-400 text-[10px] block">
                              {formatPhilippineTimestamp(p.createdAt)}
                              {p.recordedBy ? ` • by @${String(p.recordedBy).replace(/^@/, "")}` : ""}
                            </span>
                          </div>
                          <div>
                            {p.isVoided ? (
                              <Badge className="bg-rose-100 text-rose-800 text-[10px]">Voided</Badge>
                            ) : isOwner ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 text-[11px] text-rose-600 hover:bg-rose-50 font-semibold"
                                onClick={() => setPaymentToVoid(p)}
                              >
                                Void
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* CARD 4: AUDIT TRAIL */}
              <div className="bg-white p-4 sm:p-5 rounded-xl border border-stone-200/90 shadow-2xs space-y-2">
                <h3 className="font-bold text-sm border-b border-stone-200 pb-2 text-stone-700 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-stone-500" />
                  <span>Audit History</span>
                </h3>
                {isAuditLoading ? (
                  <p className="text-stone-400 text-xs">Loading audit trail...</p>
                ) : auditLogs?.length ? (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {auditLogs.map((log: any) => (
                      <div key={log.id} className="text-xs border-b border-stone-100 pb-1">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-stone-900">{log.actionType}</span>
                            <span className="text-stone-500 text-[11px] ml-1.5">by {log.changedBy || "system"}</span>
                          </div>
                          {log.timestamp && (
                            <span className="text-stone-400 text-[10px] shrink-0">
                              {formatPhilippineTimestamp(log.timestamp)}
                            </span>
                          )}
                        </div>
                        <p className="text-stone-600 text-[11px] font-mono mt-0.5">
                          {log.changeDescription || log.changes || log.details || log.actionType}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-stone-400 text-xs">No modification history recorded.</p>
                )}
              </div>
            </div>
          ) : (
            <div className="py-20 text-center text-rose-600 font-semibold text-sm">
              Failed to load order #{orderId}.
            </div>
          )}
        </SheetContent>
      </Sheet>
      {isOpen && isRiderAssignmentOpen && orderId && <RiderAssignmentDialog orderId={orderId} onClose={() => setIsRiderAssignmentOpen(false)} />}

      {/* LOG PAYMENT DIALOG */}
      <Dialog open={isPaymentOpen} onOpenChange={setIsPaymentOpen}>
        <DialogContent className="sm:max-w-md bg-white border border-stone-300 rounded-2xl shadow-xl p-5">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-stone-900 flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-emerald-700" />
              <span>Log Payment for #{orderDetails?.orderReference || orderId}</span>
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handlePaymentSubmit} className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-stone-500 font-medium">Customer: {orderDetails?.customerName}</span>
              <span className="font-bold text-rose-700 font-mono">
                Balance: ₱{displayedBalanceDue.toLocaleString()}
              </span>
            </div>

            <div className="flex items-center justify-between py-1 border-y border-stone-100">
              <span className="text-xs font-semibold text-stone-700">Split into 2 payment channels?</span>
              <input
                type="checkbox"
                checked={isSplitPayment}
                onChange={(e) => setIsSplitPayment(e.target.checked)}
                className="h-4 w-4 rounded border-stone-300 text-emerald-600 cursor-pointer"
              />
            </div>

            {/* Payment Leg 1 */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold text-stone-700">
                {isSplitPayment ? "Payment Leg 1" : "Payment Amount & Channel"}
              </Label>
              <div className="grid grid-cols-2 gap-2">
                <Select value={paymentMethod} onValueChange={(val) => { if (val) setPaymentMethod(val); }}>
                  <SelectTrigger className="h-8 text-xs bg-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="GCash">📱 GCash</SelectItem>
                    <SelectItem value="Cash">💵 Cash</SelectItem>
                    <SelectItem value="Maya">💚 Maya</SelectItem>
                    <SelectItem value="Bank Transfer">🏦 Bank Transfer</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  placeholder="Amount (₱)"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value === "" ? "" : Number(e.target.value))}
                  className="h-8 text-xs font-mono font-bold"
                  required
                />
              </div>
              <Input
                type="text"
                placeholder="Reference Number (optional)"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            {/* Payment Leg 2 (if split) */}
            {isSplitPayment && (
              <div className="space-y-2 pt-2 border-t border-stone-100">
                <Label className="text-xs font-semibold text-stone-700">Payment Leg 2</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Select value={paymentMethod2} onValueChange={(val) => { if (val) setPaymentMethod2(val); }}>
                    <SelectTrigger className="h-8 text-xs bg-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Cash">💵 Cash</SelectItem>
                      <SelectItem value="GCash">📱 GCash</SelectItem>
                      <SelectItem value="Maya">💚 Maya</SelectItem>
                      <SelectItem value="Bank Transfer">🏦 Bank Transfer</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    type="number"
                    placeholder="Amount (₱)"
                    value={paymentAmount2}
                    onChange={(e) => setPaymentAmount2(e.target.value === "" ? "" : Number(e.target.value))}
                    className="h-8 text-xs font-mono font-bold"
                    required
                  />
                </div>
                <Input
                  type="text"
                  placeholder="Reference Number (optional)"
                  value={referenceNumber2}
                  onChange={(e) => setReferenceNumber2(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>
            )}

            {!isWalkInOrder({ source: orderDetails?.source }) &&
              (paymentMethod === "Cash" || (isSplitPayment && paymentMethod2 === "Cash")) && (
                <p className="text-xs font-medium text-amber-900">
                  🏪 Cash DP will be tracked as Received at Store Counter
                </p>
              )}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsPaymentOpen(false)}
                className="h-8 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={paymentMutation.isPending}
                className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                {paymentMutation.isPending ? "Recording..." : "Save Payment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* VOID PAYMENT CONFIRMATION DIALOG */}
      {paymentToVoid && (
        <Dialog open={Boolean(paymentToVoid)} onOpenChange={(open) => { if (!open) setPaymentToVoid(null); }}>
          <DialogContent className="sm:max-w-md bg-white border border-stone-300 rounded-2xl shadow-xl p-5">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-rose-800 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
                <span>Void Payment # {paymentToVoid.id}</span>
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-3 text-xs pt-1">
              <p className="text-stone-600">
                Are you sure you want to void the <strong>₱{Number(paymentToVoid.amount).toLocaleString()}</strong> ({paymentToVoid.paymentMethod}) payment?
                This will restore the customer&apos;s unpaid balance.
              </p>

              <div>
                <Label className="text-xs font-semibold text-stone-700">Reason for Voiding</Label>
                <Input
                  type="text"
                  placeholder="e.g. Mistyped amount, Customer paid wrong account"
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  className="h-8 text-xs mt-1"
                  required
                />
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPaymentToVoid(null)}
                className="h-8 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={voidPaymentMutation.isPending}
                onClick={handleVoidPaymentSubmit}
                className="h-8 text-xs bg-rose-600 hover:bg-rose-700 text-white font-bold"
              >
                {voidPaymentMutation.isPending ? "Voiding..." : "Confirm Void"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
