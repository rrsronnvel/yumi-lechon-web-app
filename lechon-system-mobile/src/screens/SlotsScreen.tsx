import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useKitchenCapacityDayQuery } from '../hooks/useKitchenCapacity';
import { useOrderCalendarQuery, type OrderCalendarDay } from '../hooks/useOrderCalendar';
import { getPhilippineTodayDate } from '../utils/deliveryDateWarnings';
import {
  ORDER_CALENDAR_WEEKDAYS,
  SIZE_FILTER_OPTIONS,
  addDaysToYmd,
  addMonthsToFirst,
  buildMonthGridCells,
  evaluateBatchForSizeFilter,
  formatCalendarMonthTitle,
  formatHourPillLabel,
  formatShortMonthDay,
  formatSlotsHeaderDate,
  getCalendarSlotAvailability,
  getDaySlotPitAvailability,
  getNextOpenHint,
  getQuickDateChips,
  getVisibleHourlyLoads,
  isPeakHolidayDate,
  type MonthGridCell,
  type SizeFilterKey,
} from '../utils/slotsHelper';

type SlotsViewMode = 'day' | 'month';

export interface SlotsScreenProps {
  isActive?: boolean;
  onBookSlot?: (slot: { date: string; time?: string }) => void;
}

function chunkIntoWeeks(cells: MonthGridCell[]): MonthGridCell[][] {
  const weeks: MonthGridCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }
  return weeks;
}

function demandCellColor(units: number): string {
  if (units >= 25) return '#FEF3C7';
  if (units >= 16) return '#FFFBEB';
  if (units >= 8) return '#FFF7ED';
  if (units > 0) return '#FAFAF9';
  return '#FFFFFF';
}

