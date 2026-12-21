import { useAuth } from '@/context/AuthContext';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm, useFieldArray, useWatch } from "react-hook-form";
import { useEditOrder } from "@/hooks/useEditOrder";
import { AssistedByAdminField } from "./AssistedByAdminField";
import { useKitchenCapacityBooking } from "@/hooks/useKitchenCapacityBooking";
import { getCapacityDepartureTime } from "@/utils/kitchenCapacity";
import { useDeliveryPricing, type ItemCategory } from "@/hooks/useCms";
import {
  calculateRiderDepartureTime,
  SOURCE_PILLS,
  EVENT_TYPE_PILLS,
  RIDER_DEPARTURE_NUDGE_PILLS,
} from "@/utils/messengerTemplates";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
} from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import apiClient from "@/services/apiClient";
import { toast } from "sonner";
import { useCustomerLookup } from "@/hooks/useCustomers";
import { useRidersQuery } from "@/hooks/useRiders";
import { hasRole, roleAccess } from "@/utils/roles";
import {
  isStorePickupAddressPlaceholder,
  sanitizeAddressForFulfillment,
} from "@/utils/fulfillmentAddress";
import { evaluateDuplicateOrders, formatCalendarDateLabel } from "@/utils/similarityHelper";
import {
  getCurrentPhilippineYear,
  isPastDeliveryDate,
  normalizeLocalDateTimeInput,
  replaceDeliveryDateYear,
  setDeliveryDateToPhilippineToday,
  shiftRelatedScheduleWithTargetDate,
} from "@/utils/dateNormalizer";
import FreebiesSelector from "./FreebiesSelector";
import PromoPackageSelector from "./PromoPackageSelector";
import type { PromoPackage } from "@/hooks/usePromos";
import { KitchenCapacityGuard } from "./KitchenCapacityGuard";
import { ScheduleGuardWarning } from "./ScheduleGuardWarning";
import { getScheduleWarning } from "@/utils/scheduleGuardHelper";
import type { PaymentChannel } from "./PaymentChannelPills";
import {
  applyPromoCustomCounts,
  applyPromoToFreebiesConfig,
  applySplitRowsToFreebiesConfig,
  buildCombinedSplitLabel,
  computeRawInnardsCookedQuota,
  createDefaultFreebiesConfig,
  createPromoPackageCounts,
  FreebiesConfig,
  getPigsWithFreebies,
  getPromoSlotsUsed,
  normalizeFreebiesConfig,
  normalizePromoCounts,
  parseFreebiesConfig,
  parsePromoIncludedItems,
  parsePromoSplits,
  updatePigsWithFreebies,
  formatPromoOrderFreebiesSummary,
  getPromoDateKind,
  type PromoSplitRow,
} from "@/utils/freebiesHelper";

interface AddOnItem {
  id?: number;
  itemCategoryId?: number;
  quantity: number;
  name: string;
}

type EditMenuCategory = ItemCategory & { price?: number };
const EMPTY_CATEGORIES: EditMenuCategory[] = [];

const getBellyItems = (
  items: { itemCategoryId: number; quantity: number }[],
  categories: EditMenuCategory[],
) => {
  const grouped = new Map<number, number>();
  for (const item of items) {
    const category = categories.find((candidate) => candidate.id === Number(item.itemCategoryId));
    if (!category || !/belly/i.test(category.name)) continue;
    const kg = Number(category.name.match(/([2-5])\s*kg/i)?.[1]) || Number(category.minimumWeightKg);
    if (kg >= 2 && kg <= 5) grouped.set(kg, (grouped.get(kg) || 0) + (Number(item.quantity) || 0));
  }
  return Array.from(grouped, ([kg, quantity]) => ({ kg, quantity }));
};

