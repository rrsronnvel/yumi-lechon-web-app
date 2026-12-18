import { canViewFinancialTotals, hasRole, roleAccess } from "../utils/roles";
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  ScrollView,
  FlatList,
  Pressable,
  TextInput,
  Modal,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Platform,
  type ListRenderItem,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { useAuth } from '../context/AuthContext';
import {
  usePendingRiderSettlements,
  usePendingPickupSettlements,
  usePendingLalamoveSettlements,
  useDownpaymentTracker,
  useQrSessionStatus,
  useCreateQrSessionMutation,
  useStaffValidateQrMutation,
  useRejectRiderSignatureMutation,
  useOwnerApproveQrMutation,
  useRevertCustodyMutation,
  useCounterCollectPickupMutation,
  useReleaseLalamoveMutation,
  useSettleManualPaymentMutation,
  useToggleDownpaymentRemittanceMutation,
  useVerifyDigitalSettlementMutation,
  useOpenRiderShortages,
  type PendingLalamoveSettlement,
  type PendingPickupSettlement,
  type PendingSettlementDrop,
  type DownpaymentTrackerItem,
  type RiderShortage,
} from '../hooks/useManifest';
import { useDebouncedSearch } from '../hooks/useDebouncedSearch';
import { formatPhilippineTimestamp } from '../utils/philippineTimestamp';
import WalkInBadge from '../components/orders/WalkInBadge';
import PersonalFbBadge from '../components/orders/PersonalFbBadge';
import OrderDossierModal from '../components/orders/OrderDossierModal';
import { BulkRemitDpModal } from '../components/orders/BulkRemitDpModal';
import RiderAssignmentPanel from '../components/orders/RiderAssignmentPanel';
import RiderRemittanceFields, { RemittanceVarianceFields, RiderVariancePill } from '../components/orders/RiderRemittanceFields';
import RiderShortageCollectionForm from '../components/orders/RiderShortageCollectionForm';
import { isWalkInOrder } from '../utils/walkIn';
import { isPersonalFbOrder } from '../utils/personalFb';
import { isStoreCounterCash } from '../utils/paymentChannelHelper';
import { isTentativeEvent, sortManifestItemsByDateAscending, type ManifestListItem } from '../utils/manifestDates';
import { describeSupportRider, supportRiderExpenseLabel, type SupportRiderPlan } from '../utils/riderAssignment';
import { calculateRemittanceVariance, expectedRiderRemittance, formatPeso, parsePesoInput } from '../utils/riderRemittance';

type DrawerTabKey = 'hop2' | 'riders' | 'pickups' | 'downpayments' | 'lalamove';
type DpFilterKey = 'all' | 'cash' | 'digital' | 'walkin' | 'unremitted' | 'remitted';
const DRAWER_PAGE_SIZE = 25;
const EMPTY_ROWS: never[] = [];

interface DigitalVerifyTarget {
  orderId: number;
  orderReference?: string;
  customerName: string;
  amount: number;
  method?: string | null;
  referenceNote?: string | null;
  fulfillmentType?: string;
  riderName?: string | null;
}

interface PendingDigitalFields {
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  pendingDigitalMethod?: string | null;
  pendingDigitalAmount?: number | null;
}

function getPendingDigitalAmount(item: PendingDigitalFields): number {
  return Number(item.pendingDigitalAmount ?? item.digitalTransferAmount ?? 0);
}

function getPendingDigitalMethod(item: PendingDigitalFields): string | null {
  return item.pendingDigitalMethod ?? item.digitalTransferMethod ?? null;
}

function isPhysicalDrawerStatus(status?: string | null): boolean {
  return status === 'InStaffDrawer' || status === 'PendingOwnerVerification';
}

function isAwaitingOwnerStatus(status?: string | null): boolean {
  return isPhysicalDrawerStatus(status) ||
    status === 'AwaitingOwnerDigitalVerification' ||
    status === 'PendingDigitalCheck';
}

function isUnassignedRiderName(name?: string | null): boolean {
  const normalized = name?.trim().toLowerCase();
  return !normalized || normalized === 'unassigned';
}

function isDigitalDownpayment(item: DownpaymentTrackerItem): boolean {
  const method = (item.paymentMethod || item.downpaymentMethod || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-_]+/g, '');
  return ['gcash', 'directgcash', 'manualgcash', 'maya', 'banktransfer'].includes(method);
}

function formatTrackerDate(value?: string | null): string {
  if (!value) return 'Date TBD';
  const localMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const parsed = localMatch
    ? new Date(Number(localMatch[1]), Number(localMatch[2]) - 1, Number(localMatch[3]))
    : new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Date TBD';
  return parsed.toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTrackerPaidDate(value?: string | null): string {
  return formatPhilippineTimestamp(value, {
    dateOnly: true,
    fallback: 'Date TBD',
  });
}

function formatTrackerDateTime(value?: string | null): string {
  return formatPhilippineTimestamp(value, { assumeUtcIfNoZone: false });
}

function matchesManifestSearch(
  item: ManifestListItem & {
    customerName?: string | null;
    riderName?: string | null;
    supportRiderName?: string | null;
    riderSignedBy?: string | null;
    deliveryAddress?: string | null;
    address?: string | null;
  },
  query: string
) {
  if (!query) return true;

  const orderId = item.orderId ?? item.id;
  const normalizedOrderQuery = query.replace(/^#/, '');
  const orderReference = String(item.orderReference ?? '')
    .toLowerCase()
    .replace(/^#/, '');
  const textValues = [
    item.customerName,
    item.riderName,
    item.supportRiderName,
    item.riderSignedBy,
    item.deliveryAddress,
    item.address,
  ];

  return (
    (orderId != null && String(orderId).includes(normalizedOrderQuery)) ||
    orderReference.includes(normalizedOrderQuery) ||
    textValues.some((value) =>
      String(value ?? '')
        .toLowerCase()
        .includes(query)
    )
  );
}

interface ActiveModalState extends SupportRiderPlan {
  workflow: 'hop2_owner' | 'hop1_rider' | 'pickup_collect' | 'lalamove_pay';
  orderId: number;
  customerName: string;
  expectedAmount: number;
  riderName?: string;
  riderSignedBy?: string | null;
  heldByStaffName?: string | null;
  heldPaymentMethod?: string | null;
  heldByStaffAmount?: number | null;
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  digitalReferenceNote?: string | null;
  totalCollected?: number;
  deliveryFee?: number;
  isTrustedCustomer?: boolean;
  remittanceVariance?: number;
  expectedNetRemittance?: number;
  riderShortageCollected?: boolean;
}

const PHILIPPINE_TIME_ZONE = 'Asia/Manila';

function getPhilippineDateKey(value: Date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: PHILIPPINE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);
}

function getScheduleBadge(targetDeliveryTime?: string | null) {
  if (!targetDeliveryTime) {
    return { label: '📅 Schedule unavailable', isPast: false };
  }

  const localMatch = targetDeliveryTime.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/
  );
  const dateKey = localMatch
    ? `${localMatch[1]}-${localMatch[2]}-${localMatch[3]}`
    : getPhilippineDateKey(new Date(targetDeliveryTime));
  const isPast = dateKey < getPhilippineDateKey();

  const scheduleDate = localMatch
    ? new Date(
        Number(localMatch[1]),
        Number(localMatch[2]) - 1,
        Number(localMatch[3]),
        Number(localMatch[4]),
        Number(localMatch[5])
      )
    : new Date(targetDeliveryTime);
  const dateLabel = scheduleDate.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timeLabel = scheduleDate.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });

  return {
    label: isPast
      ? `⚠️ ${dateLabel} • Past Shift`
      : `📅 ${dateLabel} • ${timeLabel}`,
    isPast,
  };
}

function ScheduleBadge({ targetDeliveryTime }: { targetDeliveryTime?: string | null }) {
  const schedule = getScheduleBadge(targetDeliveryTime);
  return (
    <View style={[styles.scheduleBadge, schedule.isPast && styles.scheduleBadgePast]}>
      <Text
        style={[
          styles.scheduleBadgeText,
          schedule.isPast && styles.scheduleBadgeTextPast,
        ]}
      >
        {schedule.label}
      </Text>
    </View>
  );
}

interface DownpaymentRowCardProps {
  item: DownpaymentTrackerItem;
  isOwner: boolean;
  onToggle: (item: DownpaymentTrackerItem) => void;
  isPending: boolean;
}

