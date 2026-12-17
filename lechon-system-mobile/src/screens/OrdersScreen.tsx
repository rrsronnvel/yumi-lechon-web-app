import { formatCreatedTime, getCreatedOrderTally, matchesCreatedOrderSearch } from '../utils/createdOrders';
import React, { useCallback, useMemo, useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  Pressable,
  FlatList,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  Platform,
  type ListRenderItemInfo,
} from 'react-native';
import { useOrdersDirectory, OrderDirectoryDto } from '../hooks/useOrders';
import { useDebouncedSearch } from '../hooks/useDebouncedSearch';
import OrderDossierModal from '../components/orders/OrderDossierModal';
import {
  useDefrostRosterQuery,
  usePendingConfirmationsQuery,
  usePendingOwnerConfirmationsQuery,
} from '../hooks/useFloorAction';
import FloorActionView from '../components/orders/FloorActionView';
import { needsDownpayment } from '../utils/orderAttention';
import WalkInBadge from '../components/orders/WalkInBadge';
import PersonalFbBadge from '../components/orders/PersonalFbBadge';
import { getHeavyweightSize } from '../utils/kitchenCapacity';
import { getVisibleOrders, ORDER_PAGE_SIZE } from '../utils/orderListWindow';

function CreatedDateCalendar({ month, selected, onMonthChange, onSelect }: {
  month: string;
  selected: string;
  onMonthChange: (month: string) => void;
  onSelect: (date: string) => void;
}) {
  const first = new Date(`${month}-01T00:00:00Z`);
  const year = first.getUTCFullYear();
  const monthIndex = first.getUTCMonth();
  const offset = first.getUTCDay();
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const moveMonth = (offset: number) =>
    onMonthChange(new Date(Date.UTC(year, monthIndex + offset, 1)).toISOString().slice(0, 7));
  return <View>
    <View style={styles.createdControls}>
      <Pressable accessibilityRole="button" accessibilityLabel="Previous month"
        style={styles.dateQuickButton} onPress={() => moveMonth(-1)}><Text>‹</Text></Pressable>
      <Text style={styles.dateQuickButtonText}>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Next month"
        style={styles.dateQuickButton} onPress={() => moveMonth(1)}><Text>›</Text></Pressable>
    </View>
    <View style={styles.calendarGrid}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(label => (
        <Text key={label} style={[styles.calendarCell, styles.dateQuickButtonText, { textAlign: 'center' }]}>{label}</Text>
      ))}
      {Array.from({ length: offset }, (_, index) => <View key={`blank-${index}`} style={styles.calendarCell} />)}
      {Array.from({ length: days }, (_, index) => {
        const date = `${month}-${String(index + 1).padStart(2, '0')}`;
        return <Pressable key={date} style={styles.calendarCell} accessibilityRole="button"
          accessibilityLabel={date} accessibilityState={{ selected: date === selected }} onPress={() => onSelect(date)}>
          <Text style={date === selected ? styles.bookedTime : styles.dateQuickButtonText}>{index + 1}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

type SmartPillKey =
  | 'upcoming'
  | 'created-date'
  | 'today'
  | 'tomorrow'
  | 'balance-due'
  | 'drafts'
  | 'recent'
  | 'past-30'
  | 'cancelled'
  | 'all';

interface FilterPillConfig {
  key: SmartPillKey;
  label: string;
  serverTab: string;
}

type BalanceSubFilter = 'due-today' | 'drawer' | 'future' | 'all';

const EMPTY_ORDERS: OrderDirectoryDto[] = [];
const EMPTY_BALANCE_GROUPS: Record<BalanceSubFilter, OrderDirectoryDto[]> = {
  'due-today': EMPTY_ORDERS,
  drawer: EMPTY_ORDERS,
  future: EMPTY_ORDERS,
  all: EMPTY_ORDERS,
};

const FILTER_PILLS: FilterPillConfig[] = [
  { key: 'upcoming', label: '📅 Upcoming', serverTab: 'upcoming' },
  { key: 'created-date', label: '🆕 Created', serverTab: 'created-date' },
  { key: 'today', label: '🔥 Today Only', serverTab: 'upcoming' },
  { key: 'tomorrow', label: '☀️ Tomorrow', serverTab: 'upcoming' },
  { key: 'balance-due', label: '💵 Balance Due', serverTab: 'balance-due' },
  { key: 'drafts', label: '📝 Drafts', serverTab: 'drafts' },
  { key: 'recent', label: '✏️ Recent Edits', serverTab: 'recent' },
  { key: 'past-30', label: '⏳ Past 30d', serverTab: 'past-30' },
  { key: 'cancelled', label: '🚫 Cancelled', serverTab: 'cancelled' },
  { key: 'all', label: '📚 All Time', serverTab: 'all' },
];

const isSameLocalDay = (dateA: Date, dateB: Date): boolean => {
  return (
    dateA.getFullYear() === dateB.getFullYear() &&
    dateA.getMonth() === dateB.getMonth() &&
    dateA.getDate() === dateB.getDate()
  );
};

const philippineDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const formatPhilippineDateKey = (value: Date | string): string => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(value)) {
    return value.slice(0, 10);
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const parts = philippineDateFormatter.formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
};

const philippineDateFromNow = (days = 0): string =>
  formatPhilippineDateKey(new Date(Date.now() + days * 86_400_000));

const getValidTargetDateKey = (order: Pick<OrderDirectoryDto, 'targetDeliveryTime'>): string => {
  if (!order.targetDeliveryTime) return '';
  const dateKey = formatPhilippineDateKey(order.targetDeliveryTime);
  return Number(dateKey.slice(0, 4)) >= 2025 ? dateKey : '';
};

const hasValidTargetDate = (order: Pick<OrderDirectoryDto, 'targetDeliveryTime'>): boolean =>
  Boolean(getValidTargetDateKey(order));

const getDaysUntilDelivery = (targetDeliveryTime?: string | Date | null): number => {
  if (!targetDeliveryTime) return 999;
  const targetKey = formatPhilippineDateKey(targetDeliveryTime);
  const todayKey = philippineDateFromNow(0);
  const targetDate = new Date(`${targetKey}T00:00:00Z`).getTime();
  const todayDate = new Date(`${todayKey}T00:00:00Z`).getTime();
  return Math.round((targetDate - todayDate) / 86_400_000);
};

const formatLocalDate = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const shiftDate = (date: string, days: number): string => {
  const anchor = date ? new Date(`${date}T12:00:00`) : new Date();
  anchor.setDate(anchor.getDate() + days);
  return formatLocalDate(anchor);
};

const formatCardSchedule = (dateStr?: string | null) => {
  if (!dateStr) {
    return { formatted: '📅 Date Pending', isToday: false, isTomorrow: false, isPending: true };
  }
  const target = new Date(dateStr);
  if (isNaN(target.getTime())) {
    return { formatted: '📅 Date Pending', isToday: false, isTomorrow: false, isPending: true };
  }
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const datePart = target.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  const timePart = target.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return {
    formatted: `${datePart} • ${timePart}`,
    isToday: isSameLocalDay(target, now),
    isTomorrow: isSameLocalDay(target, tomorrow),
    isPending: false,
  };
};

const renderFulfillmentLocation = (order: OrderDirectoryDto) => {
  const fulfillment = Number(order.fulfillment);
  const rawAddress = (order.deliveryAddress || '').trim();
  const truncated =
    rawAddress.length > 28 ? `${rawAddress.substring(0, 28)}...` : rawAddress;

  if (fulfillment === 0) {
    return '🏪 Store Pickup';
  }
  if (!rawAddress) {
    return '📍 Venue TBD / Unset';
  }
  if (fulfillment === 2) {
    return `📦 Lalamove • ${truncated}`;
  }
  return `🚗 ${truncated}`;
};

const renderRoutingBadge = (order: OrderDirectoryDto) => {
  if (order.isDraft) {
    const isDatedDraft = hasValidTargetDate(order);
    return (
      <View style={[styles.routingBadge, isDatedDraft ? styles.routingDatedDraft : styles.routingDraft]}>
        <Text style={isDatedDraft ? styles.routingDatedDraftText : styles.routingDraftText}>⚠️ Incomplete Draft</Text>
      </View>
    );
  }
  if (order.isCancelled) {
    return (
      <View style={[styles.routingBadge, styles.routingCancelled]}>
        <Text style={styles.routingCancelledText}>🛑 Cancelled</Text>
      </View>
    );
  }
  if (order.settlementCustodyStatus === 'InStaffDrawer') {
    return (
      <View style={[styles.routingBadge, styles.routingDelivered]}>
        <Text style={styles.routingDeliveredText}>
          {Number(order.fulfillment) === 0 ? 'Picked Up' : 'Delivered'}
        </Text>
      </View>
    );
  }
  const status = (order.routingStatus || '').trim();
  if (status === 'Delivered') {
    return (
      <View style={[styles.routingBadge, styles.routingDelivered]}>
        <Text style={styles.routingDeliveredText}>🟢 Delivered</Text>
      </View>
    );
  }
  if (status === 'Assigned') {
    return (
      <View style={[styles.routingBadge, styles.routingAssigned]}>
        <Text style={styles.routingAssignedText}>🛵 Assigned</Text>
      </View>
    );
  }
  return (
    <View style={[styles.routingBadge, styles.routingUnassigned]}>
      <Text style={styles.routingUnassignedText}>⚪ Unassigned</Text>
    </View>
  );
};

const renderCustodyPill = (order: OrderDirectoryDto) => {
  if (order.isDraft) {
    return null;
  }
  if (order.settlementCustodyStatus === 'InStaffDrawer') {
    return (
      <View style={[styles.custodyPill, styles.custodyPillDrawer]}>
        <Text style={styles.custodyPillDrawerText}>🟡 In Drawer</Text>
      </View>
    );
  }
  if (
    Number(order.fulfillment) === 1 &&
    (order.routingStatus === 'Assigned' || order.routingStatus === 'OutForDelivery')
  ) {
    return (
      <View style={[styles.custodyPill, styles.custodyPillRider]}>
        <Text style={styles.custodyPillRiderText}>🛵 Road Cash</Text>
      </View>
    );
  }
  const targetMidnight = order.targetDeliveryTime
    ? new Date(order.targetDeliveryTime).setHours(0, 0, 0, 0)
    : 0;
  const todayMidnight = new Date().setHours(0, 0, 0, 0);
  if (targetMidnight > todayMidnight) {
    return (
      <View style={[styles.custodyPill, styles.custodyPillFuture]}>
        <Text style={styles.custodyPillFutureText}>📅 Advance</Text>
      </View>
    );
  }
  if (Number(order.fulfillment) === 0) {
    return (
      <View style={[styles.custodyPill, styles.custodyPillPickup]}>
        <Text style={styles.custodyPillPickupText}>🏪 Store Pickup</Text>
      </View>
    );
  }
  return null;
};

const OrderListCard = React.memo(function OrderListCard({
  item,
  onSelect,
  showCreatedTime,
}: {
  item: OrderDirectoryDto;
  showCreatedTime: boolean;
  onSelect: (order: OrderDirectoryDto) => void;
}) {
  const handlePress = useCallback(() => onSelect(item), [item, onSelect]);
  const schedule = formatCardSchedule(item.targetDeliveryTime);
  const bookedTime = showCreatedTime && formatCreatedTime(item.createdAt);
  const balanceDue = Number(item.balanceDue || 0);
  const isPaid = balanceDue <= 0;
  const isDraft = Boolean(item.isDraft);
  const isDatedDraft = isDraft && hasValidTargetDate(item);
  const isTimeAlert = Boolean(
    item.isTimeTbd ||
    !item.targetDeliveryTime ||
    (Number(item.fulfillment) === 1 && !item.deliveryAddress?.trim())
  );
  const daysUntilDelivery = getDaysUntilDelivery(item.targetDeliveryTime);
  const isNoDp = needsDownpayment(item);
  const isCriticalNoDp = isNoDp && daysUntilDelivery <= 2;
  const isAdvanceNoDp = isNoDp && daysUntilDelivery > 2;

  const phones = (item.contactNumber || '')
    .split(',')
    .map((phone) => phone.trim())
    .filter(Boolean);

  return (
    <Pressable
      style={({ pressed }) => [
        styles.orderCard,
        isCriticalNoDp
          ? styles.criticalNoDpCard
          : isAdvanceNoDp
          ? styles.advanceNoDpCard
          : isTimeAlert
          ? styles.timeTbdOrderCard
          : isDatedDraft
          ? styles.datedDraftCard
          : null,
        pressed && styles.orderCardPressed,
      ]}
      onPress={handlePress}
    >
      <View style={styles.cardTopRow}>
        <View style={styles.cardTopLeft}>
          <Text style={styles.monoOrderId}>#{item.orderReference || item.id}</Text>
          {item.hasRecentEdits && (
            <View style={styles.editedPill}>
              <Text style={styles.editedPillText}>✏️ Edited</Text>
            </View>
          )}
          {!isDraft && !item.isOwnerConfirmed && (
            <View style={styles.ownerReviewPill}>
              <Text style={styles.ownerReviewPillText}>⏳ Owner Review</Text>
            </View>
          )}
          <View style={styles.cardCustomerRow}>
            <Text style={styles.customerName} numberOfLines={1}>
              {item.customerName}
            </Text>
            <WalkInBadge
              source={item.source}
              customerName={item.customerName}
              facebookName={item.facebookName}
            />
            <PersonalFbBadge source={item.source} />
            {item.isTrustedCustomer && (
              <View style={styles.vipBadge}>
                <Text style={styles.vipBadgeText}>👑 VIP</Text>
              </View>
            )}
          </View>
        </View>

        <Text style={styles.grandTotalText}>
          {isDraft
            ? `Est. ₱${Number(item.grandTotal || 0).toLocaleString()}`
            : `₱${Number(item.grandTotal || 0).toLocaleString()}`}
        </Text>
      </View>

      {!!item.items?.length && (
        <View style={styles.itemSizes}>
          <Text style={styles.itemSizesLabel}>ITEMS / SIZES</Text>
          <View style={styles.itemPills}>
            {item.items.map((line, index) => {
              const category = line.categoryName.trim();
              const fulfilled = line.fulfilledCategoryName?.trim();
              const heavyweight = getHeavyweightSize(fulfilled || category);
              const effective = heavyweight ?? (fulfilled || category);
              const upgraded = !!fulfilled && fulfilled.toLowerCase() !== category.toLowerCase();
              return (
                <View
                  key={`${category}-${index}`}
                  style={[
                    styles.itemPill,
                    heavyweight === 'Jumbo' && styles.jumboPill,
                    heavyweight === 'S. Jumbo' && styles.superJumboPill,
                  ]}
                >
                  <Text style={[styles.itemPillText, heavyweight && styles.heavyweightPillText]}>
                    {heavyweight ? '🔥 ' : ''}{line.quantity}x {upgraded ? `${category} → ${effective}` : effective}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {(isTimeAlert || isNoDp) && (
        <View style={styles.alertBadgesRow}>
          {isTimeAlert && (
            <View style={styles.timeTbdBadge}>
              <Text style={styles.timeTbdBadgeText}>⏳ TIME TBD</Text>
            </View>
          )}
          {isAdvanceNoDp && (
            <View style={styles.advanceNoDpBadge}>
              <Text style={styles.advanceNoDpBadgeText}>⚠️ NO DP • PENDING DEPOSIT</Text>
            </View>
          )}
          {isCriticalNoDp && (
            <View style={styles.criticalNoDpBadge}>
              <Text style={styles.criticalNoDpBadgeText}>🚨 URGENT: NO DP (CONFIRM OR CANCEL)</Text>
            </View>
          )}
        </View>
      )}

      {phones.length > 0 && (
        <View style={styles.contactNumbersStack}>
          {phones.map((phone, index) => (
            <Text key={`${phone}-${index}`} style={styles.contactNumberLine}>
              📞 {phone}
            </Text>
          ))}
        </View>
      )}

      {/* Middle Row: Date & Time + Relative Day Badge | Payment Status */}
      <View style={styles.cardMiddleRow}>
        <View>
          <View style={styles.scheduleRow}>
            <Text style={styles.scheduleText}>
              {item.isTimeTbd && item.targetDeliveryTime
                ? new Date(item.targetDeliveryTime).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                : schedule.formatted}
            </Text>
            {schedule.isToday && (
              <View style={styles.todayBadge}>
                <Text style={styles.todayBadgeText}>Today</Text>
              </View>
            )}
            {schedule.isTomorrow && (
              <View style={styles.tomorrowBadge}>
                <Text style={styles.tomorrowBadgeText}>Tomorrow</Text>
              </View>
            )}
          </View>
          {bookedTime && <Text style={styles.bookedTime}>Booked {bookedTime} PH</Text>}
          {item.isTimeTbd && item.targetDeliveryTime ? (
            <View style={styles.timeTbdPill}>
              <Text style={styles.timeTbdPillText}>🕒 Time TBD</Text>
            </View>
          ) : null}
          {schedule.isPending && item.remarks ? (
            <Text style={styles.schedulePendingRemarks} numberOfLines={1}>
              {item.remarks}
            </Text>
          ) : null}
        </View>

        <View>
          {isDraft ? (
            <Text style={styles.draftDpText}>
              ₱{Number(item.downpayment || 0).toLocaleString()} DP
            </Text>
          ) : item.settlementCustodyStatus === 'InStaffDrawer' ? (
            <Text style={styles.custodyPillDrawerText}>
              🟡 ₱{Number(item.heldByStaffAmount ?? balanceDue).toLocaleString()} In Drawer ({item.heldPaymentMethod || 'Cash'})
            </Text>
          ) : isPaid ? (
            <Text style={styles.paidFullText}>🟢 Paid in Full</Text>
          ) : (
            <View style={styles.balanceWithPillRow}>
              <Text style={styles.balanceDueText}>
                🔴 ₱{balanceDue.toLocaleString()} Due
              </Text>
              {renderCustodyPill(item)}
            </View>
          )}
        </View>
      </View>

      {/* Bottom Row: Fulfillment & Location | Semantic Routing Status Badge */}
      <View style={styles.cardBottomRow}>
        <Text style={styles.locationText} numberOfLines={1}>
          {renderFulfillmentLocation(item)}
        </Text>
        {renderRoutingBadge(item)}
      </View>
      {isDatedDraft && (
        <View style={styles.missingTagsRow}>
          {item.isTimeTbd && <Text style={styles.missingTag}>⚠️ Time TBD</Text>}
          {Number(item.fulfillment) === 1 && !item.deliveryAddress?.trim() && (
            <Text style={styles.missingTag}>⚠️ Venue TBD</Text>
          )}
          {(item.itemsCount ?? 0) === 0 && <Text style={styles.missingTag}>⚠️ Size TBD</Text>}
        </View>
      )}
    </Pressable>
  );
});

interface OrderDirectoryListProps {
  showCreatedTime: boolean;
  orders: OrderDirectoryDto[];
  isRefreshing: boolean;
  onRefresh: () => void;
  onSelect: (order: OrderDirectoryDto) => void;
}

const orderKey = (order: OrderDirectoryDto) => String(order.id);

const OrderDirectoryList = React.memo(function OrderDirectoryList({
  orders,
  showCreatedTime,
  isRefreshing,
  onRefresh,
  onSelect,
}: OrderDirectoryListProps) {
  const [page, setPage] = useState(1);
  const visibleOrders = useMemo(() => getVisibleOrders(orders, page), [orders, page]);
  const loadMore = useCallback(() => setPage((current) => current + 1), []);
  const renderOrder = useCallback(
    ({ item }: ListRenderItemInfo<OrderDirectoryDto>) => (
      <OrderListCard item={item} onSelect={onSelect} showCreatedTime={showCreatedTime} />
    ),
    [onSelect, showCreatedTime],
  );

  return (
    <FlatList
      data={visibleOrders}
      keyExtractor={orderKey}
      renderItem={renderOrder}
      initialNumToRender={15}
      maxToRenderPerBatch={15}
      windowSize={5}
      removeClippedSubviews={Platform.OS === 'android'}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.listContent}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          tintColor="#C81E1E"
          colors={['#C81E1E']}
        />
      }
      ListEmptyComponent={
        <View style={styles.emptyBox}>
          <Text style={styles.emptyEmoji}>📭</Text>
          <Text style={styles.emptyTitle}>No matching orders found</Text>
          <Text style={styles.emptySubtitle}>
            Try adjusting your search keywords or selecting a different filter pill above.
          </Text>
        </View>
      }
      ListFooterComponent={
        visibleOrders.length < orders.length ? (
          <View style={styles.loadMoreFooter}>
            <Text style={styles.counterText}>Showing {visibleOrders.length} of {orders.length}</Text>
            <Pressable accessibilityRole="button" style={styles.retryButton} onPress={loadMore}>
              <Text style={styles.retryButtonText}>Load Next {ORDER_PAGE_SIZE}</Text>
            </Pressable>
          </View>
        ) : undefined
      }
    />
  );
});

interface OrdersScreenProps {
  isActive: boolean;
  alertsActive: boolean;
  usesInAppFallback: boolean;
  sendTestNotification: () => Promise<void>;
}

export default function OrdersScreen({
  isActive,
  alertsActive,
  usesInAppFallback,
  sendTestNotification,
}: OrdersScreenProps) {
  const [activeView, setActiveView] = useState<'directory' | 'floor-action'>('directory');
  const [rawSearch, setRawSearch] = useState('');
  const debouncedSearch = useDebouncedSearch(rawSearch);
  const [activePill, setActivePill] = useState<SmartPillKey>('upcoming');
  const [heavyweightsOnly, setHeavyweightsOnly] = useState(false);
  const [selectedDate, setSelectedDate] = useState('');
  const [createdDate, setCreatedDate] = useState('');
  const [calendarMonth, setCalendarMonth] = useState('');
  const isCreatedView = activePill === 'created-date';
  const creationDay = createdDate || philippineDateFromNow();
  const [balanceSubFilter, setBalanceSubFilter] = useState<BalanceSubFilter>('due-today');
  const [selection, setSelection] = useState<{
    id: number;
    order: OrderDirectoryDto | null;
    action?: 'details' | 'edit' | 'cancel';
  } | null>(null);

  const { data: defrostRoster } = useDefrostRosterQuery();
  const { data: pendingConfirmations } = usePendingConfirmationsQuery();
  const { data: pendingOwnerConfirmations } = usePendingOwnerConfirmationsQuery();

  const floorActionCount =
    (pendingConfirmations?.length ?? 0) +
    (pendingOwnerConfirmations?.length ?? 0) +
    (defrostRoster?.length ?? 0);

  const currentServerTab = FILTER_PILLS.find((pill) => pill.key === activePill)?.serverTab ?? 'upcoming';
  const activeDateFilter = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
    ? selectedDate
    : '';

  const {
    data: directoryOrders,
    isLoading,
    isRefetching,
    isError,
    refetch,
  } = useOrdersDirectory(
    isCreatedView ? '' : debouncedSearch,
    currentServerTab,
    isCreatedView ? creationDay : activeDateFilter,
    isActive && activeView === 'directory',
  );
  const createdTally = useMemo(() => getCreatedOrderTally(isCreatedView ? directoryOrders ?? [] : []), [isCreatedView, directoryOrders]);
  const rawOrders = useMemo(() => {
    if (activeView !== 'directory' || !directoryOrders) return EMPTY_ORDERS;
    return directoryOrders.filter(order => (!isCreatedView || matchesCreatedOrderSearch(order, debouncedSearch)) &&
      (!heavyweightsOnly || order.items?.some(item => getHeavyweightSize(item.fulfilledCategoryName?.trim() || item.categoryName))));
  }, [activeView, directoryOrders, heavyweightsOnly, isCreatedView, debouncedSearch]);

  const balanceGroups = useMemo(() => {
    if (activePill !== 'balance-due' || rawOrders.length === 0) return EMPTY_BALANCE_GROUPS;

    const groups: Record<BalanceSubFilter, OrderDirectoryDto[]> = {
      'due-today': [],
      drawer: [],
      future: [],
      all: [],
    };
    const todayDatePh = philippineDateFromNow();
    for (const order of rawOrders) {
      const isDrawer = order.settlementCustodyStatus === 'InStaffDrawer';
      const hasBalance = Number(order.balanceDue || 0) > 0;
      if (order.isCancelled || (!isDrawer && !hasBalance)) continue;

      groups.all.push(order);
      if (isDrawer && !order.isRemittedToOwner) {
        groups.drawer.push(order);
      } else {
        const orderDatePh = order.targetDeliveryTime
          ? formatPhilippineDateKey(order.targetDeliveryTime)
          : '';
        groups[orderDatePh > todayDatePh ? 'future' : 'due-today'].push(order);
      }
    }

    return groups;
  }, [activePill, rawOrders]);

  const filteredOrders = useMemo(() => {
    if (rawOrders.length === 0) return rawOrders;
    if (activePill === 'balance-due') return balanceGroups[balanceSubFilter];

    if (activePill === 'today' || activePill === 'tomorrow') {
      const date = philippineDateFromNow(activePill === 'tomorrow' ? 1 : 0);
      return rawOrders.filter((order) =>
        order.targetDeliveryTime && formatPhilippineDateKey(order.targetDeliveryTime) === date);
    }
    if (activePill === 'upcoming') {
      const todayDatePh = philippineDateFromNow();
      return rawOrders.filter(
        (order) => !order.isCancelled && getValidTargetDateKey(order) >= todayDatePh,
      );
    }
    return rawOrders;
  }, [rawOrders, activePill, balanceGroups, balanceSubFilter]);

  const selectOrder = useCallback((order: OrderDirectoryDto) => setSelection({ id: order.id, order }), []);
  const selectRadarOrder = useCallback((id: number, action: 'details' | 'edit' | 'cancel') => {
    setSelection({ id, order: directoryOrders?.find((order) => order.id === id) ?? null, action });
  }, [directoryOrders]);
  const closeOrder = useCallback(() => setSelection(null), []);
  const refreshDirectory = useCallback(() => refetch({ cancelRefetch: false }), [refetch]);
  const selectPill = (pill: SmartPillKey) => {
    setActivePill(pill);
    if (pill !== 'balance-due') setBalanceSubFilter('due-today');
  };

  return (
    <View style={styles.container}>
      {/* Top Segmented Switcher */}
      <View style={styles.topSegmentedBar}>
        <Pressable
          style={[
            styles.segmentButton,
            activeView === 'directory' && styles.segmentButtonActive,
          ]}
          onPress={() => setActiveView('directory')}
        >
          <Text
            style={[
              styles.segmentButtonText,
              activeView === 'directory' && styles.segmentButtonTextActive,
            ]}
          >
            📋 Orders Directory
          </Text>
        </Pressable>

        <Pressable
          style={[
            styles.segmentButton,
            activeView === 'floor-action' && styles.segmentButtonActive,
          ]}
          onPress={() => setActiveView('floor-action')}
        >
          <Text
            style={[
              styles.segmentButtonText,
              activeView === 'floor-action' && styles.segmentButtonTextActive,
            ]}
          >
            ⚡ Floor Action {floorActionCount > 0 ? `(${floorActionCount})` : ''}
          </Text>
        </Pressable>
      </View>

      {activeView === 'floor-action' ? (
        <FloorActionView
          alertsActive={alertsActive}
          usesInAppFallback={usesInAppFallback}
          sendTestNotification={sendTestNotification}
          onSelectOrder={selectRadarOrder}
          onRefresh={refreshDirectory}
          isRefreshing={isRefetching}
        />
      ) : (
        <>
          {/* Top Debounced Search Bar */}
          <View style={styles.searchSection}>
            <View style={styles.searchBox}>
              <Text style={styles.searchIcon}>🔍</Text>
              <TextInput
                style={styles.searchInput}
                placeholder="Search customer, 0917..., or #ID..."
                placeholderTextColor="#78716C"
                value={rawSearch}
                onChangeText={setRawSearch}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
              />
              {rawSearch.length > 0 && (
                <Pressable
                  style={styles.clearBtn}
                  onPress={() => setRawSearch('')}
                  hitSlop={8}
                >
                  <Text style={styles.clearBtnText}>✕</Text>
                </Pressable>
              )}
            </View>
          </View>

          {!isCreatedView && <View style={styles.dateFilterBar}>
            <Pressable style={styles.dateNavButton} onPress={() => setSelectedDate(shiftDate(selectedDate, -1))}>
              <Text style={styles.dateNavButtonText}>&lt;</Text>
            </Pressable>
            <View style={styles.dateInputShell}>
              <Text style={styles.dateIcon}>📅</Text>
              <TextInput
                style={styles.dateInput}
                value={selectedDate}
                onChangeText={setSelectedDate}
                placeholder="All Dates"
                placeholderTextColor="#78716C"
                maxLength={10}
                keyboardType="numbers-and-punctuation"
              />
            </View>
            <Pressable style={styles.dateNavButton} onPress={() => setSelectedDate(shiftDate(selectedDate, 1))}>
              <Text style={styles.dateNavButtonText}>&gt;</Text>
            </Pressable>
            <Pressable style={styles.dateQuickButton} onPress={() => setSelectedDate(formatLocalDate(new Date()))}>
              <Text style={styles.dateQuickButtonText}>Today</Text>
            </Pressable>
            <Pressable style={styles.dateQuickButton} onPress={() => setSelectedDate(shiftDate(formatLocalDate(new Date()), 1))}>
              <Text style={styles.dateQuickButtonText}>Tomorrow</Text>
            </Pressable>
            {selectedDate ? (
              <Pressable style={styles.dateClearButton} onPress={() => setSelectedDate('')}>
                <Text style={styles.dateClearButtonText}>✕ Clear</Text>
              </Pressable>
            ) : null}
          </View>}

          {/* Horizontal Scrollable Filter Pills */}
          <View style={styles.pillsWrapper}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pillsContent}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: heavyweightsOnly }}
                style={[styles.filterPill, heavyweightsOnly && styles.filterPillActive]}
                onPress={() => setHeavyweightsOnly((current) => !current)}
              >
                <Text style={[styles.filterPillText, heavyweightsOnly && styles.filterPillTextActive]}>
                  🔥 Jumbo / S. Jumbo
                </Text>
              </Pressable>
              {FILTER_PILLS.map((pill) => {
                const isActive = activePill === pill.key;
                return (
                  <Pressable
                    key={pill.key}
                    style={[styles.filterPill, isActive && styles.filterPillActive]}
                    onPress={() => selectPill(pill.key)}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        isActive && styles.filterPillTextActive,
                      ]}
                    >
                      {pill.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          {isCreatedView && <View style={styles.createdBar}>
            <View style={styles.createdControls}>
              <Pressable accessibilityRole="button" accessibilityLabel="Choose created date (PH)"
                style={styles.dateQuickButton} onPress={() => setCalendarMonth(current => current ? '' : creationDay.slice(0, 7))}>
                <Text style={styles.dateQuickButtonText}>📅 {creationDay} PH</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.dateQuickButton}
                onPress={() => { setCreatedDate(''); setCalendarMonth(''); }}>
                <Text style={styles.dateQuickButtonText}>Today</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={styles.dateQuickButton}
                onPress={() => { setCreatedDate(philippineDateFromNow(-1)); setCalendarMonth(''); }}>
                <Text style={styles.dateQuickButtonText}>Yesterday</Text>
              </Pressable>
            </View>
            {calendarMonth !== '' && <CreatedDateCalendar month={calendarMonth} selected={creationDay}
              onMonthChange={setCalendarMonth} onSelect={day => { setCreatedDate(day); setCalendarMonth(''); }} />}
            {!isLoading && <View style={styles.createdControls} accessibilityLabel="Daily encoding tally">
              <Text style={styles.dateQuickButtonText}>Total {createdTally.total} · Whole {createdTally.whole} · Bellies {createdTally.bellies}</Text>
              {createdTally.admins.map(([admin, count]) => (
                <Text key={admin} style={styles.bookedTime}>{admin} · {count}</Text>
              ))}
            </View>}
          </View>}

          {/* Secondary Horizontal Scrollable Sub-Pills for Balance Due */}
          {activePill === 'balance-due' && (
            <View style={styles.subPillsWrapper}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.subPillsContent}
              >
                <Pressable
                  style={[
                    styles.subFilterPill,
                    balanceSubFilter === 'due-today' && styles.subFilterPillActive,
                  ]}
                  onPress={() => setBalanceSubFilter('due-today')}
                >
                  <Text
                    style={[
                      styles.subFilterPillText,
                      balanceSubFilter === 'due-today' && styles.subFilterPillTextActive,
                    ]}
                  >
                    ⚡ Due Today / Overdue ({balanceGroups['due-today'].length})
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.subFilterPill,
                    balanceSubFilter === 'drawer' && styles.subFilterPillActive,
                  ]}
                  onPress={() => setBalanceSubFilter('drawer')}
                >
                  <Text
                    style={[
                      styles.subFilterPillText,
                      balanceSubFilter === 'drawer' && styles.subFilterPillTextActive,
                    ]}
                  >
                    🟡 In Staff Drawer ({balanceGroups.drawer.length})
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.subFilterPill,
                    balanceSubFilter === 'future' && styles.subFilterPillActive,
                  ]}
                  onPress={() => setBalanceSubFilter('future')}
                >
                  <Text
                    style={[
                      styles.subFilterPillText,
                      balanceSubFilter === 'future' && styles.subFilterPillTextActive,
                    ]}
                  >
                    📅 Future Receivables ({balanceGroups.future.length})
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.subFilterPill,
                    balanceSubFilter === 'all' && styles.subFilterPillActive,
                  ]}
                  onPress={() => setBalanceSubFilter('all')}
                >
                  <Text
                    style={[
                      styles.subFilterPillText,
                      balanceSubFilter === 'all' && styles.subFilterPillTextActive,
                    ]}
                  >
                    📋 All Unpaid ({balanceGroups.all.length})
                  </Text>
                </Pressable>
              </ScrollView>
            </View>
          )}

          {/* Result Counter Bar */}
          <View style={styles.counterBar}>
            <Text style={styles.counterText}>
              <Text style={styles.counterStrong}>{filteredOrders.length}</Text>{' '}
              {filteredOrders.length === 1 ? 'order' : 'orders'} found
            </Text>
            <Pressable onPress={refreshDirectory}>
              <Text style={styles.refreshActionText}>
                {isRefetching ? 'Syncing...' : '↻ Refresh'}
              </Text>
            </Pressable>
          </View>

          {/* Directory List */}
          {isLoading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color="#C81E1E" />
              <Text style={styles.loadingHint}>Loading order directory...</Text>
            </View>
          ) : isError && !directoryOrders ? (
            <View style={styles.centerBox}>
              <Text style={styles.errorTitle}>⚠️ Could not fetch orders</Text>
              <Text style={styles.errorSub}>
                Verify your internet connection or API target environment.
              </Text>
              <Pressable style={styles.retryButton} onPress={refreshDirectory}>
                <Text style={styles.retryButtonText}>Retry Now</Text>
              </Pressable>
            </View>
          ) : (
            <OrderDirectoryList
              key={JSON.stringify([debouncedSearch, activePill, isCreatedView ? creationDay : activeDateFilter, heavyweightsOnly, balanceSubFilter])}
              showCreatedTime={isCreatedView}
              orders={filteredOrders}
              isRefreshing={isRefetching}
              onRefresh={refreshDirectory}
              onSelect={selectOrder}
            />
          )}
        </>
      )}

      {/* Slide-Up Customer Dossier Modal */}
      <OrderDossierModal
        orderId={selection?.id ?? null}
        fallbackOrder={selection?.order ?? null}
        initialAction={selection?.action}
        onClose={closeOrder}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAF6F4',
  },
  topSegmentedBar: {
    flexDirection: 'row',
    backgroundColor: '#E7E5E4',
    padding: 4,
    marginHorizontal: 14,
    marginTop: 10,
    marginBottom: 4,
    borderRadius: 10,
  },
  segmentButton: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  segmentButtonActive: {
    backgroundColor: '#FFFFFF',
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.1,
        shadowRadius: 2,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  segmentButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#78716C',
  },
  segmentButtonTextActive: {
    color: '#1C1917',
    fontWeight: '700',
  },
  searchSection: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 8,
    backgroundColor: '#FFFFFF',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 42,
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#1C1917',
    paddingVertical: 0,
  },
  clearBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E7E5E4',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#44403C',
  },
  createdBar: { backgroundColor: '#F0F9FF', padding: 8, borderRadius: 8, marginBottom: 8, gap: 6 },
  createdControls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  bookedTime: { alignSelf: 'flex-start', color: '#075985', backgroundColor: '#E0F2FE', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 5, fontSize: 11, fontWeight: '700' },
  calendarCell: { width: '14.28%', paddingVertical: 6, alignItems: 'center' },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  dateFilterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 14,
    paddingBottom: 10,
    backgroundColor: '#FFFFFF',
  },
  dateNavButton: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FAFAF9',
  },
  dateNavButtonText: {
    color: '#292524',
    fontSize: 16,
    fontWeight: '800',
  },
  dateInputShell: {
    minWidth: 142,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
  },
  dateIcon: { fontSize: 12, marginRight: 4 },
  dateInput: {
    flex: 1,
    paddingVertical: 0,
    fontSize: 12,
    color: '#292524',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  dateQuickButton: {
    height: 34,
    paddingHorizontal: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FAFAF9',
  },
  dateQuickButtonText: { fontSize: 11, fontWeight: '700', color: '#44403C' },
  dateClearButton: { height: 34, paddingHorizontal: 7, justifyContent: 'center' },
  dateClearButtonText: { fontSize: 11, fontWeight: '700', color: '#BE123C' },
  pillsWrapper: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
    paddingBottom: 10,
  },
  pillsContent: {
    paddingHorizontal: 14,
    gap: 8,
  },
  subPillsWrapper: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
    paddingBottom: 8,
    paddingTop: 2,
  },
  subPillsContent: {
    paddingHorizontal: 14,
    gap: 6,
  },
  subFilterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  subFilterPillActive: {
    backgroundColor: '#D97706',
    borderColor: '#B45309',
  },
  subFilterPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#44403C',
  },
  subFilterPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#E7E5E4',
  },
  filterPillActive: {
    backgroundColor: '#181312',
    borderColor: '#181312',
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#44403C',
  },
  filterPillTextActive: {
    color: '#FBBF24',
    fontWeight: '700',
  },
  counterBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#F5F5F4',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
  },
  counterText: {
    fontSize: 12,
    color: '#57534E',
    fontWeight: '500',
  },
  counterStrong: {
    color: '#1C1917',
    fontWeight: '800',
  },
  refreshActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#C81E1E',
  },
  listContent: {
    padding: 12,
    paddingBottom: 28,
    gap: 10,
  },
  orderCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    gap: 8,
  },
  itemSizes: { gap: 4 },
  itemSizesLabel: { color: '#57534E', fontSize: 10, fontWeight: '700' },
  itemPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  itemPill: { backgroundColor: '#F5F5F4', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4, maxWidth: '100%' },
  jumboPill: { backgroundColor: '#9A3412' },
  superJumboPill: { backgroundColor: '#701A3A' },
  itemPillText: { color: '#44403C', fontSize: 12, fontWeight: '600' },
  heavyweightPillText: { color: '#FFFFFF', fontWeight: '800' },
  orderCardPressed: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  criticalNoDpCard: {
    borderLeftWidth: 4,
    borderLeftColor: '#F43F5E',
    backgroundColor: '#FFF1F2',
  },
  advanceNoDpCard: {
    borderLeftWidth: 4,
    borderLeftColor: '#FB923C',
    backgroundColor: '#FFF7ED',
  },
  noDpOrderCard: {
    borderLeftWidth: 4,
    borderLeftColor: '#F43F5E',
    backgroundColor: '#FFF1F2',
  },
  timeTbdOrderCard: {
    borderLeftWidth: 4,
    borderLeftColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
  },
  alertBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 6,
    marginBottom: 2,
  },
  criticalNoDpBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#F43F5E',
    backgroundColor: '#FFE4E6',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  criticalNoDpBadgeText: {
    color: '#881337',
    fontSize: 10,
    fontWeight: '800',
  },
  advanceNoDpBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#FDBA74',
    backgroundColor: '#FFEDD5',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  advanceNoDpBadgeText: {
    color: '#7C2D12',
    fontSize: 10,
    fontWeight: '700',
  },
  noDpBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#FDA4AF',
    backgroundColor: '#FFE4E6',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  noDpBadgeText: {
    color: '#881337',
    fontSize: 10,
    fontWeight: '800',
  },
  timeTbdBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#FCD34D',
    backgroundColor: '#FEF3C7',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  timeTbdBadgeText: {
    color: '#78350F',
    fontSize: 10,
    fontWeight: '700',
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cardTopLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flex: 1,
    minWidth: 0,
    marginRight: 8,
    gap: 6,
  },
  cardCustomerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flexShrink: 1,
    minWidth: 0,
    maxWidth: '100%',
    gap: 6,
  },
  monoOrderId: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  editedPill: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
  },
  editedPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#92400E',
  },
  datedDraftCard: {
    borderLeftWidth: 4,
    borderLeftColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
  },
  ownerReviewPill: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  ownerReviewPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#92400E',
  },
  customerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1C1917',
    flexShrink: 1,
  },
  contactNumbersStack: {
    gap: 1,
    marginTop: -3,
  },
  contactNumberLine: {
    color: '#57534E',
    fontSize: 11,
    fontWeight: '600',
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
  grandTotalText: {
    flexShrink: 0,
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  cardMiddleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scheduleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#44403C',
  },
  timeTbdPill: {
    alignSelf: 'flex-start',
    marginTop: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#FCD34D',
    backgroundColor: '#FEF3C7',
  },
  timeTbdPillText: { fontSize: 10, fontWeight: '800', color: '#92400E' },
  todayBadge: {
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  todayBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#065F46',
  },
  tomorrowBadge: {
    backgroundColor: '#DBEAFE',
    borderWidth: 1,
    borderColor: '#93C5FD',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  tomorrowBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1E40AF',
  },
  paidFullText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#047857',
  },
  balanceDueText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#DC2626',
  },
  balanceWithPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  custodyPill: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1,
  },
  custodyPillDrawer: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  custodyPillDrawerText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#B45309',
  },
  custodyPillRider: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  custodyPillRiderText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  custodyPillFuture: {
    backgroundColor: '#F5F5F4',
    borderColor: '#E7E5E4',
  },
  custodyPillFutureText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#475569',
  },
  custodyPillPickup: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  custodyPillPickupText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#047857',
  },
  cardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#F5F5F4',
  },
  missingTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  missingTag: {
    fontSize: 9,
    fontWeight: '700',
    color: '#92400E',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  locationText: {
    fontSize: 12,
    color: '#57534E',
    fontWeight: '500',
    flex: 1,
    marginRight: 8,
  },
  routingBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  routingUnassigned: {
    backgroundColor: '#F5F5F4',
    borderColor: '#D6D3D1',
  },
  routingUnassignedText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#44403C',
  },
  routingAssigned: {
    backgroundColor: '#EFF6FF',
    borderColor: '#BFDBFE',
  },
  routingAssignedText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  routingDelivered: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  routingDeliveredText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#047857',
  },
  routingCancelled: {
    backgroundColor: '#FFF1F2',
    borderColor: '#FECDD3',
  },
  routingCancelledText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#BE123C',
  },
  routingDraft: {
    backgroundColor: '#F5F3FF',
    borderColor: '#DDD6FE',
  },
  routingDraftText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#6D28D9',
  },
  routingDatedDraft: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
  },
  routingDatedDraftText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#92400E',
  },
  draftDpText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#7C3AED',
    backgroundColor: '#EDE9FE',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  schedulePendingRemarks: {
    fontSize: 10,
    color: '#8B5CF6',
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    marginTop: 2,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingHint: {
    marginTop: 10,
    fontSize: 13,
    color: '#57534E',
    fontWeight: '600',
  },
  errorTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#BE123C',
    marginBottom: 4,
  },
  errorSub: {
    fontSize: 12,
    color: '#57534E',
    textAlign: 'center',
    marginBottom: 14,
  },
  retryButton: {
    backgroundColor: '#C81E1E',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  loadMoreFooter: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 64,
    paddingHorizontal: 24,
  },
  emptyEmoji: {
    fontSize: 38,
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#292524',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 12,
    color: '#78716C',
    textAlign: 'center',
    lineHeight: 18,
  },
});
