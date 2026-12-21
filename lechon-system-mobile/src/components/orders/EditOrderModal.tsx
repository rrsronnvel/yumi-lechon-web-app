import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  StyleSheet,
  Modal,
  View,
  Text,
  TextInput,
  ScrollView,
  Pressable,
  ActivityIndicator,
  Switch,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useCatalogCategories,
  useInventoryBalances,
  useDeliveryPricingQuery,
  useUpdateOrderMutation,
  useCustomerLookupQuery,
  ItemCategory,
} from '../../hooks/usePos';
import { OrderDetailsDto } from '../../hooks/useOrders';
import { useRiders } from '../../hooks/useRiders';
import { useAuth } from '../../context/AuthContext';
import { hasRole, roleAccess } from '../../utils/roles';
import { useKitchenCapacity, type KitchenBatch } from '../../hooks/useKitchenCapacity';
import { getKitchenBatchSlot, getKitchenTiming, type CapacitySlot } from '../../utils/kitchenCapacity';
import {
  calculateRiderDepartureTime,
  SOURCE_PILLS,
  EVENT_TYPE_PILLS,
  RIDER_DEPARTURE_NUDGE_PILLS,
} from '../../utils/messengerTemplates';
import FreebiesSelector from './FreebiesSelector';
import { AssistedByAdminField } from './AssistedByAdminField';
import PromoPackageSelector from './PromoPackageSelector';
import KitchenCapacityField from './KitchenCapacityField';
import { ScheduleGuardWarning, confirmScheduleWarning } from './ScheduleGuardWarning';
import { getScheduleWarning } from '../../utils/scheduleGuardHelper';
import { parsePromoItems, PromoPackageDto, usePromosForDate } from '../../hooks/usePromos';
import {
  isStorePickupAddressPlaceholder,
  sanitizeAddressForFulfillment,
} from '../../utils/fulfillmentAddress';
import { evaluateDuplicateOrders, formatCalendarDateLabel } from '../../utils/similarityHelper';
import { normalizeDateInput } from '../../utils/dateNormalizer';
import { updateEditOrderDiscount } from '../../utils/editOrderDiscount';
import { getEditOrderItems, type EditableCartItem } from '../../utils/editOrderItems';
import {
  fixDeliveryDateYear,
  getCurrentPhilippineYear,
  getDeliveryDateYear,
  getPhilippineTodayDate,
  isPastDeliveryDate,
} from '../../utils/deliveryDateWarnings';
import {
  FreebiesConfig,
  PromoSplitRow,
  applyPromoCustomCounts,
  applyPromoToFreebiesConfig,
  arePromoCountsEqual,
  buildSplitFreebiesConfig,
  buildSplitPromoLabel,
  createPromoPackageCounts,
  createDefaultFreebiesConfig,
  formatPromoOrderFreebiesSummary,
  getEffectiveCookedQuota,
  getPackageDinuguanPerPig,
  getPackageSlotCount,
  getPromoSlotsUsed,
  getPigsWithFreebies,
  getSplitPromoDiscountTotal,
  normalizeFreebiesConfig,
  normalizePromoSplitRow,
  parseFreebiesConfig,
  resolveInitialPromoUiState,
  updatePigsWithFreebies,
  validatePromoSplits,
} from '../../utils/freebiesHelper';

const getBellyItems = (items: EditableCartItem[]) => {
  const grouped = new Map<number, number>();
  for (const item of items) {
    if (!/belly/i.test(item.name)) continue;
    const kg = Number(item.name.match(/([2-5])\s*kg/i)?.[1]) || item.minimumWeightKg;
    if (kg >= 2 && kg <= 5) grouped.set(kg, (grouped.get(kg) || 0) + item.quantity);
  }
  return Array.from(grouped, ([kg, quantity]) => ({ kg, quantity }));
};

type CategoryFilterType = 'whole' | 'belly' | 'addon';

const TIME_PRESET_CHIPS = [
  { label: '9:00 AM', time: '09:00', period: 'AM' as const },
  { label: '10:30 AM', time: '10:30', period: 'AM' as const },
  { label: '11:30 AM', time: '11:30', period: 'AM' as const },
  { label: '12:00 PM', time: '12:00', period: 'PM' as const },
  { label: '3:00 PM', time: '03:00', period: 'PM' as const },
];

type Meridiem = 'AM' | 'PM';

const to12HourParts = (time24: string): { time: string; period: Meridiem } => {
  const [rawHours = '0', rawMinutes = '00'] = time24.split(':');
  const hours = Number(rawHours) || 0;
  return {
    time: `${String(hours % 12 || 12).padStart(2, '0')}:${rawMinutes.slice(0, 2).padStart(2, '0')}`,
    period: hours >= 12 ? 'PM' : 'AM',
  };
};

const to24HourTime = (time12: string, period: Meridiem): string | null => {
  const match = time12.trim().match(/^(0?[1-9]|1[0-2]):([0-5]\d)$/);
  if (!match) return null;
  let hours = Number(match[1]) % 12;
  if (period === 'PM') hours += 12;
  return `${String(hours).padStart(2, '0')}:${match[2]}`;
};

interface EditOrderModalProps {
  visible: boolean;
  order: OrderDetailsDto | null;
  onClose: () => void;
  onSaved?: () => void;
}