const DownpaymentRowCard = React.memo(function DownpaymentRowCard({
  item,
  isOwner,
  onToggle,
  isPending,
}: DownpaymentRowCardProps) {
  const source = item.bookingSource?.trim();
  const hasSourceBadge = isWalkInOrder({ source, customerName: source ? undefined : item.customerName }) ||
    isPersonalFbOrder({ source });
  const method = item.paymentMethod || item.downpaymentMethod || 'Unspecified';
  const amount = Number(item.amount ?? item.downpaymentAmount ?? 0);
  const isRemitted = Boolean(item.isRemittedToOwner ?? item.isDpRemittedToOwner);
  const isCash = isStoreCounterCash(item);
  const reference = String(item.orderReference || item.orderId).replace(/^#/, '');
  const encodedBy = item.encodedBy
    ? item.encodedBy.startsWith('@')
      ? item.encodedBy
      : `@${item.encodedBy}`
    : '@unknown';

  const paidDateStr = formatTrackerPaidDate(item.paidAt ?? item.createdAt);
  const eventDateStr = isTentativeEvent(item)
    ? 'TBD / Tentative'
    : formatTrackerDate(item.eventDate ?? item.targetDeliveryTime);

  const installmentLabel =
    item.installmentCount && item.installmentCount > 1
      ? `Paid ${paidDateStr} • Payment ${item.installmentIndex ?? 1}/${item.installmentCount}`
      : `Paid ${paidDateStr}`;

  return (
    <View
      style={[
        styles.dpTrackerCard,
        !isRemitted && isCash && styles.dpTrackerCardUrgent,
      ]}
    >
      <View style={styles.cardHeaderRow}>
        <View style={styles.rowCenterWrap}>
          <Text style={styles.monoOrderId}>#{reference}</Text>
          {item.isDraft && (
            <View style={styles.dpBookingBadge}>
              <Text style={styles.dpBookingBadgeText}>📝 Tentative Draft</Text>
            </View>
          )}
          <View style={styles.dpInstallmentPill}>
            <Text style={styles.dpInstallmentPillText}>{installmentLabel}</Text>
          </View>
        </View>
        <Text
          style={[
            styles.dpAmount,
            !isRemitted && isCash && styles.dpAmountUrgent,
          ]}
        >
          ₱{amount.toLocaleString()}
        </Text>
      </View>

      <View style={styles.customerBadgeRow}>
        <Text style={styles.dpCustomerMode} numberOfLines={1}>
          {item.customerName} - {method.toLowerCase()}
        </Text>
        <WalkInBadge source={item.bookingSource} customerName={item.customerName} />
        <PersonalFbBadge source={item.bookingSource} />
      </View>
      <Text style={styles.dpMetaText}>
        📅 Event: {eventDateStr} • Encoded by {encodedBy}
      </Text>
      <Text style={styles.dpMetaText}>
        📞 {item.phoneNumber || 'No phone'}
      </Text>
      <View style={styles.rowCenterWrap}>
        {!hasSourceBadge && (
          <View style={styles.dpBookingBadge}>
            <Text style={styles.dpBookingBadgeText}>{source || 'Source not recorded'}</Text>
          </View>
        )}
        {isCash && (
          <View style={[styles.dpBookingBadge, styles.dpCashBadge]}>
            <Text style={[styles.dpBookingBadgeText, styles.dpCashBadgeText]}>🏪 Cash @ Store</Text>
          </View>
        )}
      </View>

      {isRemitted ? (
        <View style={styles.dpRemittedPanel}>
          <Text style={styles.dpRemittedBadge}>✅ Remitted to Owner</Text>
          <Text style={styles.dpRemittedMeta}>
            {formatTrackerDateTime(item.remittedAt ?? item.dpRemittedAt)}
            {item.remittedBy || item.dpRemittedBy ? ` • by ${item.remittedBy || item.dpRemittedBy}` : ''}
          </Text>
          {isOwner && (
            <Pressable
              style={styles.dpUndoButton}
              disabled={isPending}
              onPress={() => onToggle(item)}
            >
              <Text style={styles.dpUndoButtonText}>↩ Mark Unverified</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <View style={styles.dpUnremittedPanel}>
          <Text style={styles.dpUnremittedBadge}>⏳ Unremitted</Text>
          {isOwner ? (
            <Pressable
              style={[
                styles.dpVerifyButton,
                isPending && styles.disabledBtn,
              ]}
              disabled={isPending}
              onPress={() => onToggle(item)}
            >
              <Text style={styles.dpVerifyButtonText}>✓ Mark Remitted</Text>
            </Pressable>
          ) : (
            <Text style={styles.dpOwnerOnlyHint}>
              Owner verification required
            </Text>
          )}
        </View>
      )}
    </View>
  );
});

interface Hop2Item {
  key: string;
  sourceType: 'Rider Delivery' | 'Walk-in Pickup';
  orderId: number;
  orderReference: string;
  customerName: string;
  facebookName?: string | null;
  source?: string;
  isTrustedCustomer: boolean;
  amount: number;
  riderName: string;
  riderSignedBy?: string | null;
  heldByStaffName: string;
  heldPaymentMethod?: string | null;
  heldByStaffAmount?: number | null;
  digitalTransferMethod?: string | null;
  digitalTransferAmount?: number | null;
  digitalReferenceNote?: string | null;
  totalCollected: number;
  deliveryFee: number;
  custodyStatus: string;
  targetDeliveryTime?: string | null;
  deliveryAddress?: string | null;
  expectedNetRemittance?: number;
  remittanceVariance?: number;
  riderShortageCollected?: boolean;
}

const Hop2RowCard = React.memo(function Hop2RowCard({
  item, isOwner, isVerifying, canRevert, onVerify, onRemit, onRevert,
}: {
  item: Hop2Item;
  isOwner: boolean;
  isVerifying: boolean;
  canRevert: (heldBy?: string | null) => boolean;
  onVerify: (target: DigitalVerifyTarget) => void;
  onRemit?: (item: Hop2Item) => void;
  onRevert: (orderId: number, heldBy?: string | null) => void;
}) {
  return (
    <View style={styles.itemCardDrawer}>
      <View style={styles.cardHeaderRow}>
        <View style={styles.rowCenterWrap}>
          <Text style={styles.monoOrderId}>#{item.orderId}</Text>
          {item.isTrustedCustomer && (
            <View style={styles.vipBadge}>
              <Text style={styles.vipBadgeText}>👑 VIP</Text>
            </View>
          )}
          <View style={styles.sourceTag}>
            <Text style={styles.sourceTagText}>{item.sourceType}</Text>
          </View>
        </View>
        <Text style={styles.drawerAmountBig}>
          ₱{item.amount.toLocaleString()}
        </Text>
      </View>

      <Text style={styles.customerNameText}>{item.customerName}</Text>
      <WalkInBadge
        source={item.source}
        customerName={item.customerName}
        facebookName={item.facebookName}
      />
      <PersonalFbBadge source={item.source} />
      <ScheduleBadge targetDeliveryTime={item.targetDeliveryTime} />
      <RiderVariancePill
        expected={item.expectedNetRemittance ?? 0}
        variance={item.remittanceVariance ?? 0}
        collected={item.riderShortageCollected}
      />

      <View style={styles.custodyMetaBox}>
        <Text style={styles.custodyMetaLine}>
          {Number(item.digitalTransferAmount ?? 0) > 0
            ? '🏦 Awaiting Bank Check • Logged by: '
            : '🟡 Held in Drawer by: '}
          <Text style={styles.custodyMetaStrong}>
            {item.heldByStaffName}
          </Text>
        </Text>
        {item.digitalReferenceNote ? (
          <Text style={styles.custodyMetaLine}>
            Bank / Reference: {item.digitalReferenceNote}
          </Text>
        ) : null}
        <Text style={styles.custodyMetaLine}>
          🛵 Origin:{' '}
          <Text style={styles.custodyMetaStrong}>
            {item.riderSignedBy || item.riderName}
          </Text>
        </Text>
      </View>

      <View style={styles.cardActionRow}>
        {Number(item.digitalTransferAmount ?? 0) > 0 ? (
          isOwner ? (
            <Pressable
              style={({ pressed }) => [
                styles.verifyDigitalBtn,
                pressed && styles.btnPressed,
                isVerifying && styles.disabledBtn,
              ]}
              disabled={isVerifying}
              onPress={() =>
                onVerify({
                  orderId: item.orderId,
                  orderReference: item.orderReference,
                  customerName: item.customerName,
                  amount: Number(item.digitalTransferAmount ?? item.amount),
                  method: item.digitalTransferMethod,
                  referenceNote: item.digitalReferenceNote,
                  fulfillmentType: item.sourceType === 'Rider Delivery' ? 'Delivery' : 'Pickup',
                  riderName: item.riderName,
                })
              }
            >
              {isVerifying ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.verifyDigitalBtnText}>
                  👑 Verify Digital Deposit
                </Text>
              )}
            </Pressable>
          ) : (
            <View style={styles.awaitingOwnerBadge}>
              <Text style={styles.awaitingOwnerBadgeText}>
                🏦 Awaiting Owner Verification
              </Text>
            </View>
          )
        ) : (
          (onRemit ? <Pressable
            style={({ pressed }) => [
              styles.remitOwnerBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => onRemit(item)}
          >
            <Text style={styles.remitOwnerBtnText}>
              👑 Remit / Approve to Owner
            </Text>
          </Pressable> : <Text style={styles.awaitingOwnerBadgeText}>Awaiting Owner</Text>)
        )}

        {canRevert(item.heldByStaffName) && (
          <Pressable
            style={({ pressed }) => [
              styles.undoIconBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() =>
              onRevert(
                item.orderId,
                item.heldByStaffName
              )
            }
          >
            <Text style={styles.undoIconBtnText}>↩️ Undo</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

const RiderRowCard = React.memo(function RiderRowCard({
  drop, canDispatch, assignmentOpen, onToggleAssignment, onCloseAssignment, onOpenSettlement, onRemit, canRevert, onRevert,
}: {
  drop: PendingSettlementDrop;
  canDispatch: boolean;
  assignmentOpen: boolean;
  onToggleAssignment: (orderId: number) => void;
  onCloseAssignment: () => void;
  onOpenSettlement: (drop: PendingSettlementDrop) => void;
  onRemit?: (drop: PendingSettlementDrop) => void;
  canRevert: (heldBy?: string | null) => boolean;
  onRevert: (orderId: number, heldBy?: string | null) => void;
}) {
  const isInDrawer = isPhysicalDrawerStatus(drop.custodyStatus);
  const isAwaitingDigital = getPendingDigitalAmount(drop) > 0;
  const isAwaitingOwner = isAwaitingOwnerStatus(drop.custodyStatus) || isAwaitingDigital;
  const expected = expectedRiderRemittance(drop);
  const displayedRemittance = isInDrawer
    ? drop.heldByStaffAmount ?? drop.netRemittance
    : isAwaitingDigital ? getPendingDigitalAmount(drop) : expected;
  const remittanceLabel = isInDrawer ? 'Actual Cash Held' : isAwaitingDigital ? 'Digital Deposit' : 'Expected Net Remittance';
  const targetOrderId = drop.orderId || drop.id;
  const backupRider = describeSupportRider(drop);
  const isUnassignedRider = isUnassignedRiderName(drop.riderName);

  return (
    <View
      style={[
        styles.itemCard,
        isInDrawer && styles.itemCardDrawerHighlight,
      ]}
    >
      <View style={styles.cardHeaderRow}>
        <View style={styles.rowCenterWrap}>
          <Text style={styles.monoOrderId}>#{String(drop.orderReference || targetOrderId).replace(/^#/, '')}</Text>
          {drop.isTrustedCustomer && (
            <View style={styles.vipBadge}>
              <Text style={styles.vipBadgeText}>👑 VIP</Text>
            </View>
          )}
          {isUnassignedRider ? (
            <View style={{ backgroundColor: '#FEF3C7', borderColor: '#F59E0B', borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 }}>
              <Text style={{ color: '#78350F', fontSize: 11, fontWeight: '900' }}>
                ⚠️ No Rider
              </Text>
            </View>
          ) : (
            <Text style={styles.riderBadgeText}>🛵 {drop.riderName}</Text>
          )}
        </View>

        {isInDrawer ? (
          <View style={styles.custodyPillDrawer}>
            <Text style={styles.custodyPillDrawerText}>
              🟡 In Drawer • Held by {drop.heldByStaffName || 'Cashier'}
            </Text>
          </View>
        ) : isAwaitingDigital ? (
          <View style={styles.custodyPillDigital}>
            <Text style={styles.custodyPillDigitalText}>
              🏦 Awaiting Bank Check
            </Text>
            <Text style={styles.custodyReferenceText}>
              {drop.digitalReferenceNote || 'Reference pending'}
            </Text>
          </View>
        ) : (
          <View style={styles.custodyPillUncollected}>
            <Text style={styles.custodyPillUncollectedText}>
              ⚪ Uncollected
            </Text>
          </View>
        )}
      </View>

      <Text style={styles.customerNameText}>{drop.customerName}</Text>
      {backupRider && <Text style={styles.backupRiderBadgeText}>{backupRider}</Text>}
      <WalkInBadge
        source={drop.source}
        customerName={drop.customerName}
        facebookName={drop.facebookName}
      />
      <PersonalFbBadge source={drop.source} />
      <ScheduleBadge targetDeliveryTime={drop.targetDeliveryTime} />
      <Text style={styles.addressSubText} numberOfLines={1}>
        📍 {drop.deliveryAddress || 'Store Delivery'}
      </Text>

      {/* 3-Column Financial Split Box */}
      <View style={styles.splitGrid}>
        <View style={styles.splitCell}>
          <Text style={styles.splitCellLabel}>Total Collected</Text>
          <Text style={styles.splitCellVal}>
            ₱{drop.totalCollected.toLocaleString()}
          </Text>
        </View>
        <View style={styles.splitCell}>
          <Text style={styles.splitCellLabel}>Rider Cut</Text>
          <Text style={styles.splitCellFee}>
            -₱{drop.riderDeliveryFee.toLocaleString()}
          </Text>
        </View>
        <View style={[styles.splitCell, styles.splitCellNet]}>
          <Text style={styles.splitCellNetLabel}>{remittanceLabel}</Text>
          <Text style={styles.splitCellNetVal}>{formatPeso(displayedRemittance)}</Text>
        </View>
      </View>

      <RiderVariancePill
        expected={expected}
        variance={drop.remittanceVariance ?? 0}
        collected={drop.riderShortageCollected}
      />

      {canDispatch && !isAwaitingOwner && (
        <View style={styles.riderAssignmentBox}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: assignmentOpen }}
            style={styles.riderAssignmentButton}
            onPress={() => onToggleAssignment(targetOrderId)}
          >
            <Text style={styles.riderBadgeText}>🛵 Assign / Change Riders</Text>
          </Pressable>
          {assignmentOpen && (
            <RiderAssignmentPanel orderId={targetOrderId} onSaved={onCloseAssignment} />
          )}
        </View>
      )}

      {/* Action Row */}
      <View style={styles.cardActionRow}>
        {isAwaitingOwner ? (
          <>
            {onRemit ? <Pressable
              style={({ pressed }) => [
                styles.remitOwnerBtn,
                pressed && styles.btnPressed,
              ]}
              onPress={() => onRemit(drop)}
            >
              <Text style={styles.remitOwnerBtnText}>
                👑 Remit to Owner
              </Text>
            </Pressable> : <Text style={styles.awaitingOwnerBadgeText}>Awaiting Owner</Text>}

            {canRevert(drop.heldByStaffName) && (
              <Pressable
                style={({ pressed }) => [
                  styles.undoIconBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() =>
                  onRevert(
                    targetOrderId,
                    drop.heldByStaffName
                  )
                }
              >
                <Text style={styles.undoIconBtnText}>↩️ Undo</Text>
              </Pressable>
            )}
          </>
        ) : (
          <Pressable
            style={({ pressed }) => [
              styles.settleGreenBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => onOpenSettlement(drop)}
          >
            <Text style={styles.settleGreenBtnText}>
              {isUnassignedRider
                ? '🛵 Assign Rider & Settle (Hop 1)'
                : 'Settle Payment (Hop 1)'}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

const PickupRowCard = React.memo(function PickupRowCard({
  pickup, isOwner, isVerifying, canRevert, onVerify, onRemit, onRevert, onCollect,
}: {
  pickup: PendingPickupSettlement;
  isOwner: boolean;
  isVerifying: boolean;
  canRevert: (heldBy?: string | null) => boolean;
  onVerify: (target: DigitalVerifyTarget) => void;
  onRemit?: (pickup: PendingPickupSettlement) => void;
  onRevert: (orderId: number, heldBy?: string | null) => void;
  onCollect: (pickup: PendingPickupSettlement) => void;
}) {
  const isInDrawer = isPhysicalDrawerStatus(pickup.custodyStatus);
  const pendingDigitalAmount = getPendingDigitalAmount(pickup);
  const pendingDigitalMethod =
    getPendingDigitalMethod(pickup) || 'Digital Transfer';
  const isAwaitingDigital = pendingDigitalAmount > 0;
  const isAwaitingOwner =
    isAwaitingDigital || isAwaitingOwnerStatus(pickup.custodyStatus);

  return (
    <View
      style={[
        styles.itemCard,
        isAwaitingOwner && styles.itemCardDrawerHighlight,
      ]}
    >
      <View style={styles.cardHeaderRow}>
        <View style={styles.rowCenterWrap}>
          <Text style={styles.monoOrderId}>#{pickup.orderId}</Text>
          {pickup.isTrustedCustomer && (
            <View style={styles.vipBadge}>
              <Text style={styles.vipBadgeText}>👑 VIP</Text>
            </View>
          )}
        </View>

        {isAwaitingDigital ? (
          <View style={styles.custodyPillDigital}>
            <Text style={styles.custodyPillDigitalText}>
              🏦 Awaiting Digital Check (₱
              {pendingDigitalAmount.toLocaleString()} • {pendingDigitalMethod})
            </Text>
            {pickup.digitalReferenceNote ? (
              <Text style={styles.custodyReferenceText}>
                Ref: {pickup.digitalReferenceNote}
              </Text>
            ) : null}
          </View>
        ) : isInDrawer ? (
          <View style={styles.custodyPillDrawer}>
            <Text style={styles.custodyPillDrawerText}>
              🟡 In Drawer • Held by {pickup.heldByStaffName || 'Cashier'}
            </Text>
          </View>
        ) : (
          <View style={styles.custodyPillUncollected}>
            <Text style={styles.custodyPillUncollectedText}>
              ⚪ Uncollected
            </Text>
          </View>
        )}
      </View>

      <Text style={styles.customerNameText}>
        {pickup.customerName}
      </Text>
      <WalkInBadge
        source={pickup.source}
        customerName={pickup.customerName}
        facebookName={pickup.facebookName}
      />
      <PersonalFbBadge source={pickup.source} />
      <ScheduleBadge targetDeliveryTime={pickup.targetDeliveryTime} />
      <Text style={styles.addressSubText}>
        📞 {pickup.contactNumber || 'N/A'} • 🏪{' '}
        {pickup.address || pickup.remarks || 'Counter Pickup'}
      </Text>

      <View style={styles.splitGrid}>
        <View style={styles.splitCell}>
          <Text style={styles.splitCellLabel}>Grand Total</Text>
          <Text style={styles.splitCellVal}>
            ₱{pickup.grandTotal.toLocaleString()}
          </Text>
        </View>
        <View style={styles.splitCell}>
          <Text style={styles.splitCellLabel}>Downpayment</Text>
          <Text style={styles.splitCellVal}>
            ₱{pickup.downpayment.toLocaleString()}
          </Text>
        </View>
        <View style={[styles.splitCell, styles.splitCellNet]}>
          <Text style={styles.splitCellNetLabel}>
            {isAwaitingDigital ? 'Digital Deposit' : 'Balance Due'}
          </Text>
          <Text style={styles.splitCellNetVal}>
            ₱{(isAwaitingDigital
              ? pendingDigitalAmount
              : pickup.balanceDue
            ).toLocaleString()}
          </Text>
        </View>
      </View>

      <View style={styles.cardActionRow}>
        {isAwaitingOwner ? (
          <>
            {isAwaitingDigital ? (
              isOwner ? (
                <Pressable
                  style={({ pressed }) => [
                    styles.verifyDigitalBtn,
                    pressed && styles.btnPressed,
                    isVerifying && styles.disabledBtn,
                  ]}
                  disabled={isVerifying}
                  onPress={() =>
                    onVerify({
                      orderId: pickup.orderId,
                      orderReference: pickup.orderReference,
                      customerName: pickup.customerName,
                      amount: pendingDigitalAmount,
                      method: pendingDigitalMethod,
                      referenceNote: pickup.digitalReferenceNote,
                      fulfillmentType: 'Pickup',
                    })
                  }
                >
                  {isVerifying ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.verifyDigitalBtnText}>
                      👑 Verify Digital Deposit
                    </Text>
                  )}
                </Pressable>
              ) : (
                <View style={styles.awaitingOwnerBadge}>
                  <Text style={styles.awaitingOwnerBadgeText}>
                    🏦 Awaiting Owner Verification
                  </Text>
                </View>
              )
            ) : (
              (onRemit ? <Pressable
                style={({ pressed }) => [
                  styles.remitOwnerBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => onRemit(pickup)}
              >
                <Text style={styles.remitOwnerBtnText}>
                  👑 Remit to Owner
                </Text>
              </Pressable> : <Text style={styles.awaitingOwnerBadgeText}>Awaiting Owner</Text>)
            )}

            {canRevert(pickup.heldByStaffName) && (
              <Pressable
                style={({ pressed }) => [
                  styles.undoIconBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() =>
                  onRevert(
                    pickup.orderId,
                    pickup.heldByStaffName
                  )
                }
              >
                <Text style={styles.undoIconBtnText}>↩️ Undo</Text>
              </Pressable>
            )}
          </>
        ) : (
          <Pressable
            style={({ pressed }) => [
              styles.settleGreenBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => onCollect(pickup)}
          >
            <Text style={styles.settleGreenBtnText}>
              Collect at Counter
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

const LalamoveRowCard = React.memo(function LalamoveRowCard({ item, onViewOrder, onRelease, onCollect }: {
  item: PendingLalamoveSettlement;
  onViewOrder: (orderId: number) => void;
  onRelease: (item: PendingLalamoveSettlement) => void;
  onCollect: (item: PendingLalamoveSettlement) => void;
}) {
  const isCleared = item.isClearedForRelease || item.balanceDue <= 0;

  return (
    <View style={styles.itemCard}>
      <View style={styles.cardHeaderRow}>
        <Text style={styles.monoOrderId}>#{item.orderId}</Text>
        {isCleared ? (
          <View style={styles.gateBadgeClear}>
            <Text style={styles.gateBadgeClearText}>
              🟢 CLEAR TO RELEASE
            </Text>
          </View>
        ) : (
          <View style={styles.gateBadgeHold}>
            <Text style={styles.gateBadgeHoldText}>
              🛑 HOLD: UNPAID BALANCE
            </Text>
          </View>
        )}
      </View>

      <Text style={styles.customerNameText}>{item.customerName}</Text>
      {item.isTrustedCustomer && (
        <View style={styles.vipBadge}>
          <Text style={styles.vipBadgeText}>👑 VIP</Text>
        </View>
      )}
      <WalkInBadge
        source={item.source}
        customerName={item.customerName}
        facebookName={item.facebookName}
      />
      <PersonalFbBadge source={item.source} />
      <ScheduleBadge targetDeliveryTime={item.targetDeliveryTime} />
      <Text style={styles.addressSubText}>
        📍 {item.deliveryAddress || 'Customer-booked pin'}
      </Text>

      <View style={styles.lalamoveBalanceBar}>
        <Text style={styles.lalamoveBalanceLabel}>Balance Due:</Text>
        <Text
          style={[
            styles.lalamoveBalanceVal,
            isCleared ? styles.textEmerald : styles.textRose,
          ]}
        >
          ₱{Math.round(Number(item.balanceDue || 0)).toLocaleString('en-US')}
        </Text>
      </View>

      <View style={styles.cardActionRow}>
        <Pressable
          style={({ pressed }) => [
            styles.viewOrderBtn,
            pressed && styles.btnPressed,
          ]}
          onPress={() => onViewOrder(item.orderId)}
        >
          <Text style={styles.viewOrderBtnText} numberOfLines={1}>
            👁️ View / Cancel Order
          </Text>
        </Pressable>
        {isCleared ? (
          <Pressable
            style={({ pressed }) => [
              styles.settleGreenBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => onRelease(item)}
          >
            <Text style={styles.settleGreenBtnText} numberOfLines={1}>
              ✅ Release to Courier
            </Text>
          </Pressable>
        ) : (
          <Pressable
            style={({ pressed }) => [
              styles.verifyPayBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => onCollect(item)}
          >
            <Text style={styles.verifyPayBtnText} numberOfLines={1}>
              💳 Collect & Unlock
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
});

const RiderShortageRow = React.memo(function RiderShortageRow({
  item,
  onCollect,
}: {
  item: RiderShortage;
  onCollect: (item: RiderShortage) => void;
}) {
  const orderReference = String(item.orderReference || item.orderId).replace(/^#/, '');
  return (
    <View style={styles.shortageRow}>
      <View style={styles.shortageRowText}>
        <Text style={styles.shortageRider}>{item.riderName} • Owes {formatPeso(item.shortageAmount)}</Text>
        <View style={styles.customerBadgeRow}>
          <Text style={styles.shortageDetail}>#{orderReference} {item.customerName}</Text>
          <WalkInBadge source={item.source} customerName={item.customerName} />
          <PersonalFbBadge source={item.source} />
        </View>
        {item.remittanceVarianceNote && <Text style={styles.shortageDetail}>{item.remittanceVarianceNote}</Text>}
      </View>
      <Pressable accessibilityRole="button" style={styles.shortageButton} onPress={() => onCollect(item)}>
        <Text style={styles.shortageButtonText}>✓ Collect Shortage</Text>
      </Pressable>
    </View>
  );
});

type DrawerListRow =
  | { kind: 'hop2'; item: Hop2Item }
  | { kind: 'rider'; item: PendingSettlementDrop }
  | { kind: 'pickup'; item: PendingPickupSettlement }
  | { kind: 'downpayment'; item: DownpaymentTrackerItem }
  | { kind: 'lalamove'; item: PendingLalamoveSettlement }
  | { kind: 'shortage'; item: RiderShortage };

function drawerRowKey(row: DrawerListRow): string {
  if (row.kind === 'hop2') return row.item.key;
  if (row.kind === 'downpayment' && row.item.paymentLogId != null) return 'payment-' + row.item.paymentLogId;
  return row.kind + '-' + row.item.orderId;
}

export default function DrawerScreen({ isActive = true, downpaymentOpenRequest = 0 }: {
  isActive?: boolean;
  downpaymentOpenRequest?: number;
}) {
  const { user, isOwner } = useAuth();
  const [bulkRemitOpen, setBulkRemitOpen] = useState(false);
  const canBulkRemit = hasRole(user?.role, roleAccess.owner);
  const showTotals = canViewFinancialTotals(user?.role);
  const canDispatch = hasRole(user?.role, roleAccess.dispatch);

  const [activeTab, setActiveTab] = useState<DrawerTabKey>(
    isOwner ? 'hop2' : 'riders'
  );
  const [hop2SubFilter, setHop2SubFilter] = useState<'all' | 'digital' | 'cash'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebouncedSearch(searchQuery);
  const normalizedSearch = debouncedSearch.toLowerCase();
  const [dpFilter, setDpFilter] = useState<DpFilterKey>('unremitted');
  useEffect(() => {
    if (downpaymentOpenRequest > 0) {
      setActiveTab('downpayments');
      setDpFilter('unremitted');
      setSearchQuery('');
    }
  }, [downpaymentOpenRequest]);

  const [visibleCount, setVisibleCount] = useState(DRAWER_PAGE_SIZE);
  const [shortageVisibleCount, setShortageVisibleCount] = useState(DRAWER_PAGE_SIZE);
  const listRef = useRef<FlatList<DrawerListRow>>(null);
  const [digitalVerifyModalItem, setDigitalVerifyModalItem] = useState<DigitalVerifyTarget | null>(null);
  const [shortageToCollect, setShortageToCollect] = useState<RiderShortage | null>(null);

  const {
    data: riderDrops = EMPTY_ROWS,
    isLoading: isLoadingRiders,
    isRefetching: isRefetchingRiders,
    refetch: refetchRiders,
  } = usePendingRiderSettlements(isActive);

  const {
    data: pickupDrops = EMPTY_ROWS,
    isLoading: isLoadingPickups,
    isRefetching: isRefetchingPickups,
    refetch: refetchPickups,
  } = usePendingPickupSettlements(isActive);

  const {
    data: lalamoveDrops = EMPTY_ROWS,
    isLoading: isLoadingLalamove,
    isRefetching: isRefetchingLalamove,
    refetch: refetchLalamove,
  } = usePendingLalamoveSettlements(isActive);

  const {
    data: downpaymentItems = EMPTY_ROWS,
    isLoading: isLoadingDownpayments,
    isRefetching: isRefetchingDownpayments,
    refetch: refetchDownpayments,
  } = useDownpaymentTracker(isActive);

  const {
    data: openRiderShortages = EMPTY_ROWS,
    isRefetching: isRefetchingShortages,
    isError: isShortagesError,
    refetch: refetchShortages,
  } = useOpenRiderShortages(isActive && activeTab === 'riders');

  const sortedRiderDrops = useMemo(
    () => sortManifestItemsByDateAscending(riderDrops),
    [riderDrops]
  );
  const sortedPickupDrops = useMemo(
    () => sortManifestItemsByDateAscending(pickupDrops),
    [pickupDrops]
  );
  const sortedLalamoveDrops = useMemo(
    () => sortManifestItemsByDateAscending(lalamoveDrops),
    [lalamoveDrops]
  );

  const createQrMutation = useCreateQrSessionMutation();
  const staffValidateMutation = useStaffValidateQrMutation();
  const rejectRiderMutation = useRejectRiderSignatureMutation();
  const ownerApproveMutation = useOwnerApproveQrMutation();
  const { mutateAsync: revertCustody } = useRevertCustodyMutation();
  const counterCollectMutation = useCounterCollectPickupMutation();
  const { mutateAsync: releaseLalamove } = useReleaseLalamoveMutation();
  const manualPaymentMutation = useSettleManualPaymentMutation();
  const { mutateAsync: toggleDpRemittance, isPending: isDpRemittancePending } = useToggleDownpaymentRemittanceMutation();
  const verifyDigitalMutation = useVerifyDigitalSettlementMutation();

  // Modal State
  const defaultStaffLabel = user?.fullName
    ? `${user.fullName} (@${user.username})`
    : (user?.username || '');
  const [receivedByStaff, setReceivedByStaff] = useState<string>(defaultStaffLabel);
  const [selectedCustodian, setSelectedCustodian] = useState<string | null>(null);

  const [modalState, setModalState] = useState<ActiveModalState | null>(null);

  useEffect(() => {
    if (modalState) setReceivedByStaff(defaultStaffLabel);
  }, [modalState, defaultStaffLabel]);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [selectedDossierOrderId, setSelectedDossierOrderId] = useState<number | null>(
    null
  );
  const [riderAssignmentOrderId, setRiderAssignmentOrderId] = useState<number | null>(null);

  // Workflow A (Hop 2 Owner Envelope Speed Bump) State
  const [countedAmount, setCountedAmount] = useState('');

  // Workflow B (Hop 1 Rider-to-Staff) State
  const [riderPayMethod, setRiderPayMethod] = useState<
    'Cash' | 'ManualGCash' | 'DirectGCash' | 'Maya' | 'BankTransfer' | 'Split'
  >('Cash');
  const [directGcashRef, setDirectGcashRef] = useState('');
  const [showManualOverride, setShowManualOverride] = useState(false);
  const [overrideRiderName, setOverrideRiderName] = useState('');
  const [actualCashReceived, setActualCashReceived] = useState('');
  const [varianceNote, setVarianceNote] = useState('');
  const [logSupportRiderExpense, setLogSupportRiderExpense] = useState(true);
  const supportExpenseLabel = modalState?.workflow === 'hop1_rider' ? supportRiderExpenseLabel(modalState) : null;

  // Workflow C & D (Pickup Counter & Lalamove Gate) State
  const [counterMethod, setCounterMethod] = useState<'Cash' | 'GCash' | 'Split'>('Cash');
  const [counterRef, setCounterRef] = useState('');
  const [splitCashAmount, setSplitCashAmount] = useState('');
  const [splitDigitalAmount, setSplitDigitalAmount] = useState('');
  const [splitDigitalMethod, setSplitDigitalMethod] = useState('GCash');
  const [splitDigitalRef, setSplitDigitalRef] = useState('');
  const parsedCashReceived = parsePesoInput(actualCashReceived);
  const parsedSplitCash = parsePesoInput(splitCashAmount);
  const parsedSplitDigital = parsePesoInput(splitDigitalAmount);
  const actualSplitRemittance = parsedSplitCash != null && parsedSplitDigital != null
    ? Math.round((parsedSplitCash + parsedSplitDigital) * 100) / 100
    : null;
  const normalizedRiderPayMethod = riderPayMethod.replace(/\s+/g, '').toLowerCase();
  const isDigitalHop1 = [
    'directgcash',
    'gcash',
    'manualgcash',
    'maya',
    'banktransfer',
  ].includes(normalizedRiderPayMethod);
  const isDirectOwnerHop1 = ['directgcash', 'banktransfer'].includes(
    normalizedRiderPayMethod
  );
  const selectedHop1ExpectedAmount = isDirectOwnerHop1
    ? Number(modalState?.totalCollected ?? modalState?.expectedAmount ?? 0)
    : Number(modalState?.expectedAmount ?? 0);

  // Poll QR Session Status when Hop 1 or Hop 2 QR token is active
  const shouldPollQr =
    isActive &&
    Boolean(modalState) &&
    Boolean(sessionToken) &&
    (modalState?.workflow === 'hop1_rider' || modalState?.workflow === 'hop2_owner');

  const { data: qrStatus } = useQrSessionStatus(sessionToken, shouldPollQr);

  // Compute Top Custody Summary Metrics & Hop 2 Combined List
  const {
    inStaffDrawerTotal,
    inStaffDrawerCount,
    pendingDigitalTotal,
    pendingDigitalCount,
    uncollectedTotal,
    hop2CombinedItems,
  } = useMemo(() => {
    let drawerSum = 0;
    let drawerCnt = 0;
    let digitalSum = 0;
    let digitalCnt = 0;
    let uncollectedTotal = 0;

    const combined: Hop2Item[] = [];

    for (const r of sortedRiderDrops) {
      const physicalAmount = Number(r.heldByStaffAmount ?? 0);
      const digitalAmount = getPendingDigitalAmount(r);
      const digitalMethod = getPendingDigitalMethod(r);
      const isAwaitingOwner =
        isAwaitingOwnerStatus(r.custodyStatus) || digitalAmount > 0;
      if (isPhysicalDrawerStatus(r.custodyStatus) && physicalAmount > 0) {
        if (showTotals) drawerSum += physicalAmount;
        drawerCnt += 1;
      }
      if (isAwaitingOwner && digitalAmount > 0) {
        if (showTotals) digitalSum += digitalAmount;
        digitalCnt += 1;
      }
      if (showTotals && !isAwaitingOwner && r.custodyStatus !== 'Settled') uncollectedTotal += expectedRiderRemittance(r);
      if (isAwaitingOwner) {
        combined.push({
          key: `rider-${r.orderId || r.id}`,
          sourceType: 'Rider Delivery',
          orderId: r.orderId || r.id,
          orderReference: r.orderReference,
          customerName: r.customerName,
          facebookName: r.facebookName,
          source: r.source,
          isTrustedCustomer: r.isTrustedCustomer,
          amount: physicalAmount > 0 ? physicalAmount : digitalAmount,
          riderName: r.riderName || 'Freelance Rider',
          riderSignedBy: r.riderSignedBy,
          heldByStaffName: r.heldByStaffName || 'Cashier',
          heldPaymentMethod: r.heldPaymentMethod,
          heldByStaffAmount: r.heldByStaffAmount,
          digitalTransferMethod: digitalMethod,
          digitalTransferAmount: digitalAmount,
          digitalReferenceNote: r.digitalReferenceNote,
          totalCollected: r.totalCollected,
          deliveryFee: r.riderDeliveryFee,
          custodyStatus:
            digitalAmount > 0 && !isAwaitingOwnerStatus(r.custodyStatus)
              ? 'PendingDigitalCheck'
              : r.custodyStatus || 'Uncollected',
          targetDeliveryTime: r.targetDeliveryTime,
          deliveryAddress: r.deliveryAddress,
          expectedNetRemittance: expectedRiderRemittance(r),
          remittanceVariance: r.remittanceVariance,
          riderShortageCollected: r.riderShortageCollected,
        });
      }
    }

    for (const p of sortedPickupDrops) {
      const physicalAmount = Number(p.heldByStaffAmount ?? 0);
      const digitalAmount = getPendingDigitalAmount(p);
      const digitalMethod = getPendingDigitalMethod(p);
      const isAwaitingOwner =
        isAwaitingOwnerStatus(p.custodyStatus) || digitalAmount > 0;
      if (isPhysicalDrawerStatus(p.custodyStatus) && physicalAmount > 0) {
        if (showTotals) drawerSum += physicalAmount;
        drawerCnt += 1;
      }
      if (isAwaitingOwner && digitalAmount > 0) {
        if (showTotals) digitalSum += digitalAmount;
        digitalCnt += 1;
      }
      if (showTotals && !isAwaitingOwner && p.custodyStatus !== 'Settled') uncollectedTotal += p.balanceDue;
      if (isAwaitingOwner) {
        combined.push({
          key: `pickup-${p.orderId}`,
          sourceType: 'Walk-in Pickup',
          orderId: p.orderId,
          orderReference: p.orderReference,
          customerName: p.customerName,
          facebookName: p.facebookName,
          source: p.source,
          isTrustedCustomer: p.isTrustedCustomer,
          amount: physicalAmount > 0 ? physicalAmount : digitalAmount,
          riderName: 'Walk-in Store Pickup',
          riderSignedBy: p.riderSignedBy || 'Walk-in Customer',
          heldByStaffName: p.heldByStaffName || 'Cashier',
          heldPaymentMethod: p.heldPaymentMethod,
          heldByStaffAmount: p.heldByStaffAmount,
          digitalTransferMethod: digitalMethod,
          digitalTransferAmount: digitalAmount,
          digitalReferenceNote: p.digitalReferenceNote,
          totalCollected: p.balanceDue,
          deliveryFee: 0,
          custodyStatus:
            digitalAmount > 0 && !isAwaitingOwnerStatus(p.custodyStatus)
              ? 'PendingDigitalCheck'
              : p.custodyStatus || 'Uncollected',
          targetDeliveryTime: p.targetDeliveryTime,
          deliveryAddress: p.address,
        });
      }
    }

    return {
      inStaffDrawerTotal: drawerSum,
      inStaffDrawerCount: drawerCnt,
      pendingDigitalTotal: digitalSum,
      pendingDigitalCount: digitalCnt,
      uncollectedTotal,
      hop2CombinedItems: sortManifestItemsByDateAscending(combined),
    };
  }, [sortedRiderDrops, sortedPickupDrops, showTotals]);

  const custodianBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; amount: number; count: number }>();
    for (const item of hop2CombinedItems) {
      const physicalAmount = Number(item.heldByStaffAmount ?? 0);
      if (physicalAmount <= 0) continue;
      const name = item.heldByStaffName || 'Cashier';
      const existing = map.get(name) || { name, amount: 0, count: 0 };
      if (showTotals) existing.amount += physicalAmount;
      existing.count += 1;
      map.set(name, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [hop2CombinedItems, showTotals]);

  const custodianHop2Items = useMemo(() => {
    let items = hop2CombinedItems;
    if (hop2SubFilter === 'digital') {
      items = items.filter((item) => Number(item.digitalTransferAmount ?? 0) > 0);
    } else if (hop2SubFilter === 'cash') {
      items = items.filter((item) => Number(item.heldByStaffAmount ?? 0) > 0);
    }
    if (!selectedCustodian) return items;
    return items.filter(
      (item) => (item.heldByStaffName || 'Cashier') === selectedCustodian
    );
  }, [hop2CombinedItems, hop2SubFilter, selectedCustodian]);

  const visibleHop2Items = useMemo(
    () => activeTab === 'hop2'
      ? custodianHop2Items.filter((item) => matchesManifestSearch(item, normalizedSearch))
      : EMPTY_ROWS,
    [activeTab, custodianHop2Items, normalizedSearch]
  );

  const custodianRiderDrops = useMemo(() => {
    if (!selectedCustodian) return sortedRiderDrops;
    return sortedRiderDrops.filter(
      (d) =>
        isAwaitingOwnerStatus(d.custodyStatus) &&
        (d.heldByStaffName || 'Cashier') === selectedCustodian
    );
  }, [sortedRiderDrops, selectedCustodian]);

  const visibleRiderDrops = useMemo(
    () => activeTab === 'riders'
      ? custodianRiderDrops.filter((drop) => matchesManifestSearch(drop, normalizedSearch))
      : EMPTY_ROWS,
    [activeTab, custodianRiderDrops, normalizedSearch]
  );

  const visibleRiderShortages = useMemo(
    () => activeTab === 'riders'
      ? openRiderShortages.filter((shortage) => matchesManifestSearch(shortage, normalizedSearch))
      : EMPTY_ROWS,
    [activeTab, openRiderShortages, normalizedSearch]
  );
  const openRiderShortagesTotal = useMemo(
    () => (showTotals ? openRiderShortages : []).reduce((total, item) => total + item.shortageAmount, 0),
    [openRiderShortages, showTotals]
  );

  const custodianPickupDrops = useMemo(() => {
    if (!selectedCustodian) return sortedPickupDrops;
    return sortedPickupDrops.filter(
      (p) =>
        isAwaitingOwnerStatus(p.custodyStatus) &&
        (p.heldByStaffName || 'Cashier') === selectedCustodian
    );
  }, [sortedPickupDrops, selectedCustodian]);

  const visiblePickupDrops = useMemo(
    () => activeTab === 'pickups'
      ? custodianPickupDrops.filter((pickup) => matchesManifestSearch(pickup, normalizedSearch))
      : EMPTY_ROWS,
    [activeTab, custodianPickupDrops, normalizedSearch]
  );

  const visibleLalamoveDrops = useMemo(
    () => activeTab === 'lalamove'
      ? sortedLalamoveDrops.filter((item) => matchesManifestSearch(item, normalizedSearch))
      : EMPTY_ROWS,
    [activeTab, sortedLalamoveDrops, normalizedSearch]
  );

  const dpSummary = useMemo(() => {
    let unremittedCashTotal = 0;
    let unverifiedDigitalTotal = 0;
    let verifiedTotal = 0;
    let unremittedCashCount = 0;
    let unremittedCount = 0;
    let bulkEligibleCount = 0;
    let totalCount = 0;

    for (const item of downpaymentItems) {
      const amount = Number(item.amount ?? item.downpaymentAmount ?? 0);
      if (amount <= 0) continue;
      totalCount += 1;
      const isRemitted = Boolean(item.isRemittedToOwner ?? item.isDpRemittedToOwner);
      if (isRemitted) {
        if (showTotals) verifiedTotal += amount;
        continue;
      }

      unremittedCount += 1;
      if (!item.isDraft) bulkEligibleCount += 1;
      if (isStoreCounterCash(item)) {
        if (showTotals) unremittedCashTotal += amount;
        unremittedCashCount += 1;
      } else if (isDigitalDownpayment(item)) {
        if (showTotals) unverifiedDigitalTotal += amount;
      }
    }

    return {
      unremittedCashTotal,
      unverifiedDigitalTotal,
      verifiedTotal,
      unremittedCashCount,
      unremittedCount,
      bulkEligibleCount,
      totalCount,
    };
  }, [downpaymentItems, showTotals]);

  const sortedDownpaymentItems = useMemo(
    () => activeTab === 'downpayments' ? sortManifestItemsByDateAscending(downpaymentItems) : EMPTY_ROWS,
    [activeTab, downpaymentItems]
  );
  const filteredDownpaymentItems = useMemo(() => {
    return sortedDownpaymentItems.filter((item) => {
      const amount = Number(item.amount ?? item.downpaymentAmount ?? 0);
      if (amount <= 0) return false;
      const isRemitted = Boolean(item.isRemittedToOwner ?? item.isDpRemittedToOwner);
      const matchesFilter =
        dpFilter === 'all' ||
        (dpFilter === 'cash' && isStoreCounterCash(item)) ||
        (dpFilter === 'digital' && isDigitalDownpayment(item)) ||
        (dpFilter === 'walkin' &&
          isWalkInOrder({ source: item.bookingSource, customerName: item.customerName })) ||
        (dpFilter === 'unremitted' && !isRemitted) ||
        (dpFilter === 'remitted' && isRemitted);

      if (!matchesFilter) return false;
      if (!normalizedSearch) return true;
      return [
        item.orderId,
        item.orderReference,
        item.customerName,
        item.phoneNumber,
        item.bookingSource,
        item.paymentMethod ?? item.downpaymentMethod,
        item.encodedBy,
        isTentativeEvent(item) ? 'TBD / Tentative' : null,
        item.isDraft ? 'Draft' : null,
      ].some((value) => String(value ?? '').toLowerCase().includes(normalizedSearch));
    });
  }, [sortedDownpaymentItems, dpFilter, normalizedSearch]);

  useEffect(() => {
    setVisibleCount(DRAWER_PAGE_SIZE);
    setShortageVisibleCount(DRAWER_PAGE_SIZE);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [activeTab, normalizedSearch, dpFilter, selectedCustodian, hop2SubFilter]);

  const listRows = useMemo<DrawerListRow[]>(() => {
    switch (activeTab) {
      case 'hop2':
        return visibleHop2Items.slice(0, visibleCount).map((item) => ({ kind: 'hop2', item }));
      case 'riders':
        return [
          ...visibleRiderShortages.slice(0, shortageVisibleCount).map((item) => ({ kind: 'shortage' as const, item })),
          ...visibleRiderDrops.slice(0, visibleCount).map((item) => ({ kind: 'rider' as const, item })),
        ];
      case 'pickups':
        return visiblePickupDrops.slice(0, visibleCount).map((item) => ({ kind: 'pickup', item }));
      case 'downpayments':
        return filteredDownpaymentItems.slice(0, visibleCount).map((item) => ({ kind: 'downpayment', item }));
      case 'lalamove':
        return visibleLalamoveDrops.slice(0, visibleCount).map((item) => ({ kind: 'lalamove', item }));
    }
  }, [
    activeTab, visibleCount, shortageVisibleCount, visibleHop2Items, visibleRiderDrops,
    visibleRiderShortages, visiblePickupDrops, filteredDownpaymentItems, visibleLalamoveDrops,
  ]);

  const activeListCount =
    activeTab === 'hop2'
      ? visibleHop2Items.length
      : activeTab === 'riders'
        ? visibleRiderDrops.length
        : activeTab === 'pickups'
          ? visiblePickupDrops.length
          : activeTab === 'downpayments'
            ? filteredDownpaymentItems.length
            : visibleLalamoveDrops.length;
  const activeListTotal =
    activeTab === 'hop2'
      ? custodianHop2Items.length
      : activeTab === 'riders'
        ? custodianRiderDrops.length
        : activeTab === 'pickups'
          ? custodianPickupDrops.length
          : activeTab === 'downpayments'
            ? dpSummary.totalCount
            : sortedLalamoveDrops.length;
  const isSearching = debouncedSearch.length > 0;

  // Mint or Resume QR Session when Hop 1 or Hop 2 modal opens
  useEffect(() => {
    if (!modalState) {
      setSessionToken(null);
      return;
    }

    if (modalState.workflow === 'hop2_owner') {
      createQrMutation.mutate(
        {
          orderId: modalState.orderId,
          hopStage: 'StaffToOwner',
          paymentMethod: modalState.heldPaymentMethod || 'Cash',
          expectedAmount: modalState.expectedAmount,
        },
        {
          onSuccess: (data) => {
            setSessionToken(data.token);
          },
          onError: (err: unknown) => {
            const axiosErr = err as { response?: { data?: { message?: string } } };
            setModalError(
              axiosErr.response?.data?.message ||
                'Could not initialize Owner Verification session.'
            );
          },
        }
      );
    } else if (modalState.workflow === 'hop1_rider') {
      createQrMutation.mutate(
        {
          orderId: modalState.orderId,
          hopStage: 'RiderToStaff',
          paymentMethod: riderPayMethod,
          expectedAmount: selectedHop1ExpectedAmount,
        },
        {
          onSuccess: (data) => {
            setSessionToken(data.token);
            const resolvedRider = data.assignedRiderName || modalState.riderName || '';
            const isUnassigned = isUnassignedRiderName(resolvedRider);
            setOverrideRiderName(isUnassigned ? '' : resolvedRider);
            setShowManualOverride(isUnassigned);
          },
          onError: (err: unknown) => {
            const axiosErr = err as { response?: { data?: { message?: string } } };
            setModalError(
              axiosErr.response?.data?.message ||
                'Could not initialize Rider Handover QR session.'
            );
          },
        }
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modalState?.orderId, modalState?.workflow, riderPayMethod, selectedHop1ExpectedAmount]);

  const closeActiveModal = useCallback(() => {
    setModalState(null);
    setSessionToken(null);
    setModalError(null);
    setCountedAmount('');
    setDirectGcashRef('');
    setShowManualOverride(false);
    setActualCashReceived('');
    setVarianceNote('');
    setCounterRef('');
    setSplitCashAmount('');
    setSplitDigitalAmount('');
    setSplitDigitalRef('');
  }, []);

  const showSuccessFeedback = useCallback((msg: string) => {
    setFeedbackBanner(msg);
    setTimeout(() => {
      setFeedbackBanner(null);
    }, 4000);
  }, []);

  const canUserRevertCustody = useCallback((heldBy?: string | null): boolean => {
    if (isOwner) return true;
    const custodian = heldBy?.trim().toLowerCase();
    return Boolean(custodian && (
      user?.username.toLowerCase() === custodian ||
      user?.fullName.toLowerCase() === custodian ||
      defaultStaffLabel.toLowerCase() === custodian
    ));
  }, [defaultStaffLabel, isOwner, user?.fullName, user?.username]);

  // Safeguard 3: Revert Custody to Uncollected
  const handleConfirmRevertCustody = useCallback((orderId: number, heldBy?: string | null) => {
    if (!canUserRevertCustody(heldBy)) {
      Alert.alert(
        'Unauthorized',
        'Only the holding staff member or Store Owner can revert drawer custody.'
      );
      return;
    }

    Alert.alert(
      `Revert Order #${orderId} Custody?`,
      'This will roll back the order status from InStaffDrawer to Uncollected and record an entry in the Black Box audit log.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Revert to Uncollected',
          style: 'destructive',
          onPress: async () => {
            try {
              await revertCustody(orderId);
              closeActiveModal();
              showSuccessFeedback(
                `↩️ Custody for Order #${orderId} reverted to Uncollected.`
              );
            } catch (err: unknown) {
              const axiosErr = err as { response?: { data?: { message?: string } } };
              Alert.alert(
                'Revert Failed',
                axiosErr.response?.data?.message || 'Could not revert custody.'
              );
            }
          },
        },
      ]
    );
  }, [canUserRevertCustody, closeActiveModal, revertCustody, showSuccessFeedback]);

  const handleOpenVerifyDigitalModal = useCallback((target: DigitalVerifyTarget) => {
    if (!isOwner) {
      Alert.alert(
        'Owner Verification Required',
        'Only the Owner can verify and close digital deposits.'
      );
      return;
    }
    setDigitalVerifyModalItem(target);
  }, [isOwner]);

  const handleConfirmDigitalVerifyModal = async () => {
    if (!digitalVerifyModalItem) return;
    const { orderId, amount } = digitalVerifyModalItem;
    try {
      await verifyDigitalMutation.mutateAsync(orderId);
      setDigitalVerifyModalItem(null);
      showSuccessFeedback(
        `👑 Order #${orderId} digital deposit (₱${amount.toLocaleString()}) was successfully verified and settled.`
      );
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      Alert.alert(
        'Verification Error',
        axiosErr.response?.data?.message ||
          'Failed to verify digital deposit. Please try again.'
      );
    }
  };

  // Workflow A: Hop 2 Owner Envelope Verification ("The Speed Bump")
  const handleOwnerConfirmClose = async () => {
    if (!isOwner || !modalState || !sessionToken) return;
    setModalError(null);

    const expected = qrStatus?.expectedAmount ?? modalState.expectedAmount;
    const countedVal = parsePesoInput(countedAmount);

    if (countedVal == null || countedVal !== expected) {
      setModalError(
        `Counted bills (₱${(countedVal || 0).toLocaleString()}) do not match expected remittance (₱${expected.toLocaleString()}). Recount envelope before closing.`
      );
      return;
    }

    try {
      await ownerApproveMutation.mutateAsync({
        token: sessionToken,
        countedAmount: countedVal,
      });
      const closedId = modalState.orderId;
      closeActiveModal();
      showSuccessFeedback(
        `👑 Order #${closedId} verified (₱${countedVal.toLocaleString()}) & officially settled!`
      );
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      setModalError(
        axiosErr.response?.data?.message ||
          'Owner approval failed. Verify counted amount and credentials.'
      );
    }
  };

  // Workflow B: Hop 1 Staff Validate (QR or Manual Counter Override)
  const handleHop1StaffValidate = async (useOverride: boolean) => {
    if (!modalState || !sessionToken) return;
    setModalError(null);
    const digitalReference = riderPayMethod === 'Split'
      ? splitDigitalRef.trim()
      : directGcashRef.trim();
    if ((riderPayMethod === 'Split' || isDigitalHop1) && !digitalReference) {
      setModalError('Bank Name / Reference Note is required for the digital transfer.');
      return;
    }

    const riderName = overrideRiderName.trim();
    if (useOverride && !isDigitalHop1 && !/\p{L}/u.test(riderName)) {
      setModalError('Enter a rider name containing letters.');
      return;
    }
    const isSplit = riderPayMethod === 'Split';
    const actualAmountReceived = isSplit ? actualSplitRemittance : parsedCashReceived;
    if (isSplit && ((parsedSplitCash ?? 0) <= 0 || (parsedSplitDigital ?? 0) <= 0)) {
      setModalError('Enter positive cash and digital amounts for a split remittance.');
      return;
    }
    if (!isDigitalHop1 && actualAmountReceived == null) {
      setModalError('Enter the actual cash received using up to two decimal places.');
      return;
    }
    const hasVariance = !isDigitalHop1 && actualAmountReceived != null &&
      calculateRemittanceVariance(actualAmountReceived, selectedHop1ExpectedAmount) !== 0;

    try {
      await staffValidateMutation.mutateAsync({
        token: sessionToken,
        manualOverrideRiderName: useOverride || isDigitalHop1 ? riderName || undefined : undefined,
        actualAmountReceived: isDigitalHop1 ? undefined : actualAmountReceived ?? undefined,
        varianceNote: hasVariance ? varianceNote.trim() || undefined : undefined,
        staffName: receivedByStaff.trim() || undefined,
        cashAmount: isSplit ? parsedSplitCash ?? undefined : isDigitalHop1 ? 0 : undefined,
        digitalAmount:
          isSplit
            ? parsedSplitDigital ?? undefined
            : isDigitalHop1 ? selectedHop1ExpectedAmount : undefined,
        digitalMethod:
          isSplit
            ? splitDigitalMethod
            : isDigitalHop1 ? riderPayMethod : undefined,
        digitalReferenceNumber:
          isSplit
            ? splitDigitalRef.trim() || undefined
            : isDigitalHop1 ? directGcashRef.trim() || undefined : undefined,
        logSupportRiderExpense: supportExpenseLabel ? logSupportRiderExpense : undefined,
      });
      const id = modalState.orderId;
      closeActiveModal();
      showSuccessFeedback(
        isDigitalHop1
          ? `🏦 Order #${id} digital transfer logged for Owner check; physical drawer remains ₱0.`
          : `🟡 Order #${id} cash validated and placed into Staff Drawer custody!`
      );
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      setModalError(
        axiosErr.response?.data?.message || 'Failed to validate cash into drawer.'
      );
    }
  };

  // Workflow B: Safeguard 1 — Reject Rider Discrepancy
  const handleRejectRiderDiscrepancy = async () => {
    if (!sessionToken) return;
    setModalError(null);
    try {
      await rejectRiderMutation.mutateAsync(sessionToken);
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      setModalError(
        axiosErr.response?.data?.message || 'Could not reject rider signature.'
      );
    }
  };

  // Workflow C: Walk-in Store Pickup Collection
  const handlePickupCounterCollect = async () => {
    if (!modalState) return;
    setModalError(null);
    if (counterMethod === 'GCash' && !counterRef.trim()) {
      setModalError('Bank Name / Reference Note is required for Direct GCash.');
      return;
    }
    if (counterMethod === 'Split' && !splitDigitalRef.trim()) {
      setModalError('Bank Name / Reference Note is required for the digital portion.');
      return;
    }
    try {
      await counterCollectMutation.mutateAsync({
        orderId: modalState.orderId,
        amount: modalState.expectedAmount,
        paymentMethod: counterMethod,
        referenceNumber: counterRef.trim() || undefined,
        staffName: receivedByStaff.trim() || undefined,
        cashAmount: counterMethod === 'Split' ? Number(splitCashAmount) : undefined,
        digitalAmount: counterMethod === 'Split' ? Number(splitDigitalAmount) : undefined,
        digitalMethod: counterMethod === 'Split' ? splitDigitalMethod : undefined,
        digitalReferenceNumber:
          counterMethod === 'Split' ? splitDigitalRef.trim() || undefined : undefined,
      });
      const id = modalState.orderId;
      closeActiveModal();
      showSuccessFeedback(
        counterMethod === 'GCash'
          ? `🏦 Pickup Order #${id} digital transfer logged for Owner check; physical drawer remains ₱0.`
          : counterMethod === 'Split'
            ? `🏪 Pickup Order #${id} split settlement logged with cash and digital portions separated.`
            : `🏪 Pickup Order #${id} collected (₱${modalState.expectedAmount.toLocaleString()}) into Staff Drawer!`
      );
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      setModalError(
        axiosErr.response?.data?.message || 'Failed to record counter pickup collection.'
      );
    }
  };

  // Workflow D: Lalamove Payment & Release
  const handleLalamovePaymentSubmit = async () => {
    if (!modalState) return;
    setModalError(null);
    try {
      await manualPaymentMutation.mutateAsync({
        orderId: modalState.orderId,
        amount: modalState.expectedAmount,
        paymentMethod: counterMethod,
        referenceNumber: counterRef.trim() || undefined,
      });
      const id = modalState.orderId;
      closeActiveModal();
      showSuccessFeedback(
        `✅ Payment logged for Lalamove Order #${id}! Order is now CLEAR TO RELEASE.`
      );
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      setModalError(
        axiosErr.response?.data?.message || 'Failed to log payment for Lalamove order.'
      );
    }
  };

  const handleReleaseLalamoveCourier = useCallback((item: PendingLalamoveSettlement) => {
    const targetId = item.id ?? item.orderId;
    Alert.alert(
      `Release Order #${item.orderId} to Lalamove?`,
      `Confirm that ${item.customerName}'s order is 100% paid and packed for handover to the Lalamove driver.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Release',
          onPress: async () => {
            try {
              await releaseLalamove(targetId);
              showSuccessFeedback(
                `📦 Order #${item.orderId} officially released to Lalamove courier!`
              );
            } catch (err: unknown) {
              const axiosErr = err as { response?: { data?: { message?: string } } };
              Alert.alert(
                'Release Failed',
                axiosErr.response?.data?.message || 'Could not release Lalamove order.'
              );
            }
          },
        },
      ]
    );
  }, [releaseLalamove, showSuccessFeedback]);

  const handleToggleDpRemittance = useCallback(async (item: DownpaymentTrackerItem) => {
    if (!isOwner) {
      Alert.alert('Owner Only', 'Only the Owner can verify downpayment remittances.');
      return;
    }

    try {
      await toggleDpRemittance({
        paymentLogId: item.paymentLogId,
        orderId: item.orderId,
      });
      const isRemitted = Boolean(item.isRemittedToOwner ?? item.isDpRemittedToOwner);
      const ref = String(item.orderReference || item.orderId).replace(/^#/, '');
      showSuccessFeedback(
        isRemitted
          ? `↩️ Order #${ref} installment marked unverified.`
          : `✅ Order #${ref} installment verified as remitted.`
      );
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      Alert.alert(
        'DP Verification Failed',
        axiosErr.response?.data?.message || 'Could not update downpayment remittance.',
      );
    }
  }, [isOwner, showSuccessFeedback, toggleDpRemittance]);

  const isRefreshingAny =
    isRefetchingRiders ||
    isRefetchingPickups ||
    isRefetchingLalamove ||
    isRefetchingDownpayments ||
    isRefetchingShortages;

  const handleRefreshAll = useCallback(() => {
    const options = { cancelRefetch: false };
    void refetchRiders(options);
    void refetchPickups(options);
    void refetchLalamove(options);
    void refetchDownpayments(options);
    if (activeTab === 'riders') void refetchShortages(options);
  }, [activeTab, refetchRiders, refetchPickups, refetchLalamove, refetchDownpayments, refetchShortages]);

  const openOwnerHandover = useCallback((details: Omit<ActiveModalState, 'workflow'>) => {
    if (!isOwner) return;
    setCountedAmount('');
    setModalError(null);
    setModalState({ ...details, workflow: 'hop2_owner' });
  }, [isOwner]);

  const openDrawerRowHandover = useCallback((item: Hop2Item) => {
    openOwnerHandover({ ...item, expectedAmount: item.amount });
  }, [openOwnerHandover]);

  const openRiderHandover = useCallback((drop: PendingSettlementDrop) => {
    openOwnerHandover({
      ...drop,
      orderId: drop.orderId || drop.id,
      expectedAmount: isPhysicalDrawerStatus(drop.custodyStatus)
        ? drop.heldByStaffAmount ?? drop.netRemittance
        : getPendingDigitalAmount(drop),
      deliveryFee: drop.riderDeliveryFee,
      expectedNetRemittance: expectedRiderRemittance(drop),
    });
  }, [openOwnerHandover]);

  const openPickupHandover = useCallback((pickup: PendingPickupSettlement) => {
    const amount = pickup.heldByStaffAmount ?? pickup.balanceDue;
    openOwnerHandover({
      ...pickup,
      expectedAmount: amount,
      riderName: 'Walk-in Store Pickup',
      riderSignedBy: 'Walk-in Customer',
      heldPaymentMethod: pickup.heldPaymentMethod || getPendingDigitalMethod(pickup) || 'Cash',
      digitalTransferMethod: getPendingDigitalMethod(pickup),
      digitalTransferAmount: getPendingDigitalAmount(pickup),
      totalCollected: amount,
      deliveryFee: 0,
    });
  }, [openOwnerHandover]);

  const openRiderSettlement = useCallback((drop: PendingSettlementDrop) => {
    const isUnassigned = isUnassignedRiderName(drop.riderName);
    const expectedAmount = expectedRiderRemittance(drop);
    setRiderPayMethod('Cash');
    setLogSupportRiderExpense(true);
    setDirectGcashRef('');
    setShowManualOverride(isUnassigned);
    setOverrideRiderName(isUnassigned ? '' : drop.riderName);
    setActualCashReceived(String(expectedAmount));
    setVarianceNote('');
    setModalError(null);
    setModalState({
      ...drop,
      workflow: 'hop1_rider',
      orderId: drop.orderId || drop.id,
      expectedAmount,
      deliveryFee: drop.riderDeliveryFee,
    });
  }, []);

  const openPickupCollection = useCallback((pickup: PendingPickupSettlement) => {
    setCounterMethod('Cash');
    setCounterRef('');
    setModalError(null);
    setModalState({
      workflow: 'pickup_collect',
      orderId: pickup.orderId,
      customerName: pickup.customerName,
      expectedAmount: pickup.balanceDue,
      isTrustedCustomer: pickup.isTrustedCustomer,
    });
  }, []);

  const openLalamoveCollection = useCallback((item: PendingLalamoveSettlement) => {
    setCounterMethod('GCash');
    setCounterRef('');
    setModalError(null);
    setModalState({
      workflow: 'lalamove_pay',
      orderId: item.orderId,
      customerName: item.customerName,
      expectedAmount: item.balanceDue,
    });
  }, []);

  const toggleRiderAssignment = useCallback((orderId: number) => {
    setRiderAssignmentOrderId((previous) => previous === orderId ? null : orderId);
  }, []);
  const closeRiderAssignment = useCallback(() => setRiderAssignmentOrderId(null), []);
  const isVerifyingDigital = verifyDigitalMutation.isPending;

  const renderListRow = useCallback<ListRenderItem<DrawerListRow>>(({ item: row }) => {
    switch (row.kind) {
      case 'hop2':
        return (
          <Hop2RowCard
            item={row.item}
            isOwner={isOwner}
            isVerifying={isVerifyingDigital}
            canRevert={canUserRevertCustody}
            onVerify={handleOpenVerifyDigitalModal}
            onRemit={isOwner ? openDrawerRowHandover : undefined}
            onRevert={handleConfirmRevertCustody}
          />
        );
      case 'shortage':
        return <RiderShortageRow item={row.item} onCollect={setShortageToCollect} />;
      case 'rider':
        return (
          <RiderRowCard
            drop={row.item}
            canDispatch={canDispatch}
            assignmentOpen={riderAssignmentOrderId === (row.item.orderId || row.item.id)}
            onToggleAssignment={toggleRiderAssignment}
            onCloseAssignment={closeRiderAssignment}
            onOpenSettlement={openRiderSettlement}
            onRemit={isOwner ? openRiderHandover : undefined}
            canRevert={canUserRevertCustody}
            onRevert={handleConfirmRevertCustody}
          />
        );
      case 'pickup':
        return (
          <PickupRowCard
            pickup={row.item}
            isOwner={isOwner}
            isVerifying={isVerifyingDigital}
            canRevert={canUserRevertCustody}
            onVerify={handleOpenVerifyDigitalModal}
            onRemit={isOwner ? openPickupHandover : undefined}
            onRevert={handleConfirmRevertCustody}
            onCollect={openPickupCollection}
          />
        );
      case 'downpayment':
        return (
          <DownpaymentRowCard
            item={row.item}
            isOwner={isOwner}
            onToggle={handleToggleDpRemittance}
            isPending={isDpRemittancePending}
          />
        );
      case 'lalamove':
        return (
          <LalamoveRowCard
            item={row.item}
            onViewOrder={setSelectedDossierOrderId}
            onRelease={handleReleaseLalamoveCourier}
            onCollect={openLalamoveCollection}
          />
        );
    }
  }, [
    isOwner, canDispatch, isVerifyingDigital, canUserRevertCustody, handleOpenVerifyDigitalModal,
    openDrawerRowHandover, handleConfirmRevertCustody, riderAssignmentOrderId,
    toggleRiderAssignment, closeRiderAssignment, openRiderSettlement, openRiderHandover,
    openPickupHandover, openPickupCollection, handleToggleDpRemittance, isDpRemittancePending,
    handleReleaseLalamoveCourier, openLalamoveCollection,
  ]);

  // Hop 2 Speed Bump Validation Math
  const expectedHop2Amount =
    qrStatus?.expectedAmount ?? modalState?.expectedAmount ?? 0;
  const parsedCounted = parsePesoInput(countedAmount);
  const isCountedEntered = countedAmount.trim() !== '';
  const isCountedExactMatch =
    parsedCounted != null && parsedCounted === expectedHop2Amount;
  const isDigitalHop2 =
    modalState?.workflow === 'hop2_owner' &&
    Number(modalState.digitalTransferAmount ?? 0) > 0 &&
    Number(modalState.heldByStaffAmount ?? 0) <= 0;
  const isSplitHop2 =
    modalState?.workflow === 'hop2_owner' &&
    Number(modalState.digitalTransferAmount ?? 0) > 0 &&
    Number(modalState.heldByStaffAmount ?? 0) > 0;
  const showRiderFeePayout = Number(modalState?.deliveryFee ?? 0) > 0 && (
    (modalState?.workflow === 'hop1_rider' && isDirectOwnerHop1) ||
    (isDigitalHop2 &&
      Number(modalState?.digitalTransferAmount ?? 0) >=
        Number(modalState?.totalCollected ?? 0))
  );

  // Hop 1 Rider Signature Discrepancy Math
  const isSignedByRider = qrStatus?.status === 'SignedByRider';
  const riderDeclaredAmount = qrStatus?.riderRemittedAmount ?? 0;
  const expectedHop1Amount =
    qrStatus?.expectedAmount ?? selectedHop1ExpectedAmount;
  const riderDiff = Math.abs(expectedHop1Amount - riderDeclaredAmount);
  const isRiderExact = riderDeclaredAmount === expectedHop1Amount;
  const isRiderShort = riderDeclaredAmount < expectedHop1Amount;

  const isDrawerHandoverVisible =
    isOwner || inStaffDrawerCount + pendingDigitalCount > 0 || activeTab === 'hop2';

  return (
    <View style={styles.container}>
      {/* 1. Top Custody Summary Banner */}
      <View style={styles.summaryBanner}>
        {showTotals && <View style={styles.summaryCardsRow}>
          {/* Card 1: 💵 Physical Cash in Drawer */}
          <Pressable
            style={[
              styles.summaryCard,
              styles.summaryCardDrawer,
              activeTab === 'hop2' && hop2SubFilter === 'cash' && styles.summaryCardActiveBorder,
            ]}
            onPress={() => {
              setActiveTab('hop2');
              setHop2SubFilter((prev) => (prev === 'cash' ? 'all' : 'cash'));
            }}
          >
            <View style={styles.summaryTopRow}>
              <Text style={styles.summaryBadgeDrawer} numberOfLines={2}>
                💵 Physical Cash in Drawer
              </Text>
              <View style={styles.summaryCountPill}>
                <Text style={styles.summaryCountText}>{inStaffDrawerCount} items</Text>
              </View>
            </View>
            <Text style={styles.summaryAmountDrawer}>
              ₱{inStaffDrawerTotal.toLocaleString()}
            </Text>
            <Text style={styles.summaryCaption}>Digital deposits excluded</Text>
          </Pressable>

          {/* Card 2: 🏦 Pending Owner Digital Check */}
          <Pressable
            style={[
              styles.summaryCard,
              styles.summaryCardDigital,
              activeTab === 'hop2' && hop2SubFilter === 'digital' && styles.summaryCardActiveBorder,
            ]}
            onPress={() => {
              setActiveTab('hop2');
              setHop2SubFilter((prev) => (prev === 'digital' ? 'all' : 'digital'));
              setSelectedCustodian(null);
            }}
          >
            <View style={styles.summaryTopRow}>
              <Text style={styles.summaryBadgeDigital} numberOfLines={2}>
                🏦 Pending Owner Digital Check
              </Text>
              <View style={styles.summaryCountPill}>
                <Text style={styles.summaryCountText}>{pendingDigitalCount} items</Text>
              </View>
            </View>
            <Text style={styles.summaryAmountDigital}>
              ₱{pendingDigitalTotal.toLocaleString()}
            </Text>
            <Text style={styles.summaryCaption}>Awaiting Account Verification</Text>
          </Pressable>
          <View style={[styles.summaryCard, styles.summaryCardUncollected]}>
            <Text style={styles.summaryBadgeUncollected}>Uncollected Balance</Text>
            <Text style={styles.summaryAmountUncollected}>₱{uncollectedTotal.toLocaleString()}</Text>
          </View>
        </View>}
        {!showTotals && pendingDigitalCount > 0 && (
          <Pressable style={styles.custodianPill} onPress={() => {
            setActiveTab('hop2');
            setHop2SubFilter((previous) => previous === 'digital' ? 'all' : 'digital');
            setSelectedCustodian(null);
          }}>
            <Text style={styles.custodianPillText}>Pending digital check ({pendingDigitalCount})</Text>
          </Pressable>
        )}

        {/* Full-width Horizontal Custodian Filter Pills */}
        {custodianBreakdown.length > 0 && (
          <ScrollView
            horizontal={true}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.custodianScrollContent}
            style={styles.custodianScrollRow}
          >
            <Pressable
              style={[
                styles.custodianPill,
                selectedCustodian === null && styles.custodianPillActive,
              ]}
              onPress={() => setSelectedCustodian(null)}
            >
              <Text
                style={[
                  styles.custodianPillText,
                  selectedCustodian === null && styles.custodianPillTextActive,
                ]}
                numberOfLines={1}
              >
                All Custodians ({inStaffDrawerCount})
              </Text>
            </Pressable>
            {custodianBreakdown.map((cust) => (
              <Pressable
                key={cust.name}
                style={[
                  styles.custodianPill,
                  selectedCustodian === cust.name && styles.custodianPillActive,
                ]}
                onPress={() => setSelectedCustodian(selectedCustodian === cust.name ? null : cust.name)}
              >
                <Text
                  style={[
                    styles.custodianPillText,
                    selectedCustodian === cust.name && styles.custodianPillTextActive,
                  ]}
                  numberOfLines={1}
                >
                  👤 {cust.name}{showTotals ? ': ₱' + cust.amount.toLocaleString() : ''} ({cust.count})
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>

      {/* 2. 4-Mode Segmented Filter Bar */}
      <View style={styles.tabsWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.tabsScrollContent}
        >
          {isDrawerHandoverVisible && (
            <Pressable
              style={[styles.tabPill, activeTab === 'hop2' && styles.tabPillActive]}
              onPress={() => {
                setActiveTab('hop2');
                setHop2SubFilter('all');
              }}
            >
              <Text
                style={[
                  styles.tabPillText,
                  activeTab === 'hop2' && styles.tabPillTextActive,
                ]}
              >
                👑 Drawer Handover ({hop2CombinedItems.length})
              </Text>
            </Pressable>
          )}

          <Pressable
            style={[styles.tabPill, activeTab === 'riders' && styles.tabPillActive]}
            onPress={() => setActiveTab('riders')}
          >
            <Text
              style={[
                styles.tabPillText,
                activeTab === 'riders' && styles.tabPillTextActive,
              ]}
            >
              🛵 Riders ({riderDrops.length})
            </Text>
          </Pressable>

          <Pressable
            style={[styles.tabPill, activeTab === 'pickups' && styles.tabPillActive]}
            onPress={() => setActiveTab('pickups')}
          >
            <Text
              style={[
                styles.tabPillText,
                activeTab === 'pickups' && styles.tabPillTextActive,
              ]}
            >
              🏪 Store Pickups ({pickupDrops.length})
            </Text>
          </Pressable>

          <Pressable
            style={[
              styles.tabPill,
              activeTab === 'downpayments' && styles.tabPillActive,
            ]}
            onPress={() => setActiveTab('downpayments')}
          >
            <Text
              style={[
                styles.tabPillText,
                activeTab === 'downpayments' && styles.tabPillTextActive,
              ]}
            >
              💵 DP & Walk-In Tracker ({dpSummary.unremittedCount})
            </Text>
          </Pressable>

          <Pressable
            style={[styles.tabPill, activeTab === 'lalamove' && styles.tabPillActive]}
            onPress={() => setActiveTab('lalamove')}
          >
            <Text
              style={[
                styles.tabPillText,
                activeTab === 'lalamove' && styles.tabPillTextActive,
              ]}
            >
              📦 Lalamove Gate ({lalamoveDrops.length})
            </Text>
          </Pressable>
        </ScrollView>
      </View>

      <View style={styles.searchPanel}>
        <View style={styles.searchInputShell}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={
              activeTab === 'downpayments'
                ? 'Search customer, #order, phone, payment mode, encoder...'
                : 'Search customer, #order, rider, address...'
            }
            placeholderTextColor="#A8A29E"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={styles.searchInput}
            accessibilityLabel="Search manifest orders"
          />
          {searchQuery.length > 0 && (
            <Pressable
              onPress={() => setSearchQuery('')}
              hitSlop={10}
              style={({ pressed }) => [
                styles.searchClearButton,
                pressed && styles.btnPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Clear manifest search"
            >
              <Text style={styles.searchClearText}>✕</Text>
            </Pressable>
          )}
        </View>
        <Text style={styles.searchCountText}>
          Showing {Math.min(visibleCount, activeListCount)} of {activeListCount}
          {activeListCount < activeListTotal ? ` matching • ${activeListTotal} total` : ''}
        </Text>
      </View>

      {/* Feedback Banner */}
      {feedbackBanner && (
        <View style={styles.feedbackBanner}>
          <Text style={styles.feedbackBannerText}>{feedbackBanner}</Text>
        </View>
      )}

      {/* Main Scrollable Content */}
      <FlatList
        ref={listRef}
        data={listRows}
        keyExtractor={drawerRowKey}
        renderItem={renderListRow}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        style={styles.listScroll}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isRefreshingAny}
            onRefresh={handleRefreshAll}
            tintColor="#C81E1E"
            colors={['#C81E1E']}
          />
        }
        ListHeaderComponent={
          <>
            {/* ============================================================ */}
            {/* TAB 1: 👑 DRAWER HANDOVER (HOP 2)                            */}
            {/* ============================================================ */}
            {activeTab === 'hop2' && (
              <>
                <View style={styles.sectionBannerBox}>
                  <Text style={styles.sectionBannerTitle}>
                    👑 Hop 2: Owner Settlement Verification Queue
                  </Text>
                  <Text style={styles.sectionBannerSub}>
                    Count physical cash envelopes or verify digital credits in the Owner account before closing each order.
                  </Text>
                </View>

                {hop2SubFilter === 'digital' && (
                  <View style={styles.digitalFilterBanner}>
                    <Text style={styles.digitalFilterBannerText}>
                      🏦 Showing Pending Digital Checks only ({visibleHop2Items.length})
                    </Text>
                    <Pressable
                      onPress={() => setHop2SubFilter('all')}
                      style={styles.digitalFilterClearBtn}
                    >
                      <Text style={styles.digitalFilterClearText}>✕ Show All</Text>
                    </Pressable>
                  </View>
                )}

                {hop2SubFilter === 'cash' && (
                  <View style={styles.digitalFilterBanner}>
                    <Text style={styles.digitalFilterBannerText}>
                      💵 Showing Physical Cash Envelopes only ({visibleHop2Items.length})
                    </Text>
                    <Pressable
                      onPress={() => setHop2SubFilter('all')}
                      style={styles.digitalFilterClearBtn}
                    >
                      <Text style={styles.digitalFilterClearText}>✕ Show All</Text>
                    </Pressable>
                  </View>
                )}

                {isLoadingRiders || isLoadingPickups ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color="#C81E1E" />
                    <Text style={styles.loadingText}>Loading drawer custody items...</Text>
                  </View>
                ) : visibleHop2Items.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyEmoji}>{isSearching || selectedCustodian ? '🔍' : '✨'}</Text>
                    <Text style={styles.emptyTitle}>
                      {isSearching
                        ? 'No Matching Drawer Handovers'
                        : selectedCustodian
                          ? 'No Matches for Custodian'
                          : hop2SubFilter === 'digital'
                            ? 'No Pending Digital Checks'
                            : hop2SubFilter === 'cash'
                              ? 'No Physical Cash Envelopes'
                              : 'Owner Verification Queue is Clear!'}
                    </Text>
                    <Text style={styles.emptySub}>
                      {isSearching
                        ? `No drawer handovers match “${debouncedSearch}”.`
                        : selectedCustodian
                        ? `No cash or digital handovers are logged by ${selectedCustodian}.`
                        : hop2SubFilter === 'digital'
                        ? 'No direct digital transfers are awaiting Owner verification.'
                        : hop2SubFilter === 'cash'
                        ? 'No physical cash envelopes are waiting for Owner verification.'
                        : 'No cash envelopes or digital deposits are waiting for Owner verification.'}
                    </Text>
                  </View>
                ) : null}
              </>
            )}

            {/* ============================================================ */}
            {/* TAB 2: 🛵 RIDERS (HOP 1)                                     */}
            {/* ============================================================ */}
            {activeTab === 'riders' && (
              <>
                <View style={styles.sectionBannerBox}>
                  <Text style={styles.sectionBannerTitle}>
                    🛵 Freelance Rider Collections (Hop 1)
                  </Text>
                  <Text style={styles.sectionBannerSub}>
                    Receive net meat remittances from returning riders into Staff Drawer custody.
                  </Text>
                </View>

                {isLoadingRiders ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color="#C81E1E" />
                    <Text style={styles.loadingText}>Loading rider drops...</Text>
                  </View>
                ) : visibleRiderDrops.length === 0 && visibleRiderShortages.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyEmoji}>{isSearching || selectedCustodian ? '🔍' : '🎉'}</Text>
                    <Text style={styles.emptyTitle}>
                      {isSearching
                        ? 'No Matching Rider Drops'
                        : selectedCustodian
                          ? 'No Matches for Custodian'
                          : 'All Rider Trips Settled!'}
                    </Text>
                    <Text style={styles.emptySub}>
                      {isSearching
                        ? `No rider drops match “${debouncedSearch}”.`
                        : selectedCustodian
                        ? `No rider remittances in drawer held by ${selectedCustodian}.`
                        : 'No pending freelance rider remittances at the moment.'}
                    </Text>
                  </View>
                ) : null}
                {openRiderShortages.length > 0 && (
                  <View style={styles.shortageHeader}>
                    <Text style={styles.shortageRider}>
                      ⚠️ Open Rider Shortages ({openRiderShortages.length}{showTotals ? ' • ' + formatPeso(openRiderShortagesTotal) : ''})
                    </Text>
                    {visibleRiderShortages.length === 0 && (
                      <Text style={styles.shortageDetail}>No rider shortages match “{debouncedSearch}”.</Text>
                    )}
                    {visibleRiderShortages.length > shortageVisibleCount && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setShortageVisibleCount((count) => count + DRAWER_PAGE_SIZE)}
                        style={styles.shortageButton}
                      >
                        <Text style={styles.shortageButtonText}>Load Next {DRAWER_PAGE_SIZE} Shortages</Text>
                      </Pressable>
                    )}
                  </View>
                )}
                {isShortagesError && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void refetchShortages({ cancelRefetch: false })}
                    style={styles.shortageHeader}
                  >
                    <Text style={styles.shortageRider}>Could not load rider shortages · Retry</Text>
                  </Pressable>
                )}
              </>
            )}

            {/* ============================================================ */}
            {/* TAB 3: 🏪 STORE PICKUPS                                      */}
            {/* ============================================================ */}
            {activeTab === 'pickups' && (
              <>
                <View style={styles.sectionBannerBox}>
                  <Text style={styles.sectionBannerTitle}>
                    🏪 Walk-in Store Pickup Handovers
                  </Text>
                  <Text style={styles.sectionBannerSub}>
                    The &quot;Notebook Rule&quot;: Unsettled counter pickups remain visible until reconciled with the Owner.
                  </Text>
                </View>

                {isLoadingPickups ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color="#C81E1E" />
                    <Text style={styles.loadingText}>Loading store pickups...</Text>
                  </View>
                ) : visiblePickupDrops.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyEmoji}>{isSearching || selectedCustodian ? '🔍' : '🎉'}</Text>
                    <Text style={styles.emptyTitle}>
                      {isSearching
                        ? 'No Matching Store Pickups'
                        : selectedCustodian
                          ? 'No Matches for Custodian'
                          : 'No Pending Pickup Balances!'}
                    </Text>
                    <Text style={styles.emptySub}>
                      {isSearching
                        ? `No store pickups match “${debouncedSearch}”.`
                        : selectedCustodian
                        ? `No walk-in pickup orders in drawer held by ${selectedCustodian}.`
                        : 'All walk-in store pickup orders have been settled.'}
                    </Text>
                  </View>
                ) : null}
              </>
            )}

            {/* ============================================================ */}
            {/* TAB 4: 💵 DOWNPAYMENT & WALK-IN TRACKER                      */}
            {/* ============================================================ */}
            {activeTab === 'downpayments' && (
              <>
                <View style={styles.sectionBannerBox}>
                  <Text style={styles.sectionBannerTitle}>
                    💵 Downpayment & Walk-In DP Remittance Tracker
                  </Text>
                  <Text style={styles.sectionBannerSub}>
                    Verify that cash downpayments held by counter staff and digital deposits
                    reached the Owner.
                  </Text>
                  {canBulkRemit && (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setBulkRemitOpen(true)}
                      disabled={dpSummary.bulkEligibleCount === 0}
                      style={[styles.bulkRemitButton, dpSummary.bulkEligibleCount === 0 && styles.bulkRemitDisabled]}
                    >
                      <Text style={styles.bulkRemitButtonLabel}>✓ Bulk Mark Remitted</Text>
                    </Pressable>
                  )}
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.dpFilterRow}
                >
                  {([
                    {
                      key: 'unremitted',
                      label: `⏳ Unremitted (${dpSummary.unremittedCount})`,
                    },
                    { key: 'all', label: 'All DPs' },
                    { key: 'cash', label: '💵 Cash DP (Store Counter)' },
                    { key: 'digital', label: '📱 Digital DP (GCash/Maya/Bank)' },
                    { key: 'walkin', label: '🚶 Walk-In Bookings' },
                    { key: 'remitted', label: '✅ Remitted to Owner' },
                  ] as { key: DpFilterKey; label: string }[]).map((filter) => (
                    <Pressable
                      key={filter.key}
                      style={[
                        styles.dpFilterPill,
                        dpFilter === filter.key && styles.dpFilterPillActive,
                      ]}
                      onPress={() => setDpFilter(filter.key)}
                    >
                      <Text
                        style={[
                          styles.dpFilterPillText,
                          dpFilter === filter.key && styles.dpFilterPillTextActive,
                        ]}
                      >
                        {filter.label}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                {showTotals && <View style={styles.dpSummaryBar}>
                  <View style={styles.dpSummaryCellCash}>
                    <Text style={styles.dpSummaryLabel}>⏳ Unremitted Cash DP</Text>
                    <Text style={styles.dpSummaryCashAmount}>
                      ₱{dpSummary.unremittedCashTotal.toLocaleString()}
                    </Text>
                    <Text style={styles.dpSummaryHint}>Held by Staff</Text>
                  </View>
                  <View style={styles.dpSummaryCellDigital}>
                    <Text style={styles.dpSummaryLabel}>⏳ Unverified Digital DP</Text>
                    <Text style={styles.dpSummaryDigitalAmount}>
                      ₱{dpSummary.unverifiedDigitalTotal.toLocaleString()}
                    </Text>
                  </View>
                  <View style={styles.dpSummaryCellVerified}>
                    <Text style={styles.dpSummaryLabel}>✅ Verified / Remitted</Text>
                    <Text style={styles.dpSummaryVerifiedAmount}>
                      ₱{dpSummary.verifiedTotal.toLocaleString()}
                    </Text>
                  </View>
                </View>}

                {isLoadingDownpayments ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color="#C81E1E" />
                    <Text style={styles.loadingText}>Loading downpayment tracker...</Text>
                  </View>
                ) : filteredDownpaymentItems.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyEmoji}>💵</Text>
                    <Text style={styles.emptyTitle}>No Downpayments in This View</Text>
                    <Text style={styles.emptySub}>
                      Try another filter or clear the manifest search.
                    </Text>
                  </View>
                ) : null}
              </>
            )}

            {/* ============================================================ */}
            {/* TAB 5: 📦 LALAMOVE GATE                                      */}
            {/* ============================================================ */}
            {activeTab === 'lalamove' && (
              <>
                <View style={styles.sectionBannerBox}>
                  <Text style={styles.sectionBannerTitle}>
                    📦 Lalamove Pre-Release Anti-Loss Gate
                  </Text>
                  <Text style={styles.sectionBannerSub}>
                    Third-party app drivers do not collect lechon payments. Release only when 100% paid.
                  </Text>
                </View>

                {isLoadingLalamove ? (
                  <View style={styles.centerBox}>
                    <ActivityIndicator size="large" color="#C81E1E" />
                    <Text style={styles.loadingText}>Loading Lalamove gate...</Text>
                  </View>
                ) : visibleLalamoveDrops.length === 0 ? (
                  <View style={styles.emptyBox}>
                    <Text style={styles.emptyEmoji}>{isSearching ? '🔍' : '🎉'}</Text>
                    <Text style={styles.emptyTitle}>
                      {isSearching
                        ? 'No Matching Lalamove Orders'
                        : 'No Pending Lalamove Releases!'}
                    </Text>
                    <Text style={styles.emptySub}>
                      {isSearching
                        ? `No courier orders match “${debouncedSearch}”.`
                        : 'All customer-booked courier orders have been released.'}
                    </Text>
                  </View>
                ) : null}
              </>
            )}
          </>
        }
        ListFooterComponent={activeListCount > visibleCount ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setVisibleCount((count) => count + DRAWER_PAGE_SIZE)}
            style={({ pressed }) => [styles.loadMoreButton, pressed && styles.btnPressed]}
          >
            <Text style={styles.loadMoreButtonText}>
              Load Next 25 ({visibleCount} of {activeListCount} shown)
            </Text>
          </Pressable>
        ) : undefined}
      />

      {isActive && activeTab === 'downpayments' && canBulkRemit && bulkRemitOpen && (
        <BulkRemitDpModal onClose={() => setBulkRemitOpen(false)}
          onRemitted={(result) => showSuccessFeedback(`✓ Marked ${result.matchedInstallmentCount} payments remitted (${formatPeso(result.totalAmount)}).`)} />
      )}
      <OrderDossierModal
        orderId={isActive ? selectedDossierOrderId : null}
        onClose={() => setSelectedDossierOrderId(null)}
      />

      <Modal
        visible={isActive && shortageToCollect != null}
        transparent
        animationType="fade"
        onRequestClose={() => setShortageToCollect(null)}
      >
        <View style={styles.modalOverlayCenter}>
          {shortageToCollect && (
            <View style={styles.shortageDialog}>
              <RiderShortageCollectionForm
                key={shortageToCollect.orderId}
                orderId={shortageToCollect.orderId}
                riderName={shortageToCollect.riderName}
                shortageAmount={shortageToCollect.shortageAmount}
                onClose={() => setShortageToCollect(null)}
                onCollected={() => {
                  showSuccessFeedback(`✓ Collected ${formatPeso(shortageToCollect.shortageAmount)} rider shortage from ${shortageToCollect.riderName}.`);
                  setShortageToCollect(null);
                }}
              />
            </View>
          )}
        </View>
      </Modal>

      {/* ============================================================== */}
      {/* INTERACTIVE SETTLEMENT & SAFEGUARD WORKFLOWS MODAL             */}
      {/* ============================================================== */}
      <Modal
        visible={isActive && Boolean(modalState)}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeActiveModal}
      >
        <SafeAreaView style={styles.modalSafeArea}>
          <View style={styles.modalHeader}>
            <View style={{ flex: 1, marginRight: 10 }}>
              <Text style={styles.modalHeaderBadge}>
                {modalState?.workflow === 'hop2_owner'
                  ? isDigitalHop2
                    ? '🏦 HOP 2: OWNER DIGITAL DEPOSIT VERIFICATION'
                    : '👑 HOP 2: OWNER ENVELOPE VERIFICATION'
                  : modalState?.workflow === 'hop1_rider'
                  ? '🛵 HOP 1: RIDER-TO-STAFF HANDOVER'
                  : modalState?.workflow === 'pickup_collect'
                  ? '🏪 COUNTER PICKUP COLLECTION'
                  : '📦 LALAMOVE PRE-RELEASE PAYMENT'}
              </Text>
              <Text style={styles.modalHeaderTitle}>
                Order #{modalState?.orderId} • {modalState?.customerName}
              </Text>
            </View>
            <Pressable style={styles.modalCloseBtn} onPress={closeActiveModal}>
              <Text style={styles.modalCloseBtnText}>✕ Close</Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {modalError && (
              <View style={styles.modalErrorBox}>
                <Text style={styles.modalErrorText}>⚠️ {modalError}</Text>
              </View>
            )}

            {/* ---------------------------------------------------------- */}
            {/* WORKFLOW A: HOP 2 OWNER ENVELOPE VERIFICATION (SPEED BUMP) */}
            {/* ---------------------------------------------------------- */}
            {modalState?.workflow === 'hop2_owner' && (
              <View style={styles.workflowContainer}>
                <View style={styles.custodyChainCard}>
                  <Text style={styles.chainSectionTitle}>
                     CUSTODY CHAIN AUDIT
                  </Text>
                  <View style={styles.chainRow}>
                    <Text style={styles.chainLabel}>Order Reference:</Text>
                    <Text style={styles.chainValMono}>#{modalState.orderId}</Text>
                  </View>
                  <View style={styles.chainRow}>
                    <Text style={styles.chainLabel}>Customer:</Text>
                    <Text style={styles.chainVal}>{modalState.customerName}</Text>
                  </View>
                  <View style={styles.chainRow}>
                    <Text style={styles.chainLabel}>Rider / Origin:</Text>
                    <Text style={styles.chainVal}>
                      {modalState.riderSignedBy ||
                        modalState.riderName ||
                        'Walk-in Store Pickup'}
                    </Text>
                  </View>
                  <View style={styles.chainRow}>
                    <Text style={styles.chainLabel}>
                      {isDigitalHop2 ? 'Logged for Owner Check by:' : 'Held in Drawer by:'}
                    </Text>
                    <Text style={styles.chainValStaff}>
                      {isDigitalHop2 ? '🏦' : '🟡'} {modalState.heldByStaffName || 'Cashier'}
                    </Text>
                  </View>
                  <View style={[styles.chainRow, styles.chainDivider]}>
                    <Text style={styles.chainExpectedLabel}>
                      {isDigitalHop2
                        ? 'Expected Account Credit'
                        : 'Actual Cash Held'}
                    </Text>
                    <Text style={styles.chainExpectedVal}>
                      ₱{expectedHop2Amount.toLocaleString()}
                    </Text>
                  </View>
                </View>

                <RiderVariancePill
                  expected={modalState.expectedNetRemittance ?? 0}
                  variance={modalState.remittanceVariance ?? 0}
                  collected={modalState.riderShortageCollected}
                />

                {(isDigitalHop2 || isSplitHop2) && (
                  <View style={styles.digitalReferenceCard}>
                    <Text style={styles.digitalReferenceTitle}>
                      🏦 Bank / Reference Note
                    </Text>
                    <Text style={styles.digitalReferenceValue}>
                      {modalState.digitalReferenceNote || 'No reference recorded'}
                    </Text>
                    {isSplitHop2 && (
                      <Text style={styles.digitalReferenceMeta}>
                        Split settlement: ₱{Number(modalState.heldByStaffAmount ?? 0).toLocaleString()} physical cash + ₱{Number(modalState.digitalTransferAmount ?? 0).toLocaleString()} via {modalState.digitalTransferMethod || 'digital transfer'}
                      </Text>
                    )}
                  </View>
                )}

                {showRiderFeePayout && (
                  <View style={styles.riderFeePayoutCard}>
                    <Text style={styles.riderFeePayoutText}>
                      💸 Rider Fee Due: Send ₱{Number(modalState.deliveryFee ?? 0).toLocaleString()} via GCash to Rider {modalState.riderName || 'Assigned Rider'}
                    </Text>
                  </View>
                )}

                {/* Safeguard 4: Mandatory Counted Bills Speed Bump */}
                <View style={styles.speedBumpCard}>
                  <View style={styles.speedBumpHeader}>
                    <Text style={styles.speedBumpTitle}>
                      {isDigitalHop2
                        ? 'Verified Amount Credited to Account (₱)'
                        : '💵 Physical Bills Counted in Envelope (₱)'} *
                    </Text>
                    <Pressable
                      style={styles.matchExactChip}
                      onPress={() => setCountedAmount(String(expectedHop2Amount))}
                    >
                      <Text style={styles.matchExactChipText}>
                        [ Match ₱{expectedHop2Amount.toLocaleString()} ]
                      </Text>
                    </Pressable>
                  </View>

                  <TextInput
                    style={styles.speedBumpInput}
                    placeholder={
                      isDigitalHop2
                        ? 'Enter the amount credited to the Owner account...'
                        : `Count physical envelope bills (Expect ₱${expectedHop2Amount.toLocaleString()})`
                    }
                    placeholderTextColor="#A8A29E"
                    keyboardType="decimal-pad"
                    value={countedAmount}
                    onChangeText={setCountedAmount}
                  />

                  {isCountedEntered && !isCountedExactMatch && (
                    <View style={styles.mismatchAlertBox}>
                      <Text style={styles.mismatchAlertText}>
                        ⚠️ {isDigitalHop2 ? 'Verified digital amount' : 'Counted bills'} (₱
                        {(parsedCounted ?? 0).toLocaleString()}
                        ) does not match expected remittance (₱
                        {expectedHop2Amount.toLocaleString()}). {isDigitalHop2 ? 'Recheck the bank or wallet credit before closing.' : 'Recount envelope before closing.'}
                      </Text>
                    </View>
                  )}

                  <Pressable
                    style={({ pressed }) => [
                      styles.ownerApproveBtn,
                      (!isCountedExactMatch ||
                        ownerApproveMutation.isPending ||
                        !sessionToken) &&
                        styles.disabledBtn,
                      pressed && styles.btnPressed,
                    ]}
                    disabled={
                      !isCountedExactMatch ||
                      ownerApproveMutation.isPending ||
                      !sessionToken
                    }
                    onPress={handleOwnerConfirmClose}
                  >
                    {ownerApproveMutation.isPending ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.ownerApproveBtnText}>
                        {isDigitalHop2
                          ? `👑 Confirm Digital Deposit & Close Order #${modalState.orderId}`
                          : `👑 Confirm & Close Order #${modalState.orderId}`}
                      </Text>
                    )}
                  </Pressable>
                </View>

                {/* Safeguard 3: Staff Custody Undo */}
                {canUserRevertCustody(modalState.heldByStaffName) && (
                  <View style={styles.revertFooterBox}>
                    <Text style={styles.revertFooterHint}>
                      {isDigitalHop2
                        ? 'Wrong channel, reference, or credited amount?'
                        : 'Envelope mistake or recount discrepancy?'}
                    </Text>
                    <Pressable
                      style={styles.revertFullBtn}
                      onPress={() =>
                        handleConfirmRevertCustody(
                          modalState.orderId,
                          modalState.heldByStaffName
                        )
                      }
                    >
                      <Text style={styles.revertFullBtnText}>
                        ↩️ Revert Custody to Uncollected
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            )}

            {/* ---------------------------------------------------------- */}
            {/* WORKFLOW B: HOP 1 RIDER-TO-STAFF SETTLEMENT                */}
            {/* ---------------------------------------------------------- */}
            {modalState?.workflow === 'hop1_rider' && (
              <View style={styles.workflowContainer}>
                <View style={styles.custodyChainCard}>
                  <View style={styles.chainRow}>
                    <Text style={styles.chainLabel}>Lead Rider:</Text>
                    <Text style={styles.chainVal}>
                      🛵 {modalState.riderName || 'Freelance Rider'}
                    </Text>
                  </View>
                  <View style={[styles.chainRow, styles.chainDivider]}>
                    <Text style={styles.chainExpectedLabel}>
                      Expected Net Remittance
                    </Text>
                    <Text style={styles.chainExpectedVal}>
                      {formatPeso(modalState.expectedAmount)}
                    </Text>
                  </View>
                </View>

                {supportExpenseLabel && (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: logSupportRiderExpense }}
                    accessibilityLabel={supportExpenseLabel}
                    style={styles.supportExpenseCheck}
                    onPress={() => setLogSupportRiderExpense((enabled) => !enabled)}
                  >
                    <Text style={styles.supportExpenseIcon}>{logSupportRiderExpense ? '✓' : '□'}</Text>
                    <Text style={styles.supportExpenseLabel}>{supportExpenseLabel}</Text>
                  </Pressable>
                )}

                {/* Payment Method Selector */}
                <Text style={styles.fieldLabel}>Select Remittance Channel</Text>
                <View style={styles.methodSegmentRow}>
                  {(
                    [
                      { label: '💵 Cash', value: 'Cash' },
                      { label: '📲 Rider GCash', value: 'ManualGCash' },
                      { label: '📱 Direct GCash', value: 'DirectGCash' },
                      { label: '💚 Maya', value: 'Maya' },
                      { label: '🏦 Bank Transfer', value: 'BankTransfer' },
                      { label: '➕ Split', value: 'Split' },
                    ] as const
                  ).map((m) => {
                    const active = riderPayMethod === m.value;
                    return (
                      <Pressable
                        key={m.value}
                        style={[
                          styles.methodSegBtn,
                          active && styles.methodSegBtnActive,
                        ]}
                        onPress={() => {
                          if (m.value === riderPayMethod) return;
                          setSessionToken(null);
                          setModalError(null);
                          setRiderPayMethod(m.value);
                          if (m.value === 'Split') {
                            setSplitCashAmount(String(modalState.expectedAmount));
                            setSplitDigitalAmount('0');
                          }
                        }}
                      >
                        <Text
                          style={[
                            styles.methodSegBtnText,
                            active && styles.methodSegBtnTextActive,
                          ]}
                        >
                          {m.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {riderPayMethod === 'Cash' && (
                  <RiderRemittanceFields
                    expected={modalState.expectedAmount}
                    amount={actualCashReceived}
                    onChangeAmount={setActualCashReceived}
                    note={varianceNote}
                    onChangeNote={setVarianceNote}
                  />
                )}

                {riderPayMethod === 'Split' && (
                  <View style={styles.directGcashBox}>
                    <Text style={styles.fieldLabel}>Actual Cash Received (₱)</Text>
                    <TextInput
                      accessibilityLabel="Actual Cash Received (₱)"
                      style={styles.modalInput}
                      keyboardType="decimal-pad"
                      value={splitCashAmount}
                      onChangeText={(value) => {
                        setSplitCashAmount(value);
                        setSplitDigitalAmount(
                          String(Math.max(0, calculateRemittanceVariance(modalState.expectedAmount, parsePesoInput(value) ?? 0)))
                        );
                      }}
                    />
                    <Text style={styles.fieldLabel}>Digital Transfer Amount (₱)</Text>
                    <TextInput
                      style={styles.modalInput}
                      keyboardType="decimal-pad"
                      value={splitDigitalAmount}
                      onChangeText={setSplitDigitalAmount}
                    />
                    <RemittanceVarianceFields
                      expected={modalState.expectedAmount}
                      actual={actualSplitRemittance}
                      note={varianceNote}
                      onChangeNote={setVarianceNote}
                    />
                    <Text style={styles.fieldLabel}>Digital Channel</Text>
                    <View style={styles.methodSegmentRow}>
                      {(
                        [
                          { label: '📱 Direct GCash', value: 'ManualGCash' },
                          { label: '📲 Rider GCash', value: 'GCash' },
                          { label: '💚 Maya', value: 'Maya' },
                          { label: '🏦 Bank', value: 'BankTransfer' },
                        ] as const
                      ).map((channel) => (
                        <Pressable
                          key={channel.value}
                          style={[
                            styles.methodSegBtn,
                            splitDigitalMethod === channel.value && styles.methodSegBtnActive,
                          ]}
                          onPress={() => setSplitDigitalMethod(channel.value)}
                        >
                          <Text
                            style={[
                              styles.methodSegBtnText,
                              splitDigitalMethod === channel.value && styles.methodSegBtnTextActive,
                            ]}
                          >
                            {channel.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <TextInput
                      style={styles.modalInput}
                      placeholder="Bank Name / Reference Note *"
                      placeholderTextColor="#A8A29E"
                      value={splitDigitalRef}
                      onChangeText={setSplitDigitalRef}
                    />
                  </View>
                )}

                {isDigitalHop1 ? (
                  /* Digital-to-Owner logging: no physical Rider QR handshake. */
                  <View style={styles.directGcashBox}>
                    <Text style={styles.directGcashInfo}>
                      🏦 This payment went directly to the Owner account. It will not be added to the physical Staff Drawer and still requires Hop 2 Owner verification.
                    </Text>
                    <Text style={styles.fieldLabel}>Assigned Delivery Rider</Text>
                    <TextInput
                      style={[styles.modalInput, styles.readOnlyInput]}
                      value={overrideRiderName || modalState.riderName || ''}
                      editable={false}
                    />
                    <Text style={styles.fieldLabel}>
                      Digital Transfer Amount Reported (₱)
                    </Text>
                    <TextInput
                      style={[styles.modalInput, styles.readOnlyInput]}
                      value={String(selectedHop1ExpectedAmount)}
                      editable={false}
                    />
                    <Text style={styles.fieldLabel}>Bank Name / Reference Note *</Text>
                    <TextInput
                      style={styles.modalInput}
                      placeholder="e.g., BDO - Ref #4829 or BPI from Customer"
                      placeholderTextColor="#A8A29E"
                      value={directGcashRef}
                      onChangeText={setDirectGcashRef}
                    />
                    {showRiderFeePayout && (
                      <View style={styles.riderFeePayoutCard}>
                        <Text style={styles.riderFeePayoutText}>
                          💸 Rider Fee Payout: Owner to send ₱{Number(modalState.deliveryFee ?? 0).toLocaleString()} to {modalState.riderName || 'Assigned Rider'} via GCash (Customer paid full balance digitally)
                        </Text>
                        <Text style={styles.riderFeePayoutSubtext}>
                          Customer transferred the full ₱{Number(modalState.totalCollected ?? selectedHop1ExpectedAmount).toLocaleString()} to Owner, including the ₱{Number(modalState.deliveryFee ?? 0).toLocaleString()} rider fee.
                        </Text>
                      </View>
                    )}
                    <Pressable
                      style={[
                        styles.settleGreenBtn,
                        (!sessionToken || staffValidateMutation.isPending) && styles.disabledBtn,
                      ]}
                      disabled={!sessionToken || staffValidateMutation.isPending}
                      onPress={() => handleHop1StaffValidate(true)}
                    >
                      {staffValidateMutation.isPending ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Text style={styles.settleGreenBtnText}>
                          ✓ Log Digital Transfer for Owner Check
                        </Text>
                      )}
                    </Pressable>
                  </View>
                ) : (
                  /* QR Polling + Safeguard 1 Discrepancy + Manual Counter Override */
                  <View style={styles.hop1QrSection}>
                    <View style={styles.qrTokenBox}>
                      {sessionToken && (() => {
                          const splitQuery =
                            riderPayMethod === 'Split'
                              ? `?mode=Split&cash=${splitCashAmount}&digital=${splitDigitalAmount}&digitalMethod=${encodeURIComponent(
                                  splitDigitalMethod === 'ManualGCash'
                                    ? 'Direct GCash'
                                    : splitDigitalMethod === 'GCash'
                                    ? 'Rider GCash'
                                    : splitDigitalMethod === 'BankTransfer'
                                    ? 'Bank Transfer'
                                    : splitDigitalMethod
                                )}`
                              : '';
                          return (
                            <View style={styles.nativeQrFrame}>
                              <QRCode
                                value={`https://yumilechon.netlify.app/qr-settle/${sessionToken}${splitQuery}`}
                            size={180}
                            backgroundColor="#ffffff"
                            color="#181312"
                          />
                            </View>
                          );
                        })()}
                      <Text style={styles.qrTokenLabel}>
                        ACTIVE 10-MINUTE HANDSHAKE TOKEN
                      </Text>
                      <Text style={styles.qrTokenCode}>
                        {sessionToken || 'Generating token...'}
                      </Text>
                      <Text style={styles.qrPollStatusText}>
                        {isSignedByRider
                          ? `✍️ Signed by ${qrStatus?.riderSignedBy || modalState.riderName}`
                          : '⏳ Polling every 2s for Rider QR signature...'}
                      </Text>
                    </View>

                    {/* Safeguard 1: Discrepancy Alert */}
                    {isSignedByRider && (
                      <View
                        style={[
                          styles.signatureAlertCard,
                          isRiderExact
                            ? styles.signatureExactCard
                            : styles.signatureDiscrepancyCard,
                        ]}
                      >
                        <Text style={styles.signatureAlertHeader}>
                          {isRiderExact
                            ? `✅ Rider Declared Exact Amount: ₱${riderDeclaredAmount.toLocaleString()}`
                            : `⚠️ ${
                                isRiderShort
                                  ? `SHORT BY ₱${riderDiff.toLocaleString()}`
                                  : `OVER BY ₱${riderDiff.toLocaleString()}`
                              }`}
                        </Text>
                        {!isRiderExact && (
                          <Text style={styles.signatureAlertSub}>
                            Expected ₱{expectedHop1Amount.toLocaleString()} • Rider Declared ₱
                            {riderDeclaredAmount.toLocaleString()}
                          </Text>
                        )}

                        <View style={styles.hop1ActionButtonsRow}>
                          <Pressable
                            style={[
                              styles.validateDrawerBtn,
                              staffValidateMutation.isPending && styles.disabledBtn,
                            ]}
                            disabled={staffValidateMutation.isPending}
                            onPress={() => handleHop1StaffValidate(false)}
                          >
                            <Text style={styles.validateDrawerBtnText}>
                              ✅ Validate & Receive into Drawer
                            </Text>
                          </Pressable>

                          <Pressable
                            style={[
                              styles.rejectSigBtn,
                              rejectRiderMutation.isPending && styles.disabledBtn,
                            ]}
                            disabled={rejectRiderMutation.isPending}
                            onPress={handleRejectRiderDiscrepancy}
                          >
                            <Text style={styles.rejectSigBtnText}>
                              🔄 Ask Rider to Re-enter
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    )}

                    {/* Manual Counter Override */}
                    <View style={styles.overrideCard}>
                      <Pressable
                        style={styles.overrideToggleHeader}
                        onPress={() => setShowManualOverride((prev) => !prev)}
                      >
                        <Text style={styles.overrideToggleTitle}>
                          ⚡ Manual Counter Override (Direct Entry / Phone Dead)
                        </Text>
                        <Text style={styles.overrideToggleArrow}>
                          {showManualOverride ? '▲ Hide' : '▼ Expand'}
                        </Text>
                      </Pressable>

                      {showManualOverride && (
                        <View style={styles.overrideBody}>
                          <Text style={styles.fieldLabel}>Rider Name</Text>
                          <TextInput
                            style={styles.modalInput}
                            placeholder="e.g., Kuya Jun"
                            placeholderTextColor="#A8A29E"
                            value={overrideRiderName}
                            onChangeText={setOverrideRiderName}
                          />

                          <Pressable
                            style={[
                              styles.validateDrawerBtn,
                              (!sessionToken || staffValidateMutation.isPending) &&
                                styles.disabledBtn,
                            ]}
                            disabled={!sessionToken || staffValidateMutation.isPending}
                            onPress={() => handleHop1StaffValidate(true)}
                          >
                            {staffValidateMutation.isPending ? (
                              <ActivityIndicator color="#FFFFFF" size="small" />
                            ) : (
                              <Text style={styles.validateDrawerBtnText}>
                                ✅ Validate & Receive into Drawer
                              </Text>
                            )}
                          </Pressable>
                        </View>
                      )}
                    </View>
                  </View>
                )}
              </View>
            )}

            {/* ---------------------------------------------------------- */}
            {/* WORKFLOW C & D: PICKUP COLLECTION / LALAMOVE GATE PAYMENT  */}
            {/* ---------------------------------------------------------- */}
            {(modalState?.workflow === 'pickup_collect' ||
              modalState?.workflow === 'lalamove_pay') && (
              <View style={styles.workflowContainer}>
                <View style={styles.custodyChainCard}>
                  <View style={styles.chainRow}>
                    <Text style={styles.chainLabel}>Customer:</Text>
                    <Text style={styles.chainVal}>{modalState.customerName}</Text>
                  </View>
                  <View style={styles.chainRow}>
                    <Text style={styles.chainLabel}>Delivery Fee:</Text>
                    <Text style={styles.chainValMono}>₱0.00</Text>
                  </View>
                  <View style={[styles.chainRow, styles.chainDivider]}>
                    <Text style={styles.chainExpectedLabel}>
                      Balance to Collect:
                    </Text>
                    <Text style={styles.chainExpectedVal}>
                      ₱{modalState.expectedAmount.toLocaleString()}
                    </Text>
                  </View>
                </View>

                <Text style={styles.fieldLabel}>Payment Method *</Text>
                <View style={styles.methodSegmentRow}>
                  <Pressable
                    style={[
                      styles.methodSegBtn,
                      counterMethod === 'Cash' && styles.methodSegBtnActive,
                    ]}
                    onPress={() => setCounterMethod('Cash')}
                  >
                    <Text
                      style={[
                        styles.methodSegBtnText,
                        counterMethod === 'Cash' && styles.methodSegBtnTextActive,
                      ]}
                    >
                      💵 Physical Cash (Drawer)
                    </Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.methodSegBtn,
                      counterMethod === 'GCash' && styles.methodSegBtnActive,
                    ]}
                    onPress={() => setCounterMethod('GCash')}
                  >
                    <Text
                      style={[
                        styles.methodSegBtnText,
                        counterMethod === 'GCash' && styles.methodSegBtnTextActive,
                      ]}
                    >
                      📱 Direct GCash
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.methodSegBtn,
                      counterMethod === 'Split' && styles.methodSegBtnActive,
                    ]}
                    onPress={() => {
                      setCounterMethod('Split');
                      setSplitCashAmount(String(modalState.expectedAmount));
                      setSplitDigitalAmount('0');
                    }}
                  >
                    <Text style={[styles.methodSegBtnText, counterMethod === 'Split' && styles.methodSegBtnTextActive]}>➕ Split</Text>
                  </Pressable>
                </View>

                {counterMethod === 'Split' && (
                  <View style={styles.directGcashBox}>
                    <Text style={styles.fieldLabel}>Physical Cash to Drawer (₱)</Text>
                    <TextInput
                      style={styles.modalInput}
                      keyboardType="numeric"
                      value={splitCashAmount}
                      onChangeText={(value) => {
                        setSplitCashAmount(value);
                        setSplitDigitalAmount(
                          String(Math.max(0, modalState.expectedAmount - (Number(value) || 0)))
                        );
                      }}
                    />
                    <Text style={styles.fieldLabel}>Digital Transfer Amount (₱)</Text>
                    <TextInput
                      style={styles.modalInput}
                      keyboardType="numeric"
                      value={splitDigitalAmount}
                      onChangeText={setSplitDigitalAmount}
                    />
                    <Text style={styles.fieldLabel}>Digital Channel</Text>
                    <View style={styles.methodSegmentRow}>
                      {(
                        [
                          { label: '📱 Direct GCash', value: 'ManualGCash' },
                          { label: '📲 Rider GCash', value: 'GCash' },
                          { label: '💚 Maya', value: 'Maya' },
                          { label: '🏦 Bank', value: 'BankTransfer' },
                        ] as const
                      ).map((channel) => (
                        <Pressable
                          key={channel.value}
                          style={[
                            styles.methodSegBtn,
                            splitDigitalMethod === channel.value && styles.methodSegBtnActive,
                          ]}
                          onPress={() => setSplitDigitalMethod(channel.value)}
                        >
                          <Text
                            style={[
                              styles.methodSegBtnText,
                              splitDigitalMethod === channel.value && styles.methodSegBtnTextActive,
                            ]}
                          >
                            {channel.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <TextInput
                      style={styles.modalInput}
                      placeholder="Bank Name / Reference Note *"
                      placeholderTextColor="#A8A29E"
                      value={splitDigitalRef}
                      onChangeText={setSplitDigitalRef}
                    />
                  </View>
                )}

                <Text style={styles.fieldLabel}>
                  {counterMethod === 'GCash'
                    ? 'Bank Name / Reference Note *'
                    : 'Reference / Receipt Number (Optional)'}
                </Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="e.g., GCash Ref # or Counter Receipt #"
                  placeholderTextColor="#A8A29E"
                  value={counterRef}
                  onChangeText={setCounterRef}
                />

                <Pressable
                  style={[
                    styles.settleGreenBtn,
                    (counterCollectMutation.isPending ||
                      manualPaymentMutation.isPending) &&
                      styles.disabledBtn,
                  ]}
                  disabled={
                    counterCollectMutation.isPending ||
                    manualPaymentMutation.isPending
                  }
                  onPress={
                    modalState.workflow === 'pickup_collect'
                      ? handlePickupCounterCollect
                      : handleLalamovePaymentSubmit
                  }
                >
                  {counterCollectMutation.isPending ||
                  manualPaymentMutation.isPending ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.settleGreenBtnText}>
                      {modalState.workflow === 'pickup_collect'
                        ? counterMethod === 'GCash'
                          ? '✓ Log Digital Transfer for Owner Check'
                          : '✅ Confirm & Receive into Drawer'
                        : '✅ Record Payment & Unlock Lalamove Release'}
                    </Text>
                  )}
                </Pressable>
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* ============================================================== */}
      {/* STYLED MODAL: VERIFY DIGITAL DEPOSIT (HOP 2)                   */}
      {/* ============================================================== */}
      <Modal
        visible={isActive && Boolean(digitalVerifyModalItem)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!verifyDigitalMutation.isPending) {
            setDigitalVerifyModalItem(null);
          }
        }}
      >
        <View style={styles.modalOverlayCenter}>
          <View style={styles.digitalVerifyCard}>
            {/* Header */}
            <View style={styles.digitalVerifyHeader}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={styles.digitalVerifyHeaderTitle}>👑 Verify Digital Deposit</Text>
                <Text style={styles.digitalVerifyHeaderSubtitle}>
                  🏦 Verify Digital Deposit (Hop 2)
                </Text>
              </View>
              <Pressable
                style={styles.digitalVerifyCloseBtn}
                onPress={() => setDigitalVerifyModalItem(null)}
                disabled={verifyDigitalMutation.isPending}
              >
                <Text style={styles.digitalVerifyCloseBtnText}>✕</Text>
              </Pressable>
            </View>

            {/* Summary Box */}
            <View style={styles.digitalVerifySummaryBox}>
              {/* Customer & Order */}
              <View style={styles.digitalVerifyRow}>
                <Text style={styles.digitalVerifyLabel}>CUSTOMER & ORDER</Text>
                <Text style={styles.digitalVerifyValBold}>
                  #{digitalVerifyModalItem?.orderReference?.replace(/^#/, '') || digitalVerifyModalItem?.orderId} • {digitalVerifyModalItem?.customerName}
                </Text>
              </View>

              {/* Fulfillment Type */}
              <View style={styles.digitalVerifyRow}>
                <Text style={styles.digitalVerifyLabel}>FULFILLMENT TYPE</Text>
                <Text style={styles.digitalVerifyVal}>
                  {digitalVerifyModalItem?.fulfillmentType === 'Delivery'
                    ? `🛵 Rider (${digitalVerifyModalItem?.riderName || 'Freelance Rider'})`
                    : '🏪 Store Pickup'}
                </Text>
              </View>

              {/* Payment Channel Badge */}
              <View style={styles.digitalVerifyRow}>
                <Text style={styles.digitalVerifyLabel}>PAYMENT CHANNEL</Text>
                <View style={styles.digitalVerifyChannelBadge}>
                  <Text style={styles.digitalVerifyChannelText}>
                    📱 {digitalVerifyModalItem?.method || 'Direct GCash'}
                  </Text>
                </View>
              </View>

              {/* Reference / Bank Note */}
              <View style={styles.digitalVerifyNoteBox}>
                <Text style={styles.digitalVerifyNoteLabel}>REFERENCE / BANK NOTE</Text>
                <Text style={styles.digitalVerifyNoteVal}>
                  {digitalVerifyModalItem?.referenceNote?.trim() || 'No reference note provided'}
                </Text>
              </View>

              {/* Amount to Verify & Settle */}
              <View style={styles.digitalVerifyAmountBox}>
                <Text style={styles.digitalVerifyAmountLabel}>AMOUNT TO VERIFY & SETTLE</Text>
                <Text style={styles.digitalVerifyAmountVal}>
                  ₱{Number(digitalVerifyModalItem?.amount || 0).toLocaleString()}
                </Text>
              </View>
            </View>

            {/* Action Buttons */}
            <View style={styles.digitalVerifyActionsRow}>
              <Pressable
                style={[styles.digitalVerifyCancelBtn, verifyDigitalMutation.isPending && styles.disabledBtn]}
                disabled={verifyDigitalMutation.isPending}
                onPress={() => setDigitalVerifyModalItem(null)}
              >
                <Text style={styles.digitalVerifyCancelText}>Cancel</Text>
              </Pressable>

              <Pressable
                style={[styles.digitalVerifyConfirmBtn, verifyDigitalMutation.isPending && styles.disabledBtn]}
                disabled={verifyDigitalMutation.isPending}
                onPress={handleConfirmDigitalVerifyModal}
              >
                {verifyDigitalMutation.isPending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.digitalVerifyConfirmText}>
                    👑 Verify & Settle
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAF6F4',
  },
  summaryBanner: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: '#181312',
  },
  summaryCardsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  summaryCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1.5,
  },
  summaryCardDrawer: {
    backgroundColor: '#291D1A',
    borderColor: '#78350F',
  },
  summaryCardUncollected: {
    backgroundColor: '#221A18',
    borderColor: '#3D302C',
  },
  summaryCardDigital: {
    backgroundColor: '#082F49',
    borderColor: '#0EA5E9',
  },
  summaryCardActiveBorder: {
    borderColor: '#FBBF24',
  },
  summaryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 4,
    marginBottom: 6,
  },
  summaryBadgeDrawer: {
    flex: 1,
    fontSize: 10.5,
    fontWeight: '800',
    color: '#FBBF24',
    lineHeight: 14,
  },
  summaryBadgeUncollected: {
    fontSize: 11,
    fontWeight: '800',
    color: '#E7E5E4',
  },
  summaryBadgeDigital: {
    flex: 1,
    fontSize: 10.5,
    fontWeight: '800',
    color: '#BAE6FD',
    lineHeight: 14,
  },
  summaryCountPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    flexShrink: 0,
    alignSelf: 'flex-start',
  },
  summaryCountText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#D6D3D1',
  },
  summaryAmountDrawer: {
    fontSize: 19,
    fontWeight: '900',
    color: '#FDE68A',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  summaryAmountUncollected: {
    fontSize: 19,
    fontWeight: '900',
    color: '#FFFFFF',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  summaryAmountDigital: {
    fontSize: 19,
    fontWeight: '900',
    color: '#7DD3FC',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  summaryCaption: {
    fontSize: 10,
    color: '#A8A29E',
    marginTop: 2,
  },
  custodianScrollRow: {
    marginTop: 10,
    width: '100%',
  },
  custodianScrollContent: {
    gap: 8,
    paddingVertical: 2,
    alignItems: 'center',
  },
  custodianPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#382A24',
    borderWidth: 1,
    borderColor: '#78350F',
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  custodianPillActive: {
    backgroundColor: '#F59E0B',
    borderColor: '#FBBF24',
  },
  custodianPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FDE68A',
  },
  custodianPillTextActive: {
    color: '#1C1917',
    fontWeight: '800',
  },
  tabsWrapper: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
    paddingVertical: 10,
  },
  tabsScrollContent: {
    paddingHorizontal: 14,
    gap: 8,
  },
  tabPill: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  tabPillActive: {
    backgroundColor: '#181312',
    borderColor: '#181312',
  },
  tabPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534E',
  },
  tabPillTextActive: {
    color: '#FBBF24',
  },
  searchPanel: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 9,
    gap: 6,
  },
  searchInputShell: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 12,
    backgroundColor: '#FAFAF9',
    paddingHorizontal: 11,
  },
  searchIcon: {
    color: '#78716C',
    fontSize: 14,
    marginRight: 7,
  },
  searchInput: {
    flex: 1,
    color: '#1C1917',
    fontSize: 13,
    paddingVertical: 9,
  },
  searchClearButton: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    backgroundColor: '#E7E5E4',
    marginLeft: 6,
  },
  searchClearText: {
    color: '#57534E',
    fontSize: 14,
    fontWeight: '800',
  },
  searchCountText: {
    color: '#78716C',
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'right',
  },
  feedbackBanner: {
    backgroundColor: '#065F46',
    paddingVertical: 9,
    paddingHorizontal: 14,
  },
  feedbackBannerText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    padding: 14,
    paddingBottom: 32,
    gap: 12,
  },
  sectionBannerBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  sectionBannerTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1C1917',
  },
  sectionBannerSub: {
    fontSize: 11,
    color: '#57534E',
    marginTop: 2,
  },
  shortageHeader: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
    borderRadius: 10,
    borderWidth: 1,
    gap: 5,
    marginTop: 10,
    padding: 10,
  },
  shortageRow: {
    alignItems: 'center',
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    padding: 10,
  },
  shortageRowText: { flex: 1, gap: 3, minWidth: 140 },
  shortageRider: { color: '#78350F', fontSize: 13, fontWeight: '800' },
  shortageDetail: { color: '#92400E', fontSize: 12, fontWeight: '600' },
  shortageButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#92400E',
    borderRadius: 7,
    paddingHorizontal: 9,
    paddingVertical: 7,
  },
  shortageButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  shortageDialog: { maxWidth: 400, width: '100%' },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    gap: 8,
  },
  itemCardDrawer: {
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    gap: 8,
  },
  itemCardDrawerHighlight: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  rowCenterWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  customerBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  monoOrderId: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  vipBadge: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  vipBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
  },
  sourceTag: {
    backgroundColor: '#181312',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  sourceTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FBBF24',
  },
  drawerAmountBig: {
    fontSize: 17,
    fontWeight: '900',
    color: '#047857',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  customerNameText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
  },
  addressSubText: {
    fontSize: 12,
    color: '#57534E',
  },
  scheduleBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#F5F5F4',
    borderColor: '#D6D3D1',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  scheduleBadgePast: {
    backgroundColor: '#FFFBEB',
    borderColor: '#F59E0B',
  },
  scheduleBadgeText: {
    color: '#44403C',
    fontSize: 11,
    fontWeight: '800',
  },
  scheduleBadgeTextPast: {
    color: '#B45309',
    fontWeight: '900',
  },
  custodyMetaBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 9,
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 3,
  },
  custodyMetaLine: {
    fontSize: 12,
    color: '#57534E',
  },
  custodyMetaStrong: {
    fontWeight: '800',
    color: '#1C1917',
  },
  riderBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  backupRiderBadgeText: {
    alignSelf: 'flex-start',
    backgroundColor: '#EEF2FF',
    color: '#3730A3',
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
  },
  riderAssignmentBox: { gap: 8 },
  riderAssignmentButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#F5F5F4',
    borderColor: '#D6D3D1',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  supportExpenseCheck: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
    borderWidth: 1,
    borderRadius: 9,
    padding: 10,
  },
  supportExpenseIcon: { color: '#3730A3', fontSize: 19, fontWeight: '800' },
  supportExpenseLabel: { flex: 1, color: '#312E81', fontSize: 13, fontWeight: '700' },
  custodyPillDrawer: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  custodyPillDrawerText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
  },
  custodyPillDigital: {
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#38BDF8',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    maxWidth: 180,
  },
  custodyPillDigitalText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#075985',
  },
  custodyReferenceText: {
    fontSize: 9,
    color: '#0369A1',
    marginTop: 2,
  },
  custodyPillUncollected: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  custodyPillUncollectedText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#57534E',
  },
  splitGrid: {
    flexDirection: 'row',
    backgroundColor: '#FAFAF9',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    overflow: 'hidden',
  },
  splitCell: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  splitCellNet: {
    backgroundColor: '#ECFDF5',
  },
  splitCellLabel: {
    fontSize: 10,
    color: '#78716C',
    fontWeight: '600',
  },
  splitCellVal: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1C1917',
    marginTop: 2,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  splitCellFee: {
    fontSize: 13,
    fontWeight: '700',
    color: '#E11D48',
    marginTop: 2,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  splitCellNetLabel: {
    fontSize: 10,
    color: '#065F46',
    fontWeight: '800',
  },
  splitCellNetVal: {
    fontSize: 14,
    fontWeight: '900',
    color: '#047857',
    marginTop: 2,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  cardActionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  remitOwnerBtn: {
    flex: 1,
    backgroundColor: '#F59E0B',
    borderRadius: 9,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  remitOwnerBtnText: {
    color: '#181312',
    fontSize: 13,
    fontWeight: '900',
  },
  verifyDigitalBtn: {
    flex: 1,
    backgroundColor: '#0284C7',
    borderRadius: 9,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifyDigitalBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '900',
  },
  awaitingOwnerBadge: {
    flex: 1,
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 9,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  awaitingOwnerBadgeText: {
    color: '#0369A1',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  digitalFilterBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#7DD3FC',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  digitalFilterBannerText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0369A1',
    flex: 1,
  },
  digitalFilterClearBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  digitalFilterClearText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0284C7',
  },
  undoIconBtn: {
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FECDD3',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  undoIconBtnText: {
    color: '#BE123C',
    fontSize: 12,
    fontWeight: '800',
  },
  settleGreenBtn: {
    flex: 1,
    height: 44,
    backgroundColor: '#059669',
    borderRadius: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settleGreenBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    textAlign: 'center',
  },
  viewOrderBtn: {
    flex: 1,
    height: 44,
    backgroundColor: '#FFFFFF',
    borderColor: '#A8A29E',
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewOrderBtnText: {
    color: '#292524',
    fontSize: 11,
    fontWeight: '900',
    textAlign: 'center',
  },
  gateBadgeClear: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  gateBadgeClearText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#065F46',
  },
  gateBadgeHold: {
    backgroundColor: '#FFE4E6',
    borderWidth: 1,
    borderColor: '#FDA4AF',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  gateBadgeHoldText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#9F1239',
  },
  lalamoveBalanceBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FAFAF9',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  lalamoveBalanceLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  lalamoveBalanceVal: {
    fontSize: 14,
    fontWeight: '900',
  },
  textEmerald: {
    color: '#047857',
  },
  textRose: {
    color: '#DC2626',
  },
  verifyPayBtn: {
    flex: 1,
    height: 44,
    backgroundColor: '#BE123C',
    borderRadius: 9,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifyPayBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    textAlign: 'center',
  },
  centerBox: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: '#57534E',
    fontWeight: '600',
  },
  emptyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    gap: 6,
  },
  emptyEmoji: {
    fontSize: 36,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1C1917',
  },
  emptySub: {
    fontSize: 12,
    color: '#78716C',
    textAlign: 'center',
  },
  modalSafeArea: {
    flex: 1,
    backgroundColor: '#FAF6F4',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#181312',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  modalHeaderBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FBBF24',
    letterSpacing: 0.6,
  },
  modalHeaderTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 2,
  },
  modalCloseBtn: {
    backgroundColor: '#2E2320',
    borderWidth: 1,
    borderColor: '#44403C',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
  },
  modalCloseBtnText: {
    color: '#E7E5E4',
    fontSize: 12,
    fontWeight: '700',
  },
  modalScroll: {
    flex: 1,
  },
  modalScrollContent: {
    padding: 16,
    paddingBottom: 40,
    gap: 14,
  },
  modalErrorBox: {
    backgroundColor: '#FFE4E6',
    borderWidth: 1,
    borderColor: '#FDA4AF',
    borderRadius: 10,
    padding: 12,
  },
  modalErrorText: {
    color: '#9F1239',
    fontSize: 12,
    fontWeight: '700',
  },
  workflowContainer: {
    gap: 14,
  },
  custodyChainCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    gap: 8,
  },
  chainSectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#78716C',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  chainRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  chainDivider: {
    borderTopWidth: 1,
    borderTopColor: '#E7E5E4',
    paddingTop: 10,
    marginTop: 4,
  },
  chainLabel: {
    fontSize: 13,
    color: '#57534E',
    fontWeight: '600',
  },
  chainVal: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1C1917',
  },
  chainValMono: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  chainValStaff: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
  },
  chainExpectedLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: '#1C1917',
  },
  chainExpectedVal: {
    fontSize: 18,
    fontWeight: '900',
    color: '#047857',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  speedBumpCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: 14,
    padding: 14,
    gap: 12,
  },
  speedBumpHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  speedBumpTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#78350F',
  },
  matchExactChip: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#D97706',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  matchExactChipText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#92400E',
  },
  speedBumpInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#D97706',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 16,
    fontWeight: '800',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  mismatchAlertBox: {
    backgroundColor: '#FFE4E6',
    borderWidth: 1,
    borderColor: '#F43F5E',
    borderRadius: 10,
    padding: 10,
  },
  mismatchAlertText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#9F1239',
    lineHeight: 17,
  },
  modalInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#1C1917',
  },
  readOnlyInput: {
    backgroundColor: '#F5F5F4',
    color: '#44403C',
  },
  digitalReferenceCard: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 12,
    padding: 14,
    gap: 5,
  },
  digitalReferenceTitle: {
    color: '#1E3A8A',
    fontSize: 12,
    fontWeight: '900',
  },
  digitalReferenceValue: {
    color: '#172554',
    fontSize: 15,
    fontWeight: '800',
  },
  digitalReferenceMeta: {
    color: '#1D4ED8',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
  },
  riderFeePayoutCard: {
    backgroundColor: '#FFFBEB',
    borderWidth: 2,
    borderColor: '#F59E0B',
    borderRadius: 12,
    padding: 13,
    gap: 5,
  },
  riderFeePayoutText: {
    color: '#92400E',
    fontSize: 13,
    fontWeight: '900',
    lineHeight: 19,
  },
  riderFeePayoutSubtext: {
    color: '#A16207',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
  },
  ownerApproveBtn: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerApproveBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '900',
  },
  revertFooterBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FECDD3',
    gap: 8,
  },
  revertFooterHint: {
    fontSize: 12,
    color: '#57534E',
    fontWeight: '600',
  },
  revertFullBtn: {
    backgroundColor: '#FFF1F2',
    borderWidth: 1,
    borderColor: '#FDA4AF',
    borderRadius: 9,
    paddingVertical: 11,
    alignItems: 'center',
  },
  revertFullBtnText: {
    color: '#BE123C',
    fontSize: 13,
    fontWeight: '800',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  methodSegmentRow: {
    flexDirection: 'row',
    gap: 8,
  },
  methodSegBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 9,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  methodSegBtnActive: {
    backgroundColor: '#059669',
    borderColor: '#047857',
  },
  methodSegBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#44403C',
    textAlign: 'center',
  },
  methodSegBtnTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  directGcashBox: {
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 12,
    padding: 14,
    gap: 10,
  },
  directGcashInfo: {
    fontSize: 12,
    color: '#0C4A6E',
    lineHeight: 18,
    fontWeight: '600',
  },
  hop1QrSection: {
    gap: 12,
  },
  nativeQrFrame: {
    backgroundColor: '#FFFFFF',
    borderColor: '#D6D3D1',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrTokenBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    gap: 6,
  },
  qrTokenLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#78716C',
    letterSpacing: 0.6,
  },
  qrTokenCode: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  qrPollStatusText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#92400E',
  },
  signatureAlertCard: {
    borderRadius: 12,
    padding: 14,
    borderWidth: 1.5,
    gap: 10,
  },
  signatureExactCard: {
    backgroundColor: '#ECFDF5',
    borderColor: '#34D399',
  },
  signatureDiscrepancyCard: {
    backgroundColor: '#FFF1F2',
    borderColor: '#F43F5E',
  },
  signatureAlertHeader: {
    fontSize: 14,
    fontWeight: '900',
    color: '#1C1917',
  },
  signatureAlertSub: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9F1239',
  },
  hop1ActionButtonsRow: {
    gap: 8,
  },
  validateDrawerBtn: {
    backgroundColor: '#059669',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  validateDrawerBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  rejectSigBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#F43F5E',
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  rejectSigBtnText: {
    color: '#BE123C',
    fontSize: 13,
    fontWeight: '800',
  },
  overrideCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 12,
    overflow: 'hidden',
  },
  overrideToggleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 13,
    backgroundColor: '#F5F5F4',
  },
  overrideToggleTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#292524',
    flex: 1,
  },
  overrideToggleArrow: {
    fontSize: 11,
    fontWeight: '700',
    color: '#78716C',
  },
  overrideBody: {
    padding: 14,
    gap: 10,
  },
  dpFilterRow: {
    gap: 8,
    paddingVertical: 2,
  },
  dpFilterPill: {
    backgroundColor: '#FFFFFF',
    borderColor: '#D6D3D1',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  dpFilterPillActive: {
    backgroundColor: '#78350F',
    borderColor: '#78350F',
  },
  dpFilterPillText: {
    color: '#57534E',
    fontSize: 11,
    fontWeight: '800',
  },
  dpFilterPillTextActive: {
    color: '#FEF3C7',
  },
  bulkRemitButton: {
    alignSelf: 'flex-start',
    marginTop: 10,
    borderRadius: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    justifyContent: 'center',
    backgroundColor: '#914014',
  },
  bulkRemitButtonLabel: { color: '#fff', fontWeight: '800' },
  bulkRemitDisabled: { opacity: 0.48 },
  dpSummaryBar: {
    gap: 8,
  },
  dpSummaryCellCash: {
    backgroundColor: '#FFFBEB',
    borderColor: '#F59E0B',
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
  },
  dpSummaryCellDigital: {
    backgroundColor: '#F0F9FF',
    borderColor: '#38BDF8',
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
  },
  dpSummaryCellVerified: {
    backgroundColor: '#ECFDF5',
    borderColor: '#34D399',
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
  },
  dpSummaryLabel: {
    color: '#44403C',
    fontSize: 11,
    fontWeight: '800',
  },
  dpSummaryCashAmount: {
    color: '#B45309',
    fontSize: 20,
    fontWeight: '900',
    marginTop: 2,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  dpSummaryDigitalAmount: {
    color: '#0369A1',
    fontSize: 20,
    fontWeight: '900',
    marginTop: 2,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  dpSummaryVerifiedAmount: {
    color: '#047857',
    fontSize: 20,
    fontWeight: '900',
    marginTop: 2,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  dpSummaryHint: {
    color: '#92400E',
    fontSize: 10,
    fontWeight: '700',
    marginTop: 1,
  },
  dpTrackerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    gap: 8,
  },
  dpTrackerCardUrgent: {
    backgroundColor: '#FFFBEB',
    borderColor: '#F59E0B',
    borderWidth: 1.5,
  },
  dpBookingBadge: {
    backgroundColor: '#EDE9FE',
    borderColor: '#A78BFA',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  dpBookingBadgeText: {
    color: '#5B21B6',
    fontSize: 10,
    fontWeight: '900',
  },
  dpCashBadge: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  dpCashBadgeText: {
    color: '#92400E',
  },
  dpInstallmentPill: {
    backgroundColor: '#F3F4F6',
    borderColor: '#E5E7EB',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginLeft: 4,
  },
  dpInstallmentPillText: {
    color: '#374151',
    fontSize: 10,
    fontWeight: '800',
  },
  loadMoreButton: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginVertical: 10,
  },
  loadMoreButtonText: {
    color: '#78350F',
    fontSize: 13,
    fontWeight: '800',
  },
  dpAmount: {
    color: '#047857',
    fontSize: 18,
    fontWeight: '900',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  dpAmountUrgent: {
    color: '#B45309',
  },
  dpCustomerMode: {
    color: '#1C1917',
    fontSize: 15,
    fontWeight: '900',
    flexShrink: 1,
  },
  dpMetaText: {
    color: '#57534E',
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
  },
  dpUnremittedPanel: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  dpUnremittedBadge: {
    color: '#92400E',
    fontSize: 12,
    fontWeight: '900',
  },
  dpVerifyButton: {
    backgroundColor: '#059669',
    borderRadius: 9,
    paddingVertical: 10,
    alignItems: 'center',
  },
  dpVerifyButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
  },
  dpOwnerOnlyHint: {
    color: '#78716C',
    fontSize: 10,
    fontWeight: '700',
  },
  dpRemittedPanel: {
    backgroundColor: '#ECFDF5',
    borderColor: '#6EE7B7',
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  dpRemittedBadge: {
    color: '#047857',
    fontSize: 12,
    fontWeight: '900',
  },
  dpRemittedMeta: {
    color: '#065F46',
    fontSize: 10,
    fontWeight: '700',
  },
  dpUndoButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFFFFF',
    borderColor: '#6EE7B7',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    marginTop: 4,
  },
  dpUndoButtonText: {
    color: '#047857',
    fontSize: 10,
    fontWeight: '900',
  },
  disabledBtn: {
    opacity: 0.5,
  },
  btnPressed: {
    opacity: 0.75,
  },
  modalOverlayCenter: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  digitalVerifyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    width: '100%',
    maxWidth: 400,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 8,
  },
  digitalVerifyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  digitalVerifyHeaderTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#1C1917',
  },
  digitalVerifyHeaderSubtitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0284C7',
    marginTop: 2,
  },
  digitalVerifyCloseBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: '#F5F5F4',
    borderRadius: 8,
  },
  digitalVerifyCloseBtnText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#78716C',
  },
  digitalVerifySummaryBox: {
    backgroundColor: '#F0F9FF',
    borderColor: '#BAE6FD',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
    marginBottom: 16,
  },
  digitalVerifyRow: {
    flexDirection: 'column',
    gap: 2,
  },
  digitalVerifyLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#0369A1',
    letterSpacing: 0.5,
  },
  digitalVerifyValBold: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  digitalVerifyVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
  },
  digitalVerifyChannelBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#E0F2FE',
    borderColor: '#7DD3FC',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginTop: 2,
  },
  digitalVerifyChannelText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0369A1',
  },
  digitalVerifyNoteBox: {
    backgroundColor: '#FFFFFF',
    borderColor: '#BAE6FD',
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginTop: 2,
  },
  digitalVerifyNoteLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  digitalVerifyNoteVal: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  digitalVerifyAmountBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#BAE6FD',
  },
  digitalVerifyAmountLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#0369A1',
  },
  digitalVerifyAmountVal: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0C4A6E',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  digitalVerifyActionsRow: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
  },
  digitalVerifyCancelBtn: {
    flex: 1,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  digitalVerifyCancelText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#57534E',
  },
  digitalVerifyConfirmBtn: {
    flex: 1.5,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#0369A1',
    justifyContent: 'center',
    alignItems: 'center',
  },
  digitalVerifyConfirmText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
