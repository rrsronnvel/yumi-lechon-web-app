/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useForm, useFieldArray, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  useMenuCategories,
  useDeliveryPricing,
  ItemCategory,
} from "@/hooks/useCms";
import { useCustomerLookup } from "@/hooks/useCustomers";
import { AssistedByAdminField } from "./AssistedByAdminField";
import { useKitchenCapacityBooking } from "@/hooks/useKitchenCapacityBooking";
import {
  isStorePickupAddressPlaceholder,
  sanitizeAddressForFulfillment,
} from "@/utils/fulfillmentAddress";
import {
  evaluateDuplicateOrders,
  formatCalendarDateLabel,
  isPlaceholderPhone,
  normalizeName,
} from "@/utils/similarityHelper";
import {
  getCurrentPhilippineYear,
  getPhilippineDateString,
  isPastDeliveryDate,
  normalizeLocalDateTimeInput,
  replaceDeliveryDateYear,
  setDeliveryDateToPhilippineToday,
  shiftRelatedScheduleWithTargetDate,
} from "@/utils/dateNormalizer";
import apiClient from "@/services/apiClient";
import {
  OrderFormData,
  orderFormSchema,
  ParsedOrderDraftDto,
  type ParsedPromoSplitHint,
} from "@/schemas/orderSchema";
import {
  generateBookingConfirmation,
  calculateRiderDepartureTime,
  SOURCE_PILLS,
  EVENT_TYPE_PILLS,
  RIDER_DEPARTURE_NUDGE_PILLS,
  TemplateOrderData,
} from "@/utils/messengerTemplates";
import { parseChatText } from "@/utils/chatParser";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/context/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import FreebiesSelector from "./FreebiesSelector";
import PromoPackageSelector from "./PromoPackageSelector";
import { KitchenCapacityGuard } from "./KitchenCapacityGuard";
import { ScheduleGuardWarning } from "./ScheduleGuardWarning";
import { getScheduleWarning } from "@/utils/scheduleGuardHelper";
import type { PromoPackage } from "@/hooks/usePromos";
import PaymentChannelPills, {
  PaymentChannel,
} from "./PaymentChannelPills";
import {
  applyPromoCustomCounts,
  applyPromoToFreebiesConfig,
  applySplitRowsToFreebiesConfig,
  arePromoCountsEqual,
  buildCombinedSplitLabel,
  buildSplitRowCounts,
  computeRawInnardsCookedQuota,
  createDefaultFreebiesConfig,
  createPromoPackageCounts,
  FreebiesConfig,
  getBellySignature,
  getPigsWithFreebies,
  getPromoSlotsUsed,
  hydrateBellyFreebiesFromOverrides,
  normalizeFreebiesConfig,
  normalizePromoCounts,
  updatePigsWithFreebies,
  formatPromoOrderFreebiesSummary,
  parsePromoIncludedItems,
  type PromoSplitRow,
} from "@/utils/freebiesHelper";