export default function SlotsScreen({ isActive = true, onBookSlot }: SlotsScreenProps) {
  const todayYmd = getPhilippineTodayDate();
  const [mode, setMode] = useState<SlotsViewMode>('day');
  const [selectedDate, setSelectedDate] = useState<string>(todayYmd);
  const [branchCode, setBranchCode] = useState<string | undefined>(undefined);
  const [sizeFilter, setSizeFilter] = useState<SizeFilterKey>('all');
  const [hourlyExpanded, setHourlyExpanded] = useState(false);

  const [calMonthStart, setCalMonthStart] = useState<string>(() => `${todayYmd.slice(0, 7)}-01`);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(todayYmd);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const selectedDateYear = Number(selectedDate.slice(0, 4)) || Number(todayYmd.slice(0, 4));
  const selectedDateMonth = Number(selectedDate.slice(5, 7)) || Number(todayYmd.slice(5, 7));

  const dayQuery = useKitchenCapacityDayQuery(selectedDate, branchCode, isActive && mode === 'day');
  const dayVolumeQuery = useOrderCalendarQuery(
    selectedDateYear,
    selectedDateMonth,
    isActive && mode === 'day',
  );

  const calYear = Number(calMonthStart.slice(0, 4)) || Number(todayYmd.slice(0, 4));
  const calMonth = Number(calMonthStart.slice(5, 7)) || Number(todayYmd.slice(5, 7));
  const calendarQuery = useOrderCalendarQuery(calYear, calMonth, isActive && mode === 'month');

  const dayData = dayQuery.data;
  const activeBranches = dayData?.activeBranches ?? [];
  const activeBranchCode = branchCode ?? dayData?.branch.code;
  const batches = useMemo(() => dayData?.batches ?? [], [dayData?.batches]);
  const isPeakDay = Boolean(
    dayData?.mode === 'PeakHoliday' || dayData?.isPeakWaveMode || isPeakHolidayDate(selectedDate),
  );
  const quickDateChips = useMemo(() => getQuickDateChips(todayYmd), [todayYmd]);

  const dayVolumeEntry = useMemo(
    () => dayVolumeQuery.data?.days.find((entry) => entry.date === selectedDate) ?? null,
    [dayVolumeQuery.data, selectedDate],
  );

  const volumeCounts = useMemo(() => {
    if (dayVolumeEntry) {
      return {
        whole: dayVolumeEntry.wholeHeadsCount,
        bellies: dayVolumeEntry.bellyCount,
        drafts: dayVolumeEntry.draftCount,
        timeTbd: dayVolumeEntry.timeTbdCount ?? 0,
      };
    }
    const whole = batches.reduce((sum, batch) => sum + (batch.wholeCount ?? 0), 0);
    const bellies = batches.reduce((sum, batch) => sum + (batch.bellyCount ?? 0), 0);
    return { whole, bellies, drafts: 0, timeTbd: 0 };
  }, [batches, dayVolumeEntry]);

  const maxBranchPits = dayData?.branch.totalPits ?? batches[0]?.maxPits ?? 14;
  const peakConcurrentPits = dayData?.peakConcurrentPits ?? 0;
  const hourlyLoads = useMemo(
    () => getVisibleHourlyLoads(dayData?.hourlyLoads),
    [dayData?.hourlyLoads],
  );

  const monthWeeks = useMemo(() => {
    if (!calendarQuery.data) return [];
    return chunkIntoWeeks(buildMonthGridCells(calYear, calMonth, calendarQuery.data.days));
  }, [calMonth, calYear, calendarQuery.data]);

  const selectedCalendarDay: OrderCalendarDay | null = useMemo(() => {
    if (!selectedCalendarDate || !calendarQuery.data) return null;
    return calendarQuery.data.days.find((entry) => entry.date === selectedCalendarDate) ?? null;
  }, [calendarQuery.data, selectedCalendarDate]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (mode === 'day') {
        await Promise.all([dayQuery.refetch(), dayVolumeQuery.refetch()]);
      } else {
        await calendarQuery.refetch();
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleJumpToDaySlots = (date: string) => {
    setSelectedDate(date);
    setMode('day');
  };

  const handleJumpMonthToday = () => {
    const phToday = getPhilippineTodayDate();
    setCalMonthStart(`${phToday.slice(0, 7)}-01`);
    setSelectedCalendarDate(phToday);
  };

  return (
    <View style={styles.screen}>
      {/* Top 2-Segment Mode Switcher */}
      <View style={styles.modeSwitcherWrap}>
        <View style={styles.modeSwitcher}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: mode === 'day' }}
            style={[styles.modeBtn, mode === 'day' && styles.modeBtnActive]}
            onPress={() => setMode('day')}
          >
            <Text style={[styles.modeBtnText, mode === 'day' && styles.modeBtnTextActive]}>
              📋 Day Slots
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: mode === 'month' }}
            style={[styles.modeBtn, mode === 'month' && styles.modeBtnActive]}
            onPress={() => setMode('month')}
          >
            <Text style={[styles.modeBtnText, mode === 'month' && styles.modeBtnTextActive]}>
              📅 Month
            </Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
            tintColor="#B45309"
          />
        }
      >
        {mode === 'day' ? (
          <View style={styles.sectionStack}>
            {/* Date Navigation Bar */}
            <View style={styles.card}>
              <View style={styles.dateBar}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous day"
                  style={styles.stepBtn}
                  onPress={() => setSelectedDate((current) => addDaysToYmd(current, -1))}
                >
                  <Text style={styles.stepBtnText}>‹ Prev</Text>
                </Pressable>

                <View style={styles.dateCenter}>
                  <Text style={styles.dateHeaderText}>{formatSlotsHeaderDate(selectedDate)}</Text>
                  <View style={styles.dateBadgesRow}>
                    {isPeakDay && (
                      <View style={styles.peakBadge}>
                        <Text style={styles.peakBadgeText}>Peak</Text>
                      </View>
                    )}
                    {dayData?.isHalfDayHoliday && (
                      <View style={styles.halfDayBadge}>
                        <Text style={styles.halfDayBadgeText}>Half-Day</Text>
                      </View>
                    )}
                  </View>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next day"
                  style={styles.stepBtn}
                  onPress={() => setSelectedDate((current) => addDaysToYmd(current, 1))}
                >
                  <Text style={styles.stepBtnText}>Next ›</Text>
                </Pressable>
              </View>

              {/* Quick Date Chips */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsRow}
              >
                {quickDateChips.map((chip) => {
                  const selected = selectedDate === chip.date;
                  return (
                    <Pressable
                      key={chip.date}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      style={[
                        styles.quickChip,
                        chip.isPeak && styles.quickChipPeak,
                        selected && styles.quickChipActive,
                      ]}
                      onPress={() => setSelectedDate(chip.date)}
                    >
                      <Text
                        style={[
                          styles.quickChipText,
                          chip.isPeak && styles.quickChipTextPeak,
                          selected && styles.quickChipTextActive,
                        ]}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Branch Switcher (only when >1 active branch) */}
              {activeBranches.length > 1 && (
                <View style={styles.branchRow}>
                  <Text style={styles.subLabel}>Roasting Branch</Text>
                  <View style={styles.wrapChips}>
                    {activeBranches.map((branch) => {
                      const selected = branch.code === activeBranchCode;
                      return (
                        <Pressable
                          key={branch.code}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          style={[styles.branchChip, selected && styles.branchChipActive]}
                          onPress={() => setBranchCode(branch.code)}
                        >
                          <Text
                            style={[
                              styles.branchChipText,
                              selected && styles.branchChipTextActive,
                            ]}
                          >
                            {branch.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>

            {/* Read-Only Day Volume Strip (Zero Money) */}
            <View style={styles.volumeStrip}>
              <Text style={styles.volumeMainText}>
                {volumeCounts.whole} Whole · {volumeCounts.bellies}{' '}
                {volumeCounts.bellies === 1 ? 'Belly' : 'Bellies'}
                {volumeCounts.drafts > 0 && ` (incl. ${volumeCounts.drafts} draft${volumeCounts.drafts === 1 ? '' : 's'})`}
              </Text>
              {volumeCounts.timeTbd > 0 && (
                <Text style={styles.timeTbdNote}>
                  +{volumeCounts.timeTbd} Time TBD draft{volumeCounts.timeTbd === 1 ? '' : 's'} counted in day total (no wave assigned yet)
                </Text>
              )}
              <View style={styles.volumeMetaRow}>
                <View
                  style={[
                    styles.pitLoadPill,
                    peakConcurrentPits >= maxBranchPits && styles.pitLoadPillFull,
                  ]}
                >
                  <Text
                    style={[
                      styles.pitLoadPillText,
                      peakConcurrentPits >= maxBranchPits && styles.pitLoadPillTextFull,
                    ]}
                  >
                    🔥 Peak Pit Load {peakConcurrentPits}/{maxBranchPits}
                  </Text>
                </View>
                {(dayData?.totalZeroPitBellySlots ?? 0) > 0 && (
                  <View style={styles.zeroPitSummaryPill}>
                    <Text style={styles.zeroPitSummaryText}>
                      🥩 +{dayData?.totalZeroPitBellySlots} Zero-Pit Belly
                    </Text>
                  </View>
                )}
              </View>
            </View>

            {/* Compact Size-Check Filter Chips */}
            <View style={styles.sizeFilterBlock}>
              <Text style={styles.subLabel}>Size Fit Check</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsRow}
              >
                {SIZE_FILTER_OPTIONS.map((option) => {
                  const selected = sizeFilter === option.key;
                  return (
                    <Pressable
                      key={option.key}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      style={[styles.filterChip, selected && styles.filterChipActive]}
                      onPress={() => setSizeFilter(option.key)}
                    >
                      <Text
                        style={[styles.filterChipText, selected && styles.filterChipTextActive]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            {/* Day Slots Content */}
            {dayQuery.isPending && !dayData ? (
              <View style={styles.stateBox}>
                <ActivityIndicator size="small" color="#B45309" />
                <Text style={styles.stateText}>Loading slot availability…</Text>
              </View>
            ) : dayQuery.isError && !dayData ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>Could not load kitchen capacity for this date.</Text>
                <Pressable
                  accessibilityRole="button"
                  style={styles.retryBtn}
                  onPress={() => void dayQuery.refetch()}
                >
                  <Text style={styles.retryBtnText}>Retry</Text>
                </Pressable>
              </View>
            ) : batches.length === 0 ? (
              <View style={styles.stateBox}>
                <Text style={styles.stateText}>No slot batches configured for this date.</Text>
              </View>
            ) : (
              <View style={styles.slotsList}>
                {batches.map((batch) => {
                  const pits = getDaySlotPitAvailability(batch);
                  const evaluation = evaluateBatchForSizeFilter(
                    batch,
                    dayData,
                    sizeFilter,
                    selectedDate,
                  );
                  const nextOpenHint =
                    evaluation.overallStatus === 'FULL'
                      ? getNextOpenHint(batch, dayData)
                      : null;

                  return (
                    <View
                      key={batch.batchCode}
                      style={[
                        styles.slotCard,
                        evaluation.overallStatus === 'FULL' && styles.slotCardFull,
                        evaluation.overallStatus === 'LIMITED' && styles.slotCardLimited,
                      ]}
                    >
                      <View style={styles.slotCardTop}>
                        <View style={styles.slotTitleWrap}>
                          <Text style={styles.slotTitle}>{batch.label}</Text>
                          {!!batch.departureRangeLabel && (
                            <Text style={styles.slotRange}>{batch.departureRangeLabel}</Text>
                          )}
                        </View>

                        <View style={styles.slotActionsTop}>
                          <View
                            style={[
                              styles.statusPill,
                              evaluation.overallStatus === 'OPEN' && styles.statusOpen,
                              evaluation.overallStatus === 'LIMITED' && styles.statusLimited,
                              evaluation.overallStatus === 'FULL' && styles.statusFull,
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                evaluation.overallStatus === 'OPEN' && styles.statusOpenText,
                                evaluation.overallStatus === 'LIMITED' && styles.statusLimitedText,
                                evaluation.overallStatus === 'FULL' && styles.statusFullText,
                              ]}
                            >
                              {evaluation.overallStatus}
                            </Text>
                          </View>

                          {evaluation.isBookable && onBookSlot && (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={`Book ${batch.label} slot`}
                              style={styles.bookBtn}
                              onPress={() =>
                                onBookSlot({
                                  date: selectedDate,
                                  time: batch.anchorTime.slice(0, 5),
                                })
                              }
                            >
                              <Text style={styles.bookBtnText}>+ Book</Text>
                            </Pressable>
                          )}
                        </View>
                      </View>

                      <Text style={styles.slotPitsHeadline}>
                        <Text style={[styles.slotPitsBold, pits.remaining === 0 && styles.calSlotChipTextFull,
                          pits.remaining > 0 && pits.remaining <= 2 && styles.calSlotChipTextLimited]}>{pits.label}</Text>
                        <Text style={styles.slotPitsSub}>
                          {' '}
                          ({pits.bookedLabel})
                        </Text>
                      </Text>

                      {/* Peak Oven & Zero-Pit Belly Badges */}
                      {(evaluation.ovenEnabled || evaluation.zeroPitCount > 0) && (
                        <View style={styles.slotBadgesRow}>
                          {evaluation.ovenEnabled && (
                            <View style={styles.ovenBadge}>
                              <Text style={styles.ovenBadgeText}>
                                ♨️ Peak Oven: {evaluation.ovenLeft}/{evaluation.ovenCap} bellies left
                              </Text>
                            </View>
                          )}
                          {evaluation.zeroPitCount > 0 && (
                            <View style={styles.zeroPitBadge}>
                              <Text style={styles.zeroPitBadgeText}>
                                🥩 +{evaluation.zeroPitCount} Zero-Pit Belly
                              </Text>
                            </View>
                          )}
                        </View>
                      )}

                      {/* Specific Size Filter Result Banner */}
                      {evaluation.fitHeadline && (
                        <View
                          style={[
                            styles.fitBanner,
                            evaluation.fitTone === 'emerald' && styles.fitBannerEmerald,
                            evaluation.fitTone === 'teal' && styles.fitBannerTeal,
                            evaluation.fitTone === 'amber' && styles.fitBannerAmber,
                            evaluation.fitTone === 'red' && styles.fitBannerRed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.fitBannerText,
                              evaluation.fitTone === 'emerald' && styles.fitBannerTextEmerald,
                              evaluation.fitTone === 'teal' && styles.fitBannerTextTeal,
                              evaluation.fitTone === 'amber' && styles.fitBannerTextAmber,
                              evaluation.fitTone === 'red' && styles.fitBannerTextRed,
                            ]}
                          >
                            {evaluation.fitHeadline}
                          </Text>
                        </View>
                      )}

                      {nextOpenHint && (
                        <Text style={styles.nextOpenHint}>{nextOpenHint}</Text>
                      )}
                    </View>
                  );
                })}
              </View>
            )}

            {/* Collapsible Hourly Fire Load (3 AM - 8 PM) */}
            {hourlyLoads.length > 0 && (
              <View style={styles.card}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: hourlyExpanded }}
                  style={styles.collapseHeader}
                  onPress={() => setHourlyExpanded((current) => !current)}
                >
                  <Text style={styles.collapseTitle}>
                    Hourly Fire Load (3 AM – 8 PM) {hourlyExpanded ? '▴' : '▾'}
                  </Text>
                  <Text style={styles.collapseSub}>
                    {hourlyExpanded ? 'Hide' : 'Tap to inspect'}
                  </Text>
                </Pressable>

                {hourlyExpanded && (
                  <View style={styles.hourlyGrid}>
                    {hourlyLoads.map((load) => {
                      const isRed = load.status === 'atCap' || load.status === 'over';
                      const isAmber = load.status === 'busy';
                      return (
                        <View
                          key={load.hour}
                          style={[
                            styles.hourPill,
                            isRed
                              ? styles.hourPillRed
                              : isAmber
                                ? styles.hourPillAmber
                                : styles.hourPillGreen,
                          ]}
                        >
                          <Text style={styles.hourLabel}>{formatHourPillLabel(load.hour)}</Text>
                          <Text
                            style={[
                              styles.hourCount,
                              isRed
                                ? styles.hourCountRed
                                : isAmber
                                  ? styles.hourCountAmber
                                  : styles.hourCountGreen,
                            ]}
                          >
                            {load.peakPitsUsed}/{load.maxPits}
                          </Text>
                          {load.clearsMidHour && load.midHourLowPits != null && (
                            <Text style={styles.hourDropCue}>↓{load.midHourLowPits}</Text>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            )}
          </View>
        ) : (
          <View style={styles.sectionStack}>
            {/* Month Switcher + Monthly Totals */}
            <View style={styles.card}>
              <View style={styles.monthBar}>
                <Text style={styles.monthTitle}>{formatCalendarMonthTitle(calYear, calMonth)}</Text>
                <View style={styles.monthBtns}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.stepBtn}
                    onPress={() => {
                      setCalMonthStart((current) => addMonthsToFirst(current, -1));
                      setSelectedCalendarDate(null);
                    }}
                  >
                    <Text style={styles.stepBtnText}>‹ Prev</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.stepBtn}
                    onPress={handleJumpMonthToday}
                  >
                    <Text style={styles.stepBtnText}>Today</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.stepBtn}
                    onPress={() => {
                      setCalMonthStart((current) => addMonthsToFirst(current, 1));
                      setSelectedCalendarDate(null);
                    }}
                  >
                    <Text style={styles.stepBtnText}>Next ›</Text>
                  </Pressable>
                </View>
              </View>

              {calendarQuery.data && (
                <View style={styles.monthTotalsStrip}>
                  <Text style={styles.monthTotalsBold}>
                    {calendarQuery.data.totalWholeHeads} Whole · {calendarQuery.data.totalBellies}{' '}
                    Bellies · {calendarQuery.data.totalHeavyweight} Jumbo/S. Jumbo
                  </Text>
                  <Text style={styles.monthTotalsSub}>
                    {calendarQuery.data.totalOrders} orders
                    {calendarQuery.data.busiestDate
                      ? ` · Busiest ${formatShortMonthDay(calendarQuery.data.busiestDate)} (${calendarQuery.data.busiestWholeHeads}W)`
                      : ''}
                  </Text>
                </View>
              )}
            </View>

            {/* 7-Column Calendar Grid */}
            {calendarQuery.isPending && !calendarQuery.data ? (
              <View style={styles.stateBox}>
                <ActivityIndicator size="small" color="#B45309" />
                <Text style={styles.stateText}>Loading order calendar…</Text>
              </View>
            ) : calendarQuery.isError && !calendarQuery.data ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>Could not load the order calendar.</Text>
                <Pressable
                  accessibilityRole="button"
                  style={styles.retryBtn}
                  onPress={() => void calendarQuery.refetch()}
                >
                  <Text style={styles.retryBtnText}>Retry</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.calendarGridCard}>
                <View style={styles.weekdayHeaderRow}>
                  {ORDER_CALENDAR_WEEKDAYS.map((weekday) => (
                    <View key={weekday} style={styles.weekdayCell}>
                      <Text style={styles.weekdayText}>{weekday}</Text>
                    </View>
                  ))}
                </View>

                {monthWeeks.map((week, weekIndex) => (
                  <View key={`week-${weekIndex}`} style={styles.calendarWeekRow}>
                    {week.map((cell) => {
                      if (cell.kind === 'empty') {
                        return <View key={cell.key} style={[styles.calendarCell, styles.calendarCellEmpty]} />;
                      }
                      const { day, dayNumber } = cell;
                      const isToday = day.date === todayYmd;
                      const isSelected = day.date === selectedCalendarDate;
                      return (
                        <Pressable
                          key={day.date}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                          accessibilityLabel={`${formatSlotsHeaderDate(day.date)}, ${day.wholeHeadsCount} whole, ${day.bellyCount} bellies`}
                          style={[
                            styles.calendarCell,
                            { backgroundColor: demandCellColor(day.wholeHeadsCount + day.bellyCount) },
                            isSelected && styles.calendarCellSelected,
                          ]}
                          onPress={() => setSelectedCalendarDate(day.date)}
                        >
                          <View style={styles.cellTopRow}>
                            <View style={[styles.dayNumCircle, isToday && styles.dayNumToday]}>
                              <Text style={[styles.dayNumText, isToday && styles.dayNumTodayText]}>
                                {dayNumber}
                              </Text>
                            </View>
                            {day.isPeakHoliday && (
                              <Text style={styles.cellPeakTag} numberOfLines={1}>
                                Peak
                              </Text>
                            )}
                          </View>

                          {(day.wholeHeadsCount > 0 || day.bellyCount > 0) && (
                            <View style={styles.cellCountsRow}>
                              {day.wholeHeadsCount > 0 && (
                                <View style={styles.cellWholePill}>
                                  <Text style={styles.cellWholeText} numberOfLines={1}>
                                    {day.wholeHeadsCount}W
                                  </Text>
                                </View>
                              )}
                              {day.bellyCount > 0 && (
                                <View style={styles.cellBellyPill}>
                                  <Text style={styles.cellBellyText} numberOfLines={1}>
                                    {day.bellyCount}B
                                  </Text>
                                </View>
                              )}
                            </View>
                          )}

                          {(day.isFullyBooked || day.hasFullSlot) && (
                            <View
                              style={[
                                styles.cellFullPill,
                                day.isFullyBooked ? styles.cellFullPillSolid : styles.cellFullPillSoft,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.cellFullText,
                                  day.isFullyBooked ? styles.cellFullTextSolid : styles.cellFullTextSoft,
                                ]}
                                numberOfLines={1}
                              >
                                {day.isFullyBooked ? 'FULL' : `${day.fullSlotCount} Full`}
                              </Text>
                            </View>
                          )}

                          {day.draftCount > 0 && (
                            <Text style={styles.cellDraftText} numberOfLines={1}>
                              +{day.draftCount}d
                            </Text>
                          )}
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </View>
            )}

            {/* Selected Calendar Date Inline Details */}
            {selectedCalendarDay ? (
              <View style={styles.selectedDayCard}>
                <View style={styles.selectedDayHeader}>
                  <View style={styles.selectedDayTitleRow}>
                    <Text style={styles.selectedDayTitle}>
                      {formatSlotsHeaderDate(selectedCalendarDay.date)}
                    </Text>
                    {selectedCalendarDay.isPeakHoliday && (
                      <View style={styles.peakBadge}>
                        <Text style={styles.peakBadgeText}>Peak</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.selectedDayMeta}>
                    {selectedCalendarDay.wholeHeadsCount} Whole · {selectedCalendarDay.bellyCount}{' '}
                    {selectedCalendarDay.bellyCount === 1 ? 'Belly' : 'Bellies'}
                    {` · ${selectedCalendarDay.orderCount} ${selectedCalendarDay.orderCount === 1 ? 'order' : 'orders'}`}
                    {selectedCalendarDay.draftCount > 0 &&
                      ` (incl. ${selectedCalendarDay.draftCount} draft${selectedCalendarDay.draftCount === 1 ? '' : 's'})`}
                  </Text>
                </View>

                {!!selectedCalendarDay.slotStatuses?.length && (
                  <View style={styles.selectedSection}>
                    <Text style={styles.selectedSectionHeading}>SLOT AVAILABILITY</Text>
                    <View style={styles.wrapChips}>
                      {selectedCalendarDay.slotStatuses.map((slot) => {
                        const availability = getCalendarSlotAvailability(slot);
                        return (
                          <View key={slot.label} style={styles.wrapChips}>
                            <View style={[
                              styles.calSlotChip,
                              availability.status === 'open' && styles.calSlotChipOpen,
                              availability.status === 'limited' && styles.calSlotChipLimited,
                              availability.status === 'full' && styles.calSlotChipFull,
                            ]}>
                              <Text style={[
                                styles.calSlotChipText,
                                availability.status === 'open' && styles.calSlotChipTextOpen,
                                availability.status === 'limited' && styles.calSlotChipTextLimited,
                                availability.status === 'full' && styles.calSlotChipTextFull,
                              ]}>{availability.label}</Text>
                            </View>
                            {availability.ovenLabel && (
                              <View style={styles.ovenBadge}>
                                <Text style={styles.ovenBadgeText}>{availability.ovenLabel}</Text>
                              </View>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                )}
                {(selectedCalendarDay.timeTbdCount ?? 0) > 0 && (
                  <Text style={styles.timeTbdNote}>
                    +{selectedCalendarDay.timeTbdCount} Time TBD draft{selectedCalendarDay.timeTbdCount === 1 ? '' : 's'} counted in day total (no wave assigned yet)
                  </Text>
                )}

                {selectedCalendarDay.wholeHeadsCount === 0 &&
                selectedCalendarDay.bellyCount === 0 ? (
                  <Text style={styles.emptySizesText}>
                    No whole lechon or belly orders on this date.
                  </Text>
                ) : (
                  <View style={styles.selectedSection}>
                    {(selectedCalendarDay.wholeSizeBreakdown?.length ?? 0) > 0 && (
                      <View style={styles.sizeGroup}>
                        <Text style={styles.selectedSectionHeading}>WHOLE LECHON SIZES</Text>
                        <View style={styles.wrapChips}>
                          {selectedCalendarDay.wholeSizeBreakdown!.map((entry) => (
                            <View
                              key={entry.sizeLabel}
                              style={[
                                styles.sizeBadge,
                                entry.isHeavyweight && styles.sizeBadgeHeavy,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.sizeBadgeText,
                                  entry.isHeavyweight && styles.sizeBadgeHeavyText,
                                ]}
                              >
                                {entry.count}× {entry.sizeLabel}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    )}
                    {(selectedCalendarDay.bellySizeBreakdown?.length ?? 0) > 0 && (
                      <View style={styles.sizeGroup}>
                        <Text style={[styles.selectedSectionHeading, styles.bellySectionHeading]}>
                          LECHON BELLY SIZES
                        </Text>
                        <View style={styles.wrapChips}>
                          {selectedCalendarDay.bellySizeBreakdown!.map((entry) => (
                            <View key={entry.sizeLabel} style={styles.sizeBadgeBelly}>
                              <Text style={styles.sizeBadgeBellyText}>
                                {entry.count}× {entry.sizeLabel}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    )}
                  </View>
                )}

                <View style={styles.selectedActionsRow}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.primaryActionBtn}
                    onPress={() => handleJumpToDaySlots(selectedCalendarDay.date)}
                  >
                    <Text style={styles.primaryActionBtnText}>View Day Slots →</Text>
                  </Pressable>
                  {onBookSlot && (
                    <Pressable
                      accessibilityRole="button"
                      style={styles.secondaryActionBtn}
                      onPress={() => onBookSlot({ date: selectedCalendarDay.date })}
                    >
                      <Text style={styles.secondaryActionBtnText}>+ Book This Date</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            ) : (
              calendarQuery.data && (
                <Text style={styles.tapHintText}>
                  Tap any date to view slot availability &amp; sizes.
                </Text>
              )
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  timeTbdNote: { color: '#92400E', fontSize: 11, fontWeight: '600' },
  screen: {
    flex: 1,
    backgroundColor: '#FAF6F4',
  },
  modeSwitcherWrap: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  modeSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#F5F5F4',
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 8,
  },
  modeBtnActive: {
    backgroundColor: '#1C1917',
  },
  modeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#57534E',
  },
  modeBtnTextActive: {
    color: '#FBBF24',
    fontWeight: '800',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 12,
    paddingBottom: 28,
  },
  sectionStack: {
    gap: 10,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    padding: 12,
    gap: 10,
  },
  dateBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stepBtn: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  stepBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#292524',
  },
  dateCenter: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  dateHeaderText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
    textAlign: 'center',
  },
  dateBadgesRow: {
    flexDirection: 'row',
    gap: 6,
  },
  peakBadge: {
    backgroundColor: '#FFE4E6',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  peakBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#9F1239',
  },
  halfDayBadge: {
    backgroundColor: '#FEF3C7',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  halfDayBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
  },
  chipsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  wrapChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  quickChip: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#E7E5E4',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickChipPeak: {
    backgroundColor: '#FFF1F2',
    borderColor: '#FECDD3',
  },
  quickChipActive: {
    backgroundColor: '#1C1917',
    borderColor: '#1C1917',
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  quickChipTextPeak: {
    color: '#9F1239',
  },
  quickChipTextActive: {
    color: '#FBBF24',
  },
  branchRow: {
    gap: 6,
    borderTopWidth: 1,
    borderTopColor: '#F5F5F4',
    paddingTop: 8,
  },
  subLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#57534E',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  branchChip: {
    backgroundColor: '#F5F5F4',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  branchChipActive: {
    backgroundColor: '#FEF3C7',
    borderColor: '#D97706',
  },
  branchChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  branchChipTextActive: {
    color: '#78350F',
    fontWeight: '800',
  },
  volumeStrip: {
    backgroundColor: '#1C1917',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  volumeMainText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FAF6F4',
  },
  volumeMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  pitLoadPill: {
    backgroundColor: '#292524',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  pitLoadPillFull: {
    backgroundColor: '#7F1D1D',
  },
  pitLoadPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FDE68A',
  },
  pitLoadPillTextFull: {
    color: '#FEE2E2',
  },
  zeroPitSummaryPill: {
    backgroundColor: '#134E4A',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  zeroPitSummaryText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#CCFBF1',
  },
  sizeFilterBlock: {
    gap: 6,
  },
  filterChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  filterChipActive: {
    backgroundColor: '#B45309',
    borderColor: '#B45309',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#292524',
  },
  filterChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  slotsList: {
    gap: 10,
  },
  slotCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D1FAE5',
    padding: 12,
    gap: 8,
  },
  slotCardLimited: {
    borderColor: '#FDE68A',
  },
  slotCardFull: {
    borderColor: '#FECACA',
  },
  slotCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  slotTitleWrap: {
    flex: 1,
    gap: 2,
  },
  slotTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1C1917',
  },
  slotRange: {
    fontSize: 11,
    fontWeight: '600',
    color: '#57534E',
  },
  slotActionsTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
  },
  statusOpen: {
    backgroundColor: '#D1FAE5',
    borderColor: '#6EE7B7',
  },
  statusLimited: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FCD34D',
  },
  statusFull: {
    backgroundColor: '#FEE2E2',
    borderColor: '#FCA5A5',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  statusOpenText: {
    color: '#065F46',
  },
  statusLimitedText: {
    color: '#92400E',
  },
  statusFullText: {
    color: '#991B1B',
  },
  bookBtn: {
    backgroundColor: '#1C1917',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  bookBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FBBF24',
  },
  slotPitsHeadline: {
    fontSize: 14,
  },
  slotPitsBold: {
    fontWeight: '900',
    color: '#1C1917',
  },
  slotPitsSub: {
    fontWeight: '600',
    color: '#57534E',
    fontSize: 12,
  },
  slotBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  ovenBadge: {
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  ovenBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#9A3412',
  },
  zeroPitBadge: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#5EEAD4',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  zeroPitBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#115E59',
  },
  fitBanner: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  fitBannerEmerald: {
    backgroundColor: '#ECFDF5',
    borderColor: '#6EE7B7',
  },
  fitBannerTeal: {
    backgroundColor: '#F0FDFA',
    borderColor: '#5EEAD4',
  },
  fitBannerAmber: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  fitBannerRed: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  fitBannerText: {
    fontSize: 12,
    fontWeight: '800',
  },
  fitBannerTextEmerald: {
    color: '#065F46',
  },
  fitBannerTextTeal: {
    color: '#115E59',
  },
  fitBannerTextAmber: {
    color: '#92400E',
  },
  fitBannerTextRed: {
    color: '#991B1B',
  },
  nextOpenHint: {
    fontSize: 12,
    fontWeight: '700',
    color: '#78350F',
  },
  collapseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  collapseTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1C1917',
  },
  collapseSub: {
    fontSize: 11,
    fontWeight: '700',
    color: '#78716C',
  },
  hourlyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  hourPill: {
    width: '23%',
    minWidth: 72,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 6,
    alignItems: 'center',
    gap: 1,
  },
  hourPillGreen: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  hourPillAmber: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  hourPillRed: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  hourLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#44403C',
  },
  hourCount: {
    fontSize: 12,
    fontWeight: '900',
  },
  hourCountGreen: {
    color: '#065F46',
  },
  hourCountAmber: {
    color: '#92400E',
  },
  hourCountRed: {
    color: '#991B1B',
  },
  hourDropCue: {
    fontSize: 10,
    fontWeight: '800',
    color: '#047857',
  },
  stateBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E7E5E4',
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  stateText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#57534E',
    textAlign: 'center',
  },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 16,
    alignItems: 'center',
    gap: 8,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#991B1B',
    textAlign: 'center',
  },
  retryBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#991B1B',
  },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  monthTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: '#1C1917',
  },
  monthBtns: {
    flexDirection: 'row',
    gap: 6,
  },
  monthTotalsStrip: {
    backgroundColor: '#F5F5F4',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  monthTotalsBold: {
    fontSize: 12,
    fontWeight: '800',
    color: '#1C1917',
  },
  monthTotalsSub: {
    fontSize: 11,
    fontWeight: '600',
    color: '#57534E',
  },
  calendarGridCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    overflow: 'hidden',
  },
  weekdayHeaderRow: {
    flexDirection: 'row',
    backgroundColor: '#F5F5F4',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
  },
  weekdayCell: {
    flex: 1,
    paddingVertical: 6,
    alignItems: 'center',
  },
  weekdayText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#44403C',
  },
  calendarWeekRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
  },
  calendarCell: {
    flex: 1,
    minWidth: 0,
    minHeight: 62,
    padding: 3,
    borderRightWidth: 1,
    borderRightColor: '#E7E5E4',
    gap: 2,
  },
  calendarCellEmpty: {
    backgroundColor: '#FAFAF9',
  },
  calendarCellSelected: {
    backgroundColor: '#FEF3C7',
    borderWidth: 2,
    borderColor: '#B45309',
  },
  cellTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
  },
  dayNumCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayNumToday: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#B45309',
  },
  dayNumText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1C1917',
  },
  dayNumTodayText: {
    fontWeight: '900',
  },
  cellPeakTag: {
    fontSize: 8,
    fontWeight: '900',
    color: '#9F1239',
    backgroundColor: '#FFE4E6',
    borderRadius: 4,
    paddingHorizontal: 2,
    overflow: 'hidden',
  },
  cellCountsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
  },
  cellWholePill: {
    backgroundColor: '#292524',
    borderRadius: 3,
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  cellWholeText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  cellBellyPill: {
    backgroundColor: '#115E59',
    borderRadius: 3,
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  cellBellyText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  cellFullPill: {
    borderRadius: 4,
    paddingHorizontal: 3,
    paddingVertical: 1,
    alignSelf: 'flex-start',
  },
  cellFullPillSolid: {
    backgroundColor: '#B91C1C',
  },
  cellFullPillSoft: {
    backgroundColor: '#FFE4E6',
  },
  cellFullText: {
    fontSize: 8,
    fontWeight: '900',
  },
  cellFullTextSolid: {
    color: '#FFFFFF',
  },
  cellFullTextSoft: {
    color: '#9F1239',
  },
  cellDraftText: {
    fontSize: 8,
    fontWeight: '700',
    color: '#57534E',
  },
  selectedDayCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D6D3D1',
    padding: 12,
    gap: 10,
  },
  selectedDayHeader: {
    borderBottomWidth: 1,
    borderBottomColor: '#E7E5E4',
    paddingBottom: 8,
    gap: 4,
  },
  selectedDayTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selectedDayTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#1C1917',
  },
  selectedDayMeta: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403C',
  },
  selectedSection: {
    gap: 8,
  },
  sizeGroup: {
    gap: 4,
  },
  selectedSectionHeading: {
    fontSize: 10,
    fontWeight: '900',
    color: '#57534E',
    letterSpacing: 0.4,
  },
  bellySectionHeading: {
    color: '#115E59',
  },
  calSlotChip: {
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  calSlotChipOpen: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  calSlotChipLimited: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
  },
  calSlotChipFull: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  calSlotChipText: {
    fontSize: 11,
    fontWeight: '800',
  },
  calSlotChipTextOpen: {
    color: '#065F46',
  },
  calSlotChipTextLimited: {
    color: '#92400E',
  },
  calSlotChipTextFull: {
    color: '#991B1B',
  },
  emptySizesText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#57534E',
  },
  sizeBadge: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D6D3D1',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  sizeBadgeHeavy: {
    backgroundColor: '#FFE4E6',
    borderColor: '#FDA4AF',
  },
  sizeBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1C1917',
  },
  sizeBadgeHeavyText: {
    fontWeight: '900',
    color: '#881337',
  },
  sizeBadgeBelly: {
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  sizeBadgeBellyText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#134E4A',
  },
  selectedActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 2,
  },
  primaryActionBtn: {
    backgroundColor: '#1C1917',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  primaryActionBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  secondaryActionBtn: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  secondaryActionBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#78350F',
  },
  tapHintText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#78716C',
    textAlign: 'center',
    paddingVertical: 6,
  },
});
