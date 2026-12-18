import { hasRole, roleAccess } from "../../utils/roles";
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Modal,
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  ActivityIndicator,
  Linking,
  Alert,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import {
  useOrderDetails,
  useOrderAuditLogs,
  useRecordManualPaymentMutation,
  useVoidPaymentMutation,
  useCancelOrderMutation,
  useConfirmOwnerOrderMutation,
  OrderDirectoryDto,
  PaymentLogDto,
} from '../../hooks/useOrders';
import { useUpdateCustomerNotesMutation } from '../../hooks/usePos';
import { parsePromoItems, usePromoCatalog } from '../../hooks/usePromos';
import { generateBookingConfirmation } from '../../utils/messengerTemplates';
import EditOrderModal from './EditOrderModal';
import { QuickAssistedAdmin } from './AssistedByAdminField';
import { useAuth } from '../../context/AuthContext';
import {
  formatManifestFreebiesSummary,
  formatPromoBadge,
  parseFreebiesConfig,
  resolveDossierPromoPills,
  type PromoPackageLike,
} from '../../utils/freebiesHelper';
import { resolveDisplayedBalanceDue } from '../../utils/orderBalance';
import { formatPhilippineTimestamp } from '../../utils/philippineTimestamp';
import { sanitizeMojibake } from '../../utils/sanitizeDisplayText';
import { describeSupportRider, supportRiderExpenseLabel } from '../../utils/riderAssignment';
import { getPhilippineDateString } from '../../utils/dateNormalizer';
import { formatPeso } from '../../utils/riderRemittance';
import WalkInBadge from './WalkInBadge';
import PersonalFbBadge from './PersonalFbBadge';
import RiderAssignmentPanel from './RiderAssignmentPanel';
import RiderCashSettlementForm from './RiderCashSettlementForm';
import { RiderVariancePill } from './RiderRemittanceFields';
import RiderShortageCollectionForm from './RiderShortageCollectionForm';
import { getPaymentChannelBadgeText } from '../../utils/paymentChannelHelper';
import { isWalkInOrder } from '../../utils/walkIn';

export { getPaymentChannelBadgeText };

interface OrderDossierModalProps {
  orderId: number | null;
  fallbackOrder?: OrderDirectoryDto | null;
  initialAction?: 'details' | 'edit' | 'cancel';
  onClose: () => void;
}

const PRESET_CANCEL_REASONS = [
  'Customer Change of Mind',
  'Event Postponed',
  'Weather / Flooded Access',
];

type PaymentMethod = 'GCash' | 'Cash' | 'Maya' | 'Bank Transfer';

const PAYMENT_METHODS: { label: string; value: PaymentMethod }[] = [
  { label: '📱 GCash', value: 'GCash' },
  { label: '💵 Cash', value: 'Cash' },
  { label: '💚 Maya', value: 'Maya' },
  { label: '🏦 Bank Transfer', value: 'Bank Transfer' },
];