import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getCapacityDepartureTime } from "@/utils/kitchenCapacity";
import { isWalkInOrder } from "@/utils/walkIn";
import {
  ShoppingCart,
  ReceiptText,
  Loader2,
  CheckCircle2,
  Trash2,
  Plus,
  Minus,
  Copy,
  ClipboardPaste,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";

export interface OrderFormProps {
  onClose?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  orderId?: number;
}

const formatLocalDateTimeInput = (date: Date): string => {
  if (isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const normalizeItemsSummary = (value?: string | null): string =>
  Array.from(
    new Set(
      (value || "")
        .split(/[,;|]+/)
        .map((part) =>
          part
            .trim()
            .toLowerCase()
            .replace(/\s*(?:x|\*|\u00d7)\s*/g, "x")
            .replace(/\s+/g, " "),
        )
        .filter(Boolean),
    ),
  )
    .sort()
    .join("|");

const EMPTY_CATEGORIES: ItemCategory[] = [];
const EMPTY_ITEMS: OrderFormData["items"] = [];

export default function OrderForm({
  // auth

  onClose,
  open: _open,
  onOpenChange,
  orderId: currentOrderId,
}: OrderFormProps) {
  const { user, isOwner } = useAuth();
  const queryClient = useQueryClient();
  const [savedOrderForModal, setSavedOrderForModal] =
    useState<TemplateOrderData | null>(null);
  const [savedOrderRef, setSavedOrderRef] = useState<string>("");
  const [isSuccessModalOpen, setIsSuccessModalOpen] = useState(false);
  const [confirmationCopied, setConfirmationCopied] = useState(false);
  const [freebiesConfig, setFreebiesConfig] = useState<FreebiesConfig>(() =>
    createDefaultFreebiesConfig(0),
  );
  const [appliedFreebiesDiscount, setAppliedFreebiesDiscount] = useState(0);
  const [selectedPromo, setSelectedPromo] = useState<PromoPackage | null>(null);
  const [availablePromos, setAvailablePromos] = useState<PromoPackage[]>([]);
  const [availablePromosDate, setAvailablePromosDate] = useState<string | null>(null);
  const [isSplitMode, setIsSplitMode] = useState(false);
  const [splitRows, setSplitRows] = useState<PromoSplitRow[]>([]);
  const [bellyAutoSwapNotice, setBellyAutoSwapNotice] = useState(false);
  const [showSecondaryPhone, setShowSecondaryPhone] = useState(false);
  const [isNonLechonMode, setIsNonLechonMode] = useState(false);
  const [mathMismatch, setMathMismatch] = useState<{
    chatBalance: number;
  } | null>(null);
  const previousWholePigCount = useRef(0);
  const selectedSlotTarget = useRef<string | null>(null);
  const pendingSplitHintsRef = useRef<ParsedPromoSplitHint[] | null>(null);
  const pendingParsedFreebies = useRef<{
    optOut: boolean;
    rawInnards: boolean;
    overrides: Record<string, number>;
    bellyOverrides: Record<string, number>;
    customizationNote: string;
    bellyItems: { kg: number; quantity: number }[];
  } | null>(null);

  // 1. Fetch live inventory categories & CMS delivery pricing
  const { data: categories = EMPTY_CATEGORIES, isLoading: isCategoriesLoading } =
    useMenuCategories();
  const { data: deliveryPricing } = useDeliveryPricing();

  const baseFare = deliveryPricing?.baseFare ?? 100;
  const ratePerKm = deliveryPricing?.ratePerKm ?? 15;
  const noFreebiesDiscountPerPig =
    deliveryPricing?.noFreebiesDiscountPerPig ?? 2000;

  // Partition categories into Roast Lechon vs Add-Ons
  const roastCategories = useMemo(
    () =>
      categories.filter(
        (c: ItemCategory) => c.minimumWeightKg > 0 && c.isActive !== false,
      ),
    [categories],
  );

  const addOnCategories = useMemo(
    () =>
      categories.filter(
        (c: ItemCategory) => c.minimumWeightKg === 0 && c.isActive !== false,
      ),
    [categories],
  );

  // 2. Form Defaults & Initialization (Cart starts empty)
  const DEFAULT_ORDER_VALUES: OrderFormData = useMemo(
    () => ({
      isDraft: false,
      isTimeTbd: false,
      customerName: "",
      customerPhone: "",
      customerPhone2: "",
      facebookName: "",
      source: "Business FB Page",
      eventType: "",
      assistedByAdmin: "",
      landmark: "",
      targetDeliveryTime: "",
      riderDepartureTime: "",
      fulfillment: 1, // Default: 🛵 Freelance Delivery
      distanceKm: 0,
      address: "",
      remarks: "",
      price: 0,
      addOns: "",
      deliveryFee: 0,
      downpayment: 0,
      downpaymentMethod: "None",
      freebiesSummary: null,
      freebiesConfigJson: null,
      promoPackageCode: null,
      promoPackageLabel: null,
      isTrustedCustomer: false,
      discount: 0,
      grandTotal: 0,
      items: [],
    }),
    [],
  );

  const form = useForm<OrderFormData>({
    resolver: zodResolver(orderFormSchema as any),
    defaultValues: DEFAULT_ORDER_VALUES,
  });

  const { fields, append, remove, update, replace } = useFieldArray({
    name: "items",
    control: form.control,
  });

  // Watch items deeply using useWatch for instant reactivity across steppers and calculations
  const watchedItems = useWatch({
    control: form.control,
    name: "items",
    defaultValue: EMPTY_ITEMS,
  });

  // Watch key fields for reactive calculations
  const watchedFulfillment = form.watch("fulfillment");
  const watchedTargetTime = form.watch("targetDeliveryTime");
  const watchedIsTimeTbd = form.watch("isTimeTbd");
  const watchedDistanceKm = form.watch("distanceKm");
  const watchedDeliveryFee = form.watch("deliveryFee");
  const watchedDiscount = form.watch("discount");
  const watchedDownpayment = form.watch("downpayment");
  const watchedDownpaymentMethod = form.watch("downpaymentMethod");
  const watchedIsTrusted = form.watch("isTrustedCustomer");
  const watchedSource = form.watch("source");
  const watchedEventType = form.watch("eventType");
  const watchedCustomerName = form.watch("customerName");
  const watchedCustomerPhone = form.watch("customerPhone");
  const watchedCustomerPhone2 = form.watch("customerPhone2");
  const watchedFacebookName = form.watch("facebookName");
  const watchedDeliveryAddress = form.watch("address");
  const watchedPromoPackageCode = form.watch("promoPackageCode");
  const watchedDepartureTime = form.watch("riderDepartureTime");
  const scheduleWarning = getScheduleWarning({
    targetDeliveryTime: watchedTargetTime,
    riderDepartureTime: isNonLechonMode ? null : getCapacityDepartureTime(watchedTargetTime ?? "", watchedDepartureTime, Number(watchedFulfillment)),
    isTimeTbd: watchedIsTimeTbd,
    fulfillment: watchedFulfillment,
  });
  const capacityItems = (watchedItems ?? []).flatMap((item) => {
    const itemCategoryId = Number(item.itemCategoryId);
    const quantity = Number(item.quantity);
    return quantity > 0 && roastCategories.some((category) => category.id === itemCategoryId)
      ? [{ itemCategoryId, quantity }]
      : [];
  });
  const capacity = useKitchenCapacityBooking({
    targetTime: watchedTargetTime ?? "",
    riderDepartureTime: watchedDepartureTime,
    fulfillment: Number(watchedFulfillment),
    items: capacityItems,
    isDraft: Boolean(form.watch("isDraft") || watchedIsTimeTbd),
    isOwner,
    disabled: _open === false || isNonLechonMode,
  });
  const applyCapacitySlot = (targetTime: string, departureTime: string) => {
    if (targetTime !== watchedTargetTime) selectedSlotTarget.current = targetTime;
    form.setValue("targetDeliveryTime", targetTime, { shouldDirty: true, shouldValidate: true });
    form.setValue("riderDepartureTime", departureTime, { shouldDirty: true, shouldValidate: true });
  };

  const { data: customerProfile } = useCustomerLookup(
    watchedCustomerPhone || "",
    watchedFacebookName || "",
  );

  // Form reset callback to restore clean empty state
  const handleReset = useCallback(() => {
    form.reset(DEFAULT_ORDER_VALUES);
    form.setValue("targetDeliveryTime", "");
    form.setValue("riderDepartureTime", "");
    form.setValue("isTimeTbd", false);
    form.setValue("distanceKm", 0);
    form.setValue("deliveryFee", 0);
    form.setValue("discount", 0);
    form.setValue("downpayment", 0);
    form.setValue("downpaymentMethod", "None");
    form.setValue("items", []);
    replace([]);
    setFreebiesConfig(createDefaultFreebiesConfig(0));
    setAppliedFreebiesDiscount(0);
    setSelectedPromo(null);
    setIsSplitMode(false);
    setSplitRows([]);
    setBellyAutoSwapNotice(false);
    setShowSecondaryPhone(false);
    setIsNonLechonMode(false);
    previousWholePigCount.current = 0;
    pendingParsedFreebies.current = null;
    pendingSplitHintsRef.current = null;
    setMathMismatch(null);
  }, [DEFAULT_ORDER_VALUES, form, replace]);

  // Reset form to clean empty state when modal opens
  useEffect(() => {
    if (_open) {
      handleReset();
    }
  }, [_open, handleReset]);

  // 3. Interactive Store Pickup & Lalamove Safeguards
  useEffect(() => {
    if (watchedFulfillment === 0 || watchedFulfillment === 2) {
      form.setValue("deliveryFee", 0, { shouldValidate: true });
      form.setValue("distanceKm", 0, { shouldValidate: true });
    }
    if (
      (watchedFulfillment === 1 || watchedFulfillment === 2) &&
      isStorePickupAddressPlaceholder(form.getValues("address"))
    ) {
      form.setValue("address", "", { shouldValidate: true, shouldDirty: true });
    }
  }, [watchedFulfillment, form]);

  // 4. Auto-Calculate Rider Departure Time from 6-Tier Distance Ladder
  useEffect(() => {
    const chosenSlot = selectedSlotTarget.current;
    selectedSlotTarget.current = null;
    if (chosenSlot && chosenSlot === watchedTargetTime) return;
    if (watchedIsTimeTbd || isNonLechonMode) {
      form.setValue("riderDepartureTime", "", { shouldValidate: true });
      return;
    }
    // Lalamove pickup is an independent kitchen anchor entered by staff.
    // Do not overwrite it when the customer's serving time changes.
    if (Number(watchedFulfillment) === 2) return;
    if (!watchedTargetTime) {
      form.setValue("riderDepartureTime", "", { shouldValidate: true });
      return;
    }
    const targetDate = new Date(watchedTargetTime);
    if (isNaN(targetDate.getTime())) return;

    const computedDeparture = calculateRiderDepartureTime(
      targetDate,
      Number(watchedDistanceKm) || 0,
      Number(watchedFulfillment),
    );
    form.setValue(
      "riderDepartureTime",
      formatLocalDateTimeInput(computedDeparture),
      { shouldValidate: true },
    );
  }, [watchedTargetTime, watchedDistanceKm, watchedFulfillment, watchedIsTimeTbd, isNonLechonMode, form]);

  useEffect(() => {
    if (!isNonLechonMode) return;
    const currentItems = form.getValues("items") || [];
    const extrasOnly = currentItems.filter((item) => {
      const category = categories.find((candidate) => candidate.id === item.itemCategoryId);
      return category?.minimumWeightKg === 0;
    });
    if (extrasOnly.length !== currentItems.length) replace(extrasOnly);
    form.setValue("eventType", "", { shouldDirty: true });
    form.setValue("riderDepartureTime", "", { shouldDirty: true });
    setFreebiesConfig(createDefaultFreebiesConfig(0));
  }, [isNonLechonMode, categories, form, replace]);

  // Helper to apply quick-offset nudge pills to RiderDepartureTime
  const handleNudgeDeparture = (offsetMinutes: number) => {
    if (!watchedTargetTime) {
      toast.info("Set Target Delivery Time first before nudging departure.");
      return;
    }
    const targetDate = new Date(watchedTargetTime);
    if (isNaN(targetDate.getTime())) return;

    const nudgedDate = new Date(
      targetDate.getTime() + offsetMinutes * 60 * 1000,
    );
    form.setValue("riderDepartureTime", formatLocalDateTimeInput(nudgedDate), {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  // 5. Instant Reactive Math Calculations
  const cartSubtotal = useMemo(() => {
    if (!watchedItems || watchedItems.length === 0) return 0;
    return watchedItems.reduce((acc, item) => {
      if (!item || !item.itemCategoryId) return acc;
      const cat = categories.find(
        (c: any) => c.id === Number(item.itemCategoryId),
      );
      const unitPrice = cat?.basePrice ?? 0;
      const qty = Number(item.quantity) || 0;
      return acc + unitPrice * qty;
    }, 0);
  }, [watchedItems, categories]);

  const roastSubtotal = useMemo(() => {
    if (!watchedItems || watchedItems.length === 0) return 0;
    return watchedItems.reduce((acc, item) => {
      if (!item || !item.itemCategoryId) return acc;
      const cat = categories.find(
        (c: any) => c.id === Number(item.itemCategoryId),
      );
      if (!cat || cat.minimumWeightKg <= 0) return acc;
      const unitPrice = cat.basePrice ?? 0;
      const qty = Number(item.quantity) || 0;
      return acc + unitPrice * qty;
    }, 0);
  }, [watchedItems, categories]);

  const wholePigCount = useMemo(() => {
    return (watchedItems || []).reduce((total, item) => {
      const category = categories.find(
        (candidate: ItemCategory) => candidate.id === Number(item?.itemCategoryId),
      );
      return category && category.minimumWeightKg >= 13
        ? total + (Number(item?.quantity) || 0)
        : total;
    }, 0);
  }, [watchedItems, categories]);

  const bellyItems = useMemo(() => {
    const grouped = new Map<number, number>();
    (watchedItems || []).forEach((item) => {
      const category = categories.find(
        (candidate: ItemCategory) => candidate.id === Number(item?.itemCategoryId),
      );
      if (!category || !/belly/i.test(category.name || "")) return;
      const nameWeight = Number((category.name || "").match(/([2-5])\s*kg/i)?.[1]);
      const kg = nameWeight || Number(category.minimumWeightKg);
      if (kg < 2 || kg > 5) return;
      grouped.set(kg, (grouped.get(kg) || 0) + (Number(item?.quantity) || 0));
    });
    return Array.from(grouped, ([kg, quantity]) => ({ kg, quantity }));
  }, [watchedItems, categories]);
  const bellySignature = useMemo(() => getBellySignature(bellyItems), [bellyItems]);

  useEffect(() => {
    const previousCount = previousWholePigCount.current;
    const pending = pendingParsedFreebies.current;
    const hasPendingSplit = Boolean(pendingSplitHintsRef.current && pendingSplitHintsRef.current.length >= 2);
    setFreebiesConfig((current) => {
      if (isSplitMode || hasPendingSplit) {
        pendingParsedFreebies.current = null;
        if (pending && pending.bellyItems.length > 0) {
          return {
            ...normalizeFreebiesConfig(current, wholePigCount, pending.bellyItems),
            bellyCounts: hydrateBellyFreebiesFromOverrides(
              pending.bellyOverrides,
              pending.bellyItems,
              pending.customizationNote,
            ),
            bellyCustomizationNote: pending.customizationNote,
            bellySignature: getBellySignature(pending.bellyItems),
          };
        }
        if (previousCount === wholePigCount && current.bellySignature === bellySignature) {
          return current;
        }
        return normalizeFreebiesConfig(current, wholePigCount, bellyItems);
      }

      if (pending) {
        pendingParsedFreebies.current = null;
        if (pending.optOut) {
          const optedOut = {
            optOut: true,
            pigsWithFreebies: 0,
            rawInnards: false,
            counts: Object.fromEntries(
              Object.keys(createDefaultFreebiesConfig(wholePigCount).counts).map(
                (item) => [item, 0],
              ),
            ),
            bellyCounts: hydrateBellyFreebiesFromOverrides(
              pending.bellyOverrides,
              pending.bellyItems,
              pending.customizationNote,
            ),
            bellyCustomizationNote: pending.customizationNote,
            bellySignature: getBellySignature(pending.bellyItems),
          };
          return optedOut;
        }
        const defaults = createDefaultFreebiesConfig(wholePigCount, pending.bellyItems);
        if (pending.rawInnards) {
          defaults.rawInnards = true;
          defaults.counts.Dinuguan = 0;
        }
        defaults.counts = { ...defaults.counts, ...pending.overrides };
        defaults.customizationNote = pending.customizationNote;
        if (pending.bellyItems.length > 0) {
          defaults.bellyCounts = hydrateBellyFreebiesFromOverrides(
            pending.bellyOverrides,
            pending.bellyItems,
            pending.customizationNote,
          );
          defaults.bellyCustomizationNote = pending.customizationNote;
        }
        return defaults;
      }

      if (current.optOut) {
        return updatePigsWithFreebies(current, wholePigCount, 0);
      }

      const delta = wholePigCount - previousCount;
      const previousPigsWithFreebies = getPigsWithFreebies(
        current,
        previousCount,
      );
      return updatePigsWithFreebies(
        current,
        wholePigCount,
        previousPigsWithFreebies + delta,
      );
    });
    previousWholePigCount.current = wholePigCount;
  }, [bellyItems, isSplitMode, wholePigCount, bellySignature]);

  const effectivePromoDate = watchedTargetTime?.slice(0, 10) || getPhilippineDateString();

  const handlePromosLoaded = useCallback((promos: PromoPackage[], loadedDate: string) => {
    setAvailablePromos(promos);
    setAvailablePromosDate(loadedDate);
  }, []);

  useEffect(() => {
    const hints = pendingSplitHintsRef.current;
    if (
      !hints ||
      availablePromos.length === 0 ||
      wholePigCount < 2 ||
      availablePromosDate !== effectivePromoDate
    ) {
      return;
    }
    pendingSplitHintsRef.current = null;
    const cookedPromos = availablePromos.filter((promo) => promo.discountAmount <= 0);
    const cookedPool = cookedPromos.length > 0 ? cookedPromos : availablePromos;
    const packagePatterns: Partial<Record<ParsedPromoSplitHint["promoKind"], RegExp>> = {
      option1: /opt(?:ion)?[\s_]*1/i,
      option2: /opt(?:ion)?[\s_]*2/i,
      peakBopis: /bopis/i,
      peakDinuguan: /dinuguan/i,
      freebies: /\bREGULAR_7\b/i,
    };

    const resolvedRows: PromoSplitRow[] = hints.map((hint) => {
      const preferredCode = hint.preferredCode?.trim().toUpperCase();
      const preferred = preferredCode
        ? availablePromos.find((promo) => promo.code.toUpperCase() === preferredCode) ??
          availablePromos.find((promo) => promo.code.toUpperCase().endsWith('_' + preferredCode))
        : undefined;
      const isDiscountHint = hint.promoKind === "noFreebies" || hint.promoKind === "option3";
      const pkg = preferred ?? (isDiscountHint
        ? availablePromos.find((promo) => promo.discountAmount > 0) ?? availablePromos[0]
        : cookedPool.find((promo) =>
            packagePatterns[hint.promoKind]?.test([promo.code, promo.groupName, promo.name].join(" ")),
          ) ?? cookedPool[0]);
      const rawInnards = pkg.discountAmount <= 0 && Boolean(hint.rawInnards);
      return {
        promoPackageCode: pkg.code,
        promoPackageLabel: pkg.name,
        group: pkg.groupName,
        pigCount: hint.pigCount,
        discountAmount: pkg.discountAmount,
        rawInnards,
        isCustomized: false,
        counts: buildSplitRowCounts(pkg, hint.pigCount, rawInnards),
      };
    });

    setIsSplitMode(true);
    setSplitRows(resolvedRows);
    setSelectedPromo(null);
    form.setValue("promoPackageCode", "MIXED_SPLIT", { shouldDirty: true });
    form.setValue("promoPackageLabel", buildCombinedSplitLabel(resolvedRows), { shouldDirty: true });
    setFreebiesConfig((current) =>
      applySplitRowsToFreebiesConfig(current, resolvedRows, wholePigCount, availablePromos, bellyItems),
    );
  }, [availablePromos, availablePromosDate, bellyItems, effectivePromoDate, form, wholePigCount]);

  const desiredFreebiesDiscount = isSplitMode
    ? splitRows.reduce((sum, row) => sum + Math.max(0, row.pigCount) * Math.max(0, Number(row.discountAmount) || 0), 0)
    : selectedPromo
      ? Math.max(0, Number(selectedPromo.discountAmount) || 0) * wholePigCount
      : 0;

  useEffect(() => {
    if (pendingSplitHintsRef.current || (watchedPromoPackageCode === "MIXED_SPLIT" && !isSplitMode)) return;
    if (desiredFreebiesDiscount === appliedFreebiesDiscount) return;
    const currentDiscount = Number(form.getValues("discount")) || 0;
    form.setValue(
      "discount",
      Math.max(
        0,
        currentDiscount - appliedFreebiesDiscount + desiredFreebiesDiscount,
      ),
      { shouldValidate: true, shouldDirty: true },
    );
    setAppliedFreebiesDiscount(desiredFreebiesDiscount);
  }, [
    desiredFreebiesDiscount,
    appliedFreebiesDiscount,
    form,
    isSplitMode,
    watchedPromoPackageCode,
  ]);

  const handlePromoChange = useCallback((promo: PromoPackage) => {
    setSelectedPromo(promo);
    form.setValue("promoPackageCode", promo.code, { shouldDirty: true });
    form.setValue("promoPackageLabel", promo.name, { shouldDirty: true });
    setFreebiesConfig((current) =>
      applyPromoToFreebiesConfig(current, promo, wholePigCount, bellyItems),
    );
  }, [bellyItems, form, wholePigCount]);

  const handlePromoCustomizationChange = useCallback((
    customized: boolean,
    counts: Record<string, number>,
  ) => {
    setFreebiesConfig((current) => {
      const next = applyPromoCustomCounts(
        current,
        counts,
        wholePigCount,
        selectedPromo,
        bellyItems,
      );
      if (customized !== next.promoCustomized && !selectedPromo) {
        return { ...next, promoCustomized: customized };
      }
      return next;
    });
  }, [bellyItems, selectedPromo, wholePigCount]);

  const handleRawInnardsChange = useCallback((nextRawInnards: boolean) => {
    setFreebiesConfig((current) => {
      if (!selectedPromo || selectedPromo.discountAmount > 0) {
        return normalizeFreebiesConfig({ ...current, rawInnards: nextRawInnards }, wholePigCount, bellyItems);
      }
      const included = parsePromoIncludedItems(selectedPromo.includedItemsJson);
      if (!current.promoCustomized) {
        const promoCounts = createPromoPackageCounts(included, wholePigCount);
        if (nextRawInnards) promoCounts.Dinuguan = 0;
        return normalizeFreebiesConfig(
          {
            ...current,
            rawInnards: nextRawInnards,
            promoCounts,
            counts: { ...promoCounts },
          },
          wholePigCount,
          bellyItems,
        );
      }
      const nextPromoCounts = normalizePromoCounts(current.promoCounts ?? current.counts);
      if (nextRawInnards) {
        nextPromoCounts.Dinuguan = 0;
      } else {
        const dinuguanPerPig = included.Dinuguan ?? 0;
        if (dinuguanPerPig > 0) {
          const fullQuota = getPromoSlotsUsed(included) * wholePigCount;
          const usedNow = getPromoSlotsUsed(nextPromoCounts);
          const restoreQty = Math.min(dinuguanPerPig * wholePigCount, Math.max(0, fullQuota - usedNow));
          nextPromoCounts.Dinuguan = (nextPromoCounts.Dinuguan ?? 0) + restoreQty;
        }
      }
      return normalizeFreebiesConfig(
        {
          ...current,
          rawInnards: nextRawInnards,
          promoCounts: nextPromoCounts,
          counts: { ...nextPromoCounts },
        },
        wholePigCount,
        bellyItems,
      );
    });
  }, [bellyItems, selectedPromo, wholePigCount]);

  const handleSplitModeChange = useCallback((nextSplit: boolean, initialRows: PromoSplitRow[]) => {
    if (nextSplit) {
      setIsSplitMode(true);
      setSplitRows(initialRows);
      setSelectedPromo(null);
      form.setValue("promoPackageCode", "MIXED_SPLIT", { shouldDirty: true });
      form.setValue("promoPackageLabel", buildCombinedSplitLabel(initialRows), { shouldDirty: true });
      setFreebiesConfig((current) =>
        applySplitRowsToFreebiesConfig(current, initialRows, wholePigCount, availablePromos, bellyItems),
      );
      return;
    }
    const primaryPromo =
      availablePromos.find((p) => p.code === splitRows[0]?.promoPackageCode) ??
      availablePromos[0] ??
      null;
    setIsSplitMode(false);
    setSplitRows([]);
    if (primaryPromo) {
      handlePromoChange(primaryPromo);
    } else {
      form.setValue("promoPackageCode", null, { shouldDirty: true });
      form.setValue("promoPackageLabel", null, { shouldDirty: true });
    }
  }, [availablePromos, bellyItems, form, handlePromoChange, splitRows, wholePigCount]);

  const handleSplitRowsChange = useCallback((nextRows: PromoSplitRow[]) => {
    setSplitRows(nextRows);
    form.setValue("promoPackageCode", "MIXED_SPLIT", { shouldDirty: true });
    form.setValue("promoPackageLabel", buildCombinedSplitLabel(nextRows), { shouldDirty: true });
    setFreebiesConfig((current) =>
      applySplitRowsToFreebiesConfig(current, nextRows, wholePigCount, availablePromos, bellyItems),
    );
  }, [availablePromos, bellyItems, form, wholePigCount]);

  useEffect(() => {
    if (
      isSplitMode ||
      pendingSplitHintsRef.current ||
      !selectedPromo ||
      pendingParsedFreebies.current
    ) {
      return;
    }
    setFreebiesConfig((current) => {
      if (current.promoCustomized && selectedPromo.discountAmount <= 0) {
        return normalizeFreebiesConfig(current, wholePigCount, bellyItems);
      }
      const expected = createPromoPackageCounts(
        parsePromoIncludedItems(selectedPromo.includedItemsJson),
        wholePigCount,
      );
      if (current.rawInnards && selectedPromo.discountAmount <= 0) {
        expected.Dinuguan = 0;
      }
      const expectedOptOut = wholePigCount > 0 && selectedPromo.discountAmount > 0;
      if (
        current.optOut === expectedOptOut &&
        arePromoCountsEqual(current.promoCounts ?? {}, expected) &&
        arePromoCountsEqual(
          current.counts ?? {},
          expectedOptOut ? {} : expected,
        )
      ) {
        return current;
      }
      return applyPromoToFreebiesConfig(current, selectedPromo, wholePigCount, bellyItems);
    });
  }, [bellyItems, isSplitMode, selectedPromo, wholePigCount]);

  const handleFreebiesConfigChange = useCallback((next: FreebiesConfig) => {
    setFreebiesConfig(next);
  }, []);

  useEffect(() => {
    if (wholePigCount <= 0) {
      setSelectedPromo(null);
      setIsSplitMode(false);
      setSplitRows([]);
      form.setValue("promoPackageCode", null);
      form.setValue("promoPackageLabel", null);
    }
  }, [form, wholePigCount]);

  useEffect(() => {
    const amount = Number(watchedDownpayment) || 0;
    if (amount > 0 && watchedDownpaymentMethod === "None") {
      form.setValue("downpaymentMethod", "GCash", { shouldDirty: true });
    } else if (amount === 0 && watchedDownpaymentMethod !== "None") {
      form.setValue("downpaymentMethod", "None", { shouldDirty: true });
    }
  }, [watchedDownpayment, watchedDownpaymentMethod, form]);

  const effectiveDeliveryFee =
    watchedFulfillment === 0 || watchedFulfillment === 2
      ? 0
      : Number(watchedDeliveryFee) || 0;
  const effectiveDiscount = Number(watchedDiscount) || 0;
  const effectiveDownpayment = Number(watchedDownpayment) || 0;

  const grandTotal = Math.max(
    0,
    cartSubtotal + effectiveDeliveryFee - effectiveDiscount,
  );
  const balanceDue = grandTotal - effectiveDownpayment;
  const liveMathMismatch =
    mathMismatch &&
    Math.round(balanceDue) !== Math.round(mathMismatch.chatBalance)
      ? {
          chatBalance: Math.round(mathMismatch.chatBalance),
          expectedBalance: Math.round(balanceDue),
        }
      : null;

  // Stepper quantity update helper using useFieldArray.update
  const updateQuantity = (index: number, newQty: number) => {
    if (newQty < 1) return;
    const currentItem = watchedItems?.[index] || fields[index];
    if (!currentItem) return;
    update(index, {
      ...currentItem,
      quantity: newQty,
    });
  };

  // Quick add item to cart from header selector
  const handleAddItem = (categoryId: number) => {
    const currentItems = watchedItems || [];
    const existingIndex = currentItems.findIndex(
      (i) => i.itemCategoryId === categoryId,
    );
    if (existingIndex >= 0) {
      const currentItem = currentItems[existingIndex] || fields[existingIndex];
      const currentQty = Number(currentItem?.quantity) || 1;
      update(existingIndex, {
        ...currentItem,
        quantity: currentQty + 1,
      });
    } else {
      append({ itemCategoryId: categoryId, quantity: 1 });
    }
  };

  // 6. Submission Mutation with Aggressive Cache Invalidation
  const createOrderMutation = useMutation({
    mutationFn: async (payload: any) => {
      const response = await apiClient.post("/orders", payload);
      return response.data;
    },
    onSuccess: async (savedOrder: any, variables: any) => {
      const invalidations = Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders", "directory"] }),
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["customers"] }),
        queryClient.invalidateQueries({ queryKey: ["schedules"] }),
        queryClient.invalidateQueries({ queryKey: ["kitchen-capacity"] }),
        queryClient.invalidateQueries({ queryKey: ["manifest", "downpayments"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["inventory", "balances"] }),
        queryClient.invalidateQueries({ queryKey: ["inventory"] }),
      ]);

      const templateItems = (variables.items || []).map((item: any) => {
        const cat = categories.find((c: any) => c.id === item.itemCategoryId);
        return {
          categoryName: cat?.name || `Item #${item.itemCategoryId}`,
          quantity: item.quantity,
        };
      });

      const orderRef =
        savedOrder?.orderReference ||
        savedOrder?.OrderReference ||
        String(savedOrder?.id || savedOrder?.Id || "NEW");
      setSavedOrderRef(orderRef);

      const templateOrder: TemplateOrderData = {
        orderNumber: savedOrder?.id || savedOrder?.Id,
        customerName: variables.customerName,
        targetDeliveryTime: variables.targetDeliveryTime,
        fulfillment: Number(variables.fulfillment),
        deliveryAddress: variables.deliveryAddress || variables.address,
        landmark: variables.landmark,
        items: templateItems,
        freebiesSummary: variables.freebiesSummary || null,
        subtotal: variables.price || cartSubtotal,
        deliveryFee: variables.deliveryFee || 0,
        grandTotal: variables.grandTotal || grandTotal,
        downpayment: variables.downpayment || 0,
        balanceDue:
          (variables.grandTotal || grandTotal) - (variables.downpayment || 0),
      };

      setSavedOrderForModal(templateOrder);
      setConfirmationCopied(false);
      setIsSuccessModalOpen(true);
      handleReset();
      toast.success(`Order #${String(orderRef).replace(/^#/, "")} saved`, {
        description: "The form is ready for the next booking.",
      });
      await invalidations;
    },
    onError: (err: any) => {
      capacity.reportConflict(err);
      const msg =
        err.response?.data?.message ||
        err.response?.data?.Message ||
        err.response?.data?.title ||
        err.message ||
        "Could not deliver order request to backend.";
      toast.error("Submission Failed", {
        description: msg,
      });
    },
  });

  const currentItemsSummary = useMemo(
    () =>
      (watchedItems || [])
        .map((item) => {
          const category = categories.find(
            (candidate) => candidate.id === Number(item.itemCategoryId),
          );
          return category
            ? `${Number(item.quantity) || 0}x ${category.name}`
            : "";
        })
        .filter(Boolean)
        .join(", "),
    [categories, watchedItems],
  );

  const duplicateEvaluation = useMemo(() => {
    return evaluateDuplicateOrders(
      {
        orderId: currentOrderId,
        orderReference: savedOrderRef,
        customerName: watchedCustomerName,
        facebookName: watchedFacebookName,
        contactNumber: watchedCustomerPhone,
        contactNumber2: watchedCustomerPhone2,
        deliveryAddress: watchedDeliveryAddress,
        targetDate: watchedTargetTime,
      },
      customerProfile?.activeUpcomingOrders,
    );
  }, [
    currentOrderId,
    savedOrderRef,
    watchedCustomerName,
    watchedFacebookName,
    watchedCustomerPhone,
    watchedCustomerPhone2,
    watchedDeliveryAddress,
    watchedTargetTime,
    customerProfile?.activeUpcomingOrders,
  ]);

  const duplicateOrders =
    createOrderMutation.isSuccess || isSuccessModalOpen
      ? []
      : duplicateEvaluation.duplicates;

  const sharedPhoneMatches = duplicateOrders.filter(
    (duplicate) => duplicate.isSharedPhoneDifferentName,
  );
  const redDuplicateOrders = duplicateOrders.filter(
    (duplicate) => !duplicate.isSharedPhoneDifferentName,
  );
  const exactSavedDuplicateOrders = redDuplicateOrders.filter(
    (duplicate) =>
      duplicate.isSameDay &&
      Boolean(duplicate.matchedPhone) &&
      Boolean(normalizeName(watchedCustomerName)) &&
      normalizeName(watchedCustomerName) ===
        normalizeName(duplicate.order.customerName) &&
      Boolean(normalizeItemsSummary(currentItemsSummary)) &&
      normalizeItemsSummary(currentItemsSummary) ===
        normalizeItemsSummary(duplicate.order.itemsSummary),
  );
  const possibleDuplicateOrders = redDuplicateOrders.filter(
    (duplicate) =>
      !exactSavedDuplicateOrders.some(
        (exact) => exact.order.orderId === duplicate.order.orderId,
      ),
  );

  const currentPhilippineYear = getCurrentPhilippineYear();
  const selectedTargetYear = Number(watchedTargetTime?.slice(0, 4));
  const hasPastTargetDate = isPastDeliveryDate(watchedTargetTime, false);

  const applyTargetDateQuickFix = (nextTargetTime: string) => {
    form.setValue("targetDeliveryTime", nextTargetTime, {
      shouldDirty: true,
      shouldValidate: true,
    });

    if (watchedIsTimeTbd || !nextTargetTime) return;
    if (Number(watchedFulfillment) === 0) {
      form.setValue("riderDepartureTime", nextTargetTime, {
        shouldDirty: true,
        shouldValidate: true,
      });
      return;
    }
    if (Number(watchedFulfillment) === 2) {
      const currentDeparture = form.getValues("riderDepartureTime");
      if (currentDeparture && watchedTargetTime) {
        form.setValue(
          "riderDepartureTime",
          shiftRelatedScheduleWithTargetDate(
            currentDeparture,
            watchedTargetTime,
            nextTargetTime,
          ),
          { shouldDirty: true, shouldValidate: true },
        );
      }
      return;
    }

    const targetDate = new Date(nextTargetTime);
    if (Number.isNaN(targetDate.getTime())) return;
    form.setValue(
      "riderDepartureTime",
      formatLocalDateTimeInput(
        calculateRiderDepartureTime(
          targetDate,
          Number(watchedDistanceKm) || 0,
          Number(watchedFulfillment),
        ),
      ),
      { shouldDirty: true, shouldValidate: true },
    );
  };

  const repeatCustomerBooking =
    createOrderMutation.isSuccess || isSuccessModalOpen
      ? undefined
      : duplicateEvaluation.repeatCustomerMatches[0];

  function onSubmit(data: OrderFormData) {
    if (capacity.blocked) return;
    if (!data.isDraft && !data.targetDeliveryTime?.trim()) {
      toast.error("⚠️ Please select a Delivery / Pickup Date before submitting.");
      return;
    }
    const normalizedTargetDeliveryTime = data.targetDeliveryTime
      ? normalizeLocalDateTimeInput(data.targetDeliveryTime)
      : "";
    const normalizedRiderDepartureTime = data.riderDepartureTime
      ? normalizeLocalDateTimeInput(data.riderDepartureTime)
      : "";

    data.targetDeliveryTime = normalizedTargetDeliveryTime;
    data.riderDepartureTime = normalizedRiderDepartureTime;
    if (data.isTimeTbd && !data.targetDeliveryTime?.trim()) {
      toast.error("Event date required", {
        description: "Select the event date before saving a Time TBD order.",
      });
      return;
    }

    if (!data.isDraft && (!data.items || data.items.length === 0)) {
      toast.error("Cart is empty", {
        description: "Please add at least one item to the cart.",
      });
      return;
    }

    if (!isNonLechonMode && wholePigCount > 0) {
      if (pendingSplitHintsRef.current) {
        toast.error("Wait for promo packages to load before saving the pasted split.");
        return;
      }
      if (isSplitMode) {
        const assignedPigs = splitRows.reduce((sum, row) => sum + Math.max(0, row.pigCount), 0);
        if (assignedPigs !== wholePigCount) {
          toast.error("Split promo allocation incomplete", {
            description: `Assign all ${wholePigCount} Whole Lechon(s) across your split rows (${assignedPigs}/${wholePigCount} assigned).`,
          });
          return;
        }
        for (let i = 0; i < splitRows.length; i++) {
          const row = splitRows[i];
          if (row.discountAmount <= 0 && row.isCustomized) {
            const rowPromo = availablePromos.find((p) => p.code === row.promoPackageCode);
            const rowIncluded = parsePromoIncludedItems(rowPromo?.includedItemsJson);
            const rowSlotCount = rowPromo ? getPromoSlotsUsed(rowIncluded) : getPromoSlotsUsed(row.counts);
            const rowDinuguan = rowPromo ? (rowIncluded.Dinuguan ?? 0) : (row.counts.Dinuguan > 0 ? 1 : 0);
            const rowQuota = computeRawInnardsCookedQuota(rowSlotCount, row.pigCount, row.rawInnards, rowDinuguan);
            const rowUsed = getPromoSlotsUsed(row.counts);
            if (rowUsed !== rowQuota) {
              toast.error(`Split #${i + 1} freebies mismatch`, {
                description: `Select exactly ${rowQuota} cooked items (${rowUsed}/${rowQuota} selected).`,
              });
              return;
            }
          }
        }
      } else if (freebiesConfig.promoCustomized && selectedPromo && selectedPromo.discountAmount <= 0) {
        const included = parsePromoIncludedItems(selectedPromo.includedItemsJson);
        const quota = computeRawInnardsCookedQuota(
          getPromoSlotsUsed(included),
          wholePigCount,
          freebiesConfig.rawInnards,
          included.Dinuguan ?? 0,
        );
        const used = getPromoSlotsUsed(freebiesConfig.promoCounts);
        if (used !== quota) {
          toast.error("Customized promo items mismatch", {
            description: `Select exactly ${quota} cooked items (${used}/${quota} selected).`,
          });
          return;
        }
      }
    }

    if (
      isPastDeliveryDate(data.targetDeliveryTime, false) &&
      !window.confirm(
        `⚠️ Past Date Warning: The delivery date you entered (${formatCalendarDateLabel(data.targetDeliveryTime)}) is in the past! Are you sure you want to save this order with a past date?`,
      )
    ) {
      return;
    }

    const sameDayDuplicate = redDuplicateOrders.find((d) => d.isSameDay);
    if (
      sameDayDuplicate &&
      !window.confirm(
        `Possible duplicate: Order #${sameDayDuplicate.order.orderReference} is already booked for this customer on the same date (${sameDayDuplicate.matchingFactors.join(", ")}). Submit another order anyway?`,
      )
    ) {
      return;
    }

    let computedCartSubtotal = 0;
    let computedRoastSubtotal = 0;
    const addOnStrings: string[] = [];

    const formattedItems = (data.items || []).map((item) => {
      const cat = categories.find((c: any) => c.id === item.itemCategoryId);
      const unitPrice = cat?.basePrice ?? 0;
      const lineTotal = unitPrice * item.quantity;
      computedCartSubtotal += lineTotal;

      if (cat && cat.minimumWeightKg > 0) {
        computedRoastSubtotal += lineTotal;
      } else if (cat) {
        addOnStrings.push(`${item.quantity}x ${cat.name}`);
      }

      return {
        itemCategoryId: item.itemCategoryId,
        quantity: item.quantity,
        price: lineTotal,
      };
    });

    const fulfillmentNum = Number(data.fulfillment);
    const delivery =
      fulfillmentNum === 0 || fulfillmentNum === 2
        ? 0
        : Number(data.deliveryFee) || 0;
    const discount = Number(data.discount) || 0;
    const computedGrandTotal = Math.max(
      0,
      computedCartSubtotal + delivery - discount,
    );

    const effectiveRiderDeparture =
      data.isTimeTbd || isNonLechonMode
        ? null
        : getCapacityDepartureTime(data.targetDeliveryTime ?? "", data.riderDepartureTime, fulfillmentNum) || null;
    const scheduleCheck = getScheduleWarning({ ...data, riderDepartureTime: effectiveRiderDeparture });
    if (scheduleCheck.hasWarning && !window.confirm(scheduleCheck.confirmation)) return;

    const primaryPhone = (data.customerPhone || "").split(",")[0].trim();
    const secondaryPhone =
      (data.customerPhone2 || "").trim() ||
      (data.customerPhone || "").split(",").slice(1).join(",").trim();
    const combinedContactNumber = secondaryPhone
      ? `${primaryPhone},${secondaryPhone}`
      : primaryPhone;

    const sanitizedPosAddress =
      sanitizeAddressForFulfillment(data.address, fulfillmentNum) ||
      (fulfillmentNum === 0 ? "Store Pickup" : null);

    const payload = {
      ...capacity.orderFields,
      isDraft: Boolean(data.isDraft || data.isTimeTbd),
      isTimeTbd: Boolean(data.isTimeTbd),
      customerName: data.customerName,
      customerPhone: combinedContactNumber,
      facebookName: data.facebookName?.trim() || null,
      source: data.source?.trim() || "POS Terminal",
      eventType: isNonLechonMode ? null : data.eventType?.trim() || null,
      assistedByAdmin: data.assistedByAdmin?.trim() || null,
      landmark: data.landmark?.trim() || null,
      targetDeliveryTime: data.targetDeliveryTime ? data.targetDeliveryTime : null,
      riderDepartureTime: effectiveRiderDeparture,
      fulfillment: fulfillmentNum,
      address: sanitizedPosAddress,
      deliveryAddress: sanitizedPosAddress,
      remarks: data.remarks || "",
      price:
        computedRoastSubtotal > 0
          ? computedRoastSubtotal
          : computedCartSubtotal,
      addOns: addOnStrings.join(", "),
      deliveryFee: delivery,
      discount: discount,
      downpayment: Number(data.downpayment) || 0,
      downpaymentMethod:
        Number(data.downpayment) > 0 ? data.downpaymentMethod : "None",
      freebiesSummary: isNonLechonMode
        ? null
        : formatPromoOrderFreebiesSummary(
            data.promoPackageCode,
            data.promoPackageLabel,
            freebiesConfig,
            wholePigCount,
            noFreebiesDiscountPerPig,
            bellyItems,
            selectedPromo?.includedItemsJson,
            selectedPromo?.seasonScope,
            selectedPromo?.discountAmount,
            availablePromos,
          ),
      freebiesConfigJson:
        !isNonLechonMode && (wholePigCount > 0 || bellyItems.length > 0)
          ? JSON.stringify(normalizeFreebiesConfig(freebiesConfig, wholePigCount, bellyItems))
          : null,
      promoPackageCode: isNonLechonMode ? null : data.promoPackageCode || null,
      promoPackageLabel: isNonLechonMode ? null : data.promoPackageLabel || null,
      grandTotal: computedGrandTotal,
      totalAmount: computedGrandTotal,
      isTrustedCustomer: Boolean(data.isTrustedCustomer),
      createdBy: user ? (user.fullName ? `${user.fullName} (@${user.username})` : user.username) : undefined,
      items: formattedItems,
    };

    createOrderMutation.mutate(payload);
  }

  // Hydrate form from ParsedOrderDraftDto (used by both Screenshot Uploader & Paste Chat Text)
  const applyDraftToForm = useCallback((draft: ParsedOrderDraftDto, sourceLabel: string) => {
    setMathMismatch(null);
    form.setValue("customerName", draft.customerName || "", {
      shouldValidate: true,
      shouldDirty: true,
    });
    const draftPhones = (draft.contactNumber || "")
      .split(",")
      .map((phone) => phone.trim())
      .filter(Boolean);
    const primaryPhone = draftPhones[0] || "";
    const secondaryPhone =
      draft.secondaryContactNumber?.trim() ||
      draft.contactNumber2?.trim() ||
      draftPhones.slice(1).join(",").trim();
    if (primaryPhone) {
      form.setValue("customerPhone", primaryPhone, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    form.setValue("customerPhone2", secondaryPhone, {
      shouldValidate: true,
      shouldDirty: true,
    });
    setShowSecondaryPhone(Boolean(secondaryPhone));
    form.setValue("facebookName", draft.facebookName || "", {
      shouldValidate: true,
      shouldDirty: true,
    });
    form.setValue("landmark", draft.landmark || "", {
      shouldValidate: true,
      shouldDirty: true,
    });
    form.setValue("eventType", draft.eventType || "", {
      shouldValidate: true,
      shouldDirty: true,
    });
    form.setValue("assistedByAdmin", draft.assistedByAdmin || "", {
      shouldValidate: true,
      shouldDirty: true,
    });

    if (draft.targetDeliveryTime) {
      const d = new Date(draft.targetDeliveryTime);
      if (!isNaN(d.getTime())) {
        form.setValue("targetDeliveryTime", formatLocalDateTimeInput(d), {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
    }

    if (draft.isTimeTbd) {
      form.setValue("isTimeTbd", true, {
        shouldValidate: true,
        shouldDirty: true,
      });
      form.setValue("isDraft", true, {
        shouldValidate: true,
        shouldDirty: true,
      });
      form.setValue("riderDepartureTime", "", {
        shouldValidate: true,
        shouldDirty: true,
      });
    } else if (draft.isTimeTbd === false) {
      form.setValue("isTimeTbd", false, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }

    const fulfillmentVal =
      draft.fulfillment !== undefined && draft.fulfillment !== null
        ? Number(draft.fulfillment)
        : 1;
    form.setValue("fulfillment", fulfillmentVal, {
      shouldValidate: true,
      shouldDirty: true,
    });

    if (draft.deliveryAddress !== undefined && draft.deliveryAddress !== null) {
      form.setValue("address", draft.deliveryAddress || "", {
        shouldValidate: true,
        shouldDirty: true,
      });
    }

    form.setValue("remarks", draft.remarks || "", {
      shouldValidate: true,
      shouldDirty: true,
    });

    const parsedDistance = Math.max(0, Number(draft.distanceKm ?? 0) || 0);
    form.setValue("distanceKm", parsedDistance, {
      shouldValidate: true,
      shouldDirty: true,
    });

    const hasExplicitFee =
      draft.deliveryFee !== undefined && draft.deliveryFee !== null;
    const parsedFee =
      fulfillmentVal === 0 || fulfillmentVal === 2
        ? 0
        : hasExplicitFee
          ? Math.max(0, Number(draft.deliveryFee) || 0)
          : parsedDistance > 0
            ? Math.round(parsedDistance * ratePerKm + baseFare)
            : 0;
    form.setValue("deliveryFee", parsedFee, {
      shouldValidate: true,
      shouldDirty: true,
    });

    const parsedDownpayment = Number(draft.downpayment ?? 0) || 0;
    if (draft.downpayment !== undefined && draft.downpayment !== null) {
      form.setValue("downpayment", parsedDownpayment, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    if (draft.downpaymentMethod || parsedDownpayment > 0) {
      const supportedMethods: PaymentChannel[] = [
        "Cash",
        "GCash",
        "Maya",
        "Bank Transfer",
      ];
      const parsedMethod = supportedMethods.includes(
        draft.downpaymentMethod as PaymentChannel,
      )
        ? (draft.downpaymentMethod as PaymentChannel)
        : parsedDownpayment > 0
          ? "GCash"
          : "None";
      form.setValue("downpaymentMethod", parsedMethod, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }

    if (draft.items && draft.items.length > 0) {
      const mappedItems = draft.items.map((i) => ({
        itemCategoryId: i.itemCategoryId,
        quantity: i.quantity || 1,
      }));
      const parsedWholePigCount = mappedItems.reduce((total, item) => {
        const category = categories.find(
          (candidate) => candidate.id === Number(item.itemCategoryId),
        );
        return category && category.minimumWeightKg >= 13
          ? total + (Number(item.quantity) || 0)
          : total;
      }, 0);
      const parsedBellyGroups = new Map<number, number>();
      mappedItems.forEach((item) => {
        const category = categories.find(
          (candidate) => candidate.id === Number(item.itemCategoryId),
        );
        if (!category || !/belly/i.test(category.name || "")) return;
        const kg = Number((category.name || "").match(/([2-5])\s*kg/i)?.[1]) || Number(category.minimumWeightKg);
        if (kg >= 2 && kg <= 5) {
          parsedBellyGroups.set(kg, (parsedBellyGroups.get(kg) || 0) + (Number(item.quantity) || 0));
        }
      });
      const parsedBellyItems = Array.from(parsedBellyGroups, ([kg, quantity]) => ({ kg, quantity }));
      const parsedFreebies = {
        optOut: draft.freebiesOptOut === true,
        rawInnards: draft.rawInnards === true,
        overrides: draft.customizeBellyFreebies ? {} : draft.freebieOverrides || {},
        bellyOverrides: draft.bellyFreebieOverrides || draft.freebieOverrides || {},
        customizationNote: draft.freebiesCustomizationNote || "",
      };
      const parsedConfig = createDefaultFreebiesConfig(parsedWholePigCount, parsedBellyItems);
      if (parsedFreebies.optOut) {
        parsedConfig.optOut = true;
        parsedConfig.pigsWithFreebies = 0;
        parsedConfig.counts = Object.fromEntries(
          Object.keys(parsedConfig.counts).map((item) => [item, 0]),
        );
      } else if (parsedFreebies.rawInnards) {
        parsedConfig.rawInnards = true;
        parsedConfig.counts.Dinuguan = 0;
      }
      parsedConfig.counts = {
        ...parsedConfig.counts,
        ...parsedFreebies.overrides,
      };
      parsedConfig.customizationNote = parsedFreebies.customizationNote;
      if (parsedBellyItems.length > 0) {
        parsedConfig.bellyCounts = hydrateBellyFreebiesFromOverrides(
          parsedFreebies.bellyOverrides,
          parsedBellyItems,
          parsedFreebies.customizationNote,
        );
        parsedConfig.bellyCustomizationNote = "";
      }
      const parsedBellySignature = getBellySignature(parsedBellyItems);
      const shouldDeferFreebiesHydration =
        parsedWholePigCount !== wholePigCount ||
        parsedBellySignature !== bellySignature;
      pendingParsedFreebies.current = shouldDeferFreebiesHydration
        ? { ...parsedFreebies, bellyItems: parsedBellyItems }
        : null;
      if (!shouldDeferFreebiesHydration) {
        setFreebiesConfig(parsedConfig);
      }
      replace(mappedItems);
    } else if (
      draft.freebiesOptOut != null ||
      draft.rawInnards != null ||
      draft.freebiesMode === "custom"
    ) {
      const nextConfig = createDefaultFreebiesConfig(wholePigCount);
      if (draft.freebiesOptOut === true) {
        nextConfig.optOut = true;
        nextConfig.pigsWithFreebies = 0;
        nextConfig.counts = Object.fromEntries(
          Object.keys(nextConfig.counts).map((item) => [item, 0]),
        );
      } else if (draft.rawInnards === true) {
        nextConfig.rawInnards = true;
        nextConfig.counts.Dinuguan = 0;
      }
      nextConfig.counts = {
        ...nextConfig.counts,
        ...(draft.freebieOverrides || {}),
      };
      nextConfig.customizationNote = draft.freebiesCustomizationNote || "";
      setFreebiesConfig(nextConfig);
    }

    const parsedWholePigCount = (draft.items || []).reduce((total, item) => {
      const category = categories.find(
        (candidate) => candidate.id === Number(item.itemCategoryId),
      );
      return category && category.minimumWeightKg >= 13
        ? total + (Number(item.quantity) || 0)
        : total;
    }, 0);
    const hasSplitHints = Boolean(draft.promoSplitHints && draft.promoSplitHints.length >= 2 && parsedWholePigCount >= 2);
    pendingSplitHintsRef.current = hasSplitHints ? draft.promoSplitHints ?? null : null;
    if (!hasSplitHints) {
      setIsSplitMode(false);
      setSplitRows([]);
    }
    const parsedSplitPromoDiscount = hasSplitHints
      ? (draft.promoSplitHints ?? [])
          .filter((h) => h.promoKind === "noFreebies" || h.promoKind === "option3")
          .reduce((sum, h) => sum + h.pigCount * noFreebiesDiscountPerPig, 0)
      : 0;
    const isSingleDiscountCode =
      !hasSplitHints &&
      (draft.freebiesOptOut === true ||
        draft.promoPackageCode === "DEC_OPT3_LESS_2K" ||
        draft.promoPackageCode === "REGULAR_LESS_2K");
    const explicitDiscount = hasSplitHints
      ? Math.max(Number(draft.discount ?? 0) || 0, parsedSplitPromoDiscount)
      : isSingleDiscountCode
        ? Math.max(Number(draft.discount ?? 0) || 0, noFreebiesDiscountPerPig * parsedWholePigCount)
        : Math.max(0, Number(draft.discount ?? 0) || 0);
    form.setValue("discount", explicitDiscount, {
      shouldValidate: true,
      shouldDirty: true,
    });
    setAppliedFreebiesDiscount(
      hasSplitHints
        ? parsedSplitPromoDiscount
        : isSingleDiscountCode
          ? noFreebiesDiscountPerPig * parsedWholePigCount
          : 0,
    );
    form.setValue("promoPackageCode", draft.promoPackageCode || null, {
      shouldDirty: true,
    });
    form.setValue("promoPackageLabel", draft.promoPackageLabel || null, {
      shouldDirty: true,
    });
    setBellyAutoSwapNotice(Boolean(draft.bellyFreebiesAutoSwap));

    const parsedTotalBalance = draft.parsedTotalBalance ?? null;
    if (parsedTotalBalance !== null) {
      setMathMismatch({
        chatBalance: parsedTotalBalance,
      });
    }

    toast.success(`${sourceLabel} parsed. Please review before saving.`, {
      description:
        "Parsed fields populated into the intake terminal. Verify data before saving.",
    });
  }, [baseFare, bellySignature, categories, form, noFreebiesDiscountPerPig, ratePerKm, replace, wholePigCount]);

  // Clipboard Chat Text Bridge
  const handlePasteChatText = async () => {
    form.setValue("discount", 0, { shouldValidate: true, shouldDirty: true });
    form.setValue("deliveryFee", 0, { shouldValidate: true, shouldDirty: true });
    form.setValue("downpayment", 0, { shouldValidate: true, shouldDirty: true });
    form.setValue("downpaymentMethod", "None", { shouldValidate: true, shouldDirty: true });
    replace([]);
    setFreebiesConfig(createDefaultFreebiesConfig(0));
    setAppliedFreebiesDiscount(0);
    setSelectedPromo(null);
    setIsSplitMode(false);
    setSplitRows([]);
    previousWholePigCount.current = 0;
    pendingParsedFreebies.current = null;
    pendingSplitHintsRef.current = null;
    setMathMismatch(null);
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText || !clipText.trim()) {
        toast.warning("Clipboard is empty", {
          description: "Copy a customer's Messenger chat message first.",
        });
        return;
      }
      const draft = parseChatText(clipText, categories, {
        noFreebiesDiscountPerPig,
      });
      applyDraftToForm(draft, "Messenger chat text");
    } catch {
      toast.error("Clipboard Access Denied", {
        description:
          "Please allow clipboard access in your browser to paste chat text.",
      });
    }
  };

  // Global Ctrl+V / Paste Handler for instantaneous Messenger form parsing
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      const activeEl = document.activeElement;
      const isInput =
        activeEl?.tagName === "INPUT" ||
        activeEl?.tagName === "TEXTAREA" ||
        (activeEl as HTMLElement)?.isContentEditable;

      const clipText = e.clipboardData?.getData("text/plain");
      if (!clipText || !clipText.trim()) return;

      const isMessengerFormat =
        /\b(?:name|customer|order|size|delivery|pickup|contact|phone|cp\s*#|address|total|freebie|dp\b|special\s*request)/i.test(
          clipText
        ) && clipText.includes("\n");

      if (!isInput || isMessengerFormat) {
        e.preventDefault();
        form.setValue("discount", 0, { shouldValidate: true, shouldDirty: true });
        form.setValue("deliveryFee", 0, { shouldValidate: true, shouldDirty: true });
        form.setValue("downpayment", 0, { shouldValidate: true, shouldDirty: true });
        form.setValue("downpaymentMethod", "None", { shouldValidate: true, shouldDirty: true });
        replace([]);
        setFreebiesConfig(createDefaultFreebiesConfig(0));
        setAppliedFreebiesDiscount(0);
        setSelectedPromo(null);
        setIsSplitMode(false);
        setSplitRows([]);
        previousWholePigCount.current = 0;
        pendingParsedFreebies.current = null;
        pendingSplitHintsRef.current = null;
        setMathMismatch(null);
        const draft = parseChatText(clipText, categories, {
          noFreebiesDiscountPerPig,
        });
        applyDraftToForm(draft, "Clipboard paste (Ctrl+V)");
      }
    };

    window.addEventListener("paste", handleGlobalPaste);
    return () => {
      window.removeEventListener("paste", handleGlobalPaste);
    };
  }, [applyDraftToForm, categories, form, noFreebiesDiscountPerPig, replace]);

  const handleTimeTbdChange = (checked: boolean) => {
    form.setValue("isTimeTbd", checked, { shouldValidate: true, shouldDirty: true });
    if (!checked) return;

    form.setValue("isDraft", true, { shouldValidate: true, shouldDirty: true });
    form.setValue("riderDepartureTime", "", { shouldValidate: true, shouldDirty: true });
    const selectedDate = form.getValues("targetDeliveryTime")?.slice(0, 10);
    if (selectedDate) {
      form.setValue("targetDeliveryTime", `${selectedDate}T12:00`, {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
  };

  const closeSuccessModal = () => {
    setIsSuccessModalOpen(false);
    setSavedOrderForModal(null);
    setSavedOrderRef("");
    handleReset();
    createOrderMutation.reset();
    onClose?.();
    onOpenChange?.(false);
  };

  const handleCreateAnotherOrder = () => {
    setIsSuccessModalOpen(false);
    setSavedOrderForModal(null);
    setSavedOrderRef("");
    handleReset();
    createOrderMutation.reset();
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="grid max-h-[92dvh] w-full grid-cols-1 overflow-y-auto overscroll-contain bg-white [-webkit-overflow-scrolling:touch] lg:h-full lg:max-h-[92vh] lg:grid-cols-12 lg:overflow-hidden"
      >
        {/* ========================================================= */}
        {/* Left Column: Who & Where Logistics                        */}
        {/* ========================================================= */}
        <div className="space-y-4 border-b border-stone-200 p-5 sm:p-6 lg:col-span-6 lg:max-h-[92vh] lg:overflow-y-auto lg:border-r lg:border-b-0">
          <div className="border-b border-stone-200 pb-3 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-stone-900 tracking-tight flex items-center gap-2">
                <span>🐷</span> Order Entry Terminal
              </h2>
              <p className="text-xs text-stone-500">
                Customer demographics, fulfillment routing & event logistics.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleReset}
              className="text-xs text-stone-600 hover:text-stone-900 border-stone-300 h-8 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-stone-500" />
              <span>Clear Form</span>
            </Button>
          </div>

          {!createOrderMutation.isSuccess &&
            !isSuccessModalOpen &&
            exactSavedDuplicateOrders.length > 0 && (
              <div
                role="alert"
                className="rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-xs text-amber-950 shadow-sm"
              >
                {exactSavedDuplicateOrders.slice(0, 3).map((duplicate) => {
                  const existingRef = String(
                    duplicate.order.orderReference,
                  ).replace(/^#/, "");
                  const dateStr = formatCalendarDateLabel(
                    duplicate.order.targetDeliveryDate ??
                      duplicate.order.targetDeliveryTime,
                  );
                  return (
                    <div key={duplicate.order.orderId} className="space-y-1">
                      <div className="font-black tracking-wide">
                        ⚠️ ORDER ALREADY SAVED IN SYSTEM (#{existingRef})
                      </div>
                      <div className="font-medium">
                        {duplicate.order.customerName || "This customer"} already
                        has Order #{existingRef} saved for {dateStr} with these exact
                        items ({duplicate.order.itemsSummary}). Only submit again if
                        the customer is booking an additional separate order.
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

          {!createOrderMutation.isSuccess &&
            !isSuccessModalOpen &&
            possibleDuplicateOrders.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border-2 border-rose-500 bg-rose-50 p-3 text-xs text-rose-950 shadow-sm"
            >
              <div className="font-black tracking-wide">
                🚨 POSSIBLE DUPLICATE ORDER DETECTED!
              </div>
              {possibleDuplicateOrders.slice(0, 3).map((duplicate) => (
                <div key={duplicate.order.orderId} className="mt-1 font-medium">
                  {duplicate.order.customerName ||
                    customerProfile?.fullName ||
                    form.getValues("customerName") ||
                    "Customer"}{" "}
                  already has an active booking (#{duplicate.order.orderReference}) for{" "}
                  {duplicate.order.targetDeliveryTime
                    ? new Date(duplicate.order.targetDeliveryTime).toLocaleString()
                    : "date pending"}{" "}
                  ({duplicate.order.itemsSummary}) encoded by {duplicate.order.createdBy}.
                  <div className="mt-0.5 text-[10px] font-bold text-rose-700">
                    Matched criteria: {duplicate.matchingFactors.join(" • ")}
                  </div>
                </div>
              ))}
            </div>
          )}

          {!createOrderMutation.isSuccess &&
            !isSuccessModalOpen &&
            sharedPhoneMatches.length > 0 && (
              <div
                role="status"
                className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-xs text-amber-950 shadow-sm"
              >
                <div className="font-black tracking-wide">
                  ℹ️ SHARED PHONE NUMBER ON THIS DATE
                </div>
                {sharedPhoneMatches.slice(0, 3).map((duplicate) => (
                  <div key={duplicate.order.orderId} className="mt-1 font-medium">
                    Phone number {duplicate.matchedPhone || "(unknown)"} is already
                    used on Order #{duplicate.order.orderReference} under a different
                    customer name (&quot;{duplicate.order.customerName || "Customer"}&quot;
                    {" • "}{duplicate.order.itemsSummary}) for{" "}
                    {formatCalendarDateLabel(
                      duplicate.order.targetDeliveryDate ??
                        duplicate.order.targetDeliveryTime,
                    )}.
                    <div className="mt-1 font-bold text-amber-800">
                      If this is a separate order using the same contact number, you
                      may safely proceed.
                    </div>
                    <div className="mt-0.5 text-[10px] font-bold text-amber-700">
                      Matched criteria: {duplicate.matchingFactors.join(" • ")}
                    </div>
                  </div>
                ))}
              </div>
            )}

          {repeatCustomerBooking && (
            <div className="inline-flex rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 shadow-xs">
              ⭐ Repeat Customer • Active booking on{" "}
              {formatCalendarDateLabel(
                repeatCustomerBooking.order.targetDeliveryDate ??
                  repeatCustomerBooking.order.targetDeliveryTime,
              )}
            </div>
          )}

          {/* Draft Inquiry Mode Toggle Banner */}
          <div className="bg-purple-50/80 border border-purple-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base">📝</span>
                <div>
                  <div className="text-xs font-bold text-purple-950">
                    Tentative Draft Inquiry (No Fixed Date/DP)
                  </div>
                  <div className="text-[11px] text-purple-700">
                    Save tentative customer inquiries without booking slots or reserving freezer stock.
                  </div>
                </div>
              </div>
              <Switch
                checked={form.watch("isDraft")}
                disabled={watchedIsTimeTbd}
                onCheckedChange={(checked) =>
                  form.setValue("isDraft", checked, { shouldValidate: true })
                }
                className="data-[state=checked]:bg-purple-600 cursor-pointer"
              />
            </div>
            {form.watch("isDraft") && (
              <div className="mt-2 text-[11px] bg-purple-100/90 border border-purple-300 text-purple-900 rounded-md p-2.5 font-medium leading-relaxed">
                Draft Mode Active: Kitchen schedules and freezer stock locks are paused. Date, venue, and pig size can be left blank until confirmed.
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 rounded-lg border border-stone-200 bg-stone-100 p-1" role="group" aria-label="Order item mode">
            <button
              type="button"
              aria-pressed={!isNonLechonMode}
              onClick={() => setIsNonLechonMode(false)}
              className={cn("rounded-md px-2 py-2 text-xs font-semibold transition-colors", !isNonLechonMode ? "bg-white text-[#C81E1E] shadow-xs" : "text-stone-600")}
            >
              🐷 Whole / Belly Lechon
            </button>
            <button
              type="button"
              aria-pressed={isNonLechonMode}
              onClick={() => setIsNonLechonMode(true)}
              className={cn("rounded-md px-2 py-2 text-xs font-semibold transition-colors", isNonLechonMode ? "bg-white text-amber-800 shadow-xs" : "text-stone-600")}
            >
              🍔 Non-Lechon / Extras Only
            </button>
          </div>

          {/* 1. Primary Intake: Instant Clipboard Text Parser */}
          <div>
            <Button
              type="button"
              onClick={handlePasteChatText}
              className="w-full h-11 bg-amber-600 hover:bg-amber-700 text-white font-bold text-sm shadow-xs cursor-pointer flex items-center justify-center gap-2 border border-amber-700/30 rounded-lg transition-colors"
            >
              <ClipboardPaste className="w-5 h-5 text-white" />
              <span>📋 Paste Messenger Form (Ctrl+V)</span>
            </Button>
          </div>

          {/* 2. Customer Identity Fields */}
          {customerProfile && !isPlaceholderPhone(watchedCustomerPhone) && (
            <div className="space-y-2 animate-in fade-in duration-200">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <Badge
                  variant="outline"
                  className="bg-amber-50 text-amber-900 border-amber-300 font-semibold text-xs py-1 px-2.5 shadow-2xs"
                >
                  ⭐ Repeat Customer • {customerProfile.totalOrdersCount} past{" "}
                  {customerProfile.totalOrdersCount === 1 ? "order" : "orders"}
                </Badge>
                {customerProfile.isVip && (
                  <Badge
                    variant="outline"
                    className="bg-gradient-to-r from-orange-100 to-amber-100 text-amber-800 border-amber-300 font-bold text-[10px] h-5 px-2 uppercase tracking-widest shadow-xs"
                  >
                    👑 Known VIP
                  </Badge>
                )}
              </div>

              {customerProfile.complaintHistory &&
                customerProfile.complaintHistory.trim().length > 0 && (
                  <div
                    role="alert"
                    className="bg-rose-50 border border-rose-300 text-rose-900 rounded-lg p-3 text-xs font-semibold shadow-2xs flex items-start gap-2"
                  >
                    <span className="shrink-0">⚠️</span>
                    <span>
                      Previous Issue Logged: {customerProfile.complaintHistory}
                    </span>
                  </div>
                )}

              {customerProfile.preferences &&
                customerProfile.preferences.trim().length > 0 && (
                  <div className="bg-blue-50 border border-blue-200 text-blue-900 rounded-lg p-2.5 text-xs font-medium shadow-2xs flex items-start gap-2">
                    <span className="shrink-0">💡</span>
                    <span>
                      Customer Preference: {customerProfile.preferences}
                    </span>
                  </div>
                )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField
              control={form.control}
              name="customerName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Customer Name
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="e.g., Juan Dela Cruz"
                      className="h-10 text-xs border-stone-300"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="customerPhone"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-stone-700 flex items-center justify-between gap-2">
                    <span>Mobile Number (CP #1)</span>
                    {!showSecondaryPhone && (
                      <button
                        type="button"
                        onClick={() => setShowSecondaryPhone(true)}
                        className="text-[10px] font-bold text-blue-700 hover:text-blue-900"
                      >
                        + Add CP #2
                      </button>
                    )}
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="e.g., 09171234567"
                      className="h-10 text-xs border-stone-300"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )}
            />

            {showSecondaryPhone && (
              <FormField
                control={form.control}
                name="customerPhone2"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs font-semibold text-stone-700 flex items-center justify-between gap-2">
                      <span>Secondary Mobile Number (CP #2)</span>
                      <button
                        type="button"
                        onClick={() => {
                          form.setValue("customerPhone2", "", {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                          setShowSecondaryPhone(false);
                        }}
                        className="text-[10px] font-bold text-rose-600 hover:text-rose-800"
                        aria-label="Clear secondary mobile number"
                      >
                        ✕
                      </button>
                    </FormLabel>
                    <FormControl>
                      <Input
                        placeholder="e.g., 09481234567"
                        className="h-10 text-xs border-stone-300"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage className="text-[11px]" />
                  </FormItem>
                )}
              />
            )}
          </div>

          {/* 2B. Facebook Name & Order Source Pills */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField
              control={form.control}
              name="facebookName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Facebook / Messenger Name
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="FB / Messenger Name (for chat lookup)"
                      className="h-10 text-xs border-stone-300"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="source"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Booking Source
                  </FormLabel>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {SOURCE_PILLS.map((pill) => {
                      const isSelected = watchedSource === pill;
                      return (
                        <button
                          key={pill}
                          type="button"
                          onClick={() =>
                            field.onChange(isSelected ? "" : pill)
                          }
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-[#C81E1E] text-white border-[#C81E1E]"
                              : "bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100"
                          }`}
                        >
                          {pill}
                        </button>
                      );
                    })}
                  </div>
                </FormItem>
              )}
            />
          </div>

          {/* 2C. Event Type Quick-Select Pills */}
          {!isNonLechonMode && <FormField
            control={form.control}
            name="eventType"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-stone-700">
                  Event Type (Optional)
                </FormLabel>
                <div className="flex flex-wrap gap-1.5">
                  {EVENT_TYPE_PILLS.map((pill) => {
                    const isSelected = watchedEventType === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => field.onChange(isSelected ? "" : pill.id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-amber-600 text-white border-amber-600"
                            : "bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100"
                        }`}
                      >
                        {pill.label}
                      </button>
                    );
                  })}
                </div>
              </FormItem>
            )}
          />}

          <FormField
            control={form.control}
            name="assistedByAdmin"
            render={({ field }) => (
              <FormItem>
                <AssistedByAdminField value={field.value} onChange={field.onChange} />
                <FormMessage className="text-[11px]" />
              </FormItem>
            )}
          />

          {/* 3. Segmented Delivery Method Toggle */}
          <FormField
            control={form.control}
            name="fulfillment"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-stone-700">
                  Fulfillment Method
                </FormLabel>
                <FormControl>
                  <Tabs
                    value={String(field.value)}
                    onValueChange={(val) => {
                      const numVal = parseInt(val, 10);
                      field.onChange(numVal);
                    }}
                    className="w-full"
                  >
                    <TabsList className="grid w-full grid-cols-3 h-10 p-1 bg-stone-100 border border-stone-200">
                      <TabsTrigger
                        value="1"
                        className="text-xs font-medium data-[state=active]:bg-white data-[state=active]:text-[#C81E1E] data-[state=active]:shadow-xs"
                      >
                        🛵 Freelance Delivery
                      </TabsTrigger>
                      <TabsTrigger
                        value="0"
                        className="text-xs font-medium data-[state=active]:bg-white data-[state=active]:text-[#C81E1E] data-[state=active]:shadow-xs"
                      >
                        🏪 Store Pickup
                      </TabsTrigger>
                      <TabsTrigger
                        value="2"
                        className="text-xs font-medium data-[state=active]:bg-white data-[state=active]:text-[#C81E1E] data-[state=active]:shadow-xs"
                      >
                        📦 Lalamove Courier
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </FormControl>
                <FormMessage className="text-[11px]" />
              </FormItem>
            )}
          />

          {/* 4 & 5. Logistics Details: Target Date/Time & Distance (KM) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField
              control={form.control}
              name="targetDeliveryTime"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel className="text-xs font-semibold text-stone-700">
                      {watchedFulfillment === 0
                        ? "Target Pickup Time"
                        : watchedFulfillment === 2
                          ? "Expected Customer / Serving Time"
                          : "Target Delivery Time"}
                    </FormLabel>
                    <label className={cn("inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold", watchedIsTimeTbd ? "border-amber-400 bg-amber-100 text-amber-900" : "border-stone-300 bg-white text-stone-600")}>
                      <input type="checkbox" className="sr-only" checked={watchedIsTimeTbd} onChange={(event) => handleTimeTbdChange(event.target.checked)} />
                      ⏰ Time TBD
                    </label>
                  </div>
                  <FormControl>
                    <Input
                      type={watchedIsTimeTbd ? "date" : "datetime-local"}
                      step={60}
                      className="h-10 text-xs border-stone-300"
                      value={watchedIsTimeTbd ? field.value?.slice(0, 10) : field.value}
                      onChange={(e) => {
                        const rawValue = e.target.value;
                        if (!rawValue) {
                          field.onChange("");
                          return;
                        }
                        if (watchedIsTimeTbd) {
                          field.onChange(`${rawValue}T12:00`);
                          return;
                        }
                        field.onChange(rawValue);
                      }}
                    />
                  </FormControl>
                  {hasPastTargetDate && (
                    <div
                      role="alert"
                      className="mt-2 rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-xs text-amber-950 shadow-sm"
                    >
                      <p className="font-black leading-relaxed">
                        ⚠️ PAST DATE DETECTED: The selected date ({formatCalendarDateLabel(watchedTargetTime)}) is in the past! It will not appear in Upcoming or Tomorrow tabs.
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {selectedTargetYear < currentPhilippineYear && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 border-amber-500 bg-white text-xs font-bold text-amber-950 hover:bg-amber-100"
                            onClick={() =>
                              applyTargetDateQuickFix(
                                replaceDeliveryDateYear(
                                  watchedTargetTime,
                                  currentPhilippineYear,
                                ),
                              )
                            }
                          >
                            📅 Fix Year to {currentPhilippineYear}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-8 border-rose-400 bg-white text-xs font-bold text-rose-800 hover:bg-rose-50"
                          onClick={() =>
                            applyTargetDateQuickFix(
                              setDeliveryDateToPhilippineToday(watchedTargetTime),
                            )
                          }
                        >
                          📅 Set to Today
                        </Button>
                      </div>
                    </div>
                  )}
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="distanceKm"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Distance (KM)
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      step="0.1"
                      placeholder={
                        watchedFulfillment === 0 || watchedFulfillment === 2
                          ? "0"
                          : "e.g., 5"
                      }
                      disabled={
                        watchedFulfillment === 0 || watchedFulfillment === 2
                      }
                      value={field.value === 0 ? "" : field.value ?? ""}
                      onChange={(e) => {
                        const km = Math.max(
                          0,
                          parseFloat(e.target.value) || 0,
                        );
                        field.onChange(km);
                        const calculatedFee =
                          km > 0 && watchedFulfillment === 1
                            ? Math.round(km * ratePerKm + baseFare)
                            : 0;
                        form.setValue("deliveryFee", calculatedFee, {
                          shouldValidate: true,
                          shouldDirty: true,
                        });
                      }}
                      className="h-10 text-xs border-stone-300 disabled:bg-stone-100 disabled:cursor-not-allowed"
                    />
                  </FormControl>
                  <p className="text-[10px] text-stone-500 leading-tight">
                    {watchedFulfillment === 1
                      ? `CMS Formula: ₱${baseFare} + (₱${ratePerKm} × KM). Editable below.`
                      : "N/A for Store Pickup & Lalamove."}
                  </p>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )}
            />
          </div>

          {/* 5B. Rider Departure Time + Quick-Offset Nudge Pills */}
          {!isNonLechonMode && <FormField
            control={form.control}
            name="riderDepartureTime"
            render={({ field }) => (
              <FormItem className="bg-amber-50/50 border border-amber-200/80 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <FormLabel className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                    {watchedFulfillment === 2
                      ? "📦 Lalamove Pickup Time (Kitchen Zero-Hour Anchor)"
                      : "🛵 Rider Departure Time (Kitchen Zero-Hour Anchor)"}
                  </FormLabel>
                    {(watchedFulfillment === 0 || watchedIsTimeTbd) && (
                    <Badge
                      variant="outline"
                      className="text-[10px] py-0 px-1.5 bg-stone-100 text-stone-600 border-stone-300"
                    >
                        {watchedIsTimeTbd ? "Locked while Time TBD" : "Locked to Pickup Time"}
                    </Badge>
                  )}
                </div>
                <FormControl>
                  <Input
                    type="datetime-local"
                    disabled={watchedFulfillment === 0 || watchedIsTimeTbd}
                    className="h-9 text-xs bg-white border-amber-300 font-mono disabled:bg-stone-100"
                    value={field.value || ""}
                    onChange={(e) => field.onChange(e.target.value)}
                  />
                </FormControl>
                {watchedFulfillment !== 0 && !watchedIsTimeTbd && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-amber-800 font-semibold mr-1">
                      Quick Nudge from {watchedFulfillment === 2 ? "Serving Time" : "Delivery"}:
                    </span>
                    {RIDER_DEPARTURE_NUDGE_PILLS.map((pill) => (
                      <button
                        key={pill.label}
                        type="button"
                        onClick={() =>
                          handleNudgeDeparture(pill.minutes)
                        }
                        className="px-2 py-0.5 rounded bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-mono font-bold transition-colors cursor-pointer"
                      >
                        {pill.label}
                      </button>
                    ))}
                  </div>
                )}
              </FormItem>
            )}
          />}

          <ScheduleGuardWarning warning={scheduleWarning} onSwitch={(fix) =>
            applyCapacitySlot(fix.targetDeliveryTime, isNonLechonMode ? "" : fix.riderDepartureTime)} />
          <KitchenCapacityGuard capacity={capacity} onScheduleChange={applyCapacitySlot} />

          {/* Delivery Address & Landmark */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <FormField
              control={form.control}
              name="address"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    {watchedFulfillment === 0
                      ? "Customer Address (For records)"
                      : watchedFulfillment === 2
                        ? "Drop-off Address (Lalamove Courier)"
                        : "Delivery Address / Destination"}
                  </FormLabel>
                  <FormControl>
                    <textarea
                      rows={2}
                      placeholder={
                        watchedFulfillment === 0
                          ? "Customer Address (For records)"
                          : "House/Unit, Street, Barangay, City"
                      }
                      {...field}
                      className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs shadow-2xs placeholder:text-stone-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring resize-none"
                    />
                  </FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="landmark"
              render={({ field }) => (
                <FormItem className="sm:col-span-2">
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Landmark / Drop-off Guide (Optional)
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="e.g., Tapat ng Shell, Dilaw na gate"
                      className="h-10 text-xs border-stone-300"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )}
            />
          </div>

          {/* Kitchen & Prep Instructions (Remarks) */}
          <FormField
            control={form.control}
            name="remarks"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs font-semibold text-stone-700">
                  Kitchen & Prep Instructions (e.g., Walang dinuguan, Print shoutout)
                </FormLabel>
                <FormControl>
                  <Input
                    placeholder="Kitchen & Prep Instructions (e.g., Walang dinuguan, Print shoutout)"
                    className="h-10 text-xs border-stone-300"
                    {...field}
                  />
                </FormControl>
                <FormMessage className="text-[11px]" />
              </FormItem>
            )}
          />
        </div>

        {/* ========================================================= */}
        {/* Right Column: What & Money Settlement                     */}
        {/* ========================================================= */}
        <div className="flex flex-col justify-between space-y-4 bg-[#FAF6F4] p-5 sm:p-6 lg:col-span-6 lg:max-h-[92vh] lg:overflow-y-auto">
          {/* Top: Unified Order Cart */}
          <div className="border border-stone-200/90 rounded-xl p-4 bg-white shadow-xs space-y-3">
            {/* Category Selector Header */}
            <div className="flex items-center justify-between border-b border-stone-200 pb-3 gap-2 flex-wrap">
              <div>
                <h3 className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
                  <ShoppingCart className="w-4 h-4 text-[#C81E1E]" />
                  {isNonLechonMode ? "Non-Lechon / Extras Cart" : "Unified Order Cart"}
                </h3>
                <p className="text-[11px] text-stone-500">
                  {(watchedItems?.length ?? 0)} line item
                  {(watchedItems?.length ?? 0) === 1 ? "" : "s"} selected
                </p>
              </div>

              {/* Selector to add Whole Lechon, Belly, or Extras */}
              <div className="flex items-center gap-2">
                <select
                  className="h-9 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-stone-900 px-2.5 py-0 focus:outline-none focus:ring-1 focus:ring-amber-500 cursor-pointer shadow-2xs"
                  defaultValue=""
                  disabled={isCategoriesLoading || categories.length === 0}
                  onChange={(e) => {
                    const catId = Number(e.target.value);
                    if (catId) {
                      handleAddItem(catId);
                      e.target.value = "";
                    }
                  }}
                >
                  <option value="" disabled>
                    {isCategoriesLoading
                      ? "Loading menu items..."
                      : "+ Add Item to Order..."}
                  </option>
                  {!isNonLechonMode && roastCategories.length > 0 && (
                    <optgroup label="🐷 Whole Lechon & Belly">
                      {roastCategories.map((c: any) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.minimumWeightKg.toFixed(1)}–
                          {c.maximumWeightKg.toFixed(1)} kg) — ₱
                          {c.basePrice?.toLocaleString()}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {addOnCategories.length > 0 && (
                    <optgroup label="🟣 Add-Ons & Extras">
                      {addOnCategories.map((c: any) => (
                        <option key={c.id} value={c.id}>
                          {c.name} — ₱{c.basePrice?.toLocaleString()}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            </div>

            {/* Added Cart Line Items */}
            <div className="space-y-2 pr-1 lg:max-h-[220px] lg:overflow-y-auto">
              {(watchedItems?.length ?? 0) === 0 ? (
                <div className="text-center py-8 border border-dashed border-stone-200 rounded-lg bg-stone-50/70 text-stone-500 space-y-1">
                  <p className="font-semibold text-xs text-stone-700">
                    Cart is empty
                  </p>
                  <p className="text-[11px] text-stone-400">
                    Select a roast or add-on from the dropdown above to begin.
                  </p>
                </div>
              ) : (
                fields.map((fieldItem, index) => {
                  const currentItem = watchedItems?.[index] || fieldItem;
                  const category = categories.find(
                    (c: any) => c.id === currentItem.itemCategoryId,
                  );
                  const unitPrice = category?.basePrice ?? 0;
                  const isRoast = (category?.minimumWeightKg ?? 0) > 0;
                  const currentQty = Number(currentItem.quantity) || 1;
                  const lineTotal = unitPrice * currentQty;

                  return (
                    <div
                      key={fieldItem.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-stone-200/80 bg-stone-50/70 hover:bg-stone-50 transition-colors text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-stone-900 truncate">
                            {category?.name ||
                              `Item #${currentItem.itemCategoryId}`}
                          </span>
                          {isRoast && category ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] h-4 px-1.5 bg-amber-50 text-amber-800 border-amber-200"
                            >
                              {category.minimumWeightKg.toFixed(1)}–
                              {category.maximumWeightKg.toFixed(1)} kg
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="text-[10px] h-4 px-1.5 bg-stone-100 text-stone-600 border-stone-200"
                            >
                              Add-on
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-stone-500 mt-0.5 font-mono">
                          ₱{unitPrice.toLocaleString()} each
                        </div>
                      </div>

                      {/* Quantity Stepper */}
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7 text-stone-600 bg-white border-stone-300"
                          disabled={currentQty <= 1}
                          onClick={() => updateQuantity(index, currentQty - 1)}
                        >
                          <Minus className="w-3 h-3" />
                        </Button>
                        <Input
                          type="number"
                          min={1}
                          value={currentQty}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            updateQuantity(
                              index,
                              isNaN(val) ? 1 : Math.max(1, val),
                            );
                          }}
                          className="w-10 h-7 text-center text-xs font-semibold p-0 bg-white border-stone-300"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-7 w-7 text-stone-600 bg-white border-stone-300"
                          onClick={() => updateQuantity(index, currentQty + 1)}
                        >
                          <Plus className="w-3 h-3" />
                        </Button>
                      </div>

                      {/* Computed Line Total */}
                      <div className="w-20 text-right font-bold text-stone-900 font-mono">
                        ₱{lineTotal.toLocaleString()}
                      </div>

                      {/* Delete Action Button */}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-stone-400 hover:text-rose-600 hover:bg-rose-50"
                        onClick={() => remove(index)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  );
                })
              )}
            </div>

            {!isNonLechonMode && (
              <div className="space-y-3">
                <PromoPackageSelector
                  targetDeliveryTime={watchedTargetTime}
                  wholePigCount={wholePigCount}
                  value={watchedPromoPackageCode}
                  savedLabel={form.watch("promoPackageLabel")}
                  onChange={handlePromoChange}
                  onResolved={setSelectedPromo}
                  onPromosLoaded={handlePromosLoaded}
                  promoCustomized={freebiesConfig.promoCustomized}
                  promoCounts={freebiesConfig.promoCounts}
                  rawInnards={freebiesConfig.rawInnards}
                  onRawInnardsChange={handleRawInnardsChange}
                  onCustomizationChange={handlePromoCustomizationChange}
                  isSplitMode={isSplitMode}
                  splitRows={splitRows}
                  onSplitModeChange={handleSplitModeChange}
                  onSplitRowsChange={handleSplitRowsChange}
                />
                <FreebiesSelector
                  wholePigCount={wholePigCount}
                  bellyItems={bellyItems}
                  noFreebiesDiscountPerPig={noFreebiesDiscountPerPig}
                  config={freebiesConfig}
                  onChange={handleFreebiesConfigChange}
                  hideWholeLechon={wholePigCount > 0}
                  bellyAutoSwapNotice={bellyAutoSwapNotice}
                />
              </div>
            )}

            {/* Cart Subtotal Footer */}
            <div className="pt-2 border-t border-stone-200 flex items-center justify-between text-xs">
              <span className="font-semibold text-stone-600">
                Cart Subtotal (Items):
              </span>
              <span className="font-bold text-stone-900 text-sm font-mono">
                ₱{cartSubtotal.toLocaleString()}
              </span>
            </div>
          </div>

          {/* Bottom: Settlement Ledger & Handover Callout */}
          <div className="bg-white border border-stone-200/90 rounded-xl p-4 space-y-3.5 shadow-xs">
            {liveMathMismatch && (() => {
              const diff = Math.abs(
                liveMathMismatch.expectedBalance - liveMathMismatch.chatBalance,
              );
              const chatIsLower =
                liveMathMismatch.chatBalance < liveMathMismatch.expectedBalance;
              return (
                <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3.5 space-y-3 text-amber-950">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div className="space-y-1">
                      <p className="text-sm font-black">Chat Math Mismatch Detected</p>
                      <p className="text-xs font-medium leading-relaxed">
                        {chatIsLower
                          ? `Chat text says Total Balance is ₱${liveMathMismatch.chatBalance.toLocaleString()}, but Cart calculation is ₱${liveMathMismatch.expectedBalance.toLocaleString()} (₱${diff.toLocaleString()} missing in chat total).`
                          : `Chat text says Total Balance is ₱${liveMathMismatch.chatBalance.toLocaleString()}, which is ₱${diff.toLocaleString()} higher than Cart calculation (₱${liveMathMismatch.expectedBalance.toLocaleString()}).`}
                      </p>
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setMathMismatch(null)}
                      className="h-auto min-h-9 whitespace-normal bg-emerald-700 text-white hover:bg-emerald-800"
                    >
                      ✓ Use {chatIsLower ? "Accurate " : ""}Cart Total (₱{liveMathMismatch.expectedBalance.toLocaleString()})
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (chatIsLower) {
                          form.setValue(
                            "discount",
                            Math.max(0, Number(form.getValues("discount")) || 0) + diff,
                            { shouldValidate: true, shouldDirty: true },
                          );
                        } else {
                          form.setValue(
                            "deliveryFee",
                            Math.max(0, Number(form.getValues("deliveryFee")) || 0) + diff,
                            { shouldValidate: true, shouldDirty: true },
                          );
                        }
                        setMathMismatch(null);
                      }}
                      className="h-auto min-h-9 whitespace-normal border-amber-500 bg-white text-amber-900 hover:bg-amber-100"
                    >
                      {chatIsLower
                        ? `Apply ₱${diff.toLocaleString()} as Discount (Match ₱${liveMathMismatch.chatBalance.toLocaleString()})`
                        : `+ Add ₱${diff.toLocaleString()} to Delivery Fee (Match ₱${liveMathMismatch.chatBalance.toLocaleString()})`}
                    </Button>
                  </div>
                </div>
              );
            })()}
            <div className="flex items-center justify-between text-xs font-semibold text-stone-800 pb-2 border-b border-stone-200">
              <span className="flex items-center gap-1.5">
                <ReceiptText className="w-3.5 h-3.5 text-stone-500" />
                Settlement Ledger
              </span>
              <span className="text-[11px] text-stone-500 font-normal">
                Real-time calculations
              </span>
            </div>

            <div className="space-y-2.5 text-xs">
              {/* Cart Subtotal */}
              <div className="flex items-center justify-between text-stone-600">
                <span>Cart Subtotal</span>
                <span className="font-semibold text-stone-900 font-mono">
                  ₱{cartSubtotal.toLocaleString()}
                </span>
              </div>
              {roastSubtotal > 0 && cartSubtotal > roastSubtotal && (
                <div className="flex items-center justify-between text-[11px] text-stone-500 pl-2 border-l-2 border-amber-400">
                  <span>Lechon: ₱{roastSubtotal.toLocaleString()}</span>
                  <span>
                    Extras: ₱{(cartSubtotal - roastSubtotal).toLocaleString()}
                  </span>
                </div>
              )}

              {/* Delivery Fee */}
              <div className="flex items-center justify-between gap-4">
                <span className="text-stone-600 flex items-center gap-1">
                  Delivery Fee
                  {watchedFulfillment === 0 && (
                    <span className="text-[10px] text-stone-400 italic">
                      (Store Pickup: ₱0)
                    </span>
                  )}
                  {watchedFulfillment === 2 && (
                    <span className="text-[10px] text-stone-400 italic">
                      (Lalamove Courier: ₱0)
                    </span>
                  )}
                </span>
                <div className="w-32">
                  <Input
                    type="number"
                    min={0}
                    disabled={
                      watchedFulfillment === 0 || watchedFulfillment === 2
                    }
                    value={watchedDeliveryFee ?? 0}
                    onChange={(e) => {
                      const fee = Math.max(
                        0,
                        parseFloat(e.target.value) || 0,
                      );
                      form.setValue("deliveryFee", fee, {
                        shouldValidate: true,
                        shouldDirty: true,
                      });
                    }}
                    className="h-9 text-right text-xs font-mono bg-white border-stone-300 disabled:bg-stone-100"
                  />
                </div>
              </div>

              {/* Discount */}
              <div className="flex items-center justify-between gap-4">
                <span className="text-stone-600">Discount (₱)</span>
                <div className="w-32">
                  <Input
                    type="number"
                    min={0}
                    value={watchedDiscount ?? 0}
                    onChange={(e) => {
                      const disc = Math.max(
                        0,
                        parseFloat(e.target.value) || 0,
                      );
                      form.setValue("discount", disc, {
                        shouldValidate: true,
                        shouldDirty: true,
                      });
                    }}
                    className="h-9 text-right text-xs font-mono bg-white border-stone-300 text-rose-600 font-medium"
                  />
                </div>
              </div>

              {/* Grand Total */}
              <div className="flex items-center justify-between pt-2 border-t border-stone-200 font-bold">
                <span className="text-stone-900 text-sm">Grand Total</span>
                <span className="text-base text-emerald-700 font-mono">
                  ₱{grandTotal.toLocaleString()}
                </span>
              </div>
            </div>

            {/* Payment & VIP Section */}
            <div className="pt-2 border-t border-stone-200 grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <div className="flex items-center justify-between gap-1.5 mb-1.5 flex-wrap">
                  <label className="text-xs font-semibold text-stone-700">
                    Downpayment Received (₱)
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        form.setValue("downpayment", 0, {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                      className="px-2 py-0.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold transition-colors cursor-pointer"
                    >
                      ₱0
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        form.setValue(
                          "downpayment",
                          grandTotal > 0 && grandTotal < 1000
                            ? grandTotal
                            : 1000,
                          {
                            shouldValidate: true,
                            shouldDirty: true,
                          },
                        )
                      }
                      className="px-2 py-0.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold transition-colors cursor-pointer"
                    >
                      ₱1,000
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        form.setValue("downpayment", grandTotal, {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                      className="px-2 py-0.5 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold transition-colors cursor-pointer"
                    >
                      Full Paid
                    </button>
                  </div>
                </div>
                <Input
                  type="number"
                  min={0}
                  value={watchedDownpayment ?? 0}
                  onChange={(e) => {
                    const dp = Math.max(0, parseFloat(e.target.value) || 0);
                    form.setValue("downpayment", dp, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                  }}
                  className="h-10 text-xs font-mono bg-white border-stone-300 font-medium"
                  placeholder="0"
                />
                <PaymentChannelPills
                  value={watchedDownpaymentMethod}
                  disabled={effectiveDownpayment <= 0}
                  onChange={(channel: PaymentChannel) =>
                    form.setValue("downpaymentMethod", channel, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                />
                {effectiveDownpayment > 0 && watchedDownpaymentMethod === "Cash" && !isWalkInOrder({ source: watchedSource }) && (
                  <p className="mt-1 text-xs font-medium text-amber-900">
                    🏪 Cash DP will be tracked as Received at Store Counter
                  </p>
                )}
              </div>

              <FormField
                control={form.control}
                name="isTrustedCustomer"
                render={({ field }) => (
                  <div className="flex items-center justify-between px-3 py-2 rounded-lg border border-amber-300 bg-amber-50/70 h-10">
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-amber-900 flex items-center gap-1 truncate">
                        👑 VIP Trusted
                      </span>
                    </div>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </div>
                )}
              />
            </div>

            {/* Prominent "Balance Due at Handover" Callout */}
            <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl flex items-center justify-between gap-3 shadow-2xs">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-emerald-950 block">
                  {balanceDue < 0
                    ? "Refund Due at Handover"
                    : "Balance Due at Handover"}
                </span>
                <div>
                  {effectiveDownpayment >= grandTotal && grandTotal > 0 ? (
                    <Badge className="bg-emerald-600 text-white hover:bg-emerald-700 text-[10px] px-2 py-0">
                      PAID IN FULL
                    </Badge>
                  ) : effectiveDownpayment === 0 && watchedIsTrusted ? (
                    <Badge className="bg-amber-500 text-stone-950 hover:bg-amber-600 font-bold text-[10px] px-2 py-0">
                      VIP: PAY ON DELIVERY ALLOWED
                    </Badge>
                  ) : effectiveDownpayment === 0 && !watchedIsTrusted ? (
                    <Badge
                      variant="outline"
                      className="bg-stone-100 text-stone-600 border-stone-300 text-[10px] px-2 py-0"
                    >
                      PENDING PAYMENT
                    </Badge>
                  ) : balanceDue < 0 ? (
                    <Badge className="bg-rose-600 text-white hover:bg-rose-700 text-[10px] px-2 py-0">
                      OVERPAID / REFUND DUE
                    </Badge>
                  ) : (
                    <Badge className="bg-amber-500 text-stone-950 font-semibold text-[10px] px-2 py-0">
                      PARTIAL DOWNPAYMENT
                    </Badge>
                  )}
                </div>
              </div>

              <div className="text-right">
                <span
                  className={`text-xl font-black font-mono tracking-tight ${
                    balanceDue < 0 ? "text-rose-600" : "text-emerald-800"
                  }`}
                >
                  ₱{Math.abs(balanceDue).toLocaleString()}
                </span>
                {balanceDue < 0 && (
                  <span className="text-[10px] text-rose-600 font-medium block">
                    Send refund with rider
                  </span>
                )}
              </div>
            </div>

            {/* Ergonomic Submission Button */}
            <Button
              type="submit"
              disabled={
                createOrderMutation.isPending ||
                capacity.blocked ||
                (!form.watch("isDraft") && (watchedItems?.length ?? 0) === 0)
              }
              className={`w-full font-medium h-11 shadow-sm transition-colors text-sm flex items-center justify-center gap-2 mt-2 cursor-pointer ${
                form.watch("isDraft")
                  ? "bg-purple-600 hover:bg-purple-700 text-white"
                  : "bg-[#C81E1E] hover:bg-[#A81818] text-white"
              }`}
            >
              {createOrderMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {form.watch("isDraft")
                    ? "Saving Draft Inquiry..."
                    : "Validating & Ingesting Order..."}
                </>
              ) : form.watch("isDraft") ? (
                <>
                  <span>💾</span>
                  Save Draft Inquiry
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Submit Order Ticket
                </>
              )}
            </Button>
          </div>
        </div>
      </form>

      {/* Post-Submission Confirmation Modal */}
      <Dialog
        open={isSuccessModalOpen}
        onOpenChange={(open) => {
          if (!open) closeSuccessModal();
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-lg min-w-0 max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto p-4 sm:p-6 border-stone-200 bg-white">
          <DialogHeader className="min-w-0 pr-7">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-5 shrink-0 text-emerald-600" />
              <DialogTitle className="min-w-0 leading-snug text-stone-900">
                Order Ingested Successfully!
              </DialogTitle>
            </div>
            <DialogDescription className="text-stone-500">
              Order #{savedOrderRef || savedOrderForModal?.orderNumber || "NEW"}{" "}
              has been recorded into the live roster.
            </DialogDescription>
          </DialogHeader>

          {savedOrderForModal && (
            <div className="min-w-0 bg-stone-50 border border-stone-200 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex justify-between items-start gap-2 pb-2 border-b border-stone-200">
                <div className="min-w-0 wrap-anywhere">
                  <span className="font-bold text-stone-900 text-sm">
                    {savedOrderForModal.customerName}
                  </span>
                  <div className="text-stone-500 text-[11px]">
                    {savedOrderForModal.fulfillment === 0
                      ? "🏪 Walk-in Store Pickup"
                      : savedOrderForModal.fulfillment === 2
                        ? "📦 Lalamove Courier (Customer Paid)"
                        : "🛵 Freelance Delivery"}
                  </div>
                </div>
                <div className="max-w-[65%] shrink-0 wrap-anywhere text-right tabular-nums">
                  <div className="text-[11px] font-medium text-stone-600">Grand Total</div>
                  <div className="font-mono font-bold text-emerald-700 text-sm">
                    ₱{savedOrderForModal.grandTotal.toLocaleString()}
                  </div>
                  <div className="font-medium text-stone-600">
                    Balance Due <strong>₱{savedOrderForModal.balanceDue.toLocaleString()}</strong>
                  </div>
                </div>
              </div>

              <div className="space-y-1 pt-1 text-[11px]">
                <div className="font-semibold text-stone-700">Items:</div>
                <ul className="list-disc list-inside text-stone-600 space-y-0.5">
                  {savedOrderForModal.items.map((it, idx) => (
                    <li key={idx} className="wrap-anywhere">
                      {it.quantity}x {it.categoryName}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <DialogFooter className="mx-0 mb-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 bg-transparent border-stone-200 pt-3 px-0 pb-0">
            <Button
              type="button"
              className="h-auto min-h-10 w-full min-w-0 whitespace-normal bg-[#C81E1E] py-2 text-center font-semibold text-white hover:bg-[#A81818]"
              disabled={!savedOrderForModal}
              onClick={async () => {
                if (!savedOrderForModal) return;
                try {
                  await navigator.clipboard.writeText(generateBookingConfirmation(savedOrderForModal));
                  setConfirmationCopied(true);
                } catch {
                  toast.error("Could not copy the confirmation. Try again.");
                }
              }}
            >
              <Copy className="size-4 shrink-0" />
              <span aria-live="polite">{confirmationCopied ? "Copied!" : "Copy Messenger Confirmation"}</span>
            </Button>
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <Button
                type="button"
                variant="secondary"
                className="h-auto min-h-10 min-w-0 whitespace-normal border border-stone-300 bg-stone-100 px-2 py-2 font-semibold text-stone-800 hover:bg-stone-200"
                onClick={handleCreateAnotherOrder}
              >
                + Book Another Order
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-10 min-w-0 whitespace-normal border-stone-300 px-2 py-2 text-stone-700"
                onClick={closeSuccessModal}
              >
                Done / Close
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Form>
  );
}