const formatLocalYMD = (d: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const formatLocalHM = (d: Date): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function EditOrderModal({
  // auth

  visible,
  order,
  onClose,
  onSaved,
}: EditOrderModalProps) {
  const { isOwner, user } = useAuth();
  const { categories, isLoading: isCatalogLoading } = useCatalogCategories();
  const { data: balances = [] } = useInventoryBalances();
  const { data: deliveryPricing } = useDeliveryPricingQuery();
  const updateOrderMutation = useUpdateOrderMutation();
  const canAssignRiders = hasRole(user?.role, roleAccess.dispatch);
  const { data: registeredRiders = [] } = useRiders();


  const baseFare = deliveryPricing?.baseFare ?? 100;
  const ratePerKm = deliveryPricing?.ratePerKm ?? 15;
  const noFreebiesDiscountPerPig =
    deliveryPricing?.noFreebiesDiscountPerPig ?? 2000;

  const [customerName, setCustomerName] = useState('');
  const [facebookName, setFacebookName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [contactNumber2, setContactNumber2] = useState('');
  const [showContactNumber2, setShowContactNumber2] = useState(false);
  const [debouncedPhone, setDebouncedPhone] = useState('');
  const [debouncedFbName, setDebouncedFbName] = useState('');
  const [source, setSource] = useState('Business FB Page');
  const [eventType, setEventType] = useState('');
  const [assistedByAdmin, setAssistedByAdmin] = useState('');
  const [fulfillment, setFulfillment] = useState<number>(1);
  const [assignedRiderName, setAssignedRiderName] = useState('');

  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [targetTime, setTargetTime] = useState('11:30');
  const [targetPeriod, setTargetPeriod] = useState<Meridiem>('AM');
  const [riderDepartureTimeStr, setRiderDepartureTimeStr] = useState('');
  const [riderDeparturePeriod, setRiderDeparturePeriod] = useState<Meridiem>('AM');
  const [remarks, setRemarks] = useState('');

  const [cartItems, setCartItems] = useState<EditableCartItem[]>([]);
  const [expandedUpgradeIndices, setExpandedUpgradeIndices] = useState<Record<number, boolean>>({});
  const [upgradeMode, setUpgradeMode] = useState<Record<number, "single" | "all">>({});
  const [itemSearchQuery, setItemSearchQuery] = useState('');
  const [activeCategoryFilter, setActiveCategoryFilter] =
    useState<CategoryFilterType | null>(null);

  const [distanceKm, setDistanceKm] = useState('');
  const [deliveryFee, setDeliveryFee] = useState('0');
  const [discount, setDiscount] = useState('0');
  const [downpaymentMethod, setDownpaymentMethod] = useState('None');
  const [freebiesConfig, setFreebiesConfig] = useState<FreebiesConfig>(() =>
    createDefaultFreebiesConfig(0)
  );
  const [promoPackageCode, setPromoPackageCode] = useState<string | null>(null);
  const [promoPackageLabel, setPromoPackageLabel] = useState<string | null>(null);
  const [isSplitMode, setIsSplitMode] = useState(false);
  const [promoSplits, setPromoSplits] = useState<PromoSplitRow[]>([]);
  const [isLegacyVirtualPromo, setIsLegacyVirtualPromo] = useState(false);
  const legacyHydratedRef = useRef(false);
  const hydratedOrderId = useRef<number | null>(null);
  const previousWholePigCount = useRef(0);
  const cartChangedByUser = useRef(false);
  const freebiesEdited = useRef(false);
  const promoEdited = useRef(false);
  const targetEdited = useRef(false);
  const [departureEdited, setDepartureEdited] = useState(false);
  const assistedByAdminEdited = useRef(false);
  const [isDraft, setIsDraft] = useState(false);
  const [isTimeTbd, setIsTimeTbd] = useState(false);
  const [isNonLechonMode, setIsNonLechonMode] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const isEffectiveDraft = isDraft || isTimeTbd;
  const capacityDate = normalizeDateInput(targetDate);
  const capacityTiming = getKitchenTiming(
    capacityDate, to24HourTime(targetTime, targetPeriod),
    to24HourTime(riderDepartureTimeStr, riderDeparturePeriod), fulfillment,
  );
  const scheduleWarning = getScheduleWarning({
    targetDeliveryTime: capacityTiming?.targetTime,
    riderDepartureTime: isNonLechonMode ? null : departureEdited
      ? capacityTiming?.riderDepartureTime
      : order?.riderDepartureTime,
    isTimeTbd, fulfillment,
  });
  const capacityEnabled = visible && Boolean(order) && !isEffectiveDraft && !isNonLechonMode;
  const capacity = useKitchenCapacity({
    enabled: capacityEnabled, isOwner, date: capacityDate, timing: capacityTiming,
    fulfillment, items: cartItems, excludeOrderId: order?.id,
  });
  const { resetSelection: resetCapacitySelection } = capacity;

  const applyCapacitySlot = (slot: CapacitySlot) => {
    targetEdited.current = true;
    setDepartureEdited(true);
    const nextTarget = to12HourParts(slot.targetTime.slice(11, 16));
    const nextDeparture = to12HourParts(slot.riderDepartureTime.slice(11, 16));
    setTargetDate(slot.date);
    setTargetTime(nextTarget.time);
    setTargetPeriod(nextTarget.period);
    setRiderDepartureTimeStr(nextDeparture.time);
    setRiderDeparturePeriod(nextDeparture.period);
    capacity.selectBatch(slot.batchCode, slot.date);
  };

  const pickCapacityBatch = (batch: KitchenBatch) => {
    applyCapacitySlot(getKitchenBatchSlot(capacity.kitchenDate, batch, capacityTiming, fulfillment));
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedPhone(contactNumber.trim());
      setDebouncedFbName(facebookName.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [contactNumber, facebookName]);

  const { data: customerProfile } = useCustomerLookupQuery(
    debouncedPhone,
    debouncedFbName
  );

  const duplicateEvaluation = useMemo(() => {
    const targetTime24 = to24HourTime(targetTime, targetPeriod);
    const isoDate = targetDate && targetTime24 ? `${targetDate.trim()}T${targetTime24}:00` : targetDate;
    return evaluateDuplicateOrders(
      {
        orderId: order?.id,
        orderReference: order?.orderReference,
        customerName,
        facebookName,
        contactNumber,
        contactNumber2,
        deliveryAddress,
        targetDate: isoDate,
      },
      customerProfile?.activeUpcomingOrders,
    );
  }, [
    order?.id,
    order?.orderReference,
    customerName,
    facebookName,
    contactNumber,
    contactNumber2,
    deliveryAddress,
    targetDate,
    targetTime,
    targetPeriod,
    customerProfile?.activeUpcomingOrders,
  ]);

  const activeDuplicateOrders = duplicateEvaluation.duplicates;
  const sharedPhoneMatches = activeDuplicateOrders.filter(
    (duplicate) => duplicate.isSharedPhoneOnly,
  );
  const blockingDuplicateOrders = activeDuplicateOrders.filter(
    (duplicate) => !duplicate.isSharedPhoneOnly,
  );

  const repeatCustomerBooking = duplicateEvaluation.repeatCustomerMatches[0];
  const currentPhilippineYear = getCurrentPhilippineYear();
  const selectedDeliveryYear = getDeliveryDateYear(targetDate);
  const hasPastDeliveryDate = isPastDeliveryDate(targetDate, false);

  // Hydrate state from order when modal opens
  useEffect(() => {
    if (!visible) {
      hydratedOrderId.current = null;
      return;
    }
    if (!order || isCatalogLoading || hydratedOrderId.current === order.id) return;
    hydratedOrderId.current = order.id;
    cartChangedByUser.current = false;
    freebiesEdited.current = false;
    promoEdited.current = false;
    targetEdited.current = false;
    setDepartureEdited(false);
    assistedByAdminEdited.current = false;

    setValidationError(null);
    setPromoPackageCode(order.promoPackageCode ?? null);
    setPromoPackageLabel((order.editSnapshot
      ? order.editSnapshot.promoPackageLabel : order.promoPackageLabel) ?? null);
    setIsDraft(order.editSnapshot?.isTentativeDraft ?? order.isDraft ?? false);
    setIsTimeTbd(order.isTimeTbd ?? false);
    setCustomerName(order.customerName || '');
    setFacebookName(order.facebookName || '');
    const hydratedPhones = (order.contactNumber || '')
      .split(',')
      .map((phone) => phone.trim())
      .filter(Boolean);
    setContactNumber(hydratedPhones[0] || '');
    setContactNumber2(hydratedPhones[1] || '');
    setShowContactNumber2(Boolean(hydratedPhones[1]));
    setSource(order.source || 'Business FB Page');
    setEventType(order.eventType || '');
    setAssistedByAdmin(order.assistedByAdmin ?? '');
    const hydratedFulfillment = Number(order.fulfillment ?? 1);
    setFulfillment(hydratedFulfillment);
    setAssignedRiderName(order.assignedRiderName || '');

    setDeliveryAddress(sanitizeAddressForFulfillment(order.deliveryAddress, hydratedFulfillment));
    setLandmark(order.landmark || '');
    setRemarks(order.remarks || '');
    setDeliveryFee(String(order.deliveryFee ?? 0));
    setDiscount(updateEditOrderDiscount('', { type: 'hydrate', discount: order.discount ?? 0 }));
    setDownpaymentMethod(
      Number(order.downpayment || 0) > 0
        ? order.downpaymentMethod || 'GCash'
        : 'None'
    );
    setDistanceKm('');
    setItemSearchQuery('');
    setActiveCategoryFilter(null);
    setRiderDepartureTimeStr('');
    setRiderDeparturePeriod('AM');
    resetCapacitySelection(order.kitchenBranch, order.kitchenBatchCode, order.targetDeliveryTime?.slice(0, 10));

    if (order.targetDeliveryTime) {
      const parsedTarget = new Date(order.targetDeliveryTime);
      if (!isNaN(parsedTarget.getTime())) {
        setTargetDate(formatLocalYMD(parsedTarget));
        const targetParts = to12HourParts(formatLocalHM(parsedTarget));
        setTargetTime(targetParts.time);
        setTargetPeriod(targetParts.period);
      } else {
        setTargetDate('');
        setTargetTime('11:30');
        setTargetPeriod('AM');
      }
    } else {
      setTargetDate('');
      setTargetTime('11:30');
      setTargetPeriod('AM');
    }

    if (order.riderDepartureTime) {
      const parsedDep = new Date(order.riderDepartureTime);
      if (!isNaN(parsedDep.getTime())) {
        const departureParts = to12HourParts(formatLocalHM(parsedDep));
        setRiderDepartureTimeStr(departureParts.time);
        setRiderDeparturePeriod(departureParts.period);
      }
    }

    const mappedItems: EditableCartItem[] = (order.orderItems || []).flatMap(
      (item) => {
        const itemCategoryId = Number(
          item.itemCategoryId ?? item.itemCategory?.id
        );
        const quantity = Number(item.quantity);
        const cat =
          item.itemCategory ||
          categories.find((c) => c.id === itemCategoryId);

        if (
          !Number.isInteger(itemCategoryId) ||
          itemCategoryId <= 0 ||
          !Number.isFinite(quantity) ||
          quantity <= 0 ||
          !cat
        ) {
          return [];
        }

        const minW = cat.minimumWeightKg ?? 0;
        const maxW = cat.maximumWeightKg ?? 0;
        const unitPrice =
          item.price > 0
            ? item.price
            : cat.basePrice ??
              (quantity > 0 ? item.totalPrice / quantity : 0);

        return [
          {
            id: item.id || 0,
            itemCategoryId,
            fulfilledItemCategoryId: item.fulfilledItemCategoryId ?? null,
            name: cat.name,
            unitPrice,
            quantity,
            weightRange:
              minW > 0
                ? `${minW.toFixed(1)}–${maxW.toFixed(1)} kg`
                : undefined,
            isRoast: minW > 0,
            minimumWeightKg: minW,
          },
        ];
      }
    );

    const mappedWholePigCount = mappedItems
      .filter((item) => item.minimumWeightKg >= 13)
      .reduce((sum, item) => sum + item.quantity, 0);
    previousWholePigCount.current = mappedWholePigCount;
    const savedFreebiesConfig = order.editSnapshot
      ? order.editSnapshot.freebiesConfigJson : order.freebiesConfigJson;
    const savedFreebiesSummary = order.editSnapshot
      ? order.editSnapshot.freebiesSummary : order.freebiesSummary;
    let mappedFreebiesConfig = parseFreebiesConfig(savedFreebiesConfig, mappedWholePigCount, getBellyItems(mappedItems));
    if (
      !savedFreebiesConfig &&
      String(savedFreebiesSummary || '')
        .toLowerCase()
        .includes('no freebies')
    ) {
      mappedFreebiesConfig = updatePigsWithFreebies(
        mappedFreebiesConfig,
        mappedWholePigCount,
        0
      );
    }
    setFreebiesConfig(mappedFreebiesConfig);
    if (mappedFreebiesConfig.promoSplits && mappedFreebiesConfig.promoSplits.length > 0) {
      legacyHydratedRef.current = false;
      setIsLegacyVirtualPromo(false);
      setIsSplitMode(true);
      setPromoSplits(mappedFreebiesConfig.promoSplits);
      setPromoPackageCode(order.promoPackageCode ?? 'MIXED_SPLIT');
      setPromoPackageLabel(
        (order.editSnapshot ? order.editSnapshot.promoPackageLabel : order.promoPackageLabel) ??
        buildSplitPromoLabel(mappedFreebiesConfig.promoSplits),
      );
    } else if (order.promoPackageCode) {
      legacyHydratedRef.current = false;
      setIsLegacyVirtualPromo(false);
      setIsSplitMode(false);
      setPromoSplits([]);
      setPromoPackageCode(order.promoPackageCode);
      setPromoPackageLabel(
        (order.editSnapshot ? order.editSnapshot.promoPackageLabel : order.promoPackageLabel) ?? null,
      );
    } else {
      const legacyUi = resolveInitialPromoUiState({
        promoPackageCode: null,
        freebiesConfig: mappedFreebiesConfig,
        wholePigCount: mappedWholePigCount,
        promos: [],
        noFreebiesDiscountPerPig,
      });
      legacyHydratedRef.current = true;
      setIsLegacyVirtualPromo(true);
      setIsSplitMode(legacyUi.isSplitMode);
      setPromoSplits(legacyUi.promoSplits);
      setPromoPackageCode(legacyUi.virtualSelectedCode);
      setPromoPackageLabel(
        (order.editSnapshot ? order.editSnapshot.promoPackageLabel : order.promoPackageLabel) ?? null,
      );
    }
    const savedAddOns = (order.addOns ?? '').split(',').flatMap((line) => {
      const match = /^(\d+)\s*x\s*(.+)$/i.exec(line.trim());
      if (!match) return [];
      const name = match[2].trim().toLowerCase();
      const category = categories.find((candidate) => candidate.minimumWeightKg <= 0 &&
        candidate.name.trim().toLowerCase() === name);
      if (!category || mappedItems.some((item) => item.itemCategoryId === category.id)) return [];
      return [{ id: 0, itemCategoryId: category.id, name: category.name, unitPrice: category.basePrice,
        quantity: Number(match[1]), isRoast: false, minimumWeightKg: 0 }];
    });
    const hydratedItems = [...mappedItems, ...savedAddOns];
    setCartItems(hydratedItems);
    setIsNonLechonMode(!order.requiresRoastItemReview &&
      hydratedItems.length > 0 && hydratedItems.every((item) => !item.isRoast));

  }, [visible, order, categories, isCatalogLoading, resetCapacitySelection, noFreebiesDiscountPerPig]);

  const handleApplyNudgeOffset = (offsetMinutes: number) => {
    if (fulfillment === 0 || isTimeTbd) return;
    const targetTime24 = to24HourTime(targetTime, targetPeriod);
    if (!targetTime24) return;
    const isoTarget = `${targetDate.trim()}T${targetTime24}:00`;
    const parsedTarget = new Date(isoTarget);
    if (!isNaN(parsedTarget.getTime())) {
      setDepartureEdited(true);
      const nudged = new Date(parsedTarget.getTime() + offsetMinutes * 60 * 1000);
      const departureParts = to12HourParts(formatLocalHM(nudged));
      setRiderDepartureTimeStr(departureParts.time);
      setRiderDeparturePeriod(departureParts.period);
    }
  };

  const handleSelectFulfillment = (mode: number) => {
    if (mode === fulfillment) return;
    setDepartureEdited(true);
    setFulfillment(mode);
    if ((mode === 1 || mode === 2) && isStorePickupAddressPlaceholder(deliveryAddress)) {
      setDeliveryAddress('');
    }
    if (mode === 0 || mode === 2) {
      setDeliveryFee('0');
      setDistanceKm('0');
      setAssignedRiderName('');
    }
  };

  const handleDistanceChange = (val: string) => {
    setDistanceKm(val);
    if (fulfillment === 1) {
      if (val.trim() === '') {
        return;
      }
      const km = Math.max(0, parseFloat(val) || 0);
      const fee = km > 0 ? Math.round(km * ratePerKm + baseFare) : 0;
      setDeliveryFee(String(fee));

    }
  };

  const handleTargetChange = (date: string, time: string, period: Meridiem) => {
    targetEdited.current = true;
    setDepartureEdited(true);
    capacity.selectBatch(null);
    setTargetDate(date);
    setTargetTime(time);
    setTargetPeriod(period);
    if (isTimeTbd || fulfillment !== 1) return;
    const time24 = to24HourTime(time, period);
    const normalizedDate = normalizeDateInput(date);
    if (!time24 || !normalizedDate) return;
    const target = new Date(`${normalizedDate}T${time24}:00`);
    if (Number.isNaN(target.getTime())) return;
    const departure = calculateRiderDepartureTime(target, parseFloat(distanceKm) || 0, fulfillment);
    const parts = to12HourParts(formatLocalHM(departure));
    setRiderDepartureTimeStr(parts.time);
    setRiderDeparturePeriod(parts.period);
  };

  // Stock Map
  const stockByCategoryId = useMemo(() => {
    const map: Record<number, { available: number; health: string }> = {};
    for (const b of balances) {
      map[b.categoryId] = {
        available: b.availableStock,
        health: b.healthStatus,
      };
    }
    return map;
  }, [balances]);

  const isWholeLechon = (cat: ItemCategory) =>
    cat.minimumWeightKg >= 13 && cat.isActive !== false;
  const isLechonBelly = (cat: ItemCategory) =>
    cat.minimumWeightKg > 0 && cat.minimumWeightKg < 13 && cat.isActive !== false;
  const isAddOn = (cat: ItemCategory) =>
    cat.minimumWeightKg === 0 && cat.isActive !== false;

  const wholeLechonCategories = useMemo(
    () => categories.filter(isWholeLechon),
    [categories]
  );
  const lechonBellyCategories = useMemo(
    () => categories.filter(isLechonBelly),
    [categories]
  );
  const addOnCategoriesList = useMemo(
    () => categories.filter(isAddOn),
    [categories]
  );

  const addItemToCart = (category: ItemCategory) => {
    if (isNonLechonMode && category.minimumWeightKg > 0) return;
    markCartEdited();
    setCartItems((prev) => {
      const existingIndex = prev.findIndex(
        (i) => i.itemCategoryId === category.id
      );
      if (existingIndex >= 0) {
        const copy = [...prev];
        copy[existingIndex] = {
          ...copy[existingIndex],
          quantity: copy[existingIndex].quantity + 1,
        };
        return copy;
      }
      return [
        ...prev,
        {
          id: 0,
          itemCategoryId: category.id,
          name: category.name,
          unitPrice: category.basePrice,
          quantity: 1,
          weightRange:
            category.minimumWeightKg > 0
              ? `${category.minimumWeightKg.toFixed(1)}–${category.maximumWeightKg.toFixed(1)} kg`
              : undefined,
          isRoast: category.minimumWeightKg > 0,
          minimumWeightKg: category.minimumWeightKg,
        },
      ];
    });
  };

  const updateCartItemQuantity = (index: number, delta: number) => {
    markCartEdited();
    setCartItems((prev) =>
      prev
        .map((item, i) => {
          if (i === index) {
            const nextQty = item.quantity + delta;
            return nextQty > 0 ? { ...item, quantity: nextQty } : null;
          }
          return item;
        })
        .filter((item): item is EditableCartItem => item !== null)
    );
  };

  const removeCartItem = (index: number) => {
    markCartEdited();
    setCartItems((prev) => prev.filter((_, i) => i !== index));
  };

  const updateFulfilledCategory = (
    index: number,
    fulfilledItemCategoryId: number | null
  ) => {
    setCartItems((items) =>
      items.map((item, i) =>
        i === index
          ? { ...item, fulfilledItemCategoryId }
          : item
      )
    );
  };

  const handleUpgradeSelect = (index: number, upgradeCatId: number | null) => {
    const item = cartItems[index];
    if (!item) return;

    if (!upgradeCatId) {
      updateFulfilledCategory(index, null);
      setExpandedUpgradeIndices((prev) => ({ ...prev, [index]: false }));
      return;
    }

    const mode = upgradeMode[index] ?? 'single';
    if (item.quantity > 1 && mode === 'single') {
      // Split 1 unit into a new sibling cart item!
      const updated = [...cartItems];
      updated[index] = { ...item, quantity: item.quantity - 1, fulfilledItemCategoryId: null };
      const newItem: EditableCartItem = {
        id: 0,
        itemCategoryId: item.itemCategoryId,
        fulfilledItemCategoryId: upgradeCatId,
        name: item.name,
        unitPrice: item.unitPrice,
        quantity: 1,
        isRoast: item.isRoast,
        minimumWeightKg: item.minimumWeightKg,
      };
      updated.splice(index + 1, 0, newItem);
      setCartItems(updated);
      setExpandedUpgradeIndices((prev) => ({
        ...prev,
        [index]: false,
        [index + 1]: true,
      }));
    } else {
      updateFulfilledCategory(index, upgradeCatId);
    }
  };

  const searchSuggestions = useMemo(() => {
    const query = itemSearchQuery.trim().toLowerCase();
    if (!query) return [];
    return categories
      .filter((cat) => {
        if (cat.isActive === false) return false;
        if (isNonLechonMode && cat.minimumWeightKg > 0) return false;
        return (
          cat.name.toLowerCase().includes(query) ||
          (cat.minimumWeightKg > 0 &&
            `${cat.minimumWeightKg} ${cat.maximumWeightKg} kg`
              .toLowerCase()
              .includes(query))
        );
      })
      .slice(0, 5);
  }, [itemSearchQuery, categories, isNonLechonMode]);

  const markCartEdited = () => {
    cartChangedByUser.current = true;
    freebiesEdited.current = true;
  };

  const handleOrderTypeChange = (nonLechon: boolean) => {
    if (isNonLechonMode === nonLechon) return;
    setIsNonLechonMode(nonLechon);
    setDepartureEdited(true);
    if (!nonLechon) {
      setActiveCategoryFilter('whole');
      return;
    }
    markCartEdited();
    setCartItems((items) => items.filter((item) => item.minimumWeightKg === 0));
    setEventType('');
    setActiveCategoryFilter('addon');
  };

  const modalCategoryData = useMemo(() => {
    if (activeCategoryFilter === 'whole') {
      return {
        title: '🐖 Whole Lechon Sizes',
        subtitle: 'Charcoal-roasted whole carcass with crispy skin',
        items: wholeLechonCategories,
      };
    }
    if (activeCategoryFilter === 'belly') {
      return {
        title: '🥓 Lechon Belly Tiers',
        subtitle: 'Boneless rolled pork belly (kilogram tiers)',
        items: lechonBellyCategories,
      };
    }
    if (activeCategoryFilter === 'addon') {
      return {
        title: '🥫 Add-Ons & Extras',
        subtitle: 'Signature Sarsa, Dinuguan, and extras',
        items: addOnCategoriesList,
      };
    }
    return null;
  }, [
    activeCategoryFilter,
    wholeLechonCategories,
    lechonBellyCategories,
    addOnCategoriesList,
  ]);

  const { cartSubtotal, roastSubtotal, addOnsSummaryText } = useMemo(() => {
    let total = 0;
    let roastOnly = 0;
    const addOnLabels: string[] = [];

    for (const item of cartItems) {
      const lineTotal = item.unitPrice * item.quantity;
      total += lineTotal;
      if (item.isRoast) {
        roastOnly += lineTotal;
      } else {
        addOnLabels.push(`${item.quantity}x ${item.name}`);
      }
    }

    return {
      cartSubtotal: total,
      roastSubtotal: roastOnly,
      addOnsSummaryText: addOnLabels.join(', '),
    };
  }, [cartItems]);

  const wholeLechonCount = useMemo(
    () =>
      cartItems
        .filter((item) => item.minimumWeightKg >= 13)
        .reduce((sum, item) => sum + item.quantity, 0),
    [cartItems]
  );

  const bellyItems = useMemo(() => getBellyItems(cartItems), [cartItems]);

  const promoQueryDate = normalizeDateInput(targetDate) || getPhilippineTodayDate();
  const { data: availablePromosData, isLoading: promosLoading } = usePromosForDate(
    promoQueryDate,
    visible && wholeLechonCount > 0,
  );
  const availablePromos = useMemo(() => availablePromosData ?? [], [availablePromosData]);
  const promosByCode = useMemo(() => {
    const map: Record<string, PromoPackageDto> = {};
    for (const promo of availablePromos) {
      map[promo.code] = promo;
    }
    return map;
  }, [availablePromos]);
  const selectedPromo =
    availablePromos.find((promo) => promo.code === promoPackageCode) ?? null;

  useEffect(() => {
    if (!legacyHydratedRef.current || promoEdited.current || freebiesEdited.current) return;
    if (availablePromos.length === 0 || wholeLechonCount <= 0) return;
    const legacyUi = resolveInitialPromoUiState({
      promoPackageCode: null,
      freebiesConfig,
      wholePigCount: wholeLechonCount,
      promos: availablePromos,
      noFreebiesDiscountPerPig,
    });
    setIsSplitMode(legacyUi.isSplitMode);
    setPromoSplits(legacyUi.promoSplits);
    setPromoPackageCode(legacyUi.virtualSelectedCode);
  }, [availablePromos, freebiesConfig, noFreebiesDiscountPerPig, wholeLechonCount]);

  const applyPromoPackage = (promo: PromoPackageDto) => {
    if (!isSplitMode && promoPackageCode === promo.code && !legacyHydratedRef.current) return;
    legacyHydratedRef.current = false;
    setIsLegacyVirtualPromo(false);
    freebiesEdited.current = true;
    promoEdited.current = true;
    setIsSplitMode(false);
    setPromoSplits([]);
    setDiscount((current) => updateEditOrderDiscount(current, {
      type: 'switchPromo',
      previous: { code: promoPackageCode, discountAmount: selectedPromo?.discountAmount },
      next: promo,
      wholeQuantity: wholeLechonCount,
    }));
    setPromoPackageCode(promo.code);
    setPromoPackageLabel(promo.name);
    setFreebiesConfig((current) =>
      applyPromoToFreebiesConfig(
        { ...current, promoSplits: undefined, rawInnardsCount: undefined },
        wholeLechonCount,
        parsePromoItems(promo),
        Number(promo.discountAmount),
        bellyItems,
      ),
    );
  };

  const handleToggleSplitMode = (nextSplit: boolean) => {
    if (wholeLechonCount < 2) return;
    legacyHydratedRef.current = false;
    setIsLegacyVirtualPromo(false);
    freebiesEdited.current = true;
    promoEdited.current = true;
    if (nextSplit) {
      if (availablePromos.length === 0) return;
      const primaryPromo =
        selectedPromo ??
        availablePromos.find((p) => Number(p.discountAmount) === 0) ??
        availablePromos[0];
      const secondaryPromo =
        availablePromos.find(
          (p) => Number(p.discountAmount) > 0 && p.code !== primaryPromo.code,
        ) ??
        availablePromos.find((p) => p.code !== primaryPromo.code) ??
        primaryPromo;

      const primaryDinuguan = getPackageDinuguanPerPig(parsePromoItems(primaryPromo));
      const row1 = normalizePromoSplitRow(
        {
          promoPackageCode: primaryPromo.code,
          promoPackageLabel: primaryPromo.name,
          group: primaryPromo.groupName,
          pigCount: 1,
          discountAmount: Number(primaryPromo.discountAmount),
          rawInnards:
            Number(primaryPromo.discountAmount) === 0 &&
            primaryDinuguan > 0 &&
            Boolean(freebiesConfig.rawInnards),
          isCustomized: false,
        },
        primaryPromo,
      );
      const row2 = normalizePromoSplitRow(
        {
          promoPackageCode: secondaryPromo.code,
          promoPackageLabel: secondaryPromo.name,
          group: secondaryPromo.groupName,
          pigCount: Math.max(1, wholeLechonCount - 1),
          discountAmount: Number(secondaryPromo.discountAmount),
          rawInnards: false,
          isCustomized: false,
        },
        secondaryPromo,
      );
      const rows = [row1, row2];
      setIsSplitMode(true);
      setPromoSplits(rows);
      setPromoPackageCode('MIXED_SPLIT');
      setPromoPackageLabel(buildSplitPromoLabel(rows));
      setFreebiesConfig((current) =>
        buildSplitFreebiesConfig(current, rows, wholeLechonCount, bellyItems, promosByCode),
      );
      setDiscount((current) =>
        updateEditOrderDiscount(current, {
          type: 'switchSplit',
          splitDiscountTotal: getSplitPromoDiscountTotal(rows),
        }),
      );
    } else {
      const firstRow = promoSplits[0];
      const fallbackPromo =
        (firstRow ? promosByCode[firstRow.promoPackageCode] : null) ??
        selectedPromo ??
        availablePromos[0] ??
        null;
      setIsSplitMode(false);
      setPromoSplits([]);
      if (fallbackPromo) {
        setPromoPackageCode(fallbackPromo.code);
        setPromoPackageLabel(fallbackPromo.name);
        setFreebiesConfig((current) =>
          applyPromoToFreebiesConfig(
            { ...current, promoSplits: undefined, rawInnardsCount: undefined },
            wholeLechonCount,
            parsePromoItems(fallbackPromo),
            Number(fallbackPromo.discountAmount),
            bellyItems,
          ),
        );
        setDiscount((current) =>
          updateEditOrderDiscount(current, {
            type: 'switchSplit',
            splitDiscountTotal: Number(fallbackPromo.discountAmount || 0) * wholeLechonCount,
          }),
        );
      } else {
        setPromoPackageCode(null);
        setPromoPackageLabel(null);
      }
    }
  };

  const handleSplitRowsChange = (nextRows: PromoSplitRow[]) => {
    const prevDiscountTotal = getSplitPromoDiscountTotal(promoSplits);
    const nextDiscountTotal = getSplitPromoDiscountTotal(nextRows);
    legacyHydratedRef.current = false;
    setIsLegacyVirtualPromo(false);
    freebiesEdited.current = true;
    promoEdited.current = true;
    setPromoSplits(nextRows);
    setPromoPackageCode('MIXED_SPLIT');
    setPromoPackageLabel(buildSplitPromoLabel(nextRows));
    setFreebiesConfig((current) =>
      buildSplitFreebiesConfig(current, nextRows, wholeLechonCount, bellyItems, promosByCode),
    );
    if (nextDiscountTotal !== prevDiscountTotal) {
      setDiscount((current) =>
        updateEditOrderDiscount(current, {
          type: 'changeSplitRows',
          splitDiscountTotal: nextDiscountTotal,
        }),
      );
    }
  };

  const handlePromoCountsChange = (requestedCounts: Record<string, number>) => {
    if (!selectedPromo || Number(selectedPromo.discountAmount) !== 0) return;
    legacyHydratedRef.current = false;
    freebiesEdited.current = true;
    promoEdited.current = true;
    const defaultCounts = createPromoPackageCounts(
      parsePromoItems(selectedPromo),
      wholeLechonCount,
    );
    const comparableDefaults = { ...defaultCounts };
    const comparableRequested = { ...requestedCounts };
    if (freebiesConfig.rawInnards) {
      comparableDefaults.Dinuguan = 0;
      comparableRequested.Dinuguan = 0;
    }
    const customized = !arePromoCountsEqual(comparableRequested, comparableDefaults);
    setPromoPackageLabel(`${selectedPromo.name}${customized ? ' (Customized)' : ''}`);
    setFreebiesConfig((current) =>
      applyPromoCustomCounts(
        current,
        wholeLechonCount,
        comparableRequested,
        defaultCounts,
        bellyItems,
      ),
    );
  };

  const togglePromoRawInnards = () => {
    if (!selectedPromo) return;
    legacyHydratedRef.current = false;
    freebiesEdited.current = true;
    const rawInnards = !freebiesConfig.rawInnards;
    const selectedItems = parsePromoItems(selectedPromo);
    const defaultCounts = createPromoPackageCounts(
      selectedItems,
      wholeLechonCount,
    );
    if (freebiesConfig.promoCustomized && freebiesConfig.promoCounts) {
      const requestedCounts = { ...freebiesConfig.promoCounts };
      if (rawInnards) {
        requestedCounts.Dinuguan = 0;
      } else {
        const dinuguanPerPig = getPackageDinuguanPerPig(selectedItems);
        const fullQuota = getPackageSlotCount(selectedItems) * wholeLechonCount;
        const usedWithoutDinuguan = getPromoSlotsUsed({ ...requestedCounts, Dinuguan: 0 });
        const restoreQty = Math.min(
          dinuguanPerPig * wholeLechonCount,
          Math.max(0, fullQuota - usedWithoutDinuguan),
        );
        requestedCounts.Dinuguan = (requestedCounts.Dinuguan ?? 0) + restoreQty;
      }
      const next = applyPromoCustomCounts(
        { ...freebiesConfig, rawInnards },
        wholeLechonCount,
        requestedCounts,
        defaultCounts,
        bellyItems,
      );
      promoEdited.current = true;
      setPromoPackageLabel(`${selectedPromo.name}${next.promoCustomized ? ' (Customized)' : ''}`);
      setFreebiesConfig(next);
      return;
    }
    setFreebiesConfig(
      applyPromoToFreebiesConfig(
        { ...freebiesConfig, rawInnards },
        wholeLechonCount,
        parsePromoItems(selectedPromo),
        Number(selectedPromo.discountAmount),
        bellyItems,
      ),
    );
  };

  useEffect(() => {
    const previousQuantity = previousWholePigCount.current;
    if (!cartChangedByUser.current || previousQuantity === wholeLechonCount) return;
    cartChangedByUser.current = false;
    previousWholePigCount.current = wholeLechonCount;
    legacyHydratedRef.current = false;
    setIsLegacyVirtualPromo(false);

    if (isSplitMode) {
      promoEdited.current = true;
      freebiesEdited.current = true;
      if (wholeLechonCount < 2) {
        const firstRow = promoSplits[0];
        const fallbackPromo =
          (firstRow ? promosByCode[firstRow.promoPackageCode] : null) ??
          availablePromos[0] ??
          null;
        setIsSplitMode(false);
        setPromoSplits([]);
        if (wholeLechonCount === 1 && fallbackPromo) {
          setPromoPackageCode(fallbackPromo.code);
          setPromoPackageLabel(fallbackPromo.name);
          setFreebiesConfig(
            applyPromoToFreebiesConfig(
              { ...freebiesConfig, promoSplits: undefined, rawInnardsCount: undefined, rawInnards: Boolean(firstRow?.rawInnards) },
              1,
              parsePromoItems(fallbackPromo),
              Number(fallbackPromo.discountAmount),
              bellyItems,
            ),
          );
          setDiscount((current) => updateEditOrderDiscount(current, {
            type: 'changeWholeQuantity',
            promo: { code: fallbackPromo.code, discountAmount: fallbackPromo.discountAmount },
            previousQuantity,
            wholeQuantity: 1,
            regularDiscountDelta: 0,
            isSplitMode: true,
            splitDiscountTotal: Number(fallbackPromo.discountAmount || 0),
          }));
        } else {
          setPromoPackageCode(null);
          setPromoPackageLabel(null);
          setFreebiesConfig(createDefaultFreebiesConfig(0, bellyItems));
          setDiscount((current) => updateEditOrderDiscount(current, {
            type: 'changeWholeQuantity',
            promo: { code: promoPackageCode },
            previousQuantity,
            wholeQuantity: 0,
            regularDiscountDelta: 0,
            isSplitMode: true,
            splitDiscountTotal: 0,
          }));
        }
        return;
      }

      setDiscount((current) => updateEditOrderDiscount(current, {
        type: 'changeWholeQuantity',
        promo: { code: promoPackageCode },
        previousQuantity,
        wholeQuantity: wholeLechonCount,
        regularDiscountDelta: 0,
        isSplitMode: true,
        splitDiscountTotal: getSplitPromoDiscountTotal(promoSplits),
      }));
      return;
    }

    const previousWithFreebies = getPigsWithFreebies(freebiesConfig, previousQuantity);
    const nextWithFreebies = freebiesConfig.optOut
      ? 0 : previousWithFreebies + wholeLechonCount - previousQuantity;
    let nextConfig = updatePigsWithFreebies(freebiesConfig, wholeLechonCount, nextWithFreebies);
    if (selectedPromo && wholeLechonCount > 0) {
      const defaultCounts = createPromoPackageCounts(parsePromoItems(selectedPromo), wholeLechonCount);
      if (freebiesConfig.rawInnards) defaultCounts.Dinuguan = 0;
      if (freebiesConfig.promoCustomized && freebiesConfig.promoCounts && previousQuantity > 0) {
        const scaledCounts = Object.fromEntries(Object.entries(freebiesConfig.promoCounts)
          .map(([item, count]) => [item, Math.round(count * wholeLechonCount / previousQuantity)]));
        nextConfig = applyPromoCustomCounts(freebiesConfig, wholeLechonCount, scaledCounts, defaultCounts, bellyItems);
      } else {
        nextConfig = applyPromoToFreebiesConfig(
          freebiesConfig, wholeLechonCount, parsePromoItems(selectedPromo), Number(selectedPromo.discountAmount), bellyItems,
        );
      }
    }
    setFreebiesConfig(nextConfig);
    const previousOptOuts = previousQuantity - previousWithFreebies;
    const nextOptOuts = wholeLechonCount - getPigsWithFreebies(nextConfig, wholeLechonCount);
    setDiscount((current) => updateEditOrderDiscount(current, {
      type: 'changeWholeQuantity',
      promo: { code: promoPackageCode, discountAmount: selectedPromo?.discountAmount },
      previousQuantity,
      wholeQuantity: wholeLechonCount,
      regularDiscountDelta: (nextOptOuts - previousOptOuts) * noFreebiesDiscountPerPig,
    }));
    if (wholeLechonCount === 0 && promoPackageCode) {
      promoEdited.current = true;
      setPromoPackageCode(null);
      setPromoPackageLabel(null);
    }
  }, [
    availablePromos,
    bellyItems,
    freebiesConfig,
    isSplitMode,
    noFreebiesDiscountPerPig,
    promoPackageCode,
    promoSplits,
    promosByCode,
    selectedPromo,
    wholeLechonCount,
  ]);

  const handleFreebiesChange = (nextConfig: FreebiesConfig) => {
    freebiesEdited.current = true;
    setFreebiesConfig(nextConfig);
  };

  const lockedDownpayment = Number(order?.downpayment || 0);
  const effectiveDeliveryFee = Math.max(0, parseFloat(deliveryFee) || 0);
  const effectiveDiscount = Math.max(0, parseFloat(discount) || 0);
  const needsRoastSelection = Boolean(order?.requiresRoastItemReview && !isNonLechonMode && !cartItems.some(item => item.isRoast));
  const grandTotal = needsRoastSelection ? order!.grandTotal : Math.max(
    0,
    cartSubtotal + effectiveDeliveryFee - effectiveDiscount
  );
  const smartBalance = grandTotal - lockedDownpayment;

  const wasDraft = Boolean(order?.editSnapshot?.isTentativeDraft ?? order?.isDraft);
  const isFinalizing = wasDraft && !isEffectiveDraft;

  const handleSaveChanges = async () => {
    if (!order || capacity.isBlocked || capacity.isChecking) return;
    setValidationError(null);

    const orderItems = getEditOrderItems(cartItems, isNonLechonMode,
      !isEffectiveDraft || Boolean(order.requiresRoastItemReview));
    if (!orderItems) {
      setValidationError('Select a Whole / Belly Lechon item before saving.');
      return;
    }

    const trimmedName = customerName.trim();
    const trimmedFbName = facebookName.trim();
    const trimmedPhone = contactNumber.trim();
    const trimmedPhone2 = contactNumber2.trim();
    const combinedContactNumber = trimmedPhone2
      ? `${trimmedPhone},${trimmedPhone2}`
      : trimmedPhone;
    const trimmedAddress = deliveryAddress.trim();

    if (isEffectiveDraft) {
      if (!trimmedName && !trimmedFbName) {
        setValidationError(
          'Customer Name or Facebook Name is required for a draft inquiry.'
        );
        return;
      }
    } else {
      if (trimmedName.length < 2) {
        setValidationError('Customer Name must be at least 2 characters.');
        return;
      }
      if (trimmedPhone.replace(/\D/g, '').length < 10) {
        setValidationError('Mobile Number (CP #1) must be at least 10 digits.');
        return;
      }
      if (trimmedPhone2 && trimmedPhone2.replace(/\D/g, '').length < 10) {
        setValidationError(
          'Secondary Mobile Number (CP #2) must be at least 10 digits.'
        );
        return;
      }
      if (
        (fulfillment === 1 || fulfillment === 2) &&
        (!trimmedAddress || isStorePickupAddressPlaceholder(trimmedAddress))
      ) {
        setValidationError('Delivery / drop-off address is required.');
        return;
      }
      if (orderItems.items.length === 0) {
        setValidationError('Order must contain at least one item.');
        return;
      }
    }

    if (wholeLechonCount > 0 && isSplitMode) {
      const splitCheck = validatePromoSplits(promoSplits, wholeLechonCount, promosByCode);
      if (!splitCheck.valid) {
        setValidationError(splitCheck.error || 'Complete the promo split allocation before saving.');
        return;
      }
    } else if (
      freebiesConfig.promoCustomized &&
      freebiesConfig.promoCounts &&
      selectedPromo
    ) {
      const selectedItems = parsePromoItems(selectedPromo);
      const effectiveCookedQuota = getEffectiveCookedQuota(
        getPackageSlotCount(selectedItems),
        wholeLechonCount,
        freebiesConfig.rawInnards,
        getPackageDinuguanPerPig(selectedItems),
      );
      const usedPromoSlots = getPromoSlotsUsed(freebiesConfig.promoCounts);
      if (usedPromoSlots !== effectiveCookedQuota) {
        setValidationError(
          `Complete the promo swap before saving (${usedPromoSlots}/${effectiveCookedQuota} slots used).`,
        );
        return;
      }
    }

    let isoTargetTime: string | null = null;
    let isoDepartureTime: string | null = null;

    const normalizedTargetDate = capacityDate;
    const schedule = isTimeTbd ? getKitchenTiming(normalizedTargetDate, '12:00', null, fulfillment) : capacityTiming;
    if (schedule) {
      isoTargetTime = schedule.targetTime;
      isoDepartureTime = isTimeTbd || isNonLechonMode ? null : schedule.riderDepartureTime;
    } else if (!isEffectiveDraft || isTimeTbd) {
      setValidationError(
        isTimeTbd
          ? 'Select the event date before saving a Time TBD order.'
          : 'Target Delivery Date and Time are required to finalize/lock this order.'
      );
      return;
    }

    if (normalizedTargetDate && isPastDeliveryDate(normalizedTargetDate, false)) {
      const formattedDate = formatCalendarDateLabel(normalizedTargetDate);
      const shouldContinue = await new Promise<boolean>((resolve) => {
        Alert.alert(
          '⚠️ Past Date Warning',
          `The delivery date you entered (${formattedDate}) is in the past! Are you sure you want to save this order with a past date?`,
          [
            { text: 'Go Back', style: 'cancel', onPress: () => resolve(false) },
            {
              text: 'Save Past Date',
              style: 'destructive',
              onPress: () => resolve(true),
            },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        );
      });
      if (!shouldContinue) return;
    }

    if (scheduleWarning.hasWarning && !await confirmScheduleWarning(scheduleWarning)) return;

    const resolvedAddress =
      sanitizeAddressForFulfillment(trimmedAddress, fulfillment) ||
      (fulfillment === 0 ? 'Store Pickup' : '');

    const sameDayDuplicate = blockingDuplicateOrders.find((d) => d.isSameDay);

    if (!isEffectiveDraft && sameDayDuplicate) {
      const shouldContinue = await new Promise<boolean>((resolve) => {
        Alert.alert(
          '🚨 Same-Day Duplicate Warning',
          `Order #${sameDayDuplicate.order.orderReference} is already booked for this customer on the same date (${sameDayDuplicate.matchingFactors.join(', ')}). Save these changes anyway?`,
          [
            { text: 'Go Back', style: 'cancel', onPress: () => resolve(false) },
            {
              text: 'Save Anyway',
              style: 'destructive',
              onPress: () => resolve(true),
            },
          ],
          { cancelable: true, onDismiss: () => resolve(false) }
        );
      });
      if (!shouldContinue) return;
    }

    try {
      await updateOrderMutation.mutateAsync({
        ...capacity.orderFields,
        id: order.id,
        isDraft,
        isTimeTbd,
        customerName: trimmedName || trimmedFbName,
        facebookName: trimmedFbName || undefined,
        contactNumber: combinedContactNumber,
        source: source || 'Business FB Page',
        eventType: isNonLechonMode ? undefined : eventType || undefined,
        assistedByAdmin: assistedByAdminEdited.current ? assistedByAdmin.trim() || null : undefined,
        deliveryAddress: resolvedAddress || undefined,
        landmark: landmark.trim() || undefined,
        remarks: remarks.trim(),
        targetDeliveryTime: targetEdited.current ? isoTargetTime : order.targetDeliveryTime ?? null,
        riderDepartureTime: departureEdited ? isoDepartureTime : order.riderDepartureTime ?? null,
        fulfillment,
        price: isNonLechonMode ? cartSubtotal : roastSubtotal,
        addOns: addOnsSummaryText || undefined,
        deliveryFee: effectiveDeliveryFee,
        downpayment: lockedDownpayment,
        downpaymentMethod,
        freebiesSummary: !freebiesEdited.current
          ? (order.editSnapshot ? order.editSnapshot.freebiesSummary : order.freebiesSummary)
          : isNonLechonMode ? undefined
          : formatPromoOrderFreebiesSummary(
              isSplitMode ? 'MIXED_SPLIT' : promoPackageCode,
              isSplitMode ? buildSplitPromoLabel(promoSplits) : promoPackageLabel,
              isSplitMode
                ? buildSplitFreebiesConfig(freebiesConfig, promoSplits, wholeLechonCount, bellyItems, promosByCode)
                : freebiesConfig,
              wholeLechonCount,
              noFreebiesDiscountPerPig,
              bellyItems,
              isSplitMode ? undefined : selectedPromo?.includedItemsJson,
              isSplitMode ? undefined : selectedPromo?.seasonScope,
              isSplitMode ? undefined : selectedPromo ? Number(selectedPromo.discountAmount) : undefined,
              promosByCode,
            ),
        freebiesConfigJson: !freebiesEdited.current
          ? (order.editSnapshot ? order.editSnapshot.freebiesConfigJson : order.freebiesConfigJson)
          : isNonLechonMode || (wholeLechonCount === 0 && bellyItems.length === 0) ? undefined
          : JSON.stringify(
              isSplitMode
                ? buildSplitFreebiesConfig(freebiesConfig, promoSplits, wholeLechonCount, bellyItems, promosByCode)
                : normalizeFreebiesConfig(freebiesConfig, wholeLechonCount, bellyItems, promosByCode),
            ),
        promoPackageCode: promoEdited.current
          ? (isSplitMode ? 'MIXED_SPLIT' : (promoPackageCode ?? ''))
          : undefined,
        promoPackageLabel: promoEdited.current
          ? (isSplitMode ? buildSplitPromoLabel(promoSplits) : promoPackageLabel)
          : undefined,
        discount: effectiveDiscount,
        grandTotal,
        assignedRiderName: canAssignRiders ? assignedRiderName.trim() : undefined,
        ...orderItems,
      });

      if (onSaved) onSaved();

      onClose();
    } catch (err: unknown) {
      const axiosErr = err as {
        response?: { data?: { message?: string; title?: string; code?: string } | string };
        message?: string;
      };
      if (typeof axiosErr.response?.data === 'object' && axiosErr.response.data?.code === 'KitchenCapacityExceeded') {
        capacity.refresh();
      }
      const msg =
        typeof axiosErr.response?.data === 'string'
          ? axiosErr.response.data
          : axiosErr.response?.data?.message ||
            axiosErr.response?.data?.title ||
            axiosErr.message ||
            'Failed to update order.';
      setValidationError(msg);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.safeArea}>
        {/* Sticky Header */}
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.headerBadge}>
              ✏️ EDIT ORDER #{order?.orderReference || order?.id}
            </Text>
            <Text style={styles.headerSub}>
              Flexible Cart, Locked Cash • Recalculates kitchen clock
            </Text>
          </View>
          <Pressable style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>✕ Cancel</Text>
          </Pressable>
        </View>

        {validationError && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorBannerText}>⚠️ {validationError}</Text>
          </View>
        )}

        {blockingDuplicateOrders.length > 0 && (
          <View style={styles.duplicateWarningBanner}>
            <Text style={styles.duplicateWarningTitle}>
              🚨 POSSIBLE DUPLICATE ORDER DETECTED!
            </Text>
            {blockingDuplicateOrders.slice(0, 3).map((duplicate) => (
              <View key={duplicate.order.orderId} style={{ marginTop: 4 }}>
                <Text style={styles.duplicateWarningText}>
                  {duplicate.order.customerName || customerName || 'This customer'} already
                  has {duplicate.order.orderReference} for{' '}
                  {duplicate.order.targetDeliveryTime
                    ? new Date(duplicate.order.targetDeliveryTime).toLocaleDateString(
                        'en-PH',
                        { month: 'short', day: 'numeric', year: 'numeric' }
                      )
                    : 'an upcoming date'}{' '}
                  ({duplicate.order.itemsSummary}) encoded by {duplicate.order.createdBy}.
                </Text>
                <Text style={styles.duplicateCriteriaText}>
                  Matched criteria: {duplicate.matchingFactors.join(' • ')}
                </Text>
              </View>
            ))}
          </View>
        )}

        {sharedPhoneMatches.length > 0 && (
          <View style={styles.sharedPhoneBanner}>
            <Text style={styles.sharedPhoneTitle}>
              ℹ️ SHARED PHONE NUMBER ON THIS DATE
            </Text>
            {sharedPhoneMatches.slice(0, 3).map((duplicate) => (
              <View key={duplicate.order.orderId} style={{ marginTop: 5 }}>
                <Text style={styles.sharedPhoneText}>
                  Phone number {duplicate.matchedPhone || contactNumber.trim()} is already
                  used on Order #{String(duplicate.order.orderReference).replace(/^#/, '')}{' '}
                  under a different customer name (&quot;
                  {duplicate.order.customerName || 'Unknown customer'}&quot; •{' '}
                  {duplicate.order.itemsSummary}) for{' '}
                  {formatCalendarDateLabel(
                    duplicate.order.targetDeliveryDate ??
                      duplicate.order.targetDeliveryTime,
                  )}.
                </Text>
                <Text style={styles.sharedPhoneSubtitle}>
                  If this is a separate order using the same contact number, you may safely
                  proceed.
                </Text>
              </View>
            ))}
          </View>
        )}

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Draft Mode Toggle Card */}
          {repeatCustomerBooking && (
            <View style={styles.activeRepeatCustomerPill}>
              <Text style={styles.activeRepeatCustomerPillText}>
                ⭐ Repeat Customer • Active booking on{' '}
                {formatCalendarDateLabel(
                  repeatCustomerBooking.order.targetDeliveryDate ??
                    repeatCustomerBooking.order.targetDeliveryTime,
                )}
              </Text>
            </View>
          )}

          <View style={[styles.draftCard, isEffectiveDraft && styles.draftCardActive]}>
            <View style={styles.draftCardHeader}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.draftCardTitle}>
                  📝 Tentative Draft Inquiry (No Fixed Date/DP)
                </Text>
                <Text style={styles.draftCardSub}>
                  {isFinalizing
                    ? 'Turning OFF draft mode will finalize and lock this order into kitchen production'
                    : 'Pause kitchen clocks & freezer stock locks for tentative inquiries'}
                </Text>
              </View>
              <Switch
                value={isDraft}
                onValueChange={setIsDraft}
                disabled={isTimeTbd}
                trackColor={{ false: '#D1D5DB', true: '#C4B5FD' }}
                thumbColor={isEffectiveDraft ? '#7C3AED' : '#9CA3AF'}
              />
            </View>
            {isDraft && (
              <View style={styles.draftInfoCallout}>
                <Text style={styles.draftInfoCalloutText}>
                  Draft Mode Active: Kitchen schedules and freezer stock locks are paused. Date, venue, and pig size can be left blank until confirmed.
                </Text>
              </View>
            )}

          </View>

          <View style={styles.modeCard}>
            <Text style={styles.fieldLabel}>Order Mode</Text>
            <View style={styles.triModalRow}>
              <Pressable
                style={[styles.triSegment, !isNonLechonMode && styles.triSegmentActive]}
                onPress={() => handleOrderTypeChange(false)}
              >
                <Text style={[styles.triSegmentText, !isNonLechonMode && styles.triSegmentTextActive]}>
                  🐷 Whole / Belly Lechon
                </Text>
              </Pressable>
              <Pressable
                style={[styles.triSegment, isNonLechonMode && styles.triSegmentActive]}
                onPress={() => handleOrderTypeChange(true)}
              >
                <Text style={[styles.triSegmentText, isNonLechonMode && styles.triSegmentTextActive]}>
                  🍲 Non-Lechon / Extras Only
                </Text>
              </Pressable>
            </View>
          </View>

          {needsRoastSelection && <Text accessibilityRole="alert" style={styles.fieldLabel}>
            The saved lechon subtotal is ₱{order?.price.toLocaleString()}. Select the booked size to restore the roast line.
          </Text>}

          {/* Customer & Routing Section */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>👤 Customer &amp; Routing</Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Customer Full Name *</Text>
              <TextInput
                style={styles.textInput}
                value={customerName}
                onChangeText={setCustomerName}
                placeholder="Customer Full Name"
                placeholderTextColor="#A8A29E"
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Facebook / Messenger Name</Text>
              <TextInput
                style={styles.textInput}
                value={facebookName}
                onChangeText={setFacebookName}
                placeholder="FB / Messenger Name (for chat lookup)"
                placeholderTextColor="#A8A29E"
              />
            </View>

            <View style={styles.fieldGroup}>
              <View style={styles.contactLabelRow}>
                <Text style={styles.fieldLabel}>Mobile Number (CP #1) *</Text>
                {!showContactNumber2 && (
                  <Pressable
                    style={styles.addContactButton}
                    onPress={() => setShowContactNumber2(true)}
                  >
                    <Text style={styles.addContactButtonText}>+ Add CP #2</Text>
                  </Pressable>
                )}
              </View>
              <TextInput
                style={styles.textInput}
                keyboardType="phone-pad"
                value={contactNumber}
                onChangeText={setContactNumber}
                placeholder="09171234567"
                placeholderTextColor="#A8A29E"
              />
              {showContactNumber2 && (
                <View style={styles.secondaryContactWrap}>
                  <View style={styles.contactLabelRow}>
                    <Text style={styles.fieldLabel}>
                      Secondary Mobile Number (CP #2)
                    </Text>
                    <Pressable
                      style={styles.removeContactButton}
                      onPress={() => {
                        setContactNumber2('');
                        setShowContactNumber2(false);
                      }}
                    >
                      <Text style={styles.removeContactButtonText}>✕</Text>
                    </Pressable>
                  </View>
                  <TextInput
                    style={styles.textInput}
                    keyboardType="phone-pad"
                    value={contactNumber2}
                    onChangeText={setContactNumber2}
                    placeholder="09481234567"
                    placeholderTextColor="#A8A29E"
                  />
                </View>
              )}
            </View>

            {/* Source Pills */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Booking Source</Text>
              <View style={styles.pillsWrapRow}>
                {SOURCE_PILLS.map((pill) => {
                  const active = source === pill;
                  return (
                    <Pressable
                      key={pill}
                      style={[
                        styles.metaSelectChip,
                        active && styles.metaSelectChipActive,
                      ]}
                      onPress={() => setSource(pill)}
                    >
                      <Text
                        style={[
                          styles.metaSelectChipText,
                          active && styles.metaSelectChipTextActive,
                        ]}
                      >
                        {pill}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* EventType Pills */}
            {!isNonLechonMode && <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Event Type (Optional)</Text>
              <View style={styles.pillsWrapRow}>
                {EVENT_TYPE_PILLS.map((pill) => {
                  const active = eventType === pill.id;
                  return (
                    <Pressable
                      key={pill.id}
                      style={[
                        styles.metaSelectChip,
                        active && styles.metaSelectChipActive,
                      ]}
                      onPress={() => setEventType(active ? '' : pill.id)}
                    >
                      <Text
                        style={[
                          styles.metaSelectChipText,
                          active && styles.metaSelectChipTextActive,
                        ]}
                      >
                        {pill.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>}

            <AssistedByAdminField value={assistedByAdmin} onChange={(name) => {
              assistedByAdminEdited.current = true;
              setAssistedByAdmin(name);
            }} />

            {/* Fulfillment */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Fulfillment Mode</Text>
              <View style={styles.triModalRow}>
                <Pressable
                  style={[
                    styles.triSegment,
                    fulfillment === 1 && styles.triSegmentActive,
                  ]}
                  onPress={() => handleSelectFulfillment(1)}
                >
                  <Text
                    style={[
                      styles.triSegmentText,
                      fulfillment === 1 && styles.triSegmentTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    🚗 Delivery
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.triSegment,
                    fulfillment === 0 && styles.triSegmentActive,
                  ]}
                  onPress={() => handleSelectFulfillment(0)}
                >
                  <Text
                    style={[
                      styles.triSegmentText,
                      fulfillment === 0 && styles.triSegmentTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    🏪 Pickup
                  </Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.triSegment,
                    fulfillment === 2 && styles.triSegmentActive,
                  ]}
                  onPress={() => handleSelectFulfillment(2)}
                >
                  <Text
                    style={[
                      styles.triSegmentText,
                      fulfillment === 2 && styles.triSegmentTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    📦 Lalamove
                  </Text>
                </Pressable>
              </View>
            </View>

            {fulfillment === 1 && canAssignRiders && (
              <View style={styles.riderAssignmentField}>
                <Text style={styles.fieldLabel}>Assigned Rider</Text>
                <View style={styles.riderChoiceWrap}>
                  {registeredRiders.filter((rider) => rider.isActive).map((rider) => (
                    <Pressable
                      key={rider.id}
                      style={[
                        styles.riderChoice,
                        assignedRiderName === rider.fullName && styles.riderChoiceActive,
                      ]}
                      onPress={() => setAssignedRiderName(rider.fullName)}
                    >
                      <Text style={styles.riderChoiceText}>{rider.fullName}</Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput
                  style={styles.textInput}
                  value={assignedRiderName}
                  onChangeText={setAssignedRiderName}
                  placeholder="Select or type a custom rider name"
                  placeholderTextColor="#A8A29E"
                />
              </View>
            )}

            {/* Address */}

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Delivery Address</Text>
              <TextInput
                style={[styles.textInput, styles.multilineInput]}
                multiline
                numberOfLines={2}
                value={deliveryAddress}
                onChangeText={setDeliveryAddress}
                placeholder="Full delivery address"
                placeholderTextColor="#A8A29E"
              />
            </View>

            {/* Landmark */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Landmark / Rider Guide</Text>
              <TextInput
                style={styles.textInput}
                value={landmark}
                onChangeText={setLandmark}
                placeholder="e.g., Tapat ng Shell, Dilaw na gate"
                placeholderTextColor="#A8A29E"
              />
            </View>

            {/* Target Date & Time */}
            <View style={styles.scheduleHeaderRow}>
              <Text style={styles.fieldLabel}>
                {fulfillment === 2
                  ? 'Expected Customer / Serving Date & Time'
                  : 'Target Date & Time'}
              </Text>
              <View style={styles.timeTbdToggle}>
                <Text style={styles.timeTbdToggleText}>🕒 Time TBD</Text>
                <Switch
                  value={isTimeTbd}
                  onValueChange={(value) => {
                    targetEdited.current = true;
                    setDepartureEdited(true);
                    setIsTimeTbd(value);
                    if (value) {
                      setIsDraft(true);
                      setRiderDepartureTimeStr('');
                    }
                  }}
                  trackColor={{ false: '#D1D5DB', true: '#F59E0B' }}
                  thumbColor={isTimeTbd ? '#FFFBEB' : '#FAFAF9'}
                />
              </View>
            </View>
            <View style={[styles.twoColRow, { alignItems: 'flex-start', gap: 12 }]}>
              <View style={styles.colHalf}>
                <Text style={styles.fieldLabel} numberOfLines={1}>Date (YYYY-MM-DD)</Text>
                <TextInput
                  style={styles.textInput}
                  value={targetDate}
                  onChangeText={(value) => handleTargetChange(value, targetTime, targetPeriod)}
                  onEndEditing={() => setTargetDate(normalizeDateInput(targetDate))}
                  placeholder="2026-10-25"
                  placeholderTextColor="#A8A29E"
                />
              </View>
              <View style={styles.colHalf}>
                <Text style={styles.fieldLabel}>Target Time (hh:mm)</Text>
                <View style={styles.riderTimeRow}>
                  <TextInput
                    style={[styles.textInput, styles.riderTimeInput, isTimeTbd && styles.lockedInput]}
                    editable={!isTimeTbd}
                    value={isTimeTbd ? '' : targetTime}
                    onChangeText={(value) => handleTargetChange(targetDate, value, targetPeriod)}
                    placeholder={isTimeTbd ? 'TBD' : '11:30'}
                    placeholderTextColor="#A8A29E"
                  />
                  {!isTimeTbd && <View style={styles.meridiemRow}>
                    {(['AM', 'PM'] as Meridiem[]).map((period) => (
                      <Pressable
                        key={period}
                        style={[styles.meridiemButton, targetPeriod === period && styles.meridiemButtonActive]}
                        onPress={() => handleTargetChange(targetDate, targetTime, period)}
                      >
                        <Text style={[styles.meridiemButtonText, targetPeriod === period && styles.meridiemButtonTextActive]}>{period}</Text>
                      </Pressable>
                    ))}
                  </View>}
                </View>
              </View>
            </View>
            {hasPastDeliveryDate && (
              <View style={styles.pastDateWarningCard}>
                <Text style={styles.pastDateWarningText}>
                  ⚠️ PAST DATE DETECTED: The selected date ({formatCalendarDateLabel(targetDate)})
                  {' '}is in the past! It will not appear in Upcoming or Tomorrow tabs.
                </Text>
                <View style={styles.pastDateActionRow}>
                  {selectedDeliveryYear !== null &&
                    selectedDeliveryYear < currentPhilippineYear && (
                      <Pressable
                        style={styles.pastDateFixButton}
                        onPress={() =>
                          handleTargetChange(
                            fixDeliveryDateYear(targetDate, currentPhilippineYear),
                            targetTime,
                            targetPeriod,
                          )
                        }
                      >
                        <Text style={styles.pastDateFixButtonText}>
                          📅 Fix Year to {currentPhilippineYear}
                        </Text>
                      </Pressable>
                    )}
                  <Pressable
                    style={styles.pastDateTodayButton}
                    onPress={() => handleTargetChange(getPhilippineTodayDate(), targetTime, targetPeriod)}
                  >
                    <Text style={styles.pastDateTodayButtonText}>📅 Set to Today</Text>
                  </Pressable>
                </View>
              </View>
            )}
            {!isTimeTbd && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.timePresetRow}>
              {TIME_PRESET_CHIPS.map((slot) => {
                const active = targetTime === slot.time && targetPeriod === slot.period;
                return (
                  <Pressable
                    key={slot.label}
                    style={[styles.timeSlotChip, active && styles.timeSlotChipActive]}
                    onPress={() => handleTargetChange(targetDate, slot.time, slot.period)}
                  >
                    <Text style={[styles.timeSlotChipText, active && styles.timeSlotChipTextActive]}>{slot.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>}

            {/* Rider Departure Time & Nudge Pills */}
            {!isNonLechonMode && <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>
                {fulfillment === 2
                  ? '📦 Lalamove Pickup Time (Kitchen Anchor)'
                  : '🛵 Rider Departure Time (Kitchen Anchor)'}{' '}
                {fulfillment === 0 ? '(Pickup Locked)' : ''}
              </Text>
              <View style={styles.riderTimeRow}>
                <TextInput
                  style={[
                    styles.textInput,
                    styles.riderTimeInput,
                    (fulfillment === 0 || isTimeTbd) && styles.lockedInput,
                  ]}
                  editable={fulfillment !== 0 && !isTimeTbd}
                  value={riderDepartureTimeStr}
                  onChangeText={(value) => {
                    setDepartureEdited(true);
                    setRiderDepartureTimeStr(value);
                  }}
                  placeholder={isTimeTbd ? 'TBD' : '11:00'}
                  placeholderTextColor="#A8A29E"
                />
                {!isTimeTbd && <View style={styles.meridiemRow}>
                  {(['AM', 'PM'] as Meridiem[]).map((period) => {
                    const activePeriod = riderDeparturePeriod;
                    return (
                      <Pressable
                        key={period}
                        disabled={fulfillment === 0}
                        style={[styles.meridiemButton, activePeriod === period && styles.meridiemButtonActive]}
                        onPress={() => {
                          setDepartureEdited(true);
                          setRiderDeparturePeriod(period);
                        }}
                      >
                        <Text style={[styles.meridiemButtonText, activePeriod === period && styles.meridiemButtonTextActive]}>{period}</Text>
                      </Pressable>
                    );
                  })}
                </View>}
              </View>
              {fulfillment !== 0 && !isTimeTbd && (
                <View style={styles.pillsWrapRow}>
                  {RIDER_DEPARTURE_NUDGE_PILLS.map((nudge) => (
                    <Pressable
                      key={nudge.label}
                      style={styles.nudgeChip}
                      onPress={() => handleApplyNudgeOffset(nudge.minutes)}
                    >
                      <Text style={styles.nudgeChipText}>{nudge.label}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>}

            <ScheduleGuardWarning warning={scheduleWarning} onSwitch={(fix) => applyCapacitySlot({
              targetTime: fix.targetDeliveryTime, riderDepartureTime: fix.riderDepartureTime,
              date: fix.targetDeliveryTime.slice(0, 10), batchCode: null, label: fix.label,
            })} />
            {capacityEnabled && <KitchenCapacityField
              capacity={capacity}
              isOwner={isOwner}
              onPickBatch={pickCapacityBatch}
              onPickSuggestion={applyCapacitySlot}
            />}

            {/* Kitchen & Prep Instructions */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>
                Kitchen &amp; Prep Instructions (e.g., Walang dinuguan, Print shoutout)
              </Text>
              <TextInput
                style={[styles.textInput, styles.multilineInput]}
                multiline
                numberOfLines={2}
                value={remarks}
                onChangeText={setRemarks}
                placeholder="Kitchen & Prep Instructions (e.g., Walang dinuguan, Print shoutout)"
                placeholderTextColor="#A8A29E"
              />
            </View>
          </View>

          {/* Flexible Cart Section */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>🛒 Flexible Order Cart</Text>

            <View style={styles.searchInputWrap}>
              <Text style={styles.searchIcon}>🔍</Text>
              <TextInput
                style={styles.itemSearchInput}
                placeholder="Search size or add-on..."
                placeholderTextColor="#A8A29E"
                value={itemSearchQuery}
                onChangeText={setItemSearchQuery}
              />
              {itemSearchQuery.trim().length > 0 && (
                <Pressable onPress={() => setItemSearchQuery('')}>
                  <Text style={styles.searchClearBtnText}>✕</Text>
                </Pressable>
              )}
            </View>

            {itemSearchQuery.trim().length > 0 && (
              <View style={styles.suggestionsCard}>
                {searchSuggestions.map((cat) => (
                  <View key={cat.id} style={styles.suggestionRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.suggestionName}>
                        {cat.name} • ₱{cat.basePrice.toLocaleString()}
                      </Text>
                    </View>
                    <Pressable
                      style={styles.suggestionAddBtn}
                      onPress={() => {
                        addItemToCart(cat);
                        setItemSearchQuery('');
                      }}
                    >
                      <Text style={styles.suggestionAddBtnText}>+ Add</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}

            <View style={styles.categoryPillsRow}>
              {!isNonLechonMode && <>
              <Pressable
                style={styles.categoryPill}
                onPress={() => setActiveCategoryFilter('whole')}
              >
                <Text style={styles.categoryPillLabel}>🐖 Whole Lechon</Text>
              </Pressable>
              <Pressable
                style={styles.categoryPill}
                onPress={() => setActiveCategoryFilter('belly')}
              >
                <Text style={styles.categoryPillLabel}>🥓 Lechon Belly</Text>
              </Pressable>
              </>}
              <Pressable
                style={styles.categoryPill}
                onPress={() => setActiveCategoryFilter('addon')}
              >
                <Text style={styles.categoryPillLabel}>🥫 Add-Ons</Text>
              </Pressable>
            </View>

            {isCatalogLoading ? (
              <ActivityIndicator color="#C81E1E" size="small" />
            ) : (
              <View style={styles.activeCartList}>
                {cartItems.map((item, index) => (
                  <View key={`${item.itemCategoryId}-${index}`} style={styles.activeCartItemCard}>
                    <View style={styles.activeCartTopRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.activeCartItemName}>{item.name}</Text>
                        <Text style={styles.activeCartUnitCaption}>
                          ₱{item.unitPrice.toLocaleString()} each
                        </Text>
                      </View>
                      <Text style={styles.activeCartLineTotal}>
                        ₱{Math.round(item.unitPrice * item.quantity).toLocaleString('en-US')}
                      </Text>
                    </View>
                    <View style={styles.activeCartBottomRow}>
                      <View style={styles.stepperBox}>
                        <Pressable
                          style={styles.stepperBtn}
                          onPress={() => updateCartItemQuantity(index, -1)}
                        >
                          <Text style={styles.stepperBtnText}>−</Text>
                        </Pressable>
                        <Text style={styles.stepperQtyText}>{item.quantity}</Text>
                        <Pressable
                          style={[styles.stepperBtn, styles.stepperBtnPlus]}
                          onPress={() => updateCartItemQuantity(index, 1)}
                        >
                          <Text style={styles.stepperBtnPlusText}>+</Text>
                        </Pressable>
                      </View>
                      <Pressable
                        style={styles.removeCartItemBtn}
                        onPress={() => removeCartItem(index)}
                      >
                        <Text style={styles.removeCartItemBtnText}>🗑️ Remove</Text>
                      </Pressable>
                    </View>
                    {(() => {
                      if (!isOwner || !item.isRoast) return null;
                      const bookedCategory = categories.find((c) => c.id === item.itemCategoryId);
                      const bookedSizeName = bookedCategory?.name || item.name || 'Booked';
                      const isUpgradeActive = Boolean(item.fulfilledItemCategoryId && item.fulfilledItemCategoryId !== item.itemCategoryId);
                      const isExpanded = expandedUpgradeIndices[index] ?? isUpgradeActive;
                      const currentMode = upgradeMode[index] ?? 'single';

                      if (!isExpanded) {
                        return (
                          <View style={{ marginTop: 8 }}>
                            <Pressable
                              style={styles.expandUpgradeLink}
                              onPress={() => setExpandedUpgradeIndices((prev) => ({ ...prev, [index]: true }))}
                            >
                              <Text style={styles.expandUpgradeLinkText}>🔄 Free Stock Upgrade</Text>
                            </Pressable>
                          </View>
                        );
                      }

                      return (
                        <View style={{ marginTop: 10, gap: 8, borderTopWidth: 1, borderTopColor: '#EEF2FF', paddingTop: 8 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Text style={styles.fieldLabel}>🔄 Fulfill from Freezer Stock</Text>
                            <Pressable
                              style={styles.resetUpgradeBtn}
                              onPress={() => {
                                updateFulfilledCategory(index, null);
                                setExpandedUpgradeIndices((prev) => ({ ...prev, [index]: false }));
                              }}
                            >
                              <Text style={styles.resetUpgradeBtnText}>✕ Reset / Booked</Text>
                            </Pressable>
                          </View>

                          {/* Multi-pig prompt when quantity > 1 */}
                          {item.quantity > 1 && (
                            <View style={styles.multiPigPromptBox}>
                              <Text style={styles.multiPigPromptText}>
                                Order has {item.quantity}x {bookedSizeName}. How many to upgrade?
                              </Text>
                              <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
                                <Pressable
                                  style={[
                                    styles.multiPigPill,
                                    currentMode === 'single' && styles.multiPigPillActive,
                                  ]}
                                  onPress={() => setUpgradeMode((prev) => ({ ...prev, [index]: 'single' }))}
                                >
                                  <Text
                                    style={[
                                      styles.multiPigPillText,
                                      currentMode === 'single' && styles.multiPigPillTextActive,
                                    ]}
                                  >
                                    Upgrade 1 Pig
                                  </Text>
                                </Pressable>
                                <Pressable
                                  style={[
                                    styles.multiPigPill,
                                    currentMode === 'all' && styles.multiPigPillActive,
                                  ]}
                                  onPress={() => setUpgradeMode((prev) => ({ ...prev, [index]: 'all' }))}
                                >
                                  <Text
                                    style={[
                                      styles.multiPigPillText,
                                      currentMode === 'all' && styles.multiPigPillTextActive,
                                    ]}
                                  >
                                    Upgrade All {item.quantity}
                                  </Text>
                                </Pressable>
                              </View>
                            </View>
                          )}

                          <ScrollView
                            horizontal={true}
                            showsHorizontalScrollIndicator={false}
                            contentContainerStyle={{ paddingHorizontal: 4, alignItems: 'center' }}
                          >
                            <Pressable
                              style={[
                                {
                                  paddingHorizontal: 12,
                                  paddingVertical: 8,
                                  borderRadius: 8,
                                  marginRight: 8,
                                  flexShrink: 0,
                                  justifyContent: 'center',
                                  alignItems: 'center',
                                  borderWidth: 1,
                                },
                                !item.fulfilledItemCategoryId
                                  ? { backgroundColor: '#4F46E5', borderColor: '#4338CA' }
                                  : { backgroundColor: '#FFFFFF', borderColor: '#D1D5DB' },
                              ]}
                              onPress={() => handleUpgradeSelect(index, null)}
                            >
                              <Text
                                style={[
                                  { fontSize: 12 },
                                  !item.fulfilledItemCategoryId
                                    ? { color: '#FFFFFF', fontWeight: '700' }
                                    : { color: '#4B5563', fontWeight: '600' },
                                ]}
                              >
                                {!item.fulfilledItemCategoryId ? `✓ Same as Booked (${bookedSizeName})` : `Same as Booked (${bookedSizeName})`}
                              </Text>
                            </Pressable>
                            {categories
                              .filter(
                                (category) =>
                                  category.minimumWeightKg > 0 &&
                                  category.id !== item.itemCategoryId
                              )
                              .map((category) => {
                                const isSelected = item.fulfilledItemCategoryId === category.id;
                                return (
                                  <Pressable
                                    key={category.id}
                                    style={[
                                      {
                                        paddingHorizontal: 12,
                                        paddingVertical: 8,
                                        borderRadius: 8,
                                        marginRight: 8,
                                        flexShrink: 0,
                                        justifyContent: 'center',
                                        alignItems: 'center',
                                        borderWidth: 1,
                                      },
                                      isSelected
                                        ? { backgroundColor: '#4F46E5', borderColor: '#4338CA' }
                                        : { backgroundColor: '#FFFFFF', borderColor: '#D1D5DB' },
                                    ]}
                                    onPress={() => handleUpgradeSelect(index, category.id)}
                                  >
                                    <Text
                                      style={[
                                        { fontSize: 12 },
                                        isSelected
                                          ? { color: '#FFFFFF', fontWeight: '700' }
                                          : { color: '#4B5563', fontWeight: '600' },
                                      ]}
                                    >
                                      {isSelected ? `✓ ${category.name} (Upgrade)` : `${category.name} (Upgrade)`}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                          </ScrollView>
                          {item.fulfilledItemCategoryId ? (
                            (() => {
                              const selectedCat = categories.find((c) => c.id === item.fulfilledItemCategoryId);
                              const selectedCategoryName = selectedCat ? `${selectedCat.name} (${selectedCat.minimumWeightKg}-${selectedCat.maximumWeightKg}kg)` : 'Freezer Stock';
                              return (
                                <Text style={{ color: '#047857', fontWeight: '700', fontSize: 11 }}>
                                  🔄 Fulfilling with {selectedCategoryName} from Freezer • Booked price locked at ₱{Math.round(item.unitPrice).toLocaleString('en-US')}
                                </Text>
                              );
                            })()
                          ) : null}
                        </View>
                      );
                    })()}
                  </View>
                ))}
              </View>
            )}
            {!isNonLechonMode && (
              <>
                <PromoPackageSelector
                  date={normalizeDateInput(targetDate)}
                  wholePigCount={wholeLechonCount}
                  promos={availablePromos}
                  selectedCode={promoPackageCode}
                  savedFallbackLabel={promoPackageLabel}
                  isLoading={promosLoading}
                  rawInnards={freebiesConfig.rawInnards}
                  onSelect={applyPromoPackage}
                  onToggleRawInnards={togglePromoRawInnards}
                  allowLegacyUnselected={!promoPackageCode || isLegacyVirtualPromo}
                  promoCounts={freebiesConfig.promoCounts}
                  promoCustomized={freebiesConfig.promoCustomized}
                  onPromoCountsChange={handlePromoCountsChange}
                  isSplitMode={isSplitMode}
                  splitRows={promoSplits}
                  onToggleSplitMode={handleToggleSplitMode}
                  onSplitRowsChange={handleSplitRowsChange}
                />
                <FreebiesSelector
                  wholePigCount={wholeLechonCount}
                  bellyItems={bellyItems}
                  noFreebiesDiscountPerPig={noFreebiesDiscountPerPig}
                  config={freebiesConfig}
                  onChange={handleFreebiesChange}
                  hideWholeLechon={wholeLechonCount > 0}
                  preserveBellyHydration
                />
              </>
            )}
          </View>

          {/* Financials Section */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              💰 Financials (Locked Cash Rule)
            </Text>

            {/* Row 1: Transit Pricing (2 columns, shown when Delivery) */}
            {fulfillment === 1 && (
              <View style={{ marginBottom: 12 }}>
                <View style={[styles.twoColRow, { alignItems: 'flex-start', gap: 12 }]}>
                  <View style={styles.colHalf}>
                    <Text style={styles.fieldLabel} numberOfLines={1}>
                      Est. Distance (KM)
                    </Text>
                    <TextInput
                      style={styles.textInput}
                      keyboardType="numeric"
                      placeholder="e.g., 5"
                      placeholderTextColor="#A8A29E"
                      value={distanceKm}
                      onChangeText={handleDistanceChange}
                    />
                  </View>

                  <View style={styles.colHalf}>
                    <Text style={styles.fieldLabel} numberOfLines={1}>
                      Delivery Fee (₱)
                    </Text>
                    <TextInput
                      style={styles.textInput}
                      keyboardType="numeric"
                      value={deliveryFee}
                      onChangeText={setDeliveryFee}
                    />
                  </View>
                </View>

                <Text style={{ fontSize: 11, color: '#78716C', marginTop: 4, marginLeft: 2 }}>
                  Rate: ₱{baseFare} base + ₱{ratePerKm}/km
                </Text>
              </View>
            )}

            {/* Row 2: Courtesy Discount (Full width) */}
            <View style={{ marginBottom: 12 }}>
              <Text style={styles.fieldLabel} numberOfLines={1}>
                Courtesy Discount (₱)
              </Text>
              <TextInput
                style={styles.textInput}
                keyboardType="numeric"
                placeholder="0"
                placeholderTextColor="#A8A29E"
                value={discount}
                onChangeText={setDiscount}
              />
            </View>

            {/* Row 3: Locked Downpayment Banner (Full width read-only) */}
            <View
              style={{
                backgroundColor: '#F5F5F4',
                borderColor: '#E7E5E4',
                borderWidth: 1,
                borderRadius: 12,
                padding: 14,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '700',
                    color: '#1C1917',
                  }}
                >
                  🔒 Downpayment / Total Paid (Locked)
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    color: '#78716C',
                    marginTop: 2,
                  }}
                >
                  Log or void payments via Order Dossier
                </Text>
              </View>

              <View style={{ alignItems: 'flex-end' }}>
                <Text
                  style={{
                    fontSize: 16,
                    fontWeight: '800',
                    color: '#1C1917',
                    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
                  }}
                >
                  ₱{lockedDownpayment.toLocaleString()}
                </Text>
                <View
                  style={{
                    backgroundColor: lockedDownpayment > 0 ? '#E7E5E4' : '#FEE2E2',
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 6,
                    marginTop: 4,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color: lockedDownpayment > 0 ? '#44403C' : '#991B1B',
                    }}
                  >
                    {lockedDownpayment > 0
                      ? downpaymentMethod && downpaymentMethod !== 'None'
                        ? downpaymentMethod
                        : 'GCash'
                      : 'Unpaid'}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </ScrollView>

        {/* Sticky Footer */}
        <View style={styles.stickyFooter}>
          <View style={styles.footerTopRow}>
            <Text style={styles.footerStatText}>
              Grand Total: ₱{grandTotal.toLocaleString()}
            </Text>
            <Text
              style={[
                styles.footerBalanceText,
                smartBalance < 0
                  ? styles.refundText
                  : smartBalance === 0
                  ? styles.settledText
                  : styles.dueText,
              ]}
            >
              {smartBalance < 0
                ? `⚠️ Refund Due: ₱${Math.abs(smartBalance).toLocaleString()}`
                : `Balance Due: ₱${smartBalance.toLocaleString()}`}
            </Text>
          </View>

          <Pressable
            style={[
              styles.saveBtn,
              isEffectiveDraft && styles.saveDraftBtn,
              isFinalizing && styles.saveFinalizeBtn,
              (updateOrderMutation.isPending || capacity.isBlocked || capacity.isChecking) && styles.disabledBtn,
            ]}
            disabled={updateOrderMutation.isPending || capacity.isBlocked || capacity.isChecking}
            onPress={handleSaveChanges}
          >
            {updateOrderMutation.isPending ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.saveBtnText}>
                {isFinalizing
                  ? '🔒 Finalize & Lock Order'
                  : isEffectiveDraft
                  ? '💾 Save Draft Changes'
                  : '💾 Save Order Changes'}
              </Text>
            )}
          </Pressable>
        </View>

        {/* Category Sheet Modal */}
        <Modal
          visible={Boolean(activeCategoryFilter)}
          transparent
          animationType="slide"
          onRequestClose={() => setActiveCategoryFilter(null)}
        >
          <View style={styles.sheetModalBackdrop}>
            <View style={styles.sheetModalContainer}>
              <View style={styles.sheetModalHeader}>
                <Text style={styles.sheetModalTitle}>
                  {modalCategoryData?.title}
                </Text>
                <Pressable onPress={() => setActiveCategoryFilter(null)}>
                  <Text style={styles.closeBtnText}>✕</Text>
                </Pressable>
              </View>
              <ScrollView style={{ maxHeight: 340, marginVertical: 10 }}>
                {modalCategoryData?.items.map((cat) => {
                  const inCart = cartItems.find(
                    (i) => i.itemCategoryId === cat.id
                  );
                  const avail = stockByCategoryId[cat.id]?.available ?? 0;
                  return (
                    <View key={cat.id} style={styles.sheetItemCard}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.activeCartItemName}>{cat.name}</Text>
                        <Text style={styles.activeCartUnitCaption}>
                          ₱{cat.basePrice.toLocaleString()} • {avail} avail
                        </Text>
                      </View>
                      <Pressable
                        style={styles.suggestionAddBtn}
                        onPress={() => addItemToCart(cat)}
                      >
                        <Text style={styles.suggestionAddBtnText}>
                          {inCart ? `+ Add (${inCart.quantity})` : '+ Add'}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
              <Pressable
                style={styles.saveBtn}
                onPress={() => setActiveCategoryFilter(null)}
              >
                <Text style={styles.saveBtnText}>Done</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  activeRepeatCustomerPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 12,
  },
  activeRepeatCustomerPillText: {
    color: '#92400E',
    fontSize: 11,
    fontWeight: '800',
  },
  duplicateWarningBanner: {
    backgroundColor: '#FFF1F2',
    borderWidth: 2,
    borderColor: '#E11D48',
    padding: 11,
  },
  duplicateWarningTitle: {
    color: '#9F1239',
    fontSize: 12,
    fontWeight: '900',
    marginBottom: 3,
  },
  duplicateWarningText: {
    color: '#881337',
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
  },
  duplicateCriteriaText: {
    color: '#9F1239',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2,
  },
  sharedPhoneBanner: {
    backgroundColor: '#FFFBEB',
    borderWidth: 2,
    borderColor: '#F59E0B',
    padding: 11,
  },
  sharedPhoneTitle: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '900',
    marginBottom: 3,
  },
  sharedPhoneText: {
    color: '#78350F',
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '700',
  },
  sharedPhoneSubtitle: {
    color: '#A16207',
    fontSize: 10.5,
    lineHeight: 15,
    fontWeight: '700',
    marginTop: 4,
  },
  pastDateWarningCard: {
    backgroundColor: '#FFF7ED',
    borderColor: '#EA580C',
    borderWidth: 2,
    borderRadius: 12,
    padding: 12,
    marginTop: 10,
    gap: 10,
  },
  pastDateWarningText: {
    color: '#9A3412',
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '900',
  },
  pastDateActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pastDateFixButton: {
    backgroundColor: '#C2410C',
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  pastDateFixButtonText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
  },
  pastDateTodayButton: {
    backgroundColor: '#FFFFFF',
    borderColor: '#FB923C',
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  pastDateTodayButtonText: {
    color: '#9A3412',
    fontSize: 11,
    fontWeight: '900',
  },
  safeArea: {
    flex: 1,
    backgroundColor: '#FAF6F4',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#181312',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerBadge: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FBBF24',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  headerSub: {
    fontSize: 11,
    color: '#A8A29E',
    marginTop: 2,
  },
  closeBtn: {
    backgroundColor: '#2E2320',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  closeBtnText: {
    color: '#E7E5E4',
    fontSize: 12,
    fontWeight: '700',
  },
  errorBanner: {
    backgroundColor: '#FFE4E6',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#FDA4AF',
  },
  errorBannerText: {
    color: '#9F1239',
    fontSize: 12,
    fontWeight: '700',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 32,
    gap: 14,
  },
  draftCard: {
    backgroundColor: '#F5F3FF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#DDD6FE',
    gap: 10,
  },
  draftCardActive: {
    borderColor: '#8B5CF6',
    backgroundColor: '#EDE9FE',
  },
  draftCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  draftCardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#6D28D9',
  },
  draftCardSub: {
    fontSize: 11,
    color: '#7C3AED',
    marginTop: 2,
  },
  draftInfoCallout: {
    backgroundColor: '#DDD6FE',
    borderRadius: 8,
    padding: 10,
  },
  draftInfoCalloutText: {
    fontSize: 11,
    color: '#5B21B6',
    fontWeight: '600',
    lineHeight: 16,
  },
  modeCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    gap: 8,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    gap: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
  },
  fieldGroup: {
    gap: 6,
  },
  riderAssignmentField: {
    gap: 7,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    backgroundColor: '#EFF6FF',
    borderRadius: 10,
    padding: 10,
  },
  riderChoiceWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  riderChoice: {
    borderWidth: 1,
    borderColor: '#BFDBFE',
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  riderChoiceActive: { borderColor: '#2563EB', backgroundColor: '#DBEAFE' },
  riderChoiceText: { color: '#1E40AF', fontSize: 10, fontWeight: '700' },

  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  contactLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  addContactButton: {
    borderWidth: 1,
    borderColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  addContactButtonText: {
    color: '#92400E',
    fontSize: 10,
    fontWeight: '800',
  },
  secondaryContactWrap: {
    gap: 6,
    marginTop: 4,
  },
  removeContactButton: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FDA4AF',
  },
  removeContactButtonText: {
    color: '#BE123C',
    fontSize: 12,
    fontWeight: '900',
  },
  textInput: {
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1C1917',
  },
  lockedInput: {
    backgroundColor: '#E7E5E4',
    color: '#78716C',
  },
  multilineInput: {
    minHeight: 54,
    textAlignVertical: 'top',
  },
  pillsWrapRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaSelectChip: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  metaSelectChipActive: {
    backgroundColor: '#181312',
    borderColor: '#181312',
  },
  metaSelectChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#44403C',
  },
  metaSelectChipTextActive: {
    color: '#FBBF24',
  },
  nudgeChip: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  nudgeChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#92400E',
  },
  triModalRow: {
    flexDirection: 'row',
    gap: 8,
  },
  triSegment: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  triSegmentActive: {
    backgroundColor: '#181312',
    borderColor: '#181312',
  },
  triSegmentText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534E',
    textAlign: 'center',
  },
  triSegmentTextActive: {
    color: '#FBBF24',
  },
  scheduleHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  timeTbdToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timeTbdToggleText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#92400E',
  },
  riderTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  riderTimeInput: {
    flex: 1,
  },
  meridiemRow: {
    flexDirection: 'row',
    gap: 3,
  },
  meridiemButton: {
    paddingHorizontal: 7,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    backgroundColor: '#F5F5F4',
  },
  meridiemButtonActive: {
    backgroundColor: '#181312',
    borderColor: '#181312',
  },
  meridiemButtonText: {
    color: '#57534E',
    fontSize: 10,
    fontWeight: '800',
  },
  meridiemButtonTextActive: {
    color: '#FBBF24',
  },
  timePresetRow: {
    gap: 6,
    paddingVertical: 4,
  },
  timeSlotChip: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  timeSlotChipActive: {
    backgroundColor: '#C81E1E',
    borderColor: '#C81E1E',
  },
  timeSlotChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#44403C',
  },
  timeSlotChipTextActive: {
    color: '#FFFFFF',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  colHalf: {
    flex: 1,
    gap: 6,
  },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 10,
    paddingHorizontal: 10,
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 6,
  },
  itemSearchInput: {
    flex: 1,
    paddingVertical: 9,
    fontSize: 13,
    color: '#1C1917',
  },
  searchClearBtnText: {
    fontSize: 13,
    color: '#78716C',
    fontWeight: '800',
    padding: 4,
  },
  suggestionsCard: {
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 10,
    padding: 6,
    gap: 4,
  },
  suggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 8,
  },
  suggestionName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1C1917',
  },
  suggestionAddBtn: {
    backgroundColor: '#181312',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  suggestionAddBtnText: {
    color: '#FBBF24',
    fontSize: 11,
    fontWeight: '800',
  },
  categoryPillsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  categoryPill: {
    flex: 1,
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  categoryPillLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#44403C',
  },
  activeCartList: {
    gap: 8,
  },
  activeCartItemCard: {
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  activeCartTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  activeCartItemName: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1C1917',
  },
  activeCartUnitCaption: {
    fontSize: 11,
    color: '#78716C',
  },
  activeCartLineTotal: {
    fontSize: 14,
    fontWeight: '800',
    color: '#C81E1E',
  },
  activeCartBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stepperBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepperBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#E7E5E4',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnPlus: {
    backgroundColor: '#181312',
  },
  stepperBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1C1917',
  },
  stepperBtnPlusText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FBBF24',
  },
  stepperQtyText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1C1917',
    minWidth: 18,
    textAlign: 'center',
  },
  removeCartItemBtn: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  removeCartItemBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#991B1B',
  },
  expandUpgradeLink: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: '#EEF2FF',
    alignSelf: 'flex-start',
  },
  expandUpgradeLinkText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4F46E5',
  },
  resetUpgradeBtn: {
    paddingVertical: 2,
    paddingHorizontal: 6,
  },
  resetUpgradeBtnText: {
    fontSize: 11,
    color: '#6B7280',
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  multiPigPromptBox: {
    backgroundColor: '#EEF2FF',
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  multiPigPromptText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E1B4B',
  },
  multiPigPill: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  multiPigPillActive: {
    backgroundColor: '#4F46E5',
    borderColor: '#4338CA',
  },
  multiPigPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#374151',
  },
  multiPigPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  stickyFooter: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#D6D3D1',
    padding: 14,
    gap: 8,
  },
  footerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  footerStatText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1C1917',
  },
  footerBalanceText: {
    fontSize: 14,
    fontWeight: '800',
  },
  dueText: {
    color: '#DC2626',
  },
  settledText: {
    color: '#047857',
  },
  refundText: {
    color: '#D97706',
  },
  saveBtn: {
    backgroundColor: '#C81E1E',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveDraftBtn: {
    backgroundColor: '#7C3AED',
  },
  saveFinalizeBtn: {
    backgroundColor: '#16A34A',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  disabledBtn: {
    opacity: 0.55,
  },
  sheetModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(24, 19, 18, 0.72)',
    justifyContent: 'flex-end',
  },
  sheetModalContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
  },
  sheetModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
  },
  sheetModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1C1917',
  },
  sheetItemCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F5F4',
  },
});