export default function OrderDossierModal({
  orderId,
  fallbackOrder,
  initialAction,
  onClose,
}: OrderDossierModalProps) {
  const { isOwner, user } = useAuth();
  const {
    data: orderDetails,
    isLoading: isDetailsLoading,
    isError: isDetailsError,
    refetch: refetchDetails,
  } = useOrderDetails(orderId);

  const { data: auditLogs, isLoading: isAuditLoading } = useOrderAuditLogs(orderId);

  const paymentMutation = useRecordManualPaymentMutation();
  const voidPaymentMutation = useVoidPaymentMutation();
  const cancelMutation = useCancelOrderMutation();
  const confirmOwnerMutation = useConfirmOwnerOrderMutation();
  const updateCustomerNotesMutation = useUpdateCustomerNotesMutation();

  // Clipboard banner state
  const [copiedBannerVisible, setCopiedBannerVisible] = useState(false);

  // Edit Order Modal state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isRiderAssignmentOpen, setIsRiderAssignmentOpen] = useState(false);
  const [isRiderCashFormOpen, setIsRiderCashFormOpen] = useState(false);
  const [isCollectShortageOpen, setIsCollectShortageOpen] = useState(false);

  // Customer Notes Editor state
  const [isNotesExpanded, setIsNotesExpanded] = useState(false);
  const [draftPreferences, setDraftPreferences] = useState('');
  const [draftComplaints, setDraftComplaints] = useState('');

  // Payment logger form state
  const [isPaymentExpanded, setIsPaymentExpanded] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('GCash');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [paymentAmount2, setPaymentAmount2] = useState('');
  const [paymentMethod2, setPaymentMethod2] = useState<PaymentMethod>('Cash');
  const [referenceNumber2, setReferenceNumber2] = useState('');
  const [paymentFeedback, setPaymentFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [paymentToVoid, setPaymentToVoid] = useState<PaymentLogDto | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);

  // Cancellation gate state
  const [isCancelExpanded, setIsCancelExpanded] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollToCancellation = useRef(false);

  useEffect(() => {
    setCopiedBannerVisible(false);
    setIsEditModalOpen(initialAction === 'edit');
    setIsRiderAssignmentOpen(false);
    setIsRiderCashFormOpen(false);
    setIsCollectShortageOpen(false);
    setIsNotesExpanded(false);
    setDraftPreferences('');
    setDraftComplaints('');
    setIsPaymentExpanded(false);
    setPaymentAmount('');
    setPaymentMethod('GCash');
    setReferenceNumber('');
    setIsSplitPayment(false);
    setPaymentAmount2('');
    setPaymentMethod2('Cash');
    setReferenceNumber2('');
    setPaymentFeedback(null);
    setPaymentToVoid(null);
    setVoidReason('');
    setVoidError(null);
    setIsCancelExpanded(initialAction === 'cancel');
    scrollToCancellation.current = initialAction === 'cancel';
    setCancelReason('');
    setCancelError(null);
  }, [orderId, initialAction]);

  const activeOrder = orderDetails || fallbackOrder;
  const supportRider = activeOrder && describeSupportRider(activeOrder);
  const promoCode = activeOrder?.promoPackageCode;
  const { data: promoCatalog } = usePromoCatalog(orderId !== null && Boolean(promoCode));
  const promosByCode = useMemo(() => {
    const map: Record<string, PromoPackageLike> = {};
    for (const entry of promoCatalog || []) {
      map[entry.code] = entry;
    }
    return map;
  }, [promoCatalog]);
  const promoPackage = promoCatalog?.find((entry) => entry.code.toUpperCase() === promoCode?.toUpperCase());
  const wholePigCount = orderDetails?.orderItems?.reduce((count, item) =>
    (item.itemCategory?.minimumWeightKg ?? 0) >= 13 ? count + item.quantity : count, 0) ?? 0;
  const bellyItems = useMemo(() => {
    const grouped = new Map<number, number>();
    (orderDetails?.orderItems || []).forEach((item) => {
      const catName = item.itemCategory?.name || '';
      const minW = Number(item.itemCategory?.minimumWeightKg || 0);
      if (!/belly/i.test(catName) && !(minW >= 2 && minW <= 5)) return;
      const nameWeight = Number(catName.match(/([2-5])\s*kg/i)?.[1]);
      const kg = nameWeight || Math.round(minW);
      if (kg < 2 || kg > 5) return;
      grouped.set(kg, (grouped.get(kg) || 0) + Number(item.quantity || 0));
    });
    return Array.from(grouped, ([kg, quantity]) => ({ kg, quantity }));
  }, [orderDetails?.orderItems]);
  const parsedFreebiesConfig = useMemo(
    () =>
      parseFreebiesConfig(
        activeOrder?.freebiesConfigJson,
        wholePigCount,
        bellyItems,
        promosByCode,
      ),
    [activeOrder?.freebiesConfigJson, bellyItems, promosByCode, wholePigCount],
  );
  const promoSplits = parsedFreebiesConfig.promoSplits ?? [];
  const promoBadgeText = useMemo(
    () =>
      sanitizeMojibake(
        formatPromoBadge(
          promoCode,
          activeOrder?.promoPackageLabel || promoPackage?.name,
          Boolean(parsedFreebiesConfig.promoCustomized),
          promoPackage ? Number(promoPackage.discountAmount) : 0,
        ),
      ),
    [
      activeOrder?.promoPackageLabel,
      parsedFreebiesConfig.promoCustomized,
      promoCode,
      promoPackage,
    ],
  );
  const sanitizedRemarks = sanitizeMojibake(orderDetails?.remarks || fallbackOrder?.remarks);
  const sanitizedFreebiesSummary = sanitizeMojibake(formatManifestFreebiesSummary({
    summary: activeOrder?.freebiesSummary,
    promoCode,
    promoLabel: activeOrder?.promoPackageLabel || promoPackage?.name,
    configJson: activeOrder?.freebiesConfigJson,
    includedItems: parsePromoItems(promoPackage),
    seasonScope: promoPackage?.seasonScope,
    discountAmount: promoPackage ? Number(promoPackage.discountAmount) : undefined,
    bellyItems,
    wholePigCount,
    promosByCode,
  }));
  const {
    primaryPromoBadge: displayPromoBadgeText,
    secondaryFreebiesSummary: displayFreebiesSummary,
  } = useMemo(
    () => resolveDossierPromoPills(promoBadgeText, sanitizedFreebiesSummary),
    [promoBadgeText, sanitizedFreebiesSummary],
  );
  const isVisible = orderId !== null;
  const contactPhones = (activeOrder?.contactNumber || '')
    .split(',')
    .map((phone) => phone.trim())
    .filter(Boolean);

  const displayOrderRef =
    orderDetails?.orderReference ||
    fallbackOrder?.orderReference ||
    activeOrder?.id ||
    orderId;

  const computedBalanceDue = useMemo(
    () => resolveDisplayedBalanceDue(orderDetails, fallbackOrder),
    [orderDetails, fallbackOrder],
  );

  const isCancelled = Boolean(orderDetails?.isCancelled ?? fallbackOrder?.isCancelled);
  const isDraft = Boolean(orderDetails?.isDraft ?? fallbackOrder?.isDraft);
  const isOwnerConfirmed = Boolean(
    orderDetails?.isOwnerConfirmed ?? fallbackOrder?.isOwnerConfirmed ?? true
  );
  const routingStatus = (
    orderDetails?.routingStatus ||
    fallbackOrder?.routingStatus ||
    'Unassigned'
  ).trim();
  const custodyStatus = (
    orderDetails?.settlementCustodyStatus ||
    fallbackOrder?.settlementCustodyStatus ||
    'Uncollected'
  ).trim();
  const digitalTransferAmount = Number(
    orderDetails?.digitalTransferAmount ?? fallbackOrder?.digitalTransferAmount ?? 0
  );
  const heldByStaffAmount = Number(
    orderDetails?.heldByStaffAmount ?? fallbackOrder?.heldByStaffAmount ?? 0
  );
  const heldPaymentMethod = String(
    orderDetails?.heldPaymentMethod ?? fallbackOrder?.heldPaymentMethod ?? ''
  ).trim().toLowerCase();
  const isDigitalCustodyActive =
    custodyStatus === 'AwaitingOwnerDigitalVerification';
  const isPhysicalCashMethod =
    heldPaymentMethod === '' || heldPaymentMethod === 'cash';
  const isPhysicalCustodyActive =
    (custodyStatus === 'InStaffDrawer' || custodyStatus === 'PendingOwnerVerification') &&
    isPhysicalCashMethod;
  const showOwnerRiderFeePayout =
    isDigitalCustodyActive &&
    heldByStaffAmount <= 0 &&
    Number(orderDetails?.deliveryFee ?? fallbackOrder?.deliveryFee ?? 0) > 0;
  const expectedNetRemittance = activeOrder?.expectedNetRemittance ?? Math.max(
    0,
    Number(activeOrder?.grandTotal ?? 0) - Number(activeOrder?.downpayment ?? 0) - Number(activeOrder?.deliveryFee ?? 0)
  );
  const riderRemittanceVariance = activeOrder?.remittanceVariance ?? 0;
  const riderShortageCollected = activeOrder?.riderShortageCollected ?? false;
  const riderNameAtRemittance = orderDetails?.riderSignedBy ||
    orderDetails?.assignedRiderName || fallbackOrder?.riderName || 'Freelance Rider';
  const recordedRiderRemittance = orderDetails?.riderRemittedAmount ??
    Math.max(0, expectedNetRemittance + riderRemittanceVariance);
  const canReceiveRiderCash = orderDetails?.fulfillment === 1 &&
    !isDraft && !isCancelled && custodyStatus === 'Uncollected' && computedBalanceDue > 0 &&
    Boolean(orderDetails.targetDeliveryTime &&
      orderDetails.targetDeliveryTime.slice(0, 10) <= getPhilippineDateString());

  const dialNumber = async (phone: string) => {
    const cleanPhone = phone.replace(/[^\d+]/g, '');
    if (!cleanPhone) return;
    const url = `tel:${cleanPhone}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Dialer Error', `Could not launch phone dialer for ${cleanPhone}.`);
    }
  };

  const handleCallNumber = (phone?: string | null) => {
    const phones = (phone || '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const cleanPhone = phones[0];
    if (!cleanPhone) {
      Alert.alert('No Phone Number', 'No contact number is on file for this record.');
      return;
    }

    if (phones.length > 1) {
      Alert.alert('Select Number to Dial', 'Choose the customer contact number.', [
        {
          text: `📞 CP #1 (${phones[0]})`,
          onPress: () => void dialNumber(phones[0]),
        },
        {
          text: `📞 CP #2 (${phones[1]})`,
          onPress: () => void dialNumber(phones[1]),
        },
        { text: 'Cancel', style: 'cancel' },
      ]);
      return;
    }

    void dialNumber(cleanPhone);
  };

  const handleCopyReceipt = async () => {
    if (!orderDetails && !fallbackOrder) return;

    const target = orderDetails;
    const text = generateBookingConfirmation({
      orderNumber: displayOrderRef ?? undefined,
      customerName: target?.customerName || fallbackOrder?.customerName || 'Customer',
      targetDeliveryTime:
        target?.targetDeliveryTime || fallbackOrder?.targetDeliveryTime || new Date().toISOString(),
      fulfillment: Number(target?.fulfillment ?? fallbackOrder?.fulfillment ?? 1),
      deliveryAddress: target?.deliveryAddress ?? fallbackOrder?.deliveryAddress ?? '',
      landmark: target?.landmark ?? fallbackOrder?.landmark ?? null,
      items: (target?.orderItems || []).map((item) => ({
        categoryName: item.itemCategory?.name || 'Lechon Size',
        quantity: item.quantity || 1,
      })),
      freebiesSummary: sanitizedFreebiesSummary || null,
      subtotal: Number(target?.price ?? fallbackOrder?.grandTotal ?? 0),
      deliveryFee: Number(target?.deliveryFee ?? 0),
      grandTotal: Number(target?.grandTotal ?? fallbackOrder?.grandTotal ?? 0),
      downpayment: Number(target?.downpayment ?? fallbackOrder?.downpayment ?? 0),
      balanceDue: computedBalanceDue,
      remarks: target?.remarks || '',
    });

    await Clipboard.setStringAsync(text);
    setCopiedBannerVisible(true);
    setTimeout(() => {
      setCopiedBannerVisible(false);
    }, 3000);
  };

  const handleSavePayment = async () => {
    if (!orderId) return;
    setPaymentFeedback(null);

    const parsedAmount = parseFloat(paymentAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setPaymentFeedback({
        type: 'error',
        message: 'Please enter a valid payment amount greater than ₱0.',
      });
      return;
    }

    const parsedAmount2 = parseFloat(paymentAmount2);
    if (isSplitPayment && (isNaN(parsedAmount2) || parsedAmount2 <= 0)) {
      setPaymentFeedback({
        type: 'error',
        message: 'Please enter a valid second payment amount greater than ₱0.',
      });
      return;
    }

    try {
      await paymentMutation.mutateAsync(
        isSplitPayment
          ? {
              orderId,
              splits: [
                {
                  amount: parsedAmount,
                  paymentMethod,
                  referenceNumber: referenceNumber.trim() || undefined,
                },
                {
                  amount: parsedAmount2,
                  paymentMethod: paymentMethod2,
                  referenceNumber: referenceNumber2.trim() || undefined,
                },
              ],
            }
          : {
              orderId,
              amount: parsedAmount,
              paymentMethod,
              referenceNumber: referenceNumber.trim() || undefined,
            }
      );
      await refetchDetails();
      setPaymentFeedback({
        type: 'success',
        message: `₱${parsedAmount.toLocaleString()} (${paymentMethod}) logged to ledger!`,
      });
      setPaymentAmount('');
      setReferenceNumber('');
      setPaymentAmount2('');
      setReferenceNumber2('');
      setIsSplitPayment(false);
      setIsPaymentExpanded(false);
    } catch (err: unknown) {
      const axiosErr = err as {
        response?: { data?: { message?: string; error?: string } | string };
      };
      const msg =
        typeof axiosErr.response?.data === 'string'
          ? axiosErr.response.data
          : axiosErr.response?.data?.message ||
            axiosErr.response?.data?.error ||
            'Failed to record payment. Please verify input and try again.';
      setPaymentFeedback({
        type: 'error',
        message: msg,
      });
    }
  };

  const handleVoidPayment = async () => {
    if (!orderId || !paymentToVoid || !isOwner) return;
    const trimmedReason = voidReason.trim();
    if (!trimmedReason) {
      setVoidError('A reason is required before voiding this payment.');
      return;
    }

    setVoidError(null);
    try {
      await voidPaymentMutation.mutateAsync({
        orderId,
        paymentLogId: paymentToVoid.id,
        reason: trimmedReason,
        voidedBy: user ? (user.fullName ? `${user.fullName} (@${user.username})` : user.username) : undefined,
      });
      setPaymentFeedback({
        type: 'success',
        message: `₱${Number(paymentToVoid.amount).toLocaleString()} payment voided. Balance due restored.`,
      });
      setPaymentToVoid(null);
      setVoidReason('');
    } catch (err: unknown) {
      const axiosErr = err as {
        response?: { data?: { message?: string } | string };
      };
      const message =
        typeof axiosErr.response?.data === 'string'
          ? axiosErr.response.data
          : axiosErr.response?.data?.message ||
            'Failed to void payment. Owner authorization is required.';
      setVoidError(message);
    }
  };

  const handleConfirmCancel = async () => {
    if (!orderId) return;
    const trimmedReason = cancelReason.trim();
    if (!trimmedReason) {
      setCancelError('Please select a preset reason or enter custom cancellation notes.');
      return;
    }

    setCancelError(null);
    try {
      await cancelMutation.mutateAsync({
        id: orderId,
        reason: trimmedReason,
      });
      setIsCancelExpanded(false);
      setCancelReason('');
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } | string } };
      const msg =
        typeof axiosErr.response?.data === 'string'
          ? axiosErr.response.data
          : axiosErr.response?.data?.message || 'Failed to cancel order.';
      setCancelError(msg);
    }
  };

  const handleConfirmOwner = () => {
    if (!orderId) return;
    Alert.alert(
      'Confirm Order',
      `Verify and confirm order #${displayOrderRef}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Order',
          onPress: () => {
            confirmOwnerMutation.mutate(orderId, {
              onSuccess: () =>
                setPaymentFeedback({
                  type: 'success',
                  message: 'Owner verification completed.',
                }),
              onError: () =>
                setPaymentFeedback({
                  type: 'error',
                  message: 'Owner confirmation failed. Please retry.',
                }),
            });
          },
        },
      ]
    );
  };

  const renderStatusBadge = () => {
    if (isDraft) {
      return (
        <View style={[styles.statusBadge, styles.statusDraft]}>
          <Text style={styles.statusDraftText}>📝 Incomplete Draft</Text>
        </View>
      );
    }
    if (isCancelled) {
      return (
        <View style={[styles.statusBadge, styles.statusCancelled]}>
          <Text style={styles.statusCancelledText}>🛑 Cancelled</Text>
        </View>
      );
    }
    if (routingStatus === 'Delivered') {
      return (
        <View style={[styles.statusBadge, styles.statusDelivered]}>
          <Text style={styles.statusDeliveredText}>🟢 Delivered</Text>
        </View>
      );
    }
    if (routingStatus === 'Assigned') {
      return (
        <View style={[styles.statusBadge, styles.statusAssigned]}>
          <Text style={styles.statusAssignedText}>🛵 Assigned</Text>
        </View>
      );
    }
    return (
      <View style={[styles.statusBadge, styles.statusUnassigned]}>
        <Text style={styles.statusUnassignedText}>⚪ Unassigned</Text>
      </View>
    );
  };

  const formatFullSchedule = (dateStr?: string | null) => {
    if (!dateStr) return '📅 Date Pending / Unset';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  };

  const formatDateOnly = (dateStr?: string | null) => {
    if (!dateStr) return '📅 Date Pending / Unset';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  };

  const isTimeTbd = Boolean(orderDetails?.isTimeTbd || fallbackOrder?.isTimeTbd);

  const fulfillmentCode = Number(orderDetails?.fulfillment ?? fallbackOrder?.fulfillment ?? 1);
  const fulfillmentLabel =
    fulfillmentCode === 0
      ? '🏪 Walk-in Store Pickup'
      : fulfillmentCode === 2
      ? '📦 Lalamove Courier'
      : '🚗 Freelance Delivery';

  const calculatedAddOnsAmount = orderDetails
    ? Math.max(
        0,
        Number(orderDetails.grandTotal || 0) -
          Number(orderDetails.price || 0) -
          Number(orderDetails.deliveryFee || 0) +
          Number(orderDetails.discount || 0)
      )
    : 0;

  return (
    <Modal
      visible={isVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.safeArea}>
        {/* Sticky Dossier Header */}
        <View style={styles.stickyHeader}>
          <View style={styles.headerLeft}>
            <View style={styles.headerTopRow}>
              <Text style={styles.orderIdText}>#{displayOrderRef}</Text>
              {(orderDetails?.isTrustedCustomer || fallbackOrder?.isTrustedCustomer) && (
                <View style={styles.vipBadge}>
                  <Text style={styles.vipBadgeText}>👑 VIP</Text>
                </View>
              )}
              {renderStatusBadge()}
              {!isDraft && !isOwnerConfirmed && (
                <View style={styles.ownerReviewBadge}>
                  <Text style={styles.ownerReviewBadgeText}>⏳ Needs Owner Review</Text>
                </View>
              )}
            </View>
            <View style={styles.headerCustomerRow}>
              <Text style={styles.customerNameTitle} numberOfLines={1}>
                {activeOrder?.customerName || 'Customer Dossier'}
              </Text>
              <WalkInBadge
                source={activeOrder?.source}
                customerName={activeOrder?.customerName}
                facebookName={activeOrder?.facebookName}
              />
              <PersonalFbBadge source={activeOrder?.source} />
            </View>
            {contactPhones.map((phone, index) => (
              <Text
                key={`${phone}-${index}`}
                style={styles.customerContactLine}
              >
                📞 {phone}
              </Text>
            ))}
          </View>

          <Pressable
            style={({ pressed }) => [styles.closeButton, pressed && styles.buttonPressed]}
            onPress={onClose}
          >
            <Text style={styles.closeButtonText}>✕ Close</Text>
          </Pressable>
        </View>

        {/* Quick-Action Bar (3-Second Customer Service Actions) */}
        <View style={styles.quickActionBar}>
          <Pressable
            style={({ pressed }) => [
              styles.quickActionBtn,
              styles.callCustomerBtn,
              pressed && styles.buttonPressed,
            ]}
            onPress={() =>
              handleCallNumber(orderDetails?.contactNumber || fallbackOrder?.contactNumber)
            }
          >
            <Text style={styles.callCustomerBtnText}>
              📞 Call Customer
              {contactPhones.length > 1 ? ` (${contactPhones.length} numbers)` : ''}
            </Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.quickActionBtn,
              styles.copyReceiptBtn,
              pressed && styles.buttonPressed,
            ]}
            onPress={handleCopyReceipt}
          >
            <Text style={styles.copyReceiptBtnText}>📋 Copy Receipt</Text>
          </Pressable>

          {!isCancelled && routingStatus !== 'Delivered' && orderDetails && (
            <Pressable
              style={({ pressed }) => [
                styles.quickActionBtn,
                styles.editOrderBtn,
                pressed && styles.buttonPressed,
              ]}
              onPress={() => setIsEditModalOpen(true)}
            >
              <Text style={styles.editOrderBtnText}>✏️ Edit Order</Text>
            </Pressable>
          )}
        </View>

        {/* Copied Confirmation Banner */}
        {copiedBannerVisible && (
          <View style={styles.copiedBanner}>
            <Text style={styles.copiedBannerText}>
              ✅ Copied to clipboard! Ready to paste into Facebook Messenger.
            </Text>
          </View>
        )}

        {/* Payment Feedback Banner */}
        {paymentFeedback && (
          <View
            style={[
              styles.feedbackBanner,
              paymentFeedback.type === 'success'
                ? styles.feedbackSuccess
                : styles.feedbackError,
            ]}
          >
            <Text
              style={
                paymentFeedback.type === 'success'
                  ? styles.feedbackSuccessText
                  : styles.feedbackErrorText
              }
            >
              {paymentFeedback.type === 'success' ? '✅ ' : '⚠️ '}
              {paymentFeedback.message}
            </Text>
          </View>
        )}

        {isDetailsLoading && !orderDetails ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color="#C81E1E" />
            <Text style={styles.loadingText}>Pulling customer dossier from vault...</Text>
          </View>
        ) : isDetailsError && !orderDetails ? (
          <View style={styles.loadingContainer}>
            <Text style={styles.errorText}>Failed to load full order details.</Text>
            <Pressable style={styles.retryBtn} onPress={() => refetchDetails()}>
              <Text style={styles.retryBtnText}>Retry Fetch</Text>
            </Pressable>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* Tentative Inquiry Banner for Draft Orders */}
            {isDraft && (
              <View style={styles.draftInquiryBanner}>
                <Text style={styles.draftInquiryBannerTitle}>
                  📝 Tentative Inquiry (Unconfirmed Draft)
                </Text>
                <Text style={styles.draftInquiryBannerSubtitle}>
                  This order is an unconfirmed draft. No kitchen schedule has been generated and no freezer inventory is locked.
                </Text>
              </View>
            )}

            {!isDraft && (
              <View
                style={[
                  styles.ownerConfirmationBox,
                  isOwnerConfirmed
                    ? styles.ownerConfirmationComplete
                    : styles.ownerConfirmationPending,
                ]}
              >
                <View style={styles.ownerConfirmationCopy}>
                  <Text style={styles.ownerConfirmationTitle}>
                    {isOwnerConfirmed
                      ? '✅ Owner Confirmed'
                      : '⏳ Awaiting Owner Confirmation'}
                  </Text>
                  <Text style={styles.ownerConfirmationMeta}>
                    {isOwnerConfirmed
                      ? `Verified by ${orderDetails?.ownerConfirmedBy || fallbackOrder?.ownerConfirmedBy || 'Owner'}`
                      : `Encoded by ${orderDetails?.createdBy || fallbackOrder?.createdBy || 'Cashier'}`}
                  </Text>
                </View>
                {!isOwnerConfirmed && isOwner && (
                  <Pressable
                    style={styles.ownerConfirmButton}
                    disabled={confirmOwnerMutation.isPending}
                    onPress={handleConfirmOwner}
                  >
                    <Text style={styles.ownerConfirmButtonText}>✅ Confirm Order</Text>
                  </Pressable>
                )}
              </View>
            )}

            {/* Cancelled Notice if applicable */}
            {isCancelled && (
              <View style={styles.cancelledAlertBox}>
                <Text style={styles.cancelledAlertTitle}>🛑 BOOKING VOIDED / CANCELLED</Text>
                <Text style={styles.cancelledAlertReason}>
                  Reason:{' '}
                  {orderDetails?.cancellationReason ||
                    fallbackOrder?.cancellationReason ||
                    'No cancellation reason recorded.'}
                </Text>
              </View>
            )}

            {/* Physical Cash Custody Banner Note */}
            {isPhysicalCustodyActive && (
              <View style={styles.physicalCustodyBanner}>
                <Text style={styles.physicalCustodyBannerIcon}>🟡</Text>
                <View style={styles.physicalCustodyBannerContent}>
                  <Text style={styles.physicalCustodyBannerTitle}>
                    In Staff Drawer — Awaiting Owner Turnover
                  </Text>
                  <Text style={styles.physicalCustodyBannerSubtitle}>
                    {formatPeso(heldByStaffAmount)} actual cash held. Settle in Drawer Handover.
                  </Text>
                </View>
              </View>
            )}

            {riderRemittanceVariance !== 0 && (
              <View style={styles.riderRemittancePanel}>
                <RiderVariancePill
                  expected={expectedNetRemittance}
                  variance={riderRemittanceVariance}
                  collected={riderShortageCollected}
                />
                <Text style={styles.physicalCustodyBannerSubtitle}>
                  {riderNameAtRemittance} remitted {formatPeso(recordedRiderRemittance)}.
                  {riderRemittanceVariance < 0 && !riderShortageCollected
                    ? ' Rider shortage is tracked for next remittance.'
                    : ''}
                </Text>
                {activeOrder?.remittanceVarianceNote && (
                  <Text style={styles.physicalCustodyBannerSubtitle}>{activeOrder.remittanceVarianceNote}</Text>
                )}
                {orderDetails?.riderShortageCollectedBy && (
                  <Text style={styles.physicalCustodyBannerSubtitle}>
                    Collected by {orderDetails.riderShortageCollectedBy}
                  </Text>
                )}
                {orderId != null && riderRemittanceVariance < 0 && !riderShortageCollected && !isCancelled && (
                  isCollectShortageOpen ? (
                    <RiderShortageCollectionForm
                      key={orderId}
                      orderId={orderId}
                      riderName={riderNameAtRemittance}
                      shortageAmount={-riderRemittanceVariance}
                      onClose={() => setIsCollectShortageOpen(false)}
                      onCollected={() => setIsCollectShortageOpen(false)}
                    />
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      style={styles.assignRiderButton}
                      onPress={() => setIsCollectShortageOpen(true)}
                    >
                      <Text style={styles.assignRiderButtonText}>✓ Collect Shortage</Text>
                    </Pressable>
                  )
                )}
              </View>
            )}

            {canReceiveRiderCash && orderId != null && orderDetails && (
              isRiderCashFormOpen ? (
                <RiderCashSettlementForm
                  key={orderId}
                  orderId={orderId}
                  expectedAmount={expectedNetRemittance}
                  assignedRiderName={orderDetails.assignedRiderName}
                  supportExpenseLabel={supportRiderExpenseLabel(orderDetails)}
                  onClose={() => setIsRiderCashFormOpen(false)}
                  onSaved={() => setIsRiderCashFormOpen(false)}
                />
              ) : (
                <Pressable
                  accessibilityRole="button"
                  style={styles.assignRiderButton}
                  onPress={() => setIsRiderCashFormOpen(true)}
                >
                  <Text style={styles.assignRiderButtonText}>Receive Rider Cash (Hop 1)</Text>
                </Pressable>
              )
            )}

            {isDigitalCustodyActive && (
              <View style={styles.digitalCustodyBanner}>
                <Text style={styles.physicalCustodyBannerIcon}>🏦</Text>
                <View style={styles.physicalCustodyBannerContent}>
                  <Text style={styles.digitalCustodyBannerTitle}>
                    Awaiting Owner Digital Deposit Verification
                  </Text>
                  <Text style={styles.digitalCustodyBannerSubtitle}>
                    {orderDetails?.digitalTransferMethod || fallbackOrder?.digitalTransferMethod || 'Digital transfer'} • ₱{digitalTransferAmount.toLocaleString()}
                  </Text>
                  <Text style={styles.digitalReferenceNote}>
                    Bank / Reference Note: {orderDetails?.digitalReferenceNote || fallbackOrder?.digitalReferenceNote || 'Not recorded'}
                  </Text>
                </View>
              </View>
            )}

            {showOwnerRiderFeePayout && (
              <View style={styles.riderFeePayoutBanner}>
                <Text style={styles.riderFeePayoutBannerText}>
                  💸 Rider Fee Payout: Owner to send ₱{Number(orderDetails?.deliveryFee ?? fallbackOrder?.deliveryFee ?? 0).toLocaleString()} to {orderDetails?.assignedRiderName || fallbackOrder?.riderName || 'Assigned Rider'} via GCash (Customer paid full balance digitally)
                </Text>
              </View>
            )}

            {/* Card 1: Logistics & Courier Attribution Card */}
            <View style={styles.card}>
              <Text style={styles.cardSectionTitle}>🚚 Logistics &amp; Courier Attribution</Text>

              <View style={styles.infoGrid}>
                {(orderDetails?.facebookName || fallbackOrder?.facebookName) && (
                  <View style={styles.infoBlock}>
                    <Text style={styles.infoLabel}>FB / Messenger Name</Text>
                    <Text style={styles.infoValue}>
                      💬 {orderDetails?.facebookName || fallbackOrder?.facebookName}
                    </Text>
                  </View>
                )}

                <View style={styles.metaBadgeRow}>
                  {Boolean(orderDetails?.source || fallbackOrder?.source) && (
                    <View style={styles.metaPill}>
                      <Text style={styles.metaPillText}>
                        📌 Source: {orderDetails?.source || fallbackOrder?.source}
                      </Text>
                    </View>
                  )}
                  {Boolean(orderDetails?.eventType || fallbackOrder?.eventType) && (
                    <View style={styles.metaPill}>
                      <Text style={styles.metaPillText}>
                        🎉 Event: {orderDetails?.eventType || fallbackOrder?.eventType}
                      </Text>
                    </View>
                  )}
                </View>

                {orderId != null && (
                  <QuickAssistedAdmin
                    key={orderId}
                    orderId={orderId}
                    value={orderDetails ? orderDetails.assistedByAdmin : fallbackOrder?.assistedByAdmin}
                    canEdit={hasRole(user?.role, roleAccess.operations)}
                  />
                )}

                <View style={styles.infoBlock}>
                  <Text style={styles.infoLabel}>Target Delivery Date &amp; Time</Text>
                  <Text style={styles.infoValueHighlight}>
                    {isTimeTbd
                      ? `${formatDateOnly(orderDetails?.targetDeliveryTime || fallbackOrder?.targetDeliveryTime)} • 🕒 Time TBD`
                      : formatFullSchedule(
                          orderDetails?.targetDeliveryTime || fallbackOrder?.targetDeliveryTime
                        )}
                  </Text>
                </View>

                <View style={styles.infoBlock}>
                  <Text style={styles.infoLabel}>🛵 Rider Departure Time (Kitchen Anchor)</Text>
                  <Text style={styles.infoValue}>
                    {isTimeTbd
                      ? 'Not scheduled while time is TBD'
                      : formatFullSchedule(
                          orderDetails?.riderDepartureTime ||
                            fallbackOrder?.riderDepartureTime ||
                            orderDetails?.targetDeliveryTime ||
                            fallbackOrder?.targetDeliveryTime
                        )}
                  </Text>
                </View>

                <View style={styles.infoBlock}>
                  <Text style={styles.infoLabel}>Fulfillment Mode</Text>
                  <Text style={styles.infoValue}>{fulfillmentLabel}</Text>
                </View>

                <View style={styles.infoBlock}>
                  <Text style={styles.infoLabel}>Full Delivery Address</Text>
                  <Text style={styles.infoValue}>
                    {(orderDetails?.deliveryAddress || fallbackOrder?.deliveryAddress || '').trim() ||
                      'None Provided (Store Counter Handover)'}
                  </Text>
                </View>

                {Boolean(orderDetails?.landmark || fallbackOrder?.landmark) && (
                  <View style={styles.infoBlock}>
                    <Text style={styles.infoLabel}>🧭 Landmark / Rider Guide</Text>
                    <Text style={styles.infoValueHighlight}>
                      {orderDetails?.landmark || fallbackOrder?.landmark}
                    </Text>
                  </View>
                )}

                {Boolean(sanitizedRemarks) && (
                  <View style={styles.remarksBox}>
                    <Text style={styles.remarksLabel}>📝 KITCHEN &amp; PREP INSTRUCTIONS</Text>
                    <Text style={styles.remarksText}>{sanitizedRemarks}</Text>
                  </View>
                )}
              </View>

              {/* Dynamic Courier Attribution Box */}
              <View style={styles.courierSection}>
                <Text style={styles.courierHeading}>COURIER / HANDOVER STATUS</Text>

                {fulfillmentCode === 1 ? (
                  <>
                  <View style={styles.courierBoxDelivery}>
                    <View style={styles.courierBoxMain}>
                      <Text style={styles.courierPrimaryText}>
                        {orderDetails?.assignedRiderName
                          ? `🛵 ${orderDetails.assignedRiderName}`
                          : '⚪ Pending Rider Assignment'}
                      </Text>
                      <Text style={styles.courierSecondaryText}>
                        {orderDetails?.assignedRiderPhone
                          ? `Phone: ${orderDetails.assignedRiderPhone}`
                          : 'Freelance Motorcycle Delivery Fleet'}
                      </Text>
                    </View>

                    {orderDetails?.assignedRiderPhone ? (
                      <Pressable
                        style={({ pressed }) => [
                          styles.callRiderBtn,
                          pressed && styles.buttonPressed,
                        ]}
                        onPress={() => handleCallNumber(orderDetails.assignedRiderPhone)}
                      >
                        <Text style={styles.callRiderBtnText}>📞 Call Rider</Text>
                      </Pressable>
                    ) : (
                      <View style={styles.courierPillNeutral}>
                        <Text style={styles.courierPillNeutralText}>
                          {orderDetails?.assignedRiderName ? routingStatus : 'Unassigned'}
                        </Text>
                      </View>
                    )}
                  </View>
                  {supportRider && (
                    <Text style={styles.courierSecondaryText}>
                      {supportRider}{activeOrder?.supportRiderHeads ? ` • ${activeOrder.supportRiderHeads} ${activeOrder.supportRiderHeads === 1 ? 'head' : 'heads'}` : ''}
                    </Text>
                  )}
                  {!isCancelled && !isDraft && orderId !== null && (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: isRiderAssignmentOpen }}
                        style={styles.assignRiderButton}
                        onPress={() => setIsRiderAssignmentOpen((open) => !open)}
                      >
                        <Text style={styles.assignRiderButtonText}>🛵 Assign / Change Riders</Text>
                      </Pressable>
                      {isRiderAssignmentOpen && (
                        <RiderAssignmentPanel orderId={orderId} onSaved={() => setIsRiderAssignmentOpen(false)} />
                      )}
                    </>
                  )}
                  </>
                ) : fulfillmentCode === 2 ? (
                  <View style={styles.courierBoxLalamove}>
                    <View style={styles.courierBoxMain}>
                      <Text style={styles.courierPrimaryText}>
                        📦 Customer-Booked Lalamove
                      </Text>
                      <Text style={styles.courierSecondaryText}>
                        Third-Party App Handover Gate
                      </Text>
                    </View>
                    {computedBalanceDue <= 0 ? (
                      <View style={styles.clearanceBadgeCleared}>
                        <Text style={styles.clearanceTextCleared}>🟢 Cleared for Release</Text>
                      </View>
                    ) : (
                      <View style={styles.clearanceBadgeHold}>
                        <Text style={styles.clearanceTextHold}>🛑 Hold - Unpaid Balance</Text>
                      </View>
                    )}
                  </View>
                ) : (
                  <View style={styles.courierBoxPickup}>
                    <View style={styles.courierBoxMain}>
                      <Text style={styles.courierPrimaryText}>🏪 Walk-in Store Pickup</Text>
                      <Text style={styles.courierSecondaryText}>
                        Direct Counter Collection
                      </Text>
                    </View>
                    <View style={styles.clearanceBadgeCleared}>
                      <Text style={styles.clearanceTextCleared}>Ready at Counter</Text>
                    </View>
                  </View>
                )}
              </View>
            </View>

            {/* Card 1B: Customer Intelligence & Feedback (Preferences & Complaint Radar) */}
            <View style={styles.card}>
              <View style={styles.intelHeaderRow}>
                <View style={styles.intelTitleGroup}>
                  <Text style={styles.intelCardTitle}>
                    🧠 Customer Intelligence
                  </Text>
                  <View style={styles.lifetimeOrdersBadge}>
                    <Text style={styles.lifetimeOrdersBadgeText}>
                      ⭐ {orderDetails?.customerTotalOrdersCount || 1}{' '}
                      {(orderDetails?.customerTotalOrdersCount || 1) === 1
                        ? 'Order'
                        : 'Orders'}
                    </Text>
                  </View>
                </View>

                <Pressable
                  style={({ pressed }) => [
                    styles.updateNotesTriggerBtn,
                    pressed && styles.buttonPressed,
                  ]}
                  onPress={() => {
                    setDraftPreferences(
                      orderDetails?.customerPreferences || ''
                    );
                    setDraftComplaints(
                      orderDetails?.customerComplaintHistory || ''
                    );
                    setIsNotesExpanded((prev) => !prev);
                  }}
                >
                  <Text style={styles.updateNotesTriggerText}>
                    {isNotesExpanded
                      ? 'Close'
                      : '✏️ Update Customer Notes'}
                  </Text>
                </Pressable>
              </View>

              {!isNotesExpanded ? (
                <View style={styles.intelDisplayStack}>
                  <View style={styles.preferenceDisplayBox}>
                    <Text style={styles.preferenceDisplayLabel}>
                      KNOWN PREFERENCES
                    </Text>
                    <Text style={styles.preferenceDisplayText}>
                      💡{' '}
                      {orderDetails?.customerPreferences || 'None recorded'}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.complaintDisplayBox,
                      Boolean(orderDetails?.customerComplaintHistory) &&
                        styles.complaintDisplayBoxActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.complaintDisplayLabel,
                        Boolean(orderDetails?.customerComplaintHistory) &&
                          styles.complaintDisplayLabelActive,
                      ]}
                    >
                      LOGGED COMPLAINTS / ISSUES
                    </Text>
                    <Text
                      style={[
                        styles.complaintDisplayText,
                        Boolean(orderDetails?.customerComplaintHistory) &&
                          styles.complaintDisplayTextActive,
                      ]}
                    >
                      ⚠️{' '}
                      {orderDetails?.customerComplaintHistory ||
                        'No issues logged'}
                    </Text>
                  </View>
                </View>
              ) : (
                <View style={styles.notesEditorBox}>
                  <View style={styles.paymentFieldGroup}>
                    <Text style={styles.fieldLabel}>
                      💡 Customer Preferences (e.g. Extra crispy, Walang dinuguan)
                    </Text>
                    <TextInput
                      style={[styles.formTextInput, styles.cancelTextInput]}
                      placeholder="Enter recurring customer preferences..."
                      placeholderTextColor="#A8A29E"
                      multiline
                      numberOfLines={2}
                      value={draftPreferences}
                      onChangeText={setDraftPreferences}
                    />
                  </View>

                  <View style={styles.paymentFieldGroup}>
                    <Text style={styles.fieldLabel}>
                      ⚠️ Complaint History / Past Issues
                    </Text>
                    <TextInput
                      style={[styles.formTextInput, styles.cancelTextInput]}
                      placeholder="Record past delivery delays, sauce issues, or handling alerts..."
                      placeholderTextColor="#A8A29E"
                      multiline
                      numberOfLines={2}
                      value={draftComplaints}
                      onChangeText={setDraftComplaints}
                    />
                  </View>

                  <View style={styles.notesEditorActions}>
                    <Pressable
                      style={styles.notesCancelBtn}
                      onPress={() => setIsNotesExpanded(false)}
                    >
                      <Text style={styles.notesCancelBtnText}>Cancel</Text>
                    </Pressable>

                    <Pressable
                      style={({ pressed }) => [
                        styles.notesSaveBtn,
                        updateCustomerNotesMutation.isPending &&
                          styles.disabledBtn,
                        pressed && styles.buttonPressed,
                      ]}
                      disabled={updateCustomerNotesMutation.isPending}
                      onPress={async () => {
                        try {
                          await updateCustomerNotesMutation.mutateAsync({
                            id: orderDetails?.customerProfileId,
                            phone:
                              orderDetails?.contactNumber ||
                              fallbackOrder?.contactNumber ||
                              '',
                            customerName:
                              orderDetails?.customerName ||
                              fallbackOrder?.customerName ||
                              'Customer',
                            facebookName:
                              orderDetails?.facebookName ||
                              fallbackOrder?.facebookName ||
                              null,
                            preferences: draftPreferences.trim(),
                            complaintHistory: draftComplaints.trim(),
                            isVip: Boolean(
                              orderDetails?.isTrustedCustomer ??
                                fallbackOrder?.isTrustedCustomer
                            ),
                          });
                          await refetchDetails();
                          setIsNotesExpanded(false);
                          setPaymentFeedback({
                            type: 'success',
                            message:
                              'Customer intelligence notes saved!',
                          });
                        } catch {
                          setPaymentFeedback({
                            type: 'error',
                            message:
                              'Failed to save customer intelligence notes.',
                          });
                        }
                      }}
                    >
                      {updateCustomerNotesMutation.isPending ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Text style={styles.notesSaveBtnText}>
                          💾 Save Customer Notes
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              )}
            </View>

            {/* Card 2: Order Items & Financial Breakdown Card */}
            <View style={styles.card}>
              <Text style={styles.cardSectionTitle}>🧾 Order Items &amp; Financial Breakdown</Text>

              {/* Itemized List */}
              <View style={styles.itemsList}>
                {orderDetails?.orderItems && orderDetails.orderItems.length > 0 ? (
                  orderDetails.orderItems.map((item, idx) => {
                    const lineTotal =
                      item.totalPrice > 0
                        ? item.totalPrice
                        : orderDetails.orderItems.length === 1
                        ? Number(orderDetails.price || 0)
                        : item.price * item.quantity;

                    return (
                      <View key={item.id || idx} style={styles.itemRow}>
                        <View style={[styles.itemLeft, { flex: 1, flexWrap: 'wrap' }]}>
                          <Text style={styles.itemQtyBadge}>{item.quantity}x</Text>
                          <Text style={styles.itemName}>
                            {item.itemCategory?.name || 'Lechon Roast'}
                          </Text>
                          {item.fulfilledCategoryName &&
                            item.fulfilledItemCategoryId !== item.itemCategoryId && (
                              <Text style={{ color: '#3730A3', fontSize: 10, fontWeight: '800' }}>
                                🔄 Stock Upgraded: Fulfilling with {item.fulfilledCategoryName} ({item.fulfilledMinimumWeightKg}-{item.fulfilledMaximumWeightKg}kg)
                              </Text>
                            )}
                        </View>
                        <Text style={styles.itemTotal}>
                          {lineTotal > 0 ? `₱${lineTotal.toLocaleString()}` : 'Included'}
                        </Text>
                      </View>
                    );
                  })
                ) : (
                  <View style={styles.itemRow}>
                    <Text style={styles.itemName}>Lechon Reservation Items</Text>
                    <Text style={styles.itemTotal}>
                      ₱{Number(orderDetails?.price ?? fallbackOrder?.grandTotal ?? 0).toLocaleString()}
                    </Text>
                  </View>
                )}

                {Boolean(orderDetails?.addOns) && (
                  <View style={styles.addOnsBox}>
                    <Text style={styles.addOnsLabel}>ADD-ONS / EXTRAS</Text>
                    <Text style={styles.addOnsValue}>{orderDetails?.addOns}</Text>
                  </View>
                )}
                {Boolean(displayPromoBadgeText) && (
                  <View style={styles.promoPackageBadge}>
                    <Text style={styles.promoPackageBadgeText}>{displayPromoBadgeText}</Text>
                  </View>
                )}
                {promoSplits.length > 0 && (
                  <View style={styles.splitBreakdownWrap}>
                    {promoSplits.map((split, splitIdx) => (
                      <View key={`${split.promoPackageCode}-${splitIdx}`} style={styles.splitBreakdownPill}>
                        <Text style={styles.splitBreakdownPillText}>
                          {split.pigCount}× {split.promoPackageLabel || split.promoPackageCode}
                          {split.rawInnards ? ' • 🥩 Raw Innards' : ''}
                          {split.discountAmount > 0
                            ? ` • −₱${(split.discountAmount * split.pigCount).toLocaleString()}`
                            : ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
                {Boolean(displayFreebiesSummary) && (
                  <View style={styles.freebiesBadge}>
                    <Text style={styles.freebiesBadgeText}>
                      {displayFreebiesSummary}
                    </Text>
                  </View>
                )}
              </View>

              {/* Financial Ledger Summary */}
              <View style={styles.ledgerContainer}>
                <View style={styles.ledgerRow}>
                  <Text style={styles.ledgerLabel}>Subtotal (Lechon)</Text>
                  <Text style={styles.ledgerValue}>
                    ₱{Number(orderDetails?.price ?? fallbackOrder?.grandTotal ?? 0).toLocaleString()}
                  </Text>
                </View>

                {calculatedAddOnsAmount > 0 && (
                  <View style={styles.ledgerRow}>
                    <Text style={styles.ledgerLabel}>Add-Ons Total</Text>
                    <Text style={styles.ledgerValue}>
                      ₱{calculatedAddOnsAmount.toLocaleString()}
                    </Text>
                  </View>
                )}

                {Number(orderDetails?.discount || 0) > 0 && (
                  <View style={styles.ledgerRow}>
                    <Text style={styles.ledgerDiscountLabel}>Courtesy Discount</Text>
                    <Text style={styles.ledgerDiscountValue}>
                      - ₱{Number(orderDetails?.discount || 0).toLocaleString()}
                    </Text>
                  </View>
                )}

                <View style={styles.ledgerRow}>
                  <Text style={styles.ledgerLabel}>Delivery Fee</Text>
                  <Text style={styles.ledgerValue}>
                    ₱{Number(orderDetails?.deliveryFee || 0).toLocaleString()}
                  </Text>
                </View>

                <View style={[styles.ledgerRow, styles.ledgerDivider]}>
                  <Text style={styles.grandTotalLabel}>Grand Total</Text>
                  <Text style={styles.grandTotalValue}>
                    ₱
                    {Number(
                      orderDetails?.grandTotal ?? fallbackOrder?.grandTotal ?? 0
                    ).toLocaleString()}
                  </Text>
                </View>

                <View style={styles.ledgerRow}>
                  <Text style={styles.downpaymentLabel}>Downpayment / Store Paid</Text>
                  <View style={styles.paymentAmountChannelWrap}>
                    <Text style={styles.downpaymentValue}>
                      - ₱
                      {Number(
                        orderDetails?.downpayment ?? fallbackOrder?.downpayment ?? 0
                      ).toLocaleString()}
                    </Text>
                    {Number(
                      orderDetails?.downpayment ?? fallbackOrder?.downpayment ?? 0
                    ) > 0 && (() => {
                      const channelLabel = getPaymentChannelBadgeText(orderDetails, fallbackOrder?.downpaymentMethod);
                      const isSplit = channelLabel.startsWith('Split');
                      return (
                        <Text
                          style={[
                            styles.paymentChannelBadge,
                            isSplit && styles.splitPaymentChannelBadge,
                          ]}
                        >
                          {isSplit ? `🔀 ${channelLabel}` : channelLabel}
                        </Text>
                      );
                    })()}
                  </View>
                </View>

                {isPhysicalCustodyActive && (
                  <View style={styles.ledgerRow}>
                    <Text style={styles.downpaymentLabel}>
                      Collected by Staff (In Drawer •{' '}
                      {orderDetails?.heldPaymentMethod || fallbackOrder?.heldPaymentMethod || 'Cash'})
                    </Text>
                    <Text style={styles.downpaymentValue}>
                      - ₱{Number(
                        orderDetails?.heldByStaffAmount ??
                          fallbackOrder?.heldByStaffAmount ??
                          0
                      ).toLocaleString()}
                    </Text>
                  </View>
                )}

                {digitalTransferAmount > 0 && (
                  <View style={styles.ledgerRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.downpaymentLabel}>
                        Digital Transfer {isDigitalCustodyActive ? 'Awaiting Owner Check' : 'Verified'} ({orderDetails?.digitalTransferMethod || fallbackOrder?.digitalTransferMethod || 'Digital'})
                      </Text>
                      <Text style={styles.paymentChannelBadge}>
                        {orderDetails?.digitalReferenceNote || fallbackOrder?.digitalReferenceNote || 'No reference note'}
                      </Text>
                    </View>
                    <Text style={styles.downpaymentValue}>
                      - ₱{digitalTransferAmount.toLocaleString()}
                    </Text>
                  </View>
                )}

                {Number(orderDetails?.riderFeeSettledAtDoor || 0) > 0 && (
                  <View style={styles.ledgerRow}>
                    <Text style={styles.ledgerLabel}>Rider Fee (Collected by Rider)</Text>
                    <Text style={styles.ledgerValue}>
                      - ₱{Number(orderDetails?.riderFeeSettledAtDoor || 0).toLocaleString()}
                    </Text>
                  </View>
                )}

                {orderDetails?.paymentLogs?.length ? (
                  <View style={styles.paymentHistoryBox}>
                    <Text style={styles.paymentHistoryTitle}>PAYMENT TRANSACTION HISTORY</Text>
                    {orderDetails.paymentLogs.map((payment) => (
                      <View
                        key={payment.id}
                        style={[
                          styles.paymentHistoryRow,
                          payment.isVoided && styles.paymentHistoryRowVoided,
                        ]}
                      >
                        <View style={styles.paymentHistoryCopy}>
                          <Text
                            style={[
                              styles.paymentHistoryMethod,
                              payment.isVoided && styles.voidedPaymentText,
                            ]}
                          >
                            {payment.paymentMethod === 'Cash'
                              ? '💵'
                              : payment.paymentMethod === 'Maya'
                                ? '💚'
                                : payment.paymentMethod === 'Bank Transfer'
                                  ? '🏦'
                                  : '📱'}{' '}
                            {payment.paymentMethod} • ₱
                            {Number(payment.amount).toLocaleString()}
                          </Text>
                          <Text
                            style={[
                              styles.paymentHistoryMeta,
                              payment.isVoided && styles.voidedPaymentText,
                            ]}
                          >
                            {formatPhilippineTimestamp(payment.createdAt)}
                            {payment.recordedBy ? ` • by @${payment.recordedBy.replace(/^@/, '')}` : ''}
                          </Text>
                          {(payment.referenceNumber || payment.gatewayReferenceId) && (
                            <Text
                              style={[
                                styles.paymentHistoryMeta,
                                payment.isVoided && styles.voidedPaymentText,
                              ]}
                            >
                              Ref: {payment.referenceNumber || payment.gatewayReferenceId}
                            </Text>
                          )}
                          {payment.isVoided && (
                            <>
                              <Text style={styles.voidedPaymentBadge}>
                                🚫 Voided by {payment.voidedBy || 'owner'}
                              </Text>
                              {payment.voidReason ? (
                                <Text style={styles.voidedPaymentReason}>
                                  Reason: {payment.voidReason}
                                </Text>
                              ) : null}
                            </>
                          )}
                        </View>

                        {!payment.isVoided && isOwner && (
                          <Pressable
                            style={({ pressed }) => [
                              styles.voidPaymentButton,
                              pressed && styles.buttonPressed,
                            ]}
                            onPress={() => {
                              setPaymentToVoid(payment);
                              setVoidReason('');
                              setVoidError(null);
                            }}
                          >
                            <Text style={styles.voidPaymentButtonText}>🗑️ Void</Text>
                          </Pressable>
                        )}
                      </View>
                    ))}
                  </View>
                ) : null}

                <View style={styles.balanceHighlightBox}>
                  <Text style={styles.balanceHighlightLabel}>Customer Balance Due</Text>
                  <Text
                    style={[
                      styles.balanceHighlightValue,
                      isPhysicalCustodyActive || isDigitalCustodyActive || computedBalanceDue <= 0
                        ? styles.balanceZeroText
                        : styles.balancePositiveText,
                    ]}
                  >
                    {isDigitalCustodyActive
                      ? '₱0 (Awaiting Owner Digital Check)'
                      : isPhysicalCustodyActive
                      ? '₱0 (Awaiting Owner Verification)'
                      : computedBalanceDue <= 0
                      ? '🟢 ₱0 (Paid in Full)'
                      : `🔴 ₱${computedBalanceDue.toLocaleString()}`}
                  </Text>
                </View>

                {isPhysicalCustodyActive && (
                  <View style={styles.financialCustodyNotice}>
                    <Text style={styles.financialCustodyNoticeText}>
                      ⚠️ Physical cash custody is active. Settle via Owner Drawer tab.
                    </Text>
                  </View>
                )}
                {isDigitalCustodyActive && (
                  <View style={styles.digitalFinancialNotice}>
                    <Text style={styles.digitalFinancialNoticeText}>
                      🏦 Digital funds are with the Owner account, not the physical Staff Drawer. Complete Hop 2 in the Owner Drawer tab.
                    </Text>
                  </View>
                )}
              </View>

              {/* In-Dossier Quick Payment Logger */}
              {computedBalanceDue > 0 && !isCancelled && (
                <View style={styles.paymentLoggerSection}>
                  {!isPaymentExpanded ? (
                    <Pressable
                      style={({ pressed }) => [
                        styles.expandPaymentBtn,
                        pressed && styles.buttonPressed,
                      ]}
                      onPress={() => {
                        setPaymentFeedback(null);
                        setIsPaymentExpanded(true);
                      }}
                    >
                      <Text style={styles.expandPaymentBtnText}>💵 + Record Payment</Text>
                    </Pressable>
                  ) : (
                    <View style={styles.paymentFormBox}>
                      <View style={styles.paymentFormHeader}>
                        <Text style={styles.paymentFormTitle}>Log Customer Payment</Text>
                        <Pressable onPress={() => setIsPaymentExpanded(false)}>
                          <Text style={styles.paymentFormCancelLink}>Cancel</Text>
                        </Pressable>
                      </View>

                      <Pressable
                        style={styles.fullBalanceChip}
                        onPress={() => {
                          const next = !isSplitPayment;
                          setIsSplitPayment(next);
                          if (next) {
                            setPaymentMethod2(paymentMethod === 'Cash' ? 'GCash' : 'Cash');
                            setPaymentAmount2(
                              String(Math.max(0, computedBalanceDue - (Number(paymentAmount) || 0)))
                            );
                          }
                        }}
                      >
                        <Text style={styles.fullBalanceChipText}>
                          {isSplitPayment ? '✓ Split Payment Enabled' : '➕ Split Payment (2 Channels)'}
                        </Text>
                      </Pressable>

                      {/* Amount Input + 1-Tap Full Balance Chip */}
                      <View style={styles.paymentFieldGroup}>
                        <View style={styles.amountHeaderRow}>
                          <Text style={styles.fieldLabel}>Amount Received (₱)</Text>
                          <Pressable
                            style={styles.fullBalanceChip}
                            onPress={() => setPaymentAmount(String(computedBalanceDue))}
                          >
                            <Text style={styles.fullBalanceChipText}>
                              Full Balance: ₱{computedBalanceDue.toLocaleString()}
                            </Text>
                          </Pressable>
                        </View>
                        <TextInput
                          style={styles.formTextInput}
                          placeholder="Enter amount (e.g. 3500)"
                          placeholderTextColor="#A8A29E"
                          keyboardType="numeric"
                          value={paymentAmount}
                          onChangeText={(value) => {
                            setPaymentAmount(value);
                            if (isSplitPayment) {
                              setPaymentAmount2(
                                String(Math.max(0, computedBalanceDue - (Number(value) || 0)))
                              );
                            }
                          }}
                        />
                      </View>

                      {/* Payment Method Segmented Selector */}
                      <View style={styles.paymentFieldGroup}>
                        <Text style={styles.fieldLabel}>Payment Method</Text>
                        <View style={styles.segmentedRow}>
                          {PAYMENT_METHODS.map((m) => {
                            const active = paymentMethod === m.value;
                            return (
                              <Pressable
                                key={m.value}
                                style={[
                                  styles.segmentBtn,
                                  active && styles.segmentBtnActive,
                                ]}
                                onPress={() => {
                                  setPaymentMethod(m.value);
                                  if (isSplitPayment) {
                                    setPaymentMethod2(m.value === 'Cash' ? 'GCash' : 'Cash');
                                  }
                                }}
                              >
                                <Text
                                  style={[
                                    styles.segmentBtnText,
                                    active && styles.segmentBtnTextActive,
                                  ]}
                                >
                                  {m.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>

                      {/* Reference Number / Notes Input */}
                      <View style={styles.paymentFieldGroup}>
                        <Text style={styles.fieldLabel}>Reference Number / Notes</Text>
                        <TextInput
                          style={styles.formTextInput}
                          placeholder="GCash Ref # or receipt note (optional)"
                          placeholderTextColor="#A8A29E"
                          value={referenceNumber}
                          onChangeText={setReferenceNumber}
                        />
                      </View>

                      {isSplitPayment && (
                        <>
                          <View style={styles.paymentFieldGroup}>
                            <Text style={styles.fieldLabel}>Payment 2 Amount (₱)</Text>
                            <TextInput
                              style={styles.formTextInput}
                              keyboardType="numeric"
                              value={paymentAmount2}
                              onChangeText={setPaymentAmount2}
                            />
                          </View>
                          <View style={styles.paymentFieldGroup}>
                            <Text style={styles.fieldLabel}>Payment 2 Channel</Text>
                            <View style={styles.segmentedRow}>
                              {PAYMENT_METHODS.map((method) => (
                                <Pressable
                                  key={`split-${method.value}`}
                                  style={[
                                    styles.segmentBtn,
                                    paymentMethod2 === method.value && styles.segmentBtnActive,
                                  ]}
                                  onPress={() => setPaymentMethod2(method.value)}
                                >
                                  <Text style={[
                                    styles.segmentBtnText,
                                    paymentMethod2 === method.value && styles.segmentBtnTextActive,
                                  ]}>
                                    {method.label}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>
                            <TextInput
                              style={styles.formTextInput}
                              placeholder="Reference # (optional)"
                              placeholderTextColor="#A8A29E"
                              value={referenceNumber2}
                              onChangeText={setReferenceNumber2}
                            />
                          </View>
                        </>
                      )}

                      {!isWalkInOrder({ source: orderDetails?.source ?? fallbackOrder?.source }) &&
                        (paymentMethod === 'Cash' || (isSplitPayment && paymentMethod2 === 'Cash')) && (
                          <Text style={styles.cashDownpaymentNote}>
                            🏪 Cash DP will be tracked as Received at Store Counter
                          </Text>
                        )}

                      <Pressable
                        style={({ pressed }) => [
                          styles.savePaymentBtn,
                          paymentMutation.isPending && styles.disabledBtn,
                          pressed && styles.buttonPressed,
                        ]}
                        disabled={paymentMutation.isPending}
                        onPress={handleSavePayment}
                      >
                        {paymentMutation.isPending ? (
                          <ActivityIndicator color="#FFFFFF" size="small" />
                        ) : (
                          <Text style={styles.savePaymentBtnText}>
                            {isSplitPayment ? '💾 Record Split Payment' : '✅ Save Payment'}
                          </Text>
                        )}
                      </Pressable>
                    </View>
                  )}
                </View>
              )}
            </View>

            {/* Card 3: Immutable Activity History (Black Box Audit Log) */}
            <View style={styles.card}>
              <Text style={styles.cardSectionTitle}>
                🛡️ Activity History (Black Box Audit Log)
              </Text>

              {isAuditLoading ? (
                <View style={styles.auditLoadingBox}>
                  <ActivityIndicator size="small" color="#78716C" />
                  <Text style={styles.auditEmptyText}>Loading audit timeline...</Text>
                </View>
              ) : !auditLogs || auditLogs.length === 0 ? (
                <Text style={styles.auditEmptyText}>
                  No manual modifications logged. Order is in its original state.
                </Text>
              ) : (
                <View style={styles.auditList}>
                  {auditLogs.map((log) => (
                    <View key={log.id} style={styles.auditItem}>
                      <View style={styles.auditItemHeader}>
                        <View style={styles.auditUserBadge}>
                          <Text style={styles.auditUserBadgeText}>
                            👤 {log.changedBy || 'Staff'}
                          </Text>
                        </View>
                        <Text style={styles.auditTimestamp}>
                          {formatPhilippineTimestamp(log.timestamp, { includeWeekday: true })}
                        </Text>
                      </View>
                      <Text style={styles.auditDescription}>
                        {log.changeDescription || log.changes || log.actionType}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {/* Card 4: Protected Order Cancellation Gate */}
            {!isCancelled && routingStatus !== 'Delivered' && (
              <View style={styles.cancelSection} onLayout={() => {
                if (!scrollToCancellation.current) return;
                scrollToCancellation.current = false;
                scrollRef.current?.scrollToEnd({ animated: false });
              }}>
                {!isCancelExpanded ? (
                  <Pressable
                    style={({ pressed }) => [
                      styles.triggerCancelBtn,
                      pressed && styles.buttonPressed,
                    ]}
                    onPress={() => {
                      setCancelError(null);
                      setIsCancelExpanded(true);
                    }}
                  >
                    <Text style={styles.triggerCancelBtnText}>🚫 Cancel Order</Text>
                  </Pressable>
                ) : (
                  <View style={styles.cancelConfirmBox}>
                    <View style={styles.cancelConfirmHeader}>
                      <Text style={styles.cancelConfirmTitle}>
                        🚫 Void &amp; Cancel Order #{displayOrderRef}?
                      </Text>
                      <Pressable onPress={() => setIsCancelExpanded(false)}>
                        <Text style={styles.cancelKeepText}>Keep Order</Text>
                      </Pressable>
                    </View>
                    <Text style={styles.cancelWarningSubtext}>
                      Cancelling immediately releases reserved carcass stock back into sellable inventory and records your username in the Black Box audit log.
                    </Text>

                    {cancelError && (
                      <View style={styles.cancelErrorBox}>
                        <Text style={styles.cancelErrorText}>⚠️ {cancelError}</Text>
                      </View>
                    )}

                    <Text style={styles.presetChipHeading}>SELECT PRESET REASON:</Text>
                    <View style={styles.presetChipsWrap}>
                      {PRESET_CANCEL_REASONS.map((preset) => {
                        const selected = cancelReason === preset;
                        return (
                          <Pressable
                            key={preset}
                            style={[
                              styles.reasonChip,
                              selected && styles.reasonChipSelected,
                            ]}
                            onPress={() => setCancelReason(preset)}
                          >
                            <Text
                              style={[
                                styles.reasonChipText,
                                selected && styles.reasonChipTextSelected,
                              ]}
                            >
                              {preset}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    <Text style={styles.fieldLabel}>Cancellation Reason / Remarks *</Text>
                    <TextInput
                      style={[styles.formTextInput, styles.cancelTextInput]}
                      placeholder="Enter or customize mandatory cancellation reason..."
                      placeholderTextColor="#A8A29E"
                      multiline
                      numberOfLines={3}
                      value={cancelReason}
                      onChangeText={setCancelReason}
                    />

                    <Pressable
                      style={({ pressed }) => [
                        styles.confirmCancelBtn,
                        (cancelMutation.isPending || !cancelReason.trim()) &&
                          styles.disabledBtn,
                        pressed && styles.buttonPressed,
                      ]}
                      disabled={cancelMutation.isPending || !cancelReason.trim()}
                      onPress={handleConfirmCancel}
                    >
                      {cancelMutation.isPending ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Text style={styles.confirmCancelBtnText}>
                          Confirm Cancellation
                        </Text>
                      )}
                    </Pressable>
                  </View>
                )}
              </View>
            )}
          </ScrollView>
        )}

        {paymentToVoid && (
          <View style={styles.voidDialogOverlay}>
            <View style={styles.voidDialogCard}>
              <Text style={styles.voidDialogTitle}>
                Void ₱{Number(paymentToVoid.amount).toLocaleString()} payment?
              </Text>
              <Text style={styles.voidDialogDescription}>
                Pa-void po: the transaction stays in the permanent audit history,
                while the paid total is reversed and the balance due is restored.
              </Text>
              <Text style={styles.fieldLabel}>Reason for voiding *</Text>
              <TextInput
                style={[styles.formTextInput, styles.cancelTextInput]}
                placeholder="Typo: meant ₱1,000 instead of ₱10,000"
                placeholderTextColor="#A8A29E"
                multiline
                numberOfLines={3}
                value={voidReason}
                onChangeText={(value) => {
                  setVoidReason(value);
                  setVoidError(null);
                }}
              />
              {voidError ? <Text style={styles.voidDialogError}>{voidError}</Text> : null}
              <View style={styles.voidDialogActions}>
                <Pressable
                  style={styles.voidDialogCancelButton}
                  disabled={voidPaymentMutation.isPending}
                  onPress={() => {
                    setPaymentToVoid(null);
                    setVoidReason('');
                    setVoidError(null);
                  }}
                >
                  <Text style={styles.voidDialogCancelText}>Keep Payment</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.voidDialogConfirmButton,
                    (voidPaymentMutation.isPending || !voidReason.trim()) &&
                      styles.disabledBtn,
                  ]}
                  disabled={voidPaymentMutation.isPending || !voidReason.trim()}
                  onPress={handleVoidPayment}
                >
                  {voidPaymentMutation.isPending ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.voidDialogConfirmText}>Confirm Void</Text>
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        )}

        {/* Edit Order Modal */}
        <EditOrderModal
          visible={isEditModalOpen && Boolean(orderDetails)}
          order={orderDetails || null}
          onClose={() => setIsEditModalOpen(false)}
          onSaved={() => {
            void refetchDetails();
            setPaymentFeedback({
              type: 'success',
              message: 'Order updated and kitchen schedule synchronized!',
            });
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  riderRemittancePanel: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    borderRadius: 10,
    borderWidth: 1,
    gap: 8,
    padding: 10,
  },
  ownerReviewBadge: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  ownerReviewBadgeText: { color: '#92400E', fontSize: 10, fontWeight: '800' },
  ownerConfirmationBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  ownerConfirmationComplete: { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' },
  ownerConfirmationPending: { backgroundColor: '#FFFBEB', borderColor: '#FCD34D' },
  ownerConfirmationCopy: { flex: 1 },
  ownerConfirmationTitle: { color: '#44403C', fontSize: 12, fontWeight: '900' },
  ownerConfirmationMeta: { color: '#78716C', fontSize: 10, marginTop: 2 },
  ownerConfirmButton: {
    backgroundColor: '#16A34A',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  ownerConfirmButtonText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900' },
  freebiesBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginTop: 4,
  },
  freebiesBadgeText: { color: '#92400E', fontSize: 11, fontWeight: '900' },
  promoPackageBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 4,
  },
  promoPackageBadgeText: { color: '#065F46', fontSize: 11, fontWeight: '800' },
  splitBreakdownWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  splitBreakdownPill: {
    backgroundColor: '#FAF5FF',
    borderWidth: 1,
    borderColor: '#D8B4FE',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  splitBreakdownPillText: { color: '#6B21A8', fontSize: 10, fontWeight: '800' },
  paymentAmountChannelWrap: { alignItems: 'flex-end', gap: 3 },
  paymentChannelBadge: {
    color: '#065F46',
    backgroundColor: '#ECFDF5',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    fontSize: 10,
    fontWeight: '900',
  },
  splitPaymentChannelBadge: {
    color: '#4338CA',
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
    borderWidth: 1,
  },
  paymentHistoryBox: {
    backgroundColor: '#FAFAF9',
    borderRadius: 8,
    padding: 9,
    gap: 5,
  },
  paymentHistoryTitle: { color: '#78716C', fontSize: 9, fontWeight: '900' },
  paymentHistoryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 8,
    padding: 8,
  },
  paymentHistoryRowVoided: { backgroundColor: '#FFF1F2', borderColor: '#FECDD3' },
  paymentHistoryCopy: { flex: 1, gap: 2 },
  paymentHistoryMethod: { color: '#44403C', fontSize: 11, fontWeight: '700' },
  paymentHistoryAmount: { color: '#1C1917', fontSize: 11, fontWeight: '900' },
  paymentHistoryMeta: { color: '#78716C', fontSize: 9, fontWeight: '600' },
  voidedPaymentText: { textDecorationLine: 'line-through', opacity: 0.65 },
  voidedPaymentBadge: { color: '#9F1239', fontSize: 10, fontWeight: '900', marginTop: 3 },
  voidedPaymentReason: { color: '#BE123C', fontSize: 9, fontWeight: '700' },
  voidPaymentButton: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FDA4AF',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  voidPaymentButtonText: { color: '#BE123C', fontSize: 10, fontWeight: '900' },
  voidDialogOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 100,
    elevation: 20,
    backgroundColor: 'rgba(28, 25, 23, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  voidDialogCard: {
    width: '100%',
    maxWidth: 430,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  voidDialogTitle: { color: '#1C1917', fontSize: 18, fontWeight: '900' },
  voidDialogDescription: { color: '#57534E', fontSize: 12, lineHeight: 18 },
  voidDialogError: { color: '#BE123C', fontSize: 11, fontWeight: '700' },
  voidDialogActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  voidDialogCancelButton: {
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  voidDialogCancelText: { color: '#44403C', fontSize: 12, fontWeight: '800' },
  voidDialogConfirmButton: {
    minWidth: 110,
    alignItems: 'center',
    backgroundColor: '#E11D48',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  voidDialogConfirmText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  safeArea: {
    flex: 1,
    backgroundColor: '#FAF6F4',
  },
  stickyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#181312',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#2E2320',
  },
  headerLeft: {
    flex: 1,
    marginRight: 12,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 4,
  },
  orderIdText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FBBF24',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  vipBadge: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  vipBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusUnassigned: {
    backgroundColor: '#F5F5F4',
    borderColor: '#D6D3D1',
  },
  statusUnassignedText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#44403C',
  },
  statusAssigned: {
    backgroundColor: '#DBEAFE',
    borderColor: '#93C5FD',
  },
  statusAssignedText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  statusDelivered: {
    backgroundColor: '#D1FAE5',
    borderColor: '#6EE7B7',
  },
  statusDeliveredText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#047857',
  },
  statusCancelled: {
    backgroundColor: '#FFE4E6',
    borderColor: '#FDA4AF',
  },
  statusCancelledText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#BE123C',
  },
  statusDraft: {
    backgroundColor: '#F5F3FF',
    borderColor: '#DDD6FE',
  },
  statusDraftText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#6D28D9',
  },
  draftInquiryBanner: {
    backgroundColor: '#F5F3FF',
    borderWidth: 1.5,
    borderColor: '#DDD6FE',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  draftInquiryBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#6D28D9',
    marginBottom: 4,
  },
  draftInquiryBannerSubtitle: {
    fontSize: 11,
    color: '#5B21B6',
    lineHeight: 16,
    fontWeight: '500',
  },
  headerCustomerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  customerNameTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
    flexShrink: 1,
  },
  customerContactLine: {
    color: '#D6D3D1',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  closeButton: {
    backgroundColor: '#2E2320',
    borderWidth: 1,
    borderColor: '#44403C',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  closeButtonText: {
    color: '#E7E5E4',
    fontSize: 13,
    fontWeight: '700',
  },
  quickActionBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
  },
  quickActionBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  callCustomerBtn: {
    backgroundColor: '#ECFDF5',
    borderColor: '#6EE7B7',
  },
  callCustomerBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  copyReceiptBtn: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  copyReceiptBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400E',
  },
  editOrderBtn: {
    backgroundColor: '#EFF6FF',
    borderColor: '#93C5FD',
  },
  editOrderBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1E40AF',
  },
  copiedBanner: {
    backgroundColor: '#065F46',
    paddingVertical: 8,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  copiedBannerText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  feedbackBanner: {
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  feedbackSuccess: {
    backgroundColor: '#D1FAE5',
    borderBottomColor: '#6EE7B7',
  },
  feedbackError: {
    backgroundColor: '#FFE4E6',
    borderBottomColor: '#FDA4AF',
  },
  feedbackSuccessText: {
    color: '#065F46',
    fontSize: 12,
    fontWeight: '700',
  },
  feedbackErrorText: {
    color: '#9F1239',
    fontSize: 12,
    fontWeight: '700',
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#57534E',
    fontWeight: '600',
  },
  errorText: {
    fontSize: 14,
    color: '#BE123C',
    fontWeight: '600',
    marginBottom: 12,
  },
  retryBtn: {
    backgroundColor: '#C81E1E',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  scrollArea: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 16,
  },
  cancelledAlertBox: {
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FECDD3',
    borderRadius: 12,
    padding: 14,
  },
  cancelledAlertTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#9F1239',
    marginBottom: 4,
  },
  cancelledAlertReason: {
    fontSize: 13,
    fontWeight: '600',
    color: '#881337',
  },
  physicalCustodyBanner: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  physicalCustodyBannerIcon: {
    fontSize: 20,
  },
  physicalCustodyBannerContent: {
    flex: 1,
  },
  physicalCustodyBannerTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 2,
  },
  physicalCustodyBannerSubtitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B45309',
  },
  digitalCustodyBanner: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  digitalCustodyBannerTitle: {
    fontSize: 12,
    fontWeight: '900',
    color: '#1E3A8A',
    marginBottom: 2,
  },
  digitalCustodyBannerSubtitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  digitalReferenceNote: {
    fontSize: 11,
    fontWeight: '600',
    color: '#1E40AF',
    marginTop: 3,
  },
  riderFeePayoutBanner: {
    backgroundColor: '#FFFBEB',
    borderWidth: 2,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 12,
  },
  riderFeePayoutBannerText: {
    fontSize: 12,
    fontWeight: '900',
    color: '#92400E',
    lineHeight: 18,
  },
  financialCustodyNotice: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
  },
  financialCustodyNoticeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B45309',
  },
  digitalFinancialNotice: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
  },
  digitalFinancialNoticeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  cardSectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
    paddingBottom: 10,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F5F4',
  },
  infoGrid: {
    gap: 10,
  },
  metaBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metaPill: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  metaPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#44403C',
  },
  infoBlock: {
    marginBottom: 2,
  },
  infoLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#78716C',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1C1917',
  },
  infoValueHighlight: {
    fontSize: 14,
    fontWeight: '700',
    color: '#92400E',
  },
  remarksBox: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  remarksLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 3,
  },
  remarksText: {
    fontSize: 13,
    color: '#292524',
    fontWeight: '500',
  },
  courierSection: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F5F5F4',
  },
  courierHeading: {
    fontSize: 10,
    fontWeight: '800',
    color: '#78716C',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  courierBoxDelivery: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 10,
    padding: 12,
  },
  assignRiderButton: {
    marginTop: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#93C5FD',
    backgroundColor: '#EFF6FF',
    borderRadius: 9,
    paddingVertical: 9,
  },
  assignRiderButtonText: { color: '#1E40AF', fontSize: 12, fontWeight: '800' },
  disabledButton: { opacity: 0.5 },
  courierBoxLalamove: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 12,
  },
  courierBoxPickup: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 10,
    padding: 12,
  },
  courierBoxMain: {
    flex: 1,
    marginRight: 8,
  },
  courierPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1C1917',
  },
  courierSecondaryText: {
    fontSize: 11,
    color: '#57534E',
    marginTop: 2,
  },
  callRiderBtn: {
    backgroundColor: '#DBEAFE',
    borderWidth: 1,
    borderColor: '#93C5FD',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  callRiderBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E40AF',
  },
  courierPillNeutral: {
    backgroundColor: '#E7E5E4',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  courierPillNeutralText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#44403C',
  },
  clearanceBadgeCleared: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  clearanceTextCleared: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  clearanceBadgeHold: {
    backgroundColor: '#FFE4E6',
    borderWidth: 1,
    borderColor: '#FDA4AF',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
  },
  clearanceTextHold: {
    fontSize: 11,
    fontWeight: '700',
    color: '#9F1239',
  },
  itemsList: {
    gap: 8,
    marginBottom: 14,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#F5F5F4',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  itemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  itemQtyBadge: {
    fontSize: 13,
    fontWeight: '800',
    color: '#C81E1E',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  itemName: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1C1917',
  },
  itemTotal: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  addOnsBox: {
    backgroundColor: '#FFFBEB',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FEF3C7',
  },
  addOnsLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
    marginBottom: 2,
  },
  addOnsValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#451A03',
  },
  ledgerContainer: {
    borderTopWidth: 1,
    borderTopColor: '#E7E5E4',
    paddingTop: 12,
    gap: 6,
  },
  ledgerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ledgerDivider: {
    borderTopWidth: 1,
    borderTopColor: '#F5F5F4',
    paddingTop: 8,
    marginTop: 4,
  },
  ledgerLabel: {
    fontSize: 13,
    color: '#57534E',
  },
  ledgerValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#292524',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  ledgerDiscountLabel: {
    fontSize: 13,
    color: '#E11D48',
  },
  ledgerDiscountValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#E11D48',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  grandTotalLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
  },
  grandTotalValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  downpaymentLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#047857',
  },
  downpaymentValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#047857',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  balanceHighlightBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 6,
  },
  balanceHighlightLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1C1917',
  },
  balanceHighlightValue: {
    fontSize: 15,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  balanceZeroText: {
    color: '#047857',
  },
  balancePositiveText: {
    color: '#DC2626',
  },
  paymentLoggerSection: {
    marginTop: 14,
  },
  expandPaymentBtn: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expandPaymentBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  paymentFormBox: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 12,
    padding: 14,
    gap: 12,
  },
  paymentFormHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  paymentFormTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#065F46',
  },
  paymentFormCancelLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534E',
  },
  paymentFieldGroup: {
    gap: 6,
  },
  cashDownpaymentNote: {
    fontSize: 12,
    fontWeight: '600',
    color: '#92400E',
  },
  amountHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#292524',
  },
  fullBalanceChip: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#34D399',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  fullBalanceChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#065F46',
  },
  formTextInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1C1917',
  },
  segmentedRow: {
    flexDirection: 'row',
    gap: 8,
  },
  segmentBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#065F46',
    borderColor: '#065F46',
  },
  segmentBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  segmentBtnTextActive: {
    color: '#FFFFFF',
  },
  savePaymentBtn: {
    backgroundColor: '#059669',
    borderRadius: 9,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  savePaymentBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  auditLoadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  auditEmptyText: {
    fontSize: 13,
    color: '#78716C',
    fontStyle: 'italic',
  },
  auditList: {
    gap: 10,
  },
  auditItem: {
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 10,
    padding: 10,
  },
  auditItemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  auditUserBadge: {
    backgroundColor: '#E7E5E4',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  auditUserBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#292524',
  },
  auditTimestamp: {
    fontSize: 11,
    color: '#78716C',
  },
  auditDescription: {
    fontSize: 13,
    color: '#1C1917',
    fontWeight: '500',
    lineHeight: 18,
  },
  cancelSection: {
    marginTop: 4,
  },
  triggerCancelBtn: {
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FECDD3',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  triggerCancelBtnText: {
    color: '#BE123C',
    fontSize: 14,
    fontWeight: '800',
  },
  cancelConfirmBox: {
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FDA4AF',
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  cancelConfirmHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cancelConfirmTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#9F1239',
  },
  cancelKeepText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534E',
  },
  cancelWarningSubtext: {
    fontSize: 12,
    color: '#881337',
    lineHeight: 17,
  },
  cancelErrorBox: {
    backgroundColor: '#FFE4E6',
    borderRadius: 8,
    padding: 8,
  },
  cancelErrorText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9F1239',
  },
  presetChipHeading: {
    fontSize: 10,
    fontWeight: '800',
    color: '#9F1239',
    letterSpacing: 0.6,
    marginTop: 4,
  },
  presetChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  reasonChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FECDD3',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  reasonChipSelected: {
    backgroundColor: '#BE123C',
    borderColor: '#BE123C',
  },
  reasonChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#881337',
  },
  reasonChipTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  cancelTextInput: {
    minHeight: 68,
    textAlignVertical: 'top',
  },
  confirmCancelBtn: {
    backgroundColor: '#DC2626',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  confirmCancelBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  disabledBtn: {
    opacity: 0.5,
  },
  buttonPressed: {
    opacity: 0.75,
  },
  intelHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingBottom: 10,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F5F4',
  },
  intelTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  intelCardTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
  },
  lifetimeOrdersBadge: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  lifetimeOrdersBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#92400E',
  },
  updateNotesTriggerBtn: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  updateNotesTriggerText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#292524',
  },
  intelDisplayStack: {
    gap: 10,
  },
  preferenceDisplayBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 10,
    padding: 10,
  },
  preferenceDisplayLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1E40AF',
    marginBottom: 3,
  },
  preferenceDisplayText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1E3A8A',
  },
  complaintDisplayBox: {
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 10,
    padding: 10,
  },
  complaintDisplayBoxActive: {
    backgroundColor: '#FFF1F2',
    borderColor: '#FDA4AF',
  },
  complaintDisplayLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#78716C',
    marginBottom: 3,
  },
  complaintDisplayLabelActive: {
    color: '#9F1239',
  },
  complaintDisplayText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#57534E',
  },
  complaintDisplayTextActive: {
    color: '#881337',
    fontWeight: '700',
  },
  notesEditorBox: {
    backgroundColor: '#FAFAF9',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 12,
    padding: 12,
    gap: 12,
  },
  notesEditorActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  notesCancelBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  notesCancelBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534E',
  },
  notesSaveBtn: {
    backgroundColor: '#C81E1E',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notesSaveBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