const formatLocalDateTimeInput = (dateStrOrObj: string | Date | undefined | null): string => {
  if (!dateStrOrObj) return "";
  const dt = typeof dateStrOrObj === "string" ? new Date(dateStrOrObj) : dateStrOrObj;
  if (isNaN(dt.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
};

export default function EditOrderForm({
  order,
  onClose,
}: {
  order: any;
  onClose: () => void;
}) {
  const { user, isOwner } = useAuth();
  const editMutation = useEditOrder();
  const canAssignRiders = hasRole(user?.role, roleAccess.dispatch);
  const { data: registeredRiders = [] } = useRidersQuery(canAssignRiders);
  const { data: deliveryPricing } = useDeliveryPricing();

  const baseFare = deliveryPricing?.baseFare ?? 100;
  const ratePerKm = deliveryPricing?.ratePerKm ?? 15;
  const noFreebiesDiscountPerPig =
    deliveryPricing?.noFreebiesDiscountPerPig ?? 2000;
  const [freebiesConfig, setFreebiesConfig] = useState<FreebiesConfig>(() =>
    createDefaultFreebiesConfig(0),
  );
  const [selectedPromo, setSelectedPromo] = useState<PromoPackage | null>(null);
  const [availablePromos, setAvailablePromos] = useState<PromoPackage[]>([]);
  const [isSplitMode, setIsSplitMode] = useState(false);
  const [splitRows, setSplitRows] = useState<PromoSplitRow[]>([]);
  const [legacyUiPromoCode, setLegacyUiPromoCode] = useState<string | null>(null);
  const [showSecondaryPhone, setShowSecondaryPhone] = useState(false);
  const [isNonLechonMode, setIsNonLechonMode] = useState(false);
  const [assignedRiderName, setAssignedRiderName] = useState(
    order?.assignedRiderName || order?.riderName || "",
  );
  const hydratedOrderId = useRef<number | null>(null);
  const previousWholePigCount = useRef(0);
  const cartChangedByUser = useRef(false);
  const freebiesEdited = useRef(false);

  // 1. Fetch live CMS categories
  const { data: categories = EMPTY_CATEGORIES, isLoading: isCategoriesLoading } = useQuery({
    queryKey: ["inventory", "categories"],
    queryFn: async () => {
      const response = await apiClient.get<EditMenuCategory[]>("/inventory/categories");
      return response.data;
    },
  });

  const bookedItems = order?.orderItems;
  const editCategories = useMemo(() => {
    const byId = new Map(categories.map(category => [category.id, category]));
    for (const item of bookedItems ?? []) {
      for (const category of [item.itemCategory, item.fulfilledItemCategory]) {
        if (category && !byId.has(category.id)) byId.set(category.id, category);
      }
    }
    return [...byId.values()];
  }, [categories, bookedItems]);

  // 2. Filter the live data dynamically & safely MEMORIZE them!
  const lechonOptions = useMemo(
    () =>
      editCategories.filter((cat) => cat.minimumWeightKg > 0),
    [editCategories],
  );

  const liveAddOns = useMemo(
    () =>
      editCategories.filter((cat) => cat.minimumWeightKg <= 0),
    [editCategories],
  );

  const form = useForm<{
    id: number;
    isDraft: boolean;
    isTimeTbd: boolean;
    customerName: string;
    facebookName: string;
    source: string;
    eventType: string;
    assistedByAdmin: string;
    landmark: string;
    targetDeliveryTime: string;
    riderDepartureTime: string;
    contactNumber: string;
    contactNumber2: string;
    deliveryAddress: string;
    remarks: string;
    price: number;
    deliveryFee: number;
    distanceKm: number;
    fulfillment: number;
    downpayment: number;
    downpaymentMethod: PaymentChannel | "None";
    freebiesSummary?: string | null;
    freebiesConfigJson?: string | null;
    promoPackageCode?: string | null;
    promoPackageLabel?: string | null;
    discount: number;
    items: any[];
    dynamicAddOns: AddOnItem[];
  }>({
    defaultValues: {
      id: 0,
      isDraft: order?.isDraft ?? false,
      isTimeTbd: order?.isTimeTbd ?? false,
      customerName: "",
      facebookName: "",
      source: "Business FB Page",
      eventType: "",
      assistedByAdmin: "",
      landmark: "",
      targetDeliveryTime: "",
      riderDepartureTime: "",
      items: [],
      contactNumber: "",
      contactNumber2: "",
      deliveryAddress: "",
      remarks: "",
      price: 0,
      deliveryFee: 0,
      distanceKm: 0,
      fulfillment: 1, // Default to Delivery
      downpayment: 0,
      downpaymentMethod: "None",
      freebiesSummary: null,
      freebiesConfigJson: null,
      promoPackageCode: null,
      promoPackageLabel: null,
      discount: 0,
      dynamicAddOns: [],
    },
  });

  const {
    fields,
    append: appendItem,
    remove: removeItem,
    replace: replaceItems,
    insert: insertItem,
  } = useFieldArray({
    name: "items" as const,
    control: form.control,
  });

  const [expandedUpgradeRows, setExpandedUpgradeRows] = useState<Record<number, boolean>>({});
  const [upgradeMode, setUpgradeMode] = useState<Record<number, "single" | "all">>({});

  const {
    fields: addOnFields,
    append: appendAddOn,
    remove: removeAddOn,
  } = useFieldArray({
    name: "dynamicAddOns" as const,
    control: form.control,
  });

  useEffect(() => {
    if (order && !isCategoriesLoading && hydratedOrderId.current !== order.id) {
      hydratedOrderId.current = order.id;
      cartChangedByUser.current = false;
      freebiesEdited.current = false;
      setAssignedRiderName(order.assignedRiderName || order.riderName || "");
      const formattedDate = formatLocalDateTimeInput(order.targetDeliveryTime);
      const formattedDeparture = formatLocalDateTimeInput(order.riderDepartureTime);

      // 🚀 THE BULLETPROOF TRANSLATOR
      const rawFulfill = String(order.fulfillment).toLowerCase();
      let resolvedFulfillment = 1;
      if (rawFulfill === "0" || rawFulfill === "pickup") {
        resolvedFulfillment = 0;
      } else if (rawFulfill === "2" || rawFulfill === "lalamove") {
        resolvedFulfillment = 2;
      }

      const parsedAddOns: AddOnItem[] = (order.addOns || "")
        .split(",")
        .map((item: string) => {
          const cleanItem = item.trim();
          if (!cleanItem) return null;

          const match = cleanItem.match(/^(\d+)x\s+(.+)$/);
          if (match) {
            const rawName = match[2].replace(/\s*\([^)]+\)$/, "").trim();
            return { quantity: parseInt(match[1], 10), name: rawName };
          }

          const rawFallbackName = cleanItem.replace(/\s*\([^)]+\)$/, "").trim();
          return { quantity: 1, name: rawFallbackName };
        })
        .filter(Boolean) as AddOnItem[];

      const normalizedOrderItems = (order.orderItems || []).flatMap(
        (item: any) => {
          const itemCategoryId = Number(
            item.itemCategoryId ?? item.itemCategory?.id,
          );
          const quantity = Number(item.quantity);
          const category =
            categories.find(
              (candidate: any) => Number(candidate.id) === itemCategoryId,
            ) ?? item.itemCategory;

          if (
            !Number.isInteger(itemCategoryId) ||
            itemCategoryId <= 0 ||
            !Number.isFinite(quantity) ||
            quantity <= 0 ||
            !category
          ) {
            return [];
          }

          return [
            {
              id: Number(item.id) || 0,
              itemCategoryId,
              fulfilledItemCategoryId: item.fulfilledItemCategoryId ?? item.fulfilledItemCategory?.id ?? null,
              quantity,
              category,
            },
          ];
        },
      );

      const mappedOrderItems = normalizedOrderItems
        .filter(
          (item: any) =>
            Number(item.category.minimumWeightKg) > 0,
        )
        .map(({ id, itemCategoryId, fulfilledItemCategoryId, quantity }: any) => ({
          id,
          itemCategoryId,
          fulfilledItemCategoryId,
          quantity,
        }));

      const persistedAddOns: AddOnItem[] = normalizedOrderItems
        .filter(
          (item: any) =>
            Number(item.category.minimumWeightKg) <= 0,
        )
        .map((item: any) => ({
          id: item.id,
          itemCategoryId: item.itemCategoryId,
          quantity: item.quantity,
          name: item.category.name,
        }));

      const hydratedAddOns = [
        ...persistedAddOns,
        ...parsedAddOns
          .filter(
            (parsed) =>
              !persistedAddOns.some(
                (persisted) =>
                  persisted.name.trim().toLowerCase() ===
                  parsed.name.trim().toLowerCase(),
              ),
          )
          .map((parsed) => {
            const category = liveAddOns.find(
              (candidate: any) =>
                candidate.name.trim().toLowerCase() ===
                parsed.name.trim().toLowerCase(),
            );
            return {
              ...parsed,
              id: 0,
              itemCategoryId: category?.id,
            };
          }),
      ];

      const hydratedWholePigCount = mappedOrderItems.reduce(
        (total: number, item: any) => {
          const category = categories.find(
            (candidate: any) => candidate.id === Number(item.itemCategoryId),
          );
          return (category?.minimumWeightKg ?? 0) >= 13
            ? total + (Number(item.quantity) || 0)
            : total;
        },
        0,
      );
      const savedFreebiesConfig = order.editSnapshot
        ? order.editSnapshot.freebiesConfigJson : order.freebiesConfigJson;
      const savedFreebiesSummary = order.editSnapshot
        ? order.editSnapshot.freebiesSummary : order.freebiesSummary;
      const hydratedBellyItems = getBellyItems(mappedOrderItems, categories);
      let hydratedFreebies = parseFreebiesConfig(
        savedFreebiesConfig,
        hydratedWholePigCount,
        hydratedBellyItems,
      );
      if (
        !savedFreebiesConfig &&
        String(savedFreebiesSummary || "")
          .toLowerCase()
          .includes("no freebies")
      ) {
        hydratedFreebies = updatePigsWithFreebies(
          hydratedFreebies,
          hydratedWholePigCount,
          0,
        );
      }

      const hydratedSplits = parsePromoSplits(savedFreebiesConfig);
      if (hydratedSplits.length >= 1) {
        setIsSplitMode(true);
        setSplitRows(hydratedSplits);
        setLegacyUiPromoCode(null);
      } else if (!order.promoPackageCode && hydratedWholePigCount >= 2 && hydratedFreebies.pigsWithFreebies > 0 && hydratedFreebies.pigsWithFreebies < hydratedWholePigCount) {
        const freeCount = hydratedFreebies.pigsWithFreebies;
        const discCount = hydratedWholePigCount - freeCount;
        const syntheticSplits: PromoSplitRow[] = [
          {
            promoPackageCode: "REGULAR_7",
            promoPackageLabel: "Standard 7 Freebies",
            group: "Regular",
            pigCount: freeCount,
            discountAmount: 0,
            rawInnards: Boolean(hydratedFreebies.rawInnards),
            isCustomized: false,
            counts: normalizePromoCounts(hydratedFreebies.counts),
          },
          {
            promoPackageCode: "REGULAR_LESS_2K",
            promoPackageLabel: "No Freebies (Less ₱2,000)",
            group: "Regular",
            pigCount: discCount,
            discountAmount: noFreebiesDiscountPerPig,
            rawInnards: false,
            isCustomized: false,
            counts: normalizePromoCounts({ Sarsa: discCount }),
          },
        ];
        setIsSplitMode(true);
        setSplitRows(syntheticSplits);
        setLegacyUiPromoCode(null);
      } else {
        setIsSplitMode(false);
        setSplitRows([]);
        if (!order.promoPackageCode && hydratedWholePigCount > 0 && getPromoDateKind(formattedDate) === "regular") {
          setLegacyUiPromoCode(
            hydratedFreebies.optOut || hydratedFreebies.pigsWithFreebies === 0
              ? "REGULAR_LESS_2K"
              : "REGULAR_7",
          );
        } else {
          setLegacyUiPromoCode(null);
        }
      }

      setFreebiesConfig(hydratedFreebies);
      previousWholePigCount.current = hydratedWholePigCount;

      const hydratedPhones = (order.contactNumber || "")
        .split(",")
        .map((phone: string) => phone.trim())
        .filter(Boolean);
      setShowSecondaryPhone(hydratedPhones.length > 1);
      setIsNonLechonMode(!order.requiresRoastItemReview && mappedOrderItems.length === 0 && hydratedAddOns.length > 0);

      form.reset({
        id: order.id,
        isDraft: order.editSnapshot?.isTentativeDraft ?? order.isDraft ?? false,
        isTimeTbd: order.isTimeTbd ?? false,
        customerName: order.customerName || "",
        facebookName: order.facebookName || "",
        source: order.source || "Business FB Page",
        eventType: order.eventType || "",
        assistedByAdmin: order.assistedByAdmin ?? "",
        landmark: order.landmark || "",
        targetDeliveryTime: formattedDate,
        riderDepartureTime: formattedDeparture,
        contactNumber: hydratedPhones[0] || "",
        contactNumber2: hydratedPhones.slice(1).join(","),
        deliveryAddress: sanitizeAddressForFulfillment(order.deliveryAddress, resolvedFulfillment),
        remarks: order.remarks || "",
        price: order.price || 0,
        deliveryFee: order.deliveryFee ?? 0,
        distanceKm: order.distanceKm ?? 0,
        discount: order.discount ?? 0,
        downpayment: order.downpayment || 0,
        downpaymentMethod:
          order.downpayment > 0
            ? order.downpaymentMethod || "GCash"
            : "None",
        freebiesSummary: savedFreebiesSummary ?? null,
        freebiesConfigJson: savedFreebiesConfig ?? null,
        promoPackageCode: order.promoPackageCode ?? null,
        promoPackageLabel: (order.editSnapshot
          ? order.editSnapshot.promoPackageLabel : order.promoPackageLabel) ?? null,
        fulfillment: resolvedFulfillment,
        dynamicAddOns: hydratedAddOns,
        items: mappedOrderItems,
      });
    }
  }, [order, form, categories, liveAddOns, isCategoriesLoading, noFreebiesDiscountPerPig]);

  // THE SMART BALANCE & BOUNCER STATE (Deeply Reactive via useWatch)
  const watchedItems = useWatch({
    control: form.control,
    name: "items",
  });

  const watchedAddOns = useWatch({
    control: form.control,
    name: "dynamicAddOns",
  });
  const watchedCustomerName = form.watch("customerName");
  const watchedContactNumber = form.watch("contactNumber");
  const watchedDeliveryAddress = form.watch("deliveryAddress");
  const watchedIsTimeTbd = form.watch("isTimeTbd");
  const watchedFacebookName = form.watch("facebookName");
  const watchedDownpaymentMethod = form.watch("downpaymentMethod");
  const watchedPromoPackageCode = form.watch("promoPackageCode");
  const { data: customerProfile } = useCustomerLookup(
    watchedContactNumber || "",
    watchedFacebookName || "",
  );

  const [
    deliveryFee,
    downpayment,
    discount,
    fulfillment,
    targetDeliveryTime,
    watchedSource,
    watchedEventType,
  ] = form.watch([
    "deliveryFee",
    "downpayment",
    "discount",
    "fulfillment",
    "targetDeliveryTime",
    "source",
    "eventType",
    "assistedByAdmin",
  ]);

  const capacityItems = (watchedItems ?? []).flatMap((item) => {
    const itemCategoryId = Number(item.itemCategoryId);
    const quantity = Number(item.quantity);
    return quantity > 0 && lechonOptions.some((category: { id: number }) => category.id === itemCategoryId)
      ? [{ itemCategoryId, quantity, orderItemId: Number(item.id) || 0, fulfilledItemCategoryId: Number(item.fulfilledItemCategoryId) || null }]
      : [];
  });
  const departureTime = form.watch("riderDepartureTime");
  const scheduleWarning = getScheduleWarning({
    targetDeliveryTime,
    riderDepartureTime: isNonLechonMode ? null : getCapacityDepartureTime(targetDeliveryTime ?? "", departureTime, Number(fulfillment)),
    isTimeTbd: watchedIsTimeTbd,
    fulfillment,
  });
  const capacity = useKitchenCapacityBooking({
    targetTime: targetDeliveryTime ?? "",
    riderDepartureTime: departureTime,
    fulfillment: Number(fulfillment),
    items: capacityItems,
    isDraft: Boolean(form.watch("isDraft") || watchedIsTimeTbd),
    isOwner,
    disabled: isNonLechonMode || Boolean(order?.isCancelled),
    excludeOrderId: Number(order?.id) || undefined,
    initialBranch: order?.kitchenBranch,
    initialBatch: order?.kitchenBatchCode ? {
      code: order.kitchenBatchCode,
      branch: order.kitchenBranch,
      targetTime: formatLocalDateTimeInput(order.targetDeliveryTime),
      riderDepartureTime: formatLocalDateTimeInput(Number(order.fulfillment) === 0
        ? order.targetDeliveryTime : order.riderDepartureTime || order.targetDeliveryTime),
    } : undefined,
  });
  const applyCapacitySlot = (targetTime: string, departureTime: string) => {
    form.setValue("targetDeliveryTime", targetTime, { shouldDirty: true, shouldValidate: true });
    form.setValue("riderDepartureTime", departureTime, { shouldDirty: true, shouldValidate: true });
  };

  const duplicateEvaluation = useMemo(() => {
    return evaluateDuplicateOrders(
      {
        orderId: order?.id,
        orderReference: order?.orderReference,
        customerName: watchedCustomerName,
        facebookName: watchedFacebookName,
        contactNumber: watchedContactNumber,
        deliveryAddress: watchedDeliveryAddress,
        targetDate: targetDeliveryTime,
      },
      customerProfile?.activeUpcomingOrders,
    );
  }, [
    order?.id,
    order?.orderReference,
    watchedCustomerName,
    watchedFacebookName,
    watchedContactNumber,
    watchedDeliveryAddress,
    targetDeliveryTime,
    customerProfile?.activeUpcomingOrders,
  ]);

  const duplicateOrders = duplicateEvaluation.duplicates;
  const sharedPhoneMatches = duplicateOrders.filter(
    (duplicate) => duplicate.isSharedPhoneDifferentName,
  );
  const redDuplicateOrders = duplicateOrders.filter(
    (duplicate) => !duplicate.isSharedPhoneDifferentName,
  );

  const currentPhilippineYear = getCurrentPhilippineYear();
  const selectedTargetYear = Number(targetDeliveryTime?.slice(0, 4));
  const hasPastTargetDate = isPastDeliveryDate(targetDeliveryTime, false);

  const applyTargetDateQuickFix = (nextTargetTime: string) => {
    form.setValue("targetDeliveryTime", nextTargetTime, {
      shouldDirty: true,
      shouldValidate: true,
    });

    if (watchedIsTimeTbd || !nextTargetTime) return;
    if (Number(fulfillment) === 0) {
      form.setValue("riderDepartureTime", nextTargetTime, {
        shouldDirty: true,
        shouldValidate: true,
      });
      return;
    }
    if (Number(fulfillment) === 2) {
      const currentDeparture = form.getValues("riderDepartureTime");
      if (currentDeparture) {
        form.setValue(
          "riderDepartureTime",
          shiftRelatedScheduleWithTargetDate(
            currentDeparture,
            targetDeliveryTime,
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
          Number(form.getValues("distanceKm")) || 0,
          Number(fulfillment),
        ),
      ),
      { shouldDirty: true, shouldValidate: true },
    );
  };

  const repeatCustomerBooking = duplicateEvaluation.repeatCustomerMatches[0];

  const handleFulfillmentChange = (nextFulfillment: number) => {
    if (Number(form.getValues("fulfillment")) === nextFulfillment) return;
    form.setValue("fulfillment", nextFulfillment, { shouldDirty: true, shouldValidate: true });
    if (nextFulfillment === 1 || nextFulfillment === 2) {
      if (isStorePickupAddressPlaceholder(form.getValues("deliveryAddress"))) {
        form.setValue("deliveryAddress", "", {
          shouldDirty: true,
          shouldValidate: true,
        });
      }
    }
    if (nextFulfillment === 0 || nextFulfillment === 2) {
      form.setValue("deliveryFee", 0, {
        shouldValidate: true,
        shouldDirty: true,
      });
      form.setValue("distanceKm", 0, {
        shouldValidate: true,
        shouldDirty: true,
      });
      setAssignedRiderName("");
    }
  };

  const handleOrderTypeChange = (nonLechon: boolean) => {
    if (isNonLechonMode === nonLechon) return;
    setIsNonLechonMode(nonLechon);
    if (!nonLechon) return;
    cartChangedByUser.current = true;
    freebiesEdited.current = true;
    replaceItems([]);
    form.setValue("eventType", "", { shouldDirty: true });
    form.setValue("riderDepartureTime", "", { shouldDirty: true });
    setFreebiesConfig(createDefaultFreebiesConfig(0));
  };

  // Quick-offset nudge helper for RiderDepartureTime
  const handleNudgeDeparture = (offsetMinutes: number) => {
    if (!targetDeliveryTime) {
      toast.info("Set Target Delivery Time first before nudging departure.");
      return;
    }
    const targetDate = new Date(targetDeliveryTime);
    if (isNaN(targetDate.getTime())) return;
    const nudged = new Date(targetDate.getTime() + offsetMinutes * 60 * 1000);
    form.setValue("riderDepartureTime", formatLocalDateTimeInput(nudged), {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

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

  // 🚀 REACTIVE LECHON SUBTOTAL: Immediately recalculated on add, remove, size or qty change!
  const lechonSubtotal = useMemo(() => {
    if (!watchedItems || watchedItems.length === 0) return 0;
    return watchedItems.reduce((acc: number, item: any) => {
      const cat = lechonOptions.find((c) => c.id === Number(item?.itemCategoryId));
      const saved = bookedItems?.find((line: { id: number; itemCategoryId: number }) =>
        line.id === Number(item.id) && line.itemCategoryId === cat?.id);
      const unitPrice = saved?.price ?? cat?.basePrice ?? cat?.price ?? 0;
      const qty = Number(item?.quantity) || 0;
      return acc + unitPrice * qty;
    }, 0);
  }, [watchedItems, lechonOptions, bookedItems]);

  // 🚀 REACTIVE ADD-ONS SUBTOTAL: Pulls live pricing directly from CMS and updates on any selection or quantity edit
  const totalAddOnCost = useMemo(() => {
    return (watchedAddOns || []).reduce((total: number, addon: any) => {
      if (!addon || !addon.name) return total;
      const addonName = String(addon.name).trim().toLowerCase();
      const found = liveAddOns.find(
        (a: any) => a.name.trim().toLowerCase() === addonName,
      );
      const itemPrice = found?.basePrice || found?.price || 0;
      const qty = Number(addon.quantity) || 1;
      return total + itemPrice * qty;
    }, 0);
  }, [watchedAddOns, liveAddOns]);

  const addOnsTotal = totalAddOnCost;
  const wholePigCount = useMemo(
    () =>
      (watchedItems || []).reduce((total: number, item: any) => {
        const category = categories.find(
          (candidate: any) => candidate.id === Number(item?.itemCategoryId),
        );
        return (category?.minimumWeightKg ?? 0) >= 13
          ? total + (Number(item?.quantity) || 0)
          : total;
      }, 0),
    [watchedItems, categories],
  );

  const bellyItems = useMemo(() => getBellyItems(watchedItems ?? [], categories), [watchedItems, categories]);

  useEffect(() => {
    if (!cartChangedByUser.current || previousWholePigCount.current === wholePigCount) return;
    cartChangedByUser.current = false;
    const previousCount = previousWholePigCount.current;
    previousWholePigCount.current = wholePigCount;

    if (isSplitMode) {
      if (wholePigCount === 0) {
        setIsSplitMode(false);
        setSplitRows([]);
        setLegacyUiPromoCode(null);
        form.setValue("promoPackageCode", "", { shouldDirty: true });
        form.setValue("promoPackageLabel", null, { shouldDirty: true });
        form.setValue("discount", 0, { shouldDirty: true, shouldValidate: true });
        setFreebiesConfig(createDefaultFreebiesConfig(0, bellyItems));
        return;
      }
      if (wholePigCount === 1) {
        const primaryCode = splitRows[0]?.promoPackageCode;
        const primaryPromo = availablePromos.find((p) => p.code === primaryCode) ?? availablePromos[0] ?? null;
        setIsSplitMode(false);
        setSplitRows([]);
        setLegacyUiPromoCode(null);
        if (primaryPromo) {
          setSelectedPromo(primaryPromo);
          form.setValue("promoPackageCode", primaryPromo.code, { shouldDirty: true });
          form.setValue("promoPackageLabel", primaryPromo.name, { shouldDirty: true });
          form.setValue("discount", primaryPromo.discountAmount, { shouldDirty: true, shouldValidate: true });
          setFreebiesConfig((current) => applyPromoToFreebiesConfig(current, primaryPromo, 1, bellyItems));
        }
        return;
      }
      setFreebiesConfig((current) =>
        applySplitRowsToFreebiesConfig(current, splitRows, wholePigCount, availablePromos, bellyItems),
      );
      return;
    }

    const promoCode = form.getValues("promoPackageCode") || legacyUiPromoCode;
    const promo =
      (selectedPromo?.code === promoCode ? selectedPromo : availablePromos.find((p) => p.code === promoCode)) ??
      null;
    const promoDiscount = promoCode === "DEC_OPT3_LESS_2K" ? 2000
      : promoCode === "REGULAR_LESS_2K" ? noFreebiesDiscountPerPig : promo?.discountAmount || 0;
    if (promoDiscount > 0) {
      form.setValue("discount", promoDiscount * wholePigCount, { shouldDirty: true, shouldValidate: true });
    }
    if (wholePigCount === 0 && (form.getValues("promoPackageCode") || legacyUiPromoCode)) {
      setLegacyUiPromoCode(null);
      form.setValue("promoPackageCode", "", { shouldDirty: true });
      form.setValue("promoPackageLabel", null, { shouldDirty: true });
    }
    setFreebiesConfig((current) => {
      if (promo && wholePigCount > 0) {
        if (current.promoCustomized && current.promoCounts && previousCount > 0 && promoDiscount === 0) {
          const scaledCounts = Object.fromEntries(Object.entries(current.promoCounts)
            .map(([item, count]) => [item, Math.round(count * wholePigCount / previousCount)]));
          return applyPromoCustomCounts(current, scaledCounts, wholePigCount, promo, bellyItems);
        }
        return applyPromoToFreebiesConfig(current, promo, wholePigCount, bellyItems);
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
  }, [availablePromos, bellyItems, form, isSplitMode, legacyUiPromoCode, noFreebiesDiscountPerPig, selectedPromo, splitRows, wholePigCount]);

  const markCartEdited = () => {
    freebiesEdited.current = true;
    cartChangedByUser.current = true;
  };

  const handleFreebiesChange = useCallback((nextConfig: FreebiesConfig) => {
    freebiesEdited.current = true;
    setFreebiesConfig(nextConfig);
  }, []);

  const handlePromoChange = useCallback((promo: PromoPackage) => {
    const previousCode = form.getValues("promoPackageCode") || legacyUiPromoCode;
    if (previousCode === promo.code && form.getValues("promoPackageCode") === promo.code) return;
    freebiesEdited.current = true;
    setLegacyUiPromoCode(null);
    setSelectedPromo(promo);
    form.setValue("promoPackageCode", promo.code, { shouldDirty: true });
    form.setValue("promoPackageLabel", promo.name, { shouldDirty: true });
    if (promo.code === "DEC_OPT3_LESS_2K" || promo.code === "REGULAR_LESS_2K" || promo.discountAmount > 0 ||
        previousCode === "DEC_OPT3_LESS_2K" || previousCode === "REGULAR_LESS_2K" ||
        (selectedPromo && selectedPromo.code === previousCode && selectedPromo.discountAmount > 0)) {
      const discountPerWhole = promo.code === "DEC_OPT3_LESS_2K" ? 2000 : promo.discountAmount;
      form.setValue("discount", discountPerWhole * wholePigCount, {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
    setFreebiesConfig((current) =>
      applyPromoToFreebiesConfig(current, promo, wholePigCount, bellyItems),
    );
  }, [bellyItems, form, legacyUiPromoCode, selectedPromo, wholePigCount]);

  const handlePromoCustomizationChange = useCallback((
    customized: boolean,
    counts: Record<string, number>,
  ) => {
    freebiesEdited.current = true;
    if (legacyUiPromoCode && !form.getValues("promoPackageCode")) {
      const pkg = availablePromos.find((p) => p.code === legacyUiPromoCode);
      form.setValue("promoPackageCode", legacyUiPromoCode, { shouldDirty: true });
      form.setValue("promoPackageLabel", pkg?.name ?? "Standard 7 Freebies", { shouldDirty: true });
      setLegacyUiPromoCode(null);
    }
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
  }, [availablePromos, bellyItems, form, legacyUiPromoCode, selectedPromo, wholePigCount]);

  const handleRawInnardsChange = useCallback((nextRawInnards: boolean) => {
    freebiesEdited.current = true;
    if (legacyUiPromoCode && !form.getValues("promoPackageCode")) {
      const pkg = availablePromos.find((p) => p.code === legacyUiPromoCode);
      form.setValue("promoPackageCode", legacyUiPromoCode, { shouldDirty: true });
      form.setValue("promoPackageLabel", pkg?.name ?? "Standard 7 Freebies", { shouldDirty: true });
      setLegacyUiPromoCode(null);
    }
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
  }, [availablePromos, bellyItems, form, legacyUiPromoCode, selectedPromo, wholePigCount]);

  const handleSplitModeChange = useCallback((nextSplit: boolean, initialRows: PromoSplitRow[]) => {
    freebiesEdited.current = true;
    setLegacyUiPromoCode(null);
    if (nextSplit) {
      setIsSplitMode(true);
      setSplitRows(initialRows);
      setSelectedPromo(null);
      form.setValue("promoPackageCode", "MIXED_SPLIT", { shouldDirty: true });
      form.setValue("promoPackageLabel", buildCombinedSplitLabel(initialRows), { shouldDirty: true });
      setFreebiesConfig((current) =>
        applySplitRowsToFreebiesConfig(current, initialRows, wholePigCount, availablePromos, bellyItems),
      );
      const splitDiscount = initialRows.reduce(
        (sum, row) => sum + Math.max(0, row.pigCount) * Math.max(0, Number(row.discountAmount) || 0),
        0,
      );
      form.setValue("discount", splitDiscount, { shouldDirty: true, shouldValidate: true });
      return;
    }
    const primaryPromo =
      availablePromos.find((p) => p.code === splitRows[0]?.promoPackageCode) ??
      availablePromos[0] ??
      null;
    setIsSplitMode(false);
    setSplitRows([]);
    if (primaryPromo) {
      setSelectedPromo(primaryPromo);
      form.setValue("promoPackageCode", primaryPromo.code, { shouldDirty: true });
      form.setValue("promoPackageLabel", primaryPromo.name, { shouldDirty: true });
      form.setValue("discount", (primaryPromo.discountAmount || 0) * wholePigCount, {
        shouldDirty: true,
        shouldValidate: true,
      });
      setFreebiesConfig((current) =>
        applyPromoToFreebiesConfig(current, primaryPromo, wholePigCount, bellyItems),
      );
    } else {
      form.setValue("promoPackageCode", null, { shouldDirty: true });
      form.setValue("promoPackageLabel", null, { shouldDirty: true });
    }
  }, [availablePromos, bellyItems, form, splitRows, wholePigCount]);

  const handleSplitRowsChange = useCallback((nextRows: PromoSplitRow[]) => {
    freebiesEdited.current = true;
    setLegacyUiPromoCode(null);
    setSplitRows(nextRows);
    form.setValue("promoPackageCode", "MIXED_SPLIT", { shouldDirty: true });
    form.setValue("promoPackageLabel", buildCombinedSplitLabel(nextRows), { shouldDirty: true });
    setFreebiesConfig((current) =>
      applySplitRowsToFreebiesConfig(current, nextRows, wholePigCount, availablePromos, bellyItems),
    );
    const splitDiscount = nextRows.reduce(
      (sum, row) => sum + Math.max(0, row.pigCount) * Math.max(0, Number(row.discountAmount) || 0),
      0,
    );
    form.setValue("discount", splitDiscount, { shouldDirty: true, shouldValidate: true });
  }, [availablePromos, bellyItems, form, wholePigCount]);

  const activeDeliveryFee = Number(deliveryFee) || 0;
  const activeDiscount = Number(discount) || 0;
  const downpaymentReceived = Number(downpayment) || 0;

  const needsRoastSelection = Boolean(order?.requiresRoastItemReview && !isNonLechonMode && capacityItems.length === 0);
  const dynamicGrandTotal = needsRoastSelection ? order.grandTotal : Math.max(
    0,
    lechonSubtotal + addOnsTotal + activeDeliveryFee - activeDiscount,
  );

  const remainingBalance = dynamicGrandTotal - downpaymentReceived;

  function onSubmit(data: any) {
    if (capacity.blocked) return;
    const promoEdited = form.getFieldState("promoPackageCode").isDirty ||
      form.getFieldState("promoPackageLabel").isDirty;
    const targetEdited = form.getFieldState("targetDeliveryTime").isDirty;
    const departureEdited = isNonLechonMode || order.requiresRoastItemReview || targetEdited || form.getFieldState("riderDepartureTime").isDirty ||
      form.getFieldState("fulfillment").isDirty || form.getFieldState("isTimeTbd").isDirty;
    const normalizedTargetDeliveryTime = data.targetDeliveryTime
      ? normalizeLocalDateTimeInput(data.targetDeliveryTime)
      : "";
    const normalizedRiderDepartureTime = data.riderDepartureTime
      ? normalizeLocalDateTimeInput(data.riderDepartureTime)
      : "";
    const fulfillmentNum = Number(data.fulfillment);

    data.targetDeliveryTime = normalizedTargetDeliveryTime;
    data.riderDepartureTime = normalizedRiderDepartureTime;
    const isDraft = Boolean(form.watch("isDraft") || form.watch("isTimeTbd"));
    const validLechonItems = (data.items || []).flatMap((item: any) => {
      const itemCategoryId = Number(item.itemCategoryId);
      const quantity = Number(item.quantity);
      const isKnownLechon = lechonOptions.some(
        (category: any) => Number(category.id) === itemCategoryId,
      );

      if (
        !Number.isInteger(itemCategoryId) ||
        itemCategoryId <= 0 ||
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        !isKnownLechon
      ) {
        return [];
      }

      return [
        {
          id: Number(item.id) || 0,
          itemCategoryId,
          fulfilledItemCategoryId: item.fulfilledItemCategoryId
            ? Number(item.fulfilledItemCategoryId)
            : null,
          quantity,
        },
      ];
    });
    const validAddOnItems = (data.dynamicAddOns || []).flatMap(
      (addOn: AddOnItem) => {
        const category = liveAddOns.find(
          (candidate: any) =>
            candidate.name.trim().toLowerCase() ===
            addOn.name?.trim().toLowerCase(),
        );
        const quantity = Number(addOn.quantity);
        if (!category || !Number.isFinite(quantity) || quantity <= 0) {
          return [];
        }

        const itemCategoryId = Number(category.id);
        const originalCategoryId = Number(addOn.itemCategoryId);
        return [
          {
            id:
              originalCategoryId === itemCategoryId
                ? Number(addOn.id) || 0
                : 0,
            itemCategoryId,
            quantity,
          },
        ];
      },
    );
    const validOrderItems = [...(isNonLechonMode ? [] : validLechonItems), ...validAddOnItems];
    if (!isNonLechonMode && validLechonItems.length === 0 && (!isDraft || order.requiresRoastItemReview)) {
      toast.error("Select a Whole / Belly Lechon item before saving.");
      return;
    }

    if (!isNonLechonMode && wholePigCount > 0 && freebiesEdited.current) {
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

    if (data.isTimeTbd && !data.targetDeliveryTime?.trim()) {
      toast.error("Event date required", {
        description: "Select the event date before saving a Time TBD order.",
      });
      return;
    }

    if (!isDraft) {
      if (!data.customerName || data.customerName.trim().length < 2) {
        toast.error("Customer Name required", {
          description: "Please enter a valid customer name (at least 2 characters).",
        });
        return;
      }
      if (!data.contactNumber || data.contactNumber.trim().length < 10) {
        toast.error("Contact Number required", {
          description: "Please enter a valid phone number (at least 10 digits).",
        });
        return;
      }
      if (
        data.contactNumber2?.trim() &&
        data.contactNumber2.replace(/\D/g, "").length < 10
      ) {
        toast.error("Secondary Contact Number invalid", {
          description: "Please enter a valid CP #2 (at least 10 digits).",
        });
        return;
      }
      if (!data.targetDeliveryTime || data.targetDeliveryTime.trim() === "") {
        toast.error("Delivery Date/Time required", {
          description: "Target delivery/pickup time is required to finalize order.",
        });
        return;
      }
      if (
        (fulfillmentNum === 1 || fulfillmentNum === 2) &&
        (!data.deliveryAddress ||
          data.deliveryAddress.trim() === "" ||
          isStorePickupAddressPlaceholder(data.deliveryAddress))
      ) {
        toast.error("Delivery Address required", {
          description: "Delivery address is required for delivery/courier orders.",
        });
        return;
      }
      if (validOrderItems.length === 0) {
        toast.error("Cart is empty", {
          description:
            "At least one item is required in the cart to lock into production.",
        });
        return;
      }
    } else {
      const hasName = data.customerName && data.customerName.trim().length > 0;
      const hasFb = data.facebookName && data.facebookName.trim().length > 0;
      if (!hasName && !hasFb) {
        toast.error("Customer Identifier required", {
          description:
            "Customer Name or Facebook Name is required for a draft inquiry.",
        });
        return;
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
        `Possible duplicate: Order #${sameDayDuplicate.order.orderReference} is already booked for this customer on the same date (${sameDayDuplicate.matchingFactors.join(", ")}). Save another order anyway?`,
      )
    ) {
      return;
    }

    const combinedAddOns = (data.dynamicAddOns || [])
      .filter((a: any) => a.name && a.name.trim() !== "")
      .map((a: any) => `${a.quantity || 1}x ${a.name}`)
      .join(", ");

    const effectiveRiderDeparture = !departureEdited
      ? order.riderDepartureTime ?? null
      : data.isTimeTbd || isNonLechonMode
        ? null
        : getCapacityDepartureTime(data.targetDeliveryTime ?? "", data.riderDepartureTime, fulfillmentNum) || null;
    const scheduleCheck = getScheduleWarning({
      ...data,
      riderDepartureTime: formatLocalDateTimeInput(effectiveRiderDeparture),
    });
    if (scheduleCheck.hasWarning && !window.confirm(scheduleCheck.confirmation)) return;

    const primaryPhone = (data.contactNumber || "").split(",")[0].trim();
    const secondaryPhone =
      (data.contactNumber2 || "").trim() ||
      (data.contactNumber || "").split(",").slice(1).join(",").trim();

    const payload = {
      ...data,
      ...capacity.orderFields,
      contactNumber: secondaryPhone
        ? `${primaryPhone},${secondaryPhone}`
        : primaryPhone,
      isDraft: Boolean(data.isDraft),
      isTimeTbd: Boolean(data.isTimeTbd),
      facebookName: data.facebookName?.trim() || null,
      source: data.source?.trim() || "POS Terminal",
      eventType: isNonLechonMode ? null : data.eventType?.trim() || null,
      assistedByAdmin: form.getFieldState("assistedByAdmin").isDirty ? data.assistedByAdmin.trim() || null : undefined,
      landmark: data.landmark?.trim() || null,
      targetDeliveryTime: targetEdited ? data.targetDeliveryTime || null : order.targetDeliveryTime ?? null,
      riderDepartureTime: effectiveRiderDeparture,
      isNonLechonOnly: isNonLechonMode,
      price: isNonLechonMode ? addOnsTotal : lechonSubtotal,
      fulfillment: fulfillmentNum,
      deliveryAddress:
        sanitizeAddressForFulfillment(data.deliveryAddress, fulfillmentNum) ||
        (fulfillmentNum === 0 ? "Store Pickup" : null),
      deliveryFee: Number(data.deliveryFee) || 0,
      addOns: combinedAddOns,
      downpaymentMethod:
        Number(data.downpayment) > 0 ? data.downpaymentMethod : "None",
      freebiesSummary: !freebiesEdited.current
        ? data.freebiesSummary
        : isNonLechonMode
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
      freebiesConfigJson: !freebiesEdited.current
        ? data.freebiesConfigJson
        : !isNonLechonMode && (wholePigCount > 0 || bellyItems.length > 0)
          ? JSON.stringify(normalizeFreebiesConfig(freebiesConfig, wholePigCount, bellyItems))
          : null,
      promoPackageCode: promoEdited ? data.promoPackageCode ?? "" : undefined,
      promoPackageLabel: promoEdited ? data.promoPackageLabel || null : undefined,
      grandTotal: dynamicGrandTotal,
      assignedRiderName: canAssignRiders ? assignedRiderName.trim() : undefined,
      updatedBy: user ? (user.fullName ? `${user.fullName} (@${user.username})` : user.username) : undefined,
      items: validOrderItems,
    };

    // Strip out the temporary React array so C# doesn't choke on it!
    delete payload.dynamicAddOns;
    delete payload.distanceKm;
    delete payload.contactNumber2;

    editMutation.mutate(payload, {
      onError: capacity.reportConflict,
      onSuccess: onClose,
    });
  }

  if (isCategoriesLoading || categories.length === 0) {
    return (
      <div className="py-8 text-center text-slate-500 animate-pulse">
        Loading menu configurations...
      </div>
    );
  }

  return (
    <Form {...form}>
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-stone-200/90 shadow-sm mt-2">
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
          {redDuplicateOrders.length > 0 && (
            <div className="rounded-xl border-2 border-rose-500 bg-rose-50 p-3 text-xs text-rose-950 shadow-sm">
              <div className="font-black tracking-wide">
                🚨 POSSIBLE DUPLICATE ORDER DETECTED!
              </div>
              {redDuplicateOrders.slice(0, 3).map((duplicate) => (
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

          {sharedPhoneMatches.length > 0 && (
            <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-xs text-amber-950 shadow-sm">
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

          {/* Draft Inquiry Toggle Banner */}
          <div className="bg-purple-50/80 border border-purple-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base">📝</span>
                <div>
                  <div className="text-xs font-bold text-purple-950">
                    Tentative Draft Inquiry
                  </div>
                  <div className="text-[11px] text-purple-700">
                    {order?.isDraft
                      ? "Flip toggle to OFF to finalize and lock this draft inquiry into production."
                      : "Unconfirmed inquiry without physical inventory reservation or kitchen timers."}
                  </div>
                </div>
              </div>
              <Switch
                checked={form.watch("isDraft")}
                disabled={watchedIsTimeTbd}
                onCheckedChange={(checked) => form.setValue("isDraft", checked)}
                className="data-[state=checked]:bg-purple-600 cursor-pointer"
              />
            </div>
            {order?.isDraft && !form.watch("isDraft") ? (
              <div className="mt-2 text-[11px] bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-md p-2.5 font-medium leading-relaxed flex items-center gap-2">
                <span>🔒</span>
                <span>Ready to Finalize: Saving will lock freezer inventory, calculate kitchen roasting clocks, and move this inquiry to active production.</span>
              </div>
            ) : form.watch("isDraft") ? (
              <div className="mt-2 text-[11px] bg-purple-100/90 border border-purple-300 text-purple-900 rounded-md p-2.5 font-medium leading-relaxed">
                Draft Mode Active: Kitchen schedules and freezer stock locks are paused. Date, venue, and pig size can be left blank until confirmed.
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-2 rounded-lg border border-stone-200 bg-stone-100 p-1" role="group" aria-label="Order item mode">
            <button type="button" aria-pressed={!isNonLechonMode} onClick={() => handleOrderTypeChange(false)} className={cn("rounded-md px-2 py-2 text-xs font-semibold transition-colors", !isNonLechonMode ? "bg-white text-[#C81E1E] shadow-xs" : "text-stone-600")}>
              🐷 Whole / Belly Lechon
            </button>
            <button type="button" aria-pressed={isNonLechonMode} onClick={() => handleOrderTypeChange(true)} className={cn("rounded-md px-2 py-2 text-xs font-semibold transition-colors", isNonLechonMode ? "bg-white text-amber-800 shadow-xs" : "text-stone-600")}>
              🍲 Non-Lechon / Extras Only
            </button>
          </div>

          {needsRoastSelection && <p role="alert" className="rounded-md bg-amber-50 p-2 text-xs text-amber-950">
            The saved lechon subtotal is ₱{Number(order.price).toLocaleString()}. Select the booked size to restore the roast line.
          </p>}

          {/* Customer & Delivery Section */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                      {...field}
                      className="h-10 bg-stone-50 border-stone-300"
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            {Number(fulfillment) === 1 && canAssignRiders && (
              <div className="col-span-1 sm:col-span-2 space-y-1.5 rounded-lg border border-blue-200 bg-blue-50/50 p-3">
                <label htmlFor="assigned-rider-edit" className="text-xs font-semibold text-blue-950">
                  Assigned Rider
                </label>
                <Input
                  id="assigned-rider-edit"
                  list="registered-riders-edit"
                  value={assignedRiderName}
                  onChange={(event) => setAssignedRiderName(event.target.value)}
                  placeholder="Select or type a custom rider name"
                  className="h-10 border-blue-300 bg-white"
                />
                <datalist id="registered-riders-edit">
                  {registeredRiders.filter((rider) => rider.isActive).map((rider) => (
                    <option key={rider.id} value={rider.fullName}>
                      {rider.phoneNumber}
                    </option>
                  ))}
                </datalist>
              </div>
            )}

            <FormField
              control={form.control}
              name="contactNumber"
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
                      {...field}
                      placeholder="09XX..."
                      className="h-10 bg-stone-50 border-stone-300"
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            {showSecondaryPhone && (
              <FormField
                control={form.control}
                name="contactNumber2"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-xs font-semibold text-stone-700 flex items-center justify-between gap-2">
                      <span>Secondary Mobile Number (CP #2)</span>
                      <button
                        type="button"
                        onClick={() => {
                          form.setValue("contactNumber2", "", {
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
                        {...field}
                        placeholder="09XX..."
                        className="h-10 bg-stone-50 border-stone-300"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            )}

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
                      {...field}
                      placeholder="FB / Messenger Name (for chat lookup)"
                      className="h-10 bg-stone-50 border-stone-300"
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="source"
              render={({ field }) => (
                <FormItem className="col-span-1 sm:col-span-2">
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Booking Source
                  </FormLabel>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {SOURCE_PILLS.map((pill) => {
                      const isSelected = watchedSource === pill;
                      return (
                        <button
                          key={pill}
                          type="button"
                          onClick={() => {
                            field.onChange(isSelected ? "" : pill);
                          }}
                          className={cn(
                            "px-2.5 py-1.5 rounded-md text-xs font-semibold border transition-colors cursor-pointer text-center flex items-center justify-center",
                            isSelected
                              ? "bg-[#C81E1E] text-white border-[#C81E1E]"
                              : "bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100"
                          )}
                        >
                          {pill}
                        </button>
                      );
                    })}
                  </div>
                </FormItem>
              )}
            />

            {!isNonLechonMode && <FormField
              control={form.control}
              name="eventType"
              render={({ field }) => (
                <FormItem className="col-span-1 sm:col-span-2">
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Event Type (Optional)
                  </FormLabel>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {EVENT_TYPE_PILLS.map((pill) => {
                      const isSelected = watchedEventType === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => {
                            field.onChange(isSelected ? "" : pill.id);
                          }}
                          className={cn(
                            "px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors cursor-pointer",
                            isSelected
                              ? "bg-amber-600 text-white border-amber-600"
                              : "bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100"
                          )}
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
                <FormItem className="col-span-1 sm:col-span-2">
                  <AssistedByAdminField value={field.value} onChange={field.onChange} />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="fulfillment"
              render={({ field }) => (
                <FormItem className="col-span-1 sm:col-span-2">
                  <FormLabel className="text-stone-700 font-semibold text-xs">
                    Delivery Method
                  </FormLabel>
                  <FormControl>
                    <div className="grid grid-cols-3 w-full p-1 bg-stone-100 rounded-lg border border-stone-200 gap-1 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => handleFulfillmentChange(1)}
                        className={cn(
                          "min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 h-10 px-1 sm:px-2 text-xs font-semibold rounded-md transition-all cursor-pointer overflow-hidden",
                          Number(field.value) === 1
                            ? "bg-white text-[#C81E1E] shadow-xs border border-stone-200"
                            : "text-stone-600 hover:text-stone-900 hover:bg-stone-200/60",
                        )}
                      >
                        <span className="text-sm shrink-0">🚗</span>
                        <span className="truncate">Freelance Delivery</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleFulfillmentChange(0)}
                        className={cn(
                          "min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 h-10 px-1 sm:px-2 text-xs font-semibold rounded-md transition-all cursor-pointer overflow-hidden",
                          Number(field.value) === 0
                            ? "bg-white text-[#C81E1E] shadow-xs border border-stone-200"
                            : "text-stone-600 hover:text-stone-900 hover:bg-stone-200/60",
                        )}
                      >
                        <span className="text-sm shrink-0">🏪</span>
                        <span className="truncate">Store Pickup</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleFulfillmentChange(2)}
                        className={cn(
                          "min-w-0 flex items-center justify-center gap-1 sm:gap-1.5 h-10 px-1 sm:px-2 text-xs font-semibold rounded-md transition-all cursor-pointer overflow-hidden",
                          Number(field.value) === 2
                            ? "bg-white text-[#C81E1E] shadow-xs border border-stone-200"
                            : "text-stone-600 hover:text-stone-900 hover:bg-stone-200/60",
                        )}
                      >
                        <span className="text-sm shrink-0">📦</span>
                        <span className="truncate">Lalamove</span>
                      </button>
                    </div>
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="targetDeliveryTime"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel className="text-xs font-semibold text-stone-700">
                      {Number(fulfillment) === 2
                        ? "Expected Customer / Serving Time"
                        : "Target Delivery / Pickup Time"}
                    </FormLabel>
                    <label className={cn("inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold", watchedIsTimeTbd ? "border-amber-400 bg-amber-100 text-amber-900" : "border-stone-300 bg-white text-stone-600")}>
                      <input type="checkbox" className="sr-only" checked={watchedIsTimeTbd} onChange={(event) => handleTimeTbdChange(event.target.checked)} />
                      🕒 Time TBD
                    </label>
                  </div>
                  <FormControl>
                    <Input
                      type={watchedIsTimeTbd ? "date" : "datetime-local"}
                      value={watchedIsTimeTbd ? field.value?.slice(0, 10) : field.value}
                      onChange={(e) => {
                        const val = normalizeLocalDateTimeInput(e.target.value);
                        field.onChange(watchedIsTimeTbd && val ? `${val}T12:00` : val);
                        if (watchedIsTimeTbd) return;
                        // Lalamove's courier pickup is an independent kitchen
                        // anchor; editing the customer time must not overwrite it.
                        if (val && Number(fulfillment) !== 2) {
                          const dt = new Date(val);
                          if (!isNaN(dt.getTime())) {
                            const dep = calculateRiderDepartureTime(
                              dt,
                              Number(form.getValues("distanceKm")) || 0,
                              Number(fulfillment),
                            );
                            form.setValue(
                              "riderDepartureTime",
                              formatLocalDateTimeInput(dep),
                              { shouldValidate: true, shouldDirty: true },
                            );
                          }
                        }
                      }}
                      className="h-10 bg-stone-50 border-stone-300"
                    />
                  </FormControl>
                  {hasPastTargetDate && (
                    <div
                      role="alert"
                      className="mt-2 rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-xs text-amber-950 shadow-sm"
                    >
                      <p className="font-black leading-relaxed">
                        ⚠️ PAST DATE DETECTED: The selected date ({formatCalendarDateLabel(targetDeliveryTime)}) is in the past! It will not appear in Upcoming or Tomorrow tabs.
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
                                  targetDeliveryTime,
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
                              setDeliveryDateToPhilippineToday(targetDeliveryTime),
                            )
                          }
                        >
                          📅 Set to Today
                        </Button>
                      </div>
                    </div>
                  )}
                </FormItem>
              )}
            />

            {!isNonLechonMode && <FormField
              control={form.control}
              name="riderDepartureTime"
              render={({ field }) => (
                <FormItem className="col-span-1 sm:col-span-2 bg-amber-50/50 border border-amber-200/80 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <FormLabel className="text-xs font-bold text-amber-950">
                      {Number(fulfillment) === 2
                        ? "📦 Lalamove Pickup Time (Kitchen Zero-Hour Anchor)"
                        : "🛵 Rider Departure Time (Kitchen Zero-Hour Anchor)"}
                    </FormLabel>
                    {(Number(fulfillment) === 0 || watchedIsTimeTbd) && (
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
                      disabled={Number(fulfillment) === 0 || watchedIsTimeTbd}
                      {...field}
                      className="h-9 text-xs bg-white border-amber-300 font-mono disabled:bg-stone-100"
                    />
                  </FormControl>
                  {Number(fulfillment) !== 0 && !watchedIsTimeTbd && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-amber-800 font-semibold mr-1">
                        Quick Nudge from Customer Time:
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

            {scheduleWarning.hasWarning && <div className="sm:col-span-2">
              <ScheduleGuardWarning warning={scheduleWarning} onSwitch={(fix) =>
                applyCapacitySlot(fix.targetDeliveryTime, isNonLechonMode ? "" : fix.riderDepartureTime)} />
            </div>}
            {capacity.enabled && <div className="sm:col-span-2">
              <KitchenCapacityGuard capacity={capacity} onScheduleChange={applyCapacitySlot} />
            </div>}

            <FormField
              control={form.control}
              name="deliveryAddress"
              render={({ field }) => (
                <FormItem className="col-span-1 sm:col-span-2">
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Delivery Address
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder={
                        Number(fulfillment) === 0
                          ? "Customer Address (For records)"
                          : Number(fulfillment) === 2
                            ? "Drop-off Address for Lalamove Courier"
                            : "Full Delivery Address"
                      }
                      className="h-10 bg-stone-50 border-stone-300"
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="landmark"
              render={({ field }) => (
                <FormItem className="col-span-1 sm:col-span-2">
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Landmark / Drop-off Guide (Optional)
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder="e.g., Tapat ng Shell, Dilaw na gate"
                      className="h-10 bg-stone-50 border-stone-300"
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="remarks"
              render={({ field }) => (
                <FormItem className="col-span-1 sm:col-span-2">
                  <FormLabel className="text-xs font-semibold text-stone-700">
                    Kitchen & Prep Instructions (e.g., Walang dinuguan, Print shoutout)
                  </FormLabel>
                  <FormControl>
                    <Input
                      placeholder="Kitchen & Prep Instructions (e.g., Walang dinuguan, Print shoutout)"
                      {...field}
                      className="h-10 bg-stone-50 border-stone-300"
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          </div>

          {/* --- LECHON CART BLOCK --- */}
          {!isNonLechonMode && <div className="pt-5 border-t border-stone-200">
            <div className="flex justify-between items-center mb-3">
              <FormLabel className="text-base font-semibold text-stone-900">
                Lechon Cart
              </FormLabel>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs border-dashed border-stone-300 text-stone-700 hover:text-[#C81E1E] hover:border-[#C81E1E]/40 hover:bg-amber-50/50 cursor-pointer"
                onClick={() => {
                  markCartEdited();
                  appendItem({
                    id: 0,
                    itemCategoryId: categories.find(category => category.minimumWeightKg > 0 && category.isActive !== false)?.id || 0,
                    fulfilledItemCategoryId: null,
                    quantity: 1,
                  });
                }}
              >
                + Add Lechon
              </Button>
            </div>

            <div className="space-y-3">
              {fields.map((field, index) => {
                const currentCatId = Number(form.watch(`items.${index}.itemCategoryId`));
                const fulfilledCatId = form.watch(`items.${index}.fulfilledItemCategoryId`);
                const qty = form.watch(`items.${index}.quantity`) || 1;
                const bookedCat = lechonOptions.find((c: any) => Number(c.id) === currentCatId);
                const subCat = fulfilledCatId
                  ? lechonOptions.find((c: any) => Number(c.id) === Number(fulfilledCatId))
                  : null;
                const bookedPrice = bookedCat?.basePrice || bookedCat?.price || 0;
                const isRoast = bookedCat && (Number(bookedCat.minimumWeightKg) > 0 || Number(bookedCat.maximumWeightKg) > 0);
                const isUpgradeActive = Boolean(fulfilledCatId && Number(fulfilledCatId) !== currentCatId);
                const isExpanded = expandedUpgradeRows[index] ?? isUpgradeActive;
                const currentUpgradeMode = upgradeMode[index] ?? "single";

                return (
                  <div
                    key={field.id}
                    className="bg-stone-50/70 p-3 rounded-lg border border-stone-200 space-y-2.5"
                  >
                    <div className="flex gap-3 items-end">
                      {/* Column 1: QTY */}
                      <div className="w-16 space-y-1 shrink-0">
                        <label className="text-[10px] font-bold uppercase text-stone-500 block">
                          QTY
                        </label>
                        <Input
                          type="number"
                          min="1"
                          className="w-full bg-white h-10 text-sm text-center font-medium border-stone-300"
                          {...form.register(`items.${index}.quantity` as const, {
                            valueAsNumber: true,
                            onChange: (e) => {
                              markCartEdited();
                              const val = parseInt(e.target.value, 10);
                              form.setValue(
                                `items.${index}.quantity`,
                                isNaN(val) || val < 1 ? 1 : val,
                                { shouldValidate: true, shouldDirty: true },
                              );
                            },
                          })}
                        />
                      </div>

                      {/* Column 2: BOOKED SIZE & PRICE */}
                      <div className="flex-1 space-y-1 min-w-0">
                        <label className="text-[10px] font-bold uppercase text-stone-500 block">
                          BOOKED SIZE & PRICE
                        </label>
                        <select
                          {...form.register(
                            `items.${index}.itemCategoryId` as const,
                            {
                              valueAsNumber: true,
                              onChange: (e) => {
                                markCartEdited();
                                const val = parseInt(e.target.value, 10);
                                form.setValue(`items.${index}.itemCategoryId`, val, {
                                  shouldValidate: true,
                                  shouldDirty: true,
                                });
                              },
                            },
                          )}
                          className="w-full h-10 rounded-md border border-stone-300 bg-white px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                        >
                          {lechonOptions.filter(cat => cat.id === currentCatId || categories.some(c => c.id === cat.id && c.isActive !== false)).map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name} (₱{(cat.basePrice || cat.price || 0).toLocaleString()})
                            </option>
                          ))}
                        </select>
                      </div>

                      {fields.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-10 w-10 text-rose-500 hover:text-rose-700 hover:bg-rose-50 shrink-0 cursor-pointer"
                          onClick={() => {
                            markCartEdited();
                            removeItem(index);
                          }}
                        >
                          ✕
                        </Button>
                      )}
                    </div>

                    {/* Stock Upgrade Trigger Button when Collapsed */}
                    {isOwner && isRoast && !isExpanded && (
                      <div className="flex items-center justify-between pt-0.5">
                        <button
                          type="button"
                          onClick={() => setExpandedUpgradeRows((prev) => ({ ...prev, [index]: true }))}
                          className="text-xs text-indigo-600 hover:text-indigo-800 font-medium inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <span>🔄</span> Free Stock Upgrade
                        </button>
                      </div>
                    )}

                    {/* Expanded Stock Upgrade Section */}
                    {isOwner && isRoast && isExpanded && (
                      <div className="pt-2 border-t border-indigo-100 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-bold uppercase text-indigo-700 flex items-center gap-1">
                            <span>🔄</span> FULFILL FROM FREEZER STOCK
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              form.setValue(`items.${index}.fulfilledItemCategoryId`, null, {
                                shouldDirty: true,
                                shouldValidate: true,
                              });
                              setExpandedUpgradeRows((prev) => ({ ...prev, [index]: false }));
                            }}
                            className="text-[11px] text-stone-500 hover:text-stone-700 underline cursor-pointer"
                          >
                            ✕ Cancel / Same as Booked
                          </button>
                        </div>

                        {/* Multi-pig prompt when quantity > 1 */}
                        {qty > 1 && (
                          <div className="bg-indigo-50/70 p-2.5 rounded-md border border-indigo-200/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-indigo-950">
                              Order has <strong>{qty}x {bookedCat?.name || "Booked"}</strong>. How many to upgrade?
                            </span>
                            <div className="inline-flex rounded-md shadow-xs bg-white p-0.5 border border-indigo-200" role="group">
                              <button
                                type="button"
                                onClick={() => setUpgradeMode((prev) => ({ ...prev, [index]: "single" }))}
                                className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors ${
                                  currentUpgradeMode === "single"
                                    ? "bg-indigo-600 text-white shadow-xs"
                                    : "text-stone-600 hover:text-stone-900"
                                }`}
                              >
                                Upgrade 1 Pig
                              </button>
                              <button
                                type="button"
                                onClick={() => setUpgradeMode((prev) => ({ ...prev, [index]: "all" }))}
                                className={`px-2.5 py-1 text-xs font-semibold rounded transition-colors ${
                                  currentUpgradeMode === "all"
                                    ? "bg-indigo-600 text-white shadow-xs"
                                    : "text-stone-600 hover:text-stone-900"
                                }`}
                              >
                                Upgrade All {qty}
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Upgrade Category Dropdown */}
                        <select
                          value={fulfilledCatId || ""}
                          onChange={(event) => {
                            const val = event.target.value ? Number(event.target.value) : null;
                            if (val) {
                              if (qty > 1 && currentUpgradeMode === "single") {
                                // Split 1 unit into a new sibling cart item!
                                form.setValue(`items.${index}.quantity`, qty - 1, { shouldDirty: true, shouldValidate: true });
                                form.setValue(`items.${index}.fulfilledItemCategoryId`, null, { shouldDirty: true, shouldValidate: true });
                                insertItem(index + 1, {
                                  id: 0,
                                  itemCategoryId: currentCatId,
                                  fulfilledItemCategoryId: val,
                                  quantity: 1,
                                });
                                setExpandedUpgradeRows((prev) => ({
                                  ...prev,
                                  [index]: false,
                                  [index + 1]: true,
                                }));
                              } else {
                                form.setValue(`items.${index}.fulfilledItemCategoryId`, val, {
                                  shouldDirty: true,
                                  shouldValidate: true,
                                });
                              }
                            } else {
                              form.setValue(`items.${index}.fulfilledItemCategoryId`, null, {
                                shouldDirty: true,
                                shouldValidate: true,
                              });
                              setExpandedUpgradeRows((prev) => ({ ...prev, [index]: false }));
                            }
                          }}
                          className={`h-10 w-full rounded-md bg-white px-2.5 text-xs focus:outline-none transition-colors ${
                            fulfilledCatId
                              ? "border-2 border-indigo-600 font-semibold text-indigo-950 bg-indigo-50/30"
                              : "border border-stone-300 text-stone-700"
                          }`}
                        >
                          <option value="">Same as Booked ({bookedCat?.name || "Booked"})</option>
                          {lechonOptions
                            .filter((category: any) => Number(category.id) !== currentCatId)
                            .map((category: any) => (
                              <option key={category.id} value={category.id}>
                                {category.name} ({category.minimumWeightKg}-{category.maximumWeightKg}kg) — Free Stock Upgrade
                              </option>
                            ))}
                        </select>

                        {/* Feedback pill when substitute stock is active */}
                        {fulfilledCatId && subCat && (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-semibold">
                            <span>🔄 Deducting {qty}x {subCat.name} from Freezer & Kitchen (Price locked at ₱{bookedPrice.toLocaleString()})</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-amber-800 mt-2 font-medium flex items-center gap-1">
              <span className="text-amber-600">ℹ</span> Changing the Departure
              / Delivery Time or Size will recalculate the Kitchen timeline.
            </p>
            <div className="mt-3">
              <div className="space-y-3">
                <PromoPackageSelector
                  targetDeliveryTime={targetDeliveryTime}
                  wholePigCount={wholePigCount}
                  value={watchedPromoPackageCode || legacyUiPromoCode}
                  savedLabel={form.watch("promoPackageLabel")}
                  autoSelectDefault={false}
                  scaleCustomizationOnQuantityChange={false}
                  onChange={handlePromoChange}
                  onResolved={setSelectedPromo}
                  onPromosLoaded={setAvailablePromos}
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
                  onChange={handleFreebiesChange}
                  hideWholeLechon={wholePigCount > 0}
                  preserveBellyHydration
                />
                {getPromoDateKind(targetDeliveryTime) !== "regular" && !watchedPromoPackageCode && !isSplitMode && (
                  <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
                    Legacy December order: its existing freebies remain unchanged until you explicitly select a promo package.
                  </p>
                )}
              </div>
            </div>
          </div>}

          {/* --- DYNAMIC ADD-ONS BLOCK --- */}
          <div className="pt-5 border-t border-stone-200">
            <div className="flex justify-between items-center mb-3">
              <FormLabel className="text-base font-semibold text-stone-900">
                Extra Add-Ons
              </FormLabel>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs border-dashed border-stone-300 text-stone-700 hover:text-[#C81E1E] hover:bg-amber-50/50 cursor-pointer"
                onClick={() => appendAddOn({ quantity: 1, name: "" })}
              >
                + Add Item
              </Button>
            </div>

            <div className="space-y-3">
              {addOnFields.map((field, index) => (
                <div
                  key={field.id}
                  className="flex gap-3 items-center bg-stone-50/70 p-3 rounded-lg border border-stone-200"
                >
                  <Input
                    type="number"
                    min="1"
                    className="w-16 bg-white h-10 text-sm text-center font-medium border-stone-300"
                    {...form.register(
                      `dynamicAddOns.${index}.quantity` as const,
                      {
                        valueAsNumber: true,
                        onChange: (e) => {
                          const val = parseInt(e.target.value, 10);
                          form.setValue(
                            `dynamicAddOns.${index}.quantity`,
                            isNaN(val) || val < 1 ? 1 : val,
                            { shouldValidate: true, shouldDirty: true },
                          );
                        },
                      },
                    )}
                  />
                  <select
                    {...form.register(`dynamicAddOns.${index}.name` as const, {
                      onChange: (e) => {
                        form.setValue(
                          `dynamicAddOns.${index}.name`,
                          e.target.value,
                          {
                            shouldValidate: true,
                            shouldDirty: true,
                          },
                        );
                      },
                    })}
                    className="flex-1 h-10 rounded-md border border-stone-300 bg-white px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring"
                  >
                    <option value="" className="text-stone-400">
                      -- Select Add-On --
                    </option>
                    {/* ONLY SHOW ADD ONS HERE FROM CMS! */}
                    {liveAddOns.map((a: any) => (
                      <option key={a.id} value={a.name}>
                        {a.name} (+₱{a.basePrice || a.price || 0})
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 text-rose-500 hover:bg-rose-50 shrink-0 cursor-pointer"
                    onClick={() => removeAddOn(index)}
                  >
                    ✕
                  </Button>
                </div>
              ))}
              {addOnFields.length === 0 && (
                <p className="text-sm text-stone-400 italic py-2">
                  No extra items requested.
                </p>
              )}
            </div>
          </div>

          {/* --- FINANCIAL ADJUSTMENTS BLOCK --- */}
          <div className="pt-6 border-t border-stone-200 space-y-5">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-semibold text-stone-900">
                Financial Adjustments
              </h3>
              <span className="text-xs text-stone-500 font-medium">
                Flexible Cart • Locked Cash
              </span>
            </div>

            {/* Computed Read-Only Summaries */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                Computed Cart Summaries
              </p>
              <div className="grid grid-cols-2 gap-3.5">
                <div className="bg-stone-50 border border-stone-200 p-3 rounded-lg text-sm font-mono text-stone-700 flex flex-col justify-between">
                  <span className="text-xs font-sans text-stone-500 font-medium">
                    Lechon Subtotal
                  </span>
                  <span className="text-base font-bold text-stone-900 mt-1">
                    ₱{Number(needsRoastSelection ? order.price : lechonSubtotal).toLocaleString()}
                  </span>
                </div>
                <div className="bg-stone-50 border border-stone-200 p-3 rounded-lg text-sm font-mono text-stone-700 flex flex-col justify-between">
                  <span className="text-xs font-sans text-stone-500 font-medium">
                    Add-Ons Total
                  </span>
                  <span className="text-base font-bold text-amber-800 mt-1">
                    ₱{addOnsTotal.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>

            {/* Financial Adjustments */}
            <div className="space-y-3.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                Financial Adjustments
              </p>

              {/* Row 1: Transit Pricing (2 columns, shown when Delivery) */}
              {Number(fulfillment) === 1 && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <FormField
                      control={form.control}
                      name="distanceKm"
                      render={({ field }) => (
                        <FormItem className="space-y-1.5">
                          <FormLabel className="text-stone-700 font-semibold text-xs flex items-center justify-between h-5">
                            <span className="truncate">Est. Distance (KM)</span>
                          </FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              step="0.1"
                              placeholder="e.g., 5"
                              value={field.value === 0 ? "" : field.value ?? ""}
                              onChange={(e) => {
                                const km = Math.max(
                                  0,
                                  parseFloat(e.target.value) || 0,
                                );
                                field.onChange(km);
                                if (e.target.value !== "") {
                                  const fee = Math.round(
                                    km > 0 ? km * ratePerKm + baseFare : 0,
                                  );
                                  form.setValue("deliveryFee", fee, {
                                    shouldValidate: true,
                                    shouldDirty: true,
                                  });
                                }
                              }}
                              className="h-10 bg-white border-stone-300 font-mono font-medium"
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="deliveryFee"
                      render={({ field }) => (
                        <FormItem className="space-y-1.5">
                          <FormLabel className="text-stone-700 font-semibold text-xs flex items-center justify-between h-5">
                            <span className="truncate">Delivery Fee (₱)</span>
                          </FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              min="0"
                              {...field}
                              value={field.value ?? 0}
                              onChange={(e) =>
                                field.onChange(
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="h-10 border-stone-300 font-mono font-medium"
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                  </div>
                  <p className="text-[11px] text-stone-500">
                    Rate: ₱{baseFare} base + ₱{ratePerKm}/km
                  </p>
                </div>
              )}

              {/* Row 2: Courtesy Discount (Full width) */}
              <FormField
                control={form.control}
                name="discount"
                render={({ field }) => (
                  <FormItem className="space-y-1.5">
                    <FormLabel className="text-rose-600 font-semibold text-xs flex items-center justify-between h-5">
                      <span className="truncate">Courtesy Discount (₱)</span>
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        min="0"
                        {...field}
                        value={field.value || 0}
                        onChange={(e) =>
                          field.onChange(parseFloat(e.target.value) || 0)
                        }
                        className="border-rose-200 focus-visible:ring-rose-400 text-rose-600 h-10 font-mono font-medium"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              {/* Row 3: Locked Downpayment Banner (Full width read-only) */}
              <div className="bg-stone-100 border border-stone-200 rounded-xl p-3.5 flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
                    🔒 Downpayment / Total Paid (Locked)
                  </div>
                  <div className="text-[11px] text-stone-500 mt-0.5">
                    Log or void payments via Order Dossier
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-stone-900 text-base">
                    ₱{downpaymentReceived.toLocaleString()}
                  </span>
                  <span
                    className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded-full border",
                      downpaymentReceived > 0
                        ? "bg-stone-200 text-stone-800 border-stone-300"
                        : "bg-rose-100 text-rose-800 border-rose-300",
                    )}
                  >
                    {downpaymentReceived > 0
                      ? watchedDownpaymentMethod &&
                        watchedDownpaymentMethod !== "None"
                        ? watchedDownpaymentMethod
                        : "GCash"
                      : "Unpaid"}
                  </span>
                </div>
              </div>
            </div>

            {/* Live Handover Preview */}
            <div className="bg-stone-50 p-4 rounded-xl border border-stone-200 space-y-3 shadow-inner">
              <div className="flex justify-between items-center text-sm border-b border-stone-200 pb-2">
                <span className="text-stone-600 font-medium">Grand Total</span>
                <span className="font-mono font-bold text-stone-900 text-base">
                  ₱{dynamicGrandTotal.toLocaleString()}
                </span>
              </div>

              <div className="flex justify-between items-center text-sm">
                <span className="text-stone-500 font-medium flex items-center gap-1">
                  🔒 Historical Downpayment
                </span>
                <span className="font-mono font-medium text-emerald-700">
                  - ₱{downpaymentReceived.toLocaleString()}
                </span>
              </div>

              <div className="flex justify-between items-end pt-2 border-t border-stone-200">
                <div>
                  <p className="text-xs font-bold text-stone-500 uppercase tracking-widest">
                    Remaining Balance
                  </p>
                  <p className="text-[11px] text-stone-500">
                    {remainingBalance < 0
                      ? "Customer overpaid — send refund"
                      : "Amount to collect on handover"}
                  </p>
                </div>
                <p
                  className={`text-2xl font-black font-mono tracking-tight ${
                    remainingBalance < 0 ? "text-rose-600" : "text-emerald-600"
                  }`}
                >
                  {remainingBalance < 0
                    ? `Refund: ₱${Math.abs(remainingBalance).toLocaleString()}`
                    : `₱${remainingBalance.toLocaleString()}`}
                </p>
              </div>
            </div>
          </div>

          {/* Form Action Footer */}
          <div className="flex items-center gap-3 pt-4 border-t border-stone-200 mt-6">
            <Button
              type="button"
              variant="outline"
              className="w-1/2 h-11 border-stone-300 text-stone-700 hover:bg-stone-100 font-medium"
              onClick={onClose}
              disabled={editMutation.isPending}
            >
              Cancel
            </Button>

            <Button
              type="submit"
              disabled={editMutation.isPending || capacity.blocked}
              className={cn(
                "w-1/2 h-11 text-white font-semibold shadow-sm cursor-pointer",
                order?.isDraft && !form.watch("isDraft")
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : form.watch("isDraft")
                    ? "bg-purple-600 hover:bg-purple-700"
                    : "bg-[#C81E1E] hover:bg-[#A81818]"
              )}
            >
              {editMutation.isPending
                ? "Saving Changes..."
                : order?.isDraft && !form.watch("isDraft")
                  ? "🔒 Finalize & Lock Order"
                  : form.watch("isDraft")
                    ? "💾 Save Draft Inquiry"
                    : "Save Changes"}
            </Button>
          </div>
        </form>
      </div>
    </Form>
  );
}
