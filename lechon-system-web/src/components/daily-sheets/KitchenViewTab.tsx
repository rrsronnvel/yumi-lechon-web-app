import { useState } from "react";
import { useAssignHeadRider, useDailySheets, type RoastingScheduleItem, type ScheduleUndoEntry } from "@/hooks/useSchedules";
import { useRidersQuery } from "@/hooks/useRiders";
import { useUpdateOrderRiders } from "@/hooks/useLogistics";
import { RiderAssignmentDialog } from "@/components/ui/orders/RiderAssignmentDialog";
import { InlineScheduleEditorModal } from "./InlineScheduleEditorModal";
import { InlineRiderSelect, SplitRiderButton } from "./InlineRiderSelect";
import { DispatchExtrasBadge, DispatchHeadPill, DispatchSizeBadge } from "./DispatchSizeBadge";
import { getPoleColorPalette } from "@/utils/poleColorPalette";
import { Pencil } from "lucide-react";
import {
  sanitizeFreebiesSummary,
  formatPromoBadge,
  parsePromoCustomization,
  parsePromoSplits,
  PROMO_FREEBIE_ITEMS,
} from "@/utils/freebiesHelper";
import { sanitizeMojibake } from "@/utils/sanitizeDisplayText";
import { WalkInBadge } from "@/components/WalkInBadge";
import { isWalkInOrder } from "@/utils/walkIn";
import { countKitchenRoster, getKitchenRosterRows, groupRiderRoster, kitchenPoleKey, kitchenRowKey, rosterNeedsDownpayment, type RenderedKitchenRow } from "@/utils/dispatchRoster";
import { formatDispatchLocation } from "@/utils/fulfillmentAddress";
import { getHeadRider, namedRider, sameRider } from "@/utils/splitMoto";
import { formatCapacityTime } from "@/utils/kitchenCapacity";
import { readAuthState } from "@/services/authSession";
import { BellyPoleBadgeControl, BellyPolePickerControl, LockedPoleBadgeControl } from "./PolePairingControls";

interface KitchenViewTabProps {
  mode?: "edit" | "clean";
  selectedDate?: string;
  canEdit?: boolean;
  isOwner?: boolean;
  canAssignRiders?: boolean;
  branch?: string;
  rowStart?: number | null;
  rowEnd?: number | null;
  showFooter?: boolean;
  jumpTargets?: boolean;
  spotlightRows?: readonly string[];
  onPushUndo?: (entry: ScheduleUndoEntry) => void;
}

// Bulletproof Time Formatter
const formatTime = (timeString?: string) => {
  if (!timeString) return "-";

  try {
    if (timeString.length <= 8 && timeString.includes(":")) {
      const [hours, minutes] = timeString.split(":");
      const hourNum = parseInt(hours, 10);
      const ampm = hourNum >= 12 ? "PM" : "AM";
      const formattedHour = hourNum % 12 || 12;
      return `${formattedHour}:${minutes} ${ampm}`;
    }

    const dateObj = new Date(timeString);
    if (isNaN(dateObj.getTime())) return "Invalid";

    return dateObj.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "Error";
  }
};

const formatWeightDisplay = (weight?: string | null): string => {
  if (!weight || weight === "-") return "-";
  return weight
    .replace(/\s*kg\b/gi, "")
    .replace(/\.00\b/g, "")
    .replace(/\.0\b/g, "")
    .trim() || "-";
};

export function KitchenViewTab({
  mode = "edit",
  selectedDate,
  canEdit = true,
  isOwner,
  canAssignRiders = canEdit,
  branch,
  rowStart,
  rowEnd,
  showFooter = true,
  jumpTargets = false,
  spotlightRows,
  onPushUndo,
}: KitchenViewTabProps) {
  const storedRole = readAuthState().session?.user?.role;
  const resolvedIsOwner = isOwner ?? (canEdit && (!storedRole || storedRole === "Owner"));
  const { data: dailySheets, isLoading, isError } = useDailySheets(selectedDate);
  const [selectedItem, setSelectedItem] = useState<RoastingScheduleItem | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [riderOrderId, setRiderOrderId] = useState<number | null>(null);
  const { data: registeredRiders = [] } = useRidersQuery(mode === "edit" && canAssignRiders);
  const updateOrderRiders = useUpdateOrderRiders();
  const updateHeadRider = useAssignHeadRider();

  if (isLoading)
    return <div className="p-8 text-center text-muted-foreground font-medium">Loading roasting schedule...</div>;
  if (isError)
    return <div className="p-8 text-center text-red-500 font-medium">Failed to load roasting schedule.</div>;

  const renderedRows = getKitchenRosterRows(dailySheets?.items ?? [], branch);
  const rawRoster = renderedRows.map(({ item }) => item);
  if (rawRoster.length === 0)
    return <div className="p-8 text-center text-muted-foreground">No orders scheduled for the selected date.</div>;
  const totals = countKitchenRoster(rawRoster);
  const wholeHeadsByOrder = new Map(groupRiderRoster(rawRoster).map(({ orderId, wholeLechonQty }) => [orderId, wholeLechonQty]));
  const registeredOptions = [
    { name: "", label: "Unassigned" },
    ...registeredRiders.filter((rider) => rider.isActive).map((rider) => ({ name: rider.fullName })),
  ];

  // Dynamic Chronological Priority Sorting for scheduled items:
  // - Roast items sort chronologically by Salang time with locked bellies placed directly under their Host.
  // - Non-lechon items sort at the bottom by RiderDepartureTime.
  const visibleRows =
    rowStart != null && rowEnd != null
      ? renderedRows.slice(rowStart, rowEnd)
      : renderedRows;
  const rowIndexOffset = rowStart ?? 0;
  const sortedScheduledOrders = rawRoster;
  const effectiveScheduleDate =
    selectedDate || dailySheets?.targetDate || rawRoster[0]?.targetDeliveryTime?.slice(0, 10) || "";

  const handleCellClick = (item: RoastingScheduleItem) => {
    if (mode === "clean" || !canEdit) return;
    setSelectedItem(item);
    setIsEditorOpen(true);
  };

  const isClean = mode === "clean";
  const isEdit = mode === "edit" && canEdit;

  const renderKitchenRow = (
    row: RenderedKitchenRow,
    priorityNode: React.ReactNode,
    globalRowIndex: number
  ) => {
    const { item, pairedHostPriority, pairedBellyPriority, isLockedHost, isLockedBelly, bellyPolePosition } = row;
    const isLockedPoleRow = Boolean((isLockedHost || isLockedBelly) && item.piggybackLink);
    const isBellyPoleRow = Boolean(item.bellyPoleGroup && bellyPolePosition);
    const activePoleLabel = item.piggybackLink?.poleLabel ?? item.bellyPoleGroup?.poleLabel ?? null;
    const isSqueezePole = Boolean(item.bellyPoleGroup?.isSqueeze);
    const polePalette =
      isLockedPoleRow || isBellyPoleRow
        ? getPoleColorPalette(activePoleLabel, { isSqueeze: isSqueezePole })
        : null;
    const isFirstInPole = isLockedHost || bellyPolePosition === "first";
    const isMiddleInPole = bellyPolePosition === "middle";
    const isLastInPole = isLockedBelly || bellyPolePosition === "last";
    const rowCellStyle = (edge?: "left" | "right"): React.CSSProperties | undefined => {
      if (!polePalette) return undefined;
      return {
        borderTop: isFirstInPole ? `2px solid ${polePalette.hex}` : `1.5px dashed ${polePalette.seamHex}`,
        borderBottom: isLastInPole ? `2px solid ${polePalette.hex}` : `1.5px dashed ${polePalette.seamHex}`,
        ...(edge === "left" ? { borderLeft: `6px solid ${polePalette.hex}` } : {}),
        ...(edge === "right" ? { borderRight: `2px solid ${polePalette.hex}` } : {}),
      };
    };
    const hasTahi = !!item.tahiStartTime;
    const isTimeTbd = !item.riderDepartureTime && !item.targetDeliveryTime;
    const displayTahiTime = item.piggybackLink?.syncedTahiTime ?? item.bellyPoleGroup?.syncedTahiTime ?? item.tahiStartTime;
    const displaySalangTime = item.piggybackLink?.syncedSalangTime ?? item.bellyPoleGroup?.syncedSalangTime ?? item.salangStartTime;
    const editableCellClass = isEdit && hasTahi && !isTimeTbd
      ? "cursor-pointer transition-colors hover:bg-amber-100/70 group"
      : "";
    const freebiesSummary = sanitizeFreebiesSummary(item.freebiesSummary);
    const promoCustomization = parsePromoCustomization(item.freebiesConfigJson);
    const promoSplits = parsePromoSplits(item.freebiesConfigJson);
    const isDiscountPromo =
      item.promoPackageCode === "DEC_OPT3_LESS_2K" ||
      item.promoPackageCode === "REGULAR_LESS_2K" ||
      (promoSplits.length > 0 && promoSplits.every((r) => r.discountAmount > 0)) ||
      (Boolean(item.promoPackageCode) &&
        promoSplits.length === 0 &&
        /sarsa\s*only|no\s*whole\s*lechon\s*freebies/i.test(freebiesSummary || ""));
    const promoBadge = formatPromoBadge(
      item.promoPackageCode,
      item.promoPackageLabel,
      promoCustomization.customized,
      isDiscountPromo ? 2000 : 0,
    );
    const sanitizedRemarks = sanitizeMojibake(item.remarks);
    const sizeName = item.size || item.categoryName || "-";
    const minW = Number(item.minimumWeightKg ?? item.minWeight ?? 0);
    const displayWeight = minW > 0
      ? formatWeightDisplay(item.customWeightDisplay || item.weightRange || item.weight)
      : "-";
    const isWalkIn = isWalkInOrder(item);
    const needsDpConfirmation = rosterNeedsDownpayment(item);

    const isStorePickup =
      item.fulfillment === 0 ||
      item.fulfillmentType === "Pickup" ||
      item.fulfillmentType === 0 ||
      item.deliveryMethod === "Pickup" ||
      item.deliveryMethod === "Store Pickup" ||
      item.riderName === "Store Pickup";

    const isLalamove =
      item.fulfillment === 2 ||
      item.fulfillmentType === "Lalamove" ||
      item.fulfillmentType === 2 ||
      item.deliveryMethod === "Lalamove" ||
      item.riderName === "Lalamove" ||
      item.riderName === "Lalamove Courier";
    const orderId = item.orderId;
    const reference = item.orderReference || String(orderId ?? item.id);
    const lead = namedRider(item.riderName);
    const support = namedRider(item.supportRiderName);
    const headRider = getHeadRider(item);
    const editRiders = mode === "edit" && canAssignRiders && !isStorePickup && !isLalamove;
    const isWholeHead = hasTahi && !isTimeTbd && minW > 0 && !item.isBelly && !/belly/i.test(item.categoryName || item.size || "");
    const piggybackHosts = item.suggestedPiggybackHosts
      ?? (item.suggestedPiggybackHost ? [item.suggestedPiggybackHost] : []);
    const candidates = item.piggybackCandidates ?? [];
    const bellyCandidates = item.bellyPoleCandidates ?? [];
    const hasLockedLink = Boolean(item.piggybackLink);
    const hasBellyGroup = Boolean(item.bellyPoleGroup);
    const showEditPicker =
      isEdit &&
      Boolean(item.isBelly) &&
      !hasLockedLink &&
      !hasBellyGroup &&
      (candidates.length > 0 || bellyCandidates.length > 0 || Boolean(item.isBellyAutoGroupOptedOut));
    const showLegacyAdvisory =
      !isClean &&
      !hasLockedLink &&
      !hasBellyGroup &&
      !item.isStandaloneBelly &&
      !showEditPicker &&
      piggybackHosts.length > 0;
    const locationDisplay = formatDispatchLocation(item.location, isStorePickup, "Store Counter");
    const editHead = Boolean(lead && support && isWholeHead);
    const showSplit = editRiders && Boolean(support || (wholeHeadsByOrder.get(orderId) ?? 0) > 2);
    const openOrderRiders = () => setRiderOrderId(orderId ?? null);
    const riderDisplay = (
      <>
        <span className={headRider.name ? "break-words text-blue-800 font-bold" : "text-slate-500 italic font-normal"}>{headRider.name || "Unassigned"}</span>
        {support && headRider.role && (
          <span className={`rounded border px-1.5 py-0.5 text-[9px] font-black ${headRider.role === "Backup" ? "border-amber-300 bg-amber-100 text-amber-950" : "border-blue-200 bg-blue-50 text-blue-900"}`}>{headRider.role}</span>
        )}
      </>
    );

    const rowKey = kitchenRowKey(item);
    const jumpTarget = mode === "edit" && jumpTargets;
    const spotlight = jumpTarget && spotlightRows?.includes(rowKey);
    return (
      <tr
        key={rowKey}
        tabIndex={jumpTarget ? -1 : undefined}
        data-kitchen-row={jumpTarget ? rowKey : undefined}
        data-capacity-spotlight={spotlight ? "" : undefined}
        data-export-row-index={globalRowIndex}
        data-export-group-key={kitchenPoleKey(row)}
        style={polePalette ? { backgroundColor: polePalette.tintBgHex } : undefined}
        className={`${
          polePalette
            ? ""
            : needsDpConfirmation
            ? "bg-amber-50 border-l-4 border-l-amber-500"
            : isWalkIn && isEdit
            ? "bg-indigo-50/40"
            : "even:bg-slate-50 odd:bg-white"
        } text-slate-900 hover:bg-amber-50/40`}
      >
        {/* 1. No. */}
        <td
          style={rowCellStyle("left")}
          className="px-2 py-2 text-center text-slate-800 border-r border-slate-300 text-xs min-w-[115px] whitespace-nowrap font-mono font-bold"
        >
          #{item.orderReference || item.orderId || item.id}
        </td>

        {/* 2. Tahi */}
        <td
          style={rowCellStyle()}
          onClick={() => hasTahi && !isTimeTbd && handleCellClick(item)}
          className={`min-w-[96px] px-3 py-2.5 text-center font-black text-red-600 text-xs sm:text-[13px] border-r border-slate-300 whitespace-nowrap ${editableCellClass}`}
          title={isEdit && hasTahi && !isTimeTbd ? "Click to override production timings" : undefined}
        >
          {isTimeTbd ? (
            <span className="text-stone-400 font-semibold">—</span>
          ) : (
            <div className="flex items-center justify-center gap-1">
              <span>{formatTime(displayTahiTime)}</span>
              {isEdit && hasTahi && (
                <Pencil className="w-2.5 h-2.5 text-amber-600 opacity-40 group-hover:opacity-100 shrink-0" />
              )}
            </div>
          )}
        </td>

        {/* 3. Salang */}
        <td
          style={rowCellStyle()}
          onClick={() => hasTahi && !isTimeTbd && handleCellClick(item)}
          className={`min-w-[96px] px-3 py-2.5 text-center font-extrabold text-slate-900 text-xs sm:text-[13px] border-r border-slate-300 whitespace-nowrap ${editableCellClass}`}
          title={isEdit && hasTahi && !isTimeTbd ? "Click to override production timings" : undefined}
        >
          {isTimeTbd ? (
            <span className="text-stone-400 font-semibold">—</span>
          ) : (
            <div className="flex items-center justify-center gap-1">
              <span>{formatTime(displaySalangTime)}</span>
              {isEdit && hasTahi && (
                <Pencil className="w-2.5 h-2.5 text-amber-600 opacity-40 group-hover:opacity-100 shrink-0" />
              )}
            </div>
          )}
        </td>

        {/* 4. Priority */}
        <td
          style={{ ...(rowCellStyle() ?? {}), ...(polePalette ? { position: "relative" } : {}) }}
          className={`${polePalette ? "pl-5 pr-1.5" : "px-1.5"} py-2 text-center font-black border-r border-slate-300 whitespace-nowrap`}
        >
          {polePalette && isFirstInPole && (
            <div
              aria-hidden="true"
              data-pole-connector="host"
              className="pointer-events-none absolute inset-y-0 left-1.5 w-3"
            >
              <span
                className="absolute bottom-[-1px] left-0 top-1/2 w-[2.5px]"
                style={{ backgroundColor: polePalette.hex }}
              />
              <svg
                width="12"
                height="10"
                viewBox="0 0 12 10"
                className="absolute left-0 overflow-visible"
                style={{ top: "calc(50% - 1.25px)" }}
              >
                <path
                  d="M 1.25 10 L 1.25 1.25 L 12 1.25"
                  fill="none"
                  stroke={polePalette.hex}
                  strokeWidth="2.5"
                  strokeLinecap="square"
                />
              </svg>
            </div>
          )}
          {polePalette && isMiddleInPole && (
            <div
              aria-hidden="true"
              data-pole-connector="middle"
              className="pointer-events-none absolute inset-y-0 left-1.5 w-4"
            >
              <span
                className="absolute bottom-[-1px] left-0 top-[-1px] w-[2.5px]"
                style={{ backgroundColor: polePalette.hex }}
              />
              <svg
                width="15"
                height="12"
                viewBox="0 0 15 12"
                className="absolute left-0 top-1/2 -translate-y-1/2 overflow-visible"
              >
                <path
                  d="M 1.25 0 V 12 M 1.25 6 H 10"
                  fill="none"
                  stroke={polePalette.hex}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
                <polygon points="9,2.5 14.5,6 9,9.5" fill={polePalette.hex} />
              </svg>
            </div>
          )}
          {polePalette && isLastInPole && (
            <div
              aria-hidden="true"
              data-pole-connector="belly"
              className="pointer-events-none absolute inset-y-0 left-1.5 w-4"
            >
              <span
                className="absolute left-0 top-[-1px] w-[2.5px]"
                style={{ height: "calc(50% + 1px)", backgroundColor: polePalette.hex }}
              />
              <svg
                width="15"
                height="12"
                viewBox="0 0 15 12"
                className="absolute left-0 top-1/2 -translate-y-1/2 overflow-visible"
              >
                <path
                  d="M 1.25 0 V 6 H 10"
                  fill="none"
                  stroke={polePalette.hex}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
                <polygon points="9,2.5 14.5,6 9,9.5" fill={polePalette.hex} />
              </svg>
            </div>
          )}
          {priorityNode}
        </td>

        {/* 5. Size */}
        <td
          style={rowCellStyle()}
          className="px-1 py-2 text-center font-bold text-slate-800 border-r border-slate-300 break-words whitespace-normal leading-tight text-xs"
        >
          <div>
            {item.isBelly && (item.quantity ?? 1) > 1 && (item.unitTotal ?? 1) <= 1 && (
              <span className="mr-1 rounded bg-amber-100 px-1 font-black text-amber-950">{item.quantity}x</span>
            )}
            {item.isNonLechon ? <DispatchExtrasBadge /> : /lamang-loob|raw innards/i.test(sizeName) ? (
              <span className="leading-tight block">
                Raw Innards
                <span className="text-[10px] block text-stone-500 font-normal">(Lamang-Loob)</span>
              </span>
            ) : (
              <DispatchSizeBadge name={sizeName} />
            )}
          </div>
          {item.unitTotal && item.unitTotal > 1 && (
            <div className="mt-0.5"><DispatchHeadPill index={item.unitIndex ?? 1} total={item.unitTotal} isBelly={Boolean(item.isBelly)} /></div>
          )}
          {item.piggybackLink && (
            <LockedPoleBadgeControl
              link={item.piggybackLink}
              isHost={!item.isBelly}
              isEdit={isEdit}
              hostPriority={pairedHostPriority}
              bellyPriority={pairedBellyPriority}
            />
          )}
          {item.bellyPoleGroup && (
            <BellyPoleBadgeControl
              item={item}
              group={item.bellyPoleGroup}
              scheduleDate={effectiveScheduleDate}
              isEdit={isEdit}
              isOwner={resolvedIsOwner}
            />
          )}
          {showEditPicker && (
            <BellyPolePickerControl
              item={item}
              scheduleDate={effectiveScheduleDate}
              candidates={candidates}
              bellyCandidates={bellyCandidates}
              isOwner={resolvedIsOwner}
            />
          )}
          {showLegacyAdvisory && piggybackHosts.map((host) => (
            <div key={`${host.hostOrderReference}-${host.priorityLabel}`} className="mt-1">
              <span
                className="inline-block rounded border border-teal-300 bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold leading-tight text-teal-950"
                title={`#${host.hostOrderReference} · ${host.hostCustomerName}`}
              >
                🔗 Share Pit w/ {host.priorityLabel} ({host.hostSize} · {formatCapacityTime(host.hostSalangTime, true)} Salang)
              </span>
            </div>
          ))}
          {item.bookedSizeName && mode !== "clean" && (
            <div className="text-[8px] font-semibold text-indigo-700">🔄 booked {item.bookedSizeName}</div>
          )}
        </td>

        {/* 6. Weight */}
        <td
          style={rowCellStyle()}
          onClick={() => isEdit && minW > 0 && handleCellClick(item)}
          className={`px-1.5 py-2 text-center font-medium text-slate-700 border-r border-slate-300 whitespace-nowrap text-[11px] ${isEdit && minW > 0 ? "cursor-pointer hover:bg-amber-100/70" : ""}`}
          title={isEdit ? "Click to set a screenshot/pit target weight" : undefined}
        >
          <span className={item.customWeightDisplay && mode !== "clean" ? "border-b border-dotted border-amber-600" : ""}>
            {displayWeight}
          </span>
        </td>

        {/* 7. Departure / Pickup Time */}
        <td
          style={rowCellStyle()}
          onClick={() => hasTahi && !isTimeTbd && handleCellClick(item)}
          className={`min-w-[96px] px-3 py-2.5 text-center font-mono font-bold text-amber-900 text-xs sm:text-[13px] border-r border-slate-300 whitespace-nowrap ${editableCellClass}`}
          title={isEdit && hasTahi && !isTimeTbd ? "Click to override departure or production timings" : undefined}
        >
          {isTimeTbd ? (
            <span className="bg-amber-100 text-amber-900 border border-amber-300 font-bold px-1.5 py-0.5 rounded text-[10.5px] whitespace-nowrap inline-flex items-center justify-center leading-none">
              ⏳ Time TBD
            </span>
          ) : (
            <div className="flex items-center justify-center gap-1">
              <span>{formatTime(item.riderDepartureTime ?? item.targetDeliveryTime)}</span>
              {isEdit && hasTahi && (
                <Pencil className="w-2.5 h-2.5 text-amber-600 opacity-40 group-hover:opacity-100 shrink-0" />
              )}
            </div>
          )}
        </td>

        {/* 8. Customer Name */}
        <td
          style={rowCellStyle()}
          className="px-1.5 py-2 font-bold text-slate-900 border-r border-slate-300 break-words leading-tight"
        >
          <div className="flex flex-wrap items-center gap-1">
            <span>{item.customerName || "-"}</span>
            <WalkInBadge
              source={item.source}
              customerName={item.customerName}
              facebookName={item.facebookName}
              clean={!isEdit}
            />
            {needsDpConfirmation && (
              <span className="rounded border border-amber-500 bg-amber-100 px-1.5 py-0.5 text-[9px] font-black text-amber-950">
                [⚠️ NO DP - CONFIRM FIRST]
              </span>
            )}
          </div>
          {item.facebookName &&
            item.facebookName.toLocaleLowerCase() !== item.customerName?.toLocaleLowerCase() && (
              <div className="mt-0.5 text-[9px] font-semibold text-slate-500">
                {item.facebookName}
              </div>
            )}
        </td>

        {/* 9. Remarks */}
        <td
          style={rowCellStyle()}
          onClick={() => hasTahi && !isTimeTbd && handleCellClick(item)}
          className={`px-1.5 py-2 text-slate-800 border-r border-slate-300 text-[10.5px] sm:text-[11px] font-medium leading-tight break-words ${editableCellClass}`}
          title={[promoBadge, freebiesSummary && freebiesSummary !== promoBadge ? freebiesSummary : null, sanitizedRemarks].filter(Boolean).join(" • ") || undefined}
        >
          <div className="flex items-start justify-between gap-1">
            <div className="space-y-1">
              {promoBadge && (
                <span
                  className={`inline-flex rounded-full border px-1.5 py-0.5 text-[9px] font-bold ${
                    isDiscountPromo
                      ? "bg-rose-100 text-rose-800 border-rose-300"
                      : promoSplits.length > 0
                        ? "bg-amber-100 text-amber-950 border-amber-300"
                        : "bg-emerald-100 text-emerald-800 border-emerald-300"
                  }`}
                >
                  {promoBadge}
                </span>
              )}
              {promoSplits.length > 0 && (
                <span className="flex flex-wrap gap-1">
                  {promoSplits.map((split, idx) => (
                    <span
                      key={`${split.promoPackageCode}-${idx}`}
                      className={`inline-flex rounded border px-1 py-0.5 text-[8.5px] font-bold ${
                        isClean
                          ? split.discountAmount > 0
                            ? "border-black bg-rose-50 text-black"
                            : "border-black bg-emerald-50 text-black"
                          : split.discountAmount > 0
                            ? "border-rose-300 bg-rose-50 text-rose-900"
                            : "border-emerald-300 bg-emerald-50 text-emerald-900"
                      }`}
                    >
                      {split.pigCount}× {split.promoPackageLabel || split.promoPackageCode}
                      {split.rawInnards ? " • 🥩 Raw" : ""}
                    </span>
                  ))}
                </span>
              )}
              {promoCustomization.customized && promoSplits.length === 0 && (
                <span className="flex flex-wrap gap-0.5">
                  {PROMO_FREEBIE_ITEMS.filter((name) => (promoCustomization.counts[name] ?? 0) > 0).map((name) => (
                    <span key={name} className="inline-flex rounded border border-violet-200 bg-violet-50 px-1 py-0.5 text-[8px] font-semibold text-violet-900">
                      {promoCustomization.counts[name]}x {name}
                    </span>
                  ))}
                </span>
              )}
              {freebiesSummary && freebiesSummary !== promoBadge && (
                <span
                  className={`inline-flex rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${
                    freebiesSummary.includes("🚫 No")
                      ? "bg-rose-100 text-rose-800 border-rose-300"
                      : freebiesSummary.includes("Raw Innards") ||
                          freebiesSummary.includes(":")
                        ? "bg-amber-100 text-amber-900 border-amber-300"
                        : "bg-emerald-100 text-emerald-800 border-emerald-300"
                  }`}
                >
                  {freebiesSummary}
                </span>
              )}
              <span className="block break-words">{sanitizedRemarks || "-"}</span>
            </div>
            {isEdit && hasTahi && !isTimeTbd && (
              <Pencil className="w-2.5 h-2.5 text-amber-600 opacity-40 group-hover:opacity-100 shrink-0 mt-0.5" />
            )}
          </div>
        </td>

        {/* 10. Location */}
        <td
          style={rowCellStyle()}
          className="px-1.5 py-2 text-slate-800 border-r border-slate-300 text-[10.5px] sm:text-[11px] font-medium leading-tight break-words"
          title={locationDisplay.isMissing ? "Missing delivery address" : locationDisplay.text}
        >
          <div className={locationDisplay.isMissing ? "italic text-amber-800 font-semibold" : undefined}>
            {locationDisplay.text}
          </div>
          {item.landmark && (
            <div className="text-[9.5px] text-amber-800 font-semibold mt-0.5">
              🧭 {item.landmark}
            </div>
          )}
        </td>

        {/* 11. Add-ons */}
        <td
          style={rowCellStyle()}
          className="px-1.5 py-2 text-center text-slate-700 border-r border-slate-300 text-[11px] font-medium break-words"
        >
          {item.addOns || "-"}
        </td>

        {/* 12. Delivery Time */}
        <td
          style={rowCellStyle()}
          className="min-w-[96px] px-3 py-2.5 text-center font-bold text-slate-900 text-xs sm:text-[13px] border-r border-slate-300 whitespace-nowrap"
        >
          {isTimeTbd ? (
            <span className="text-stone-400 font-semibold">—</span>
          ) : (
            formatTime(item.targetDeliveryTime)
          )}
        </td>

        {/* 13. Rider Name */}
        <td
          style={rowCellStyle("right")}
          className="px-1 py-2 text-center text-[11px] font-bold border-r border-slate-300"
        >
          <div className="flex min-w-0 flex-col items-center gap-1">
            {isStorePickup ? (
              <span className="bg-amber-50 text-amber-900 border border-amber-300 px-1.5 py-0.5 rounded text-[10.5px] font-bold whitespace-nowrap inline-flex items-center justify-center leading-none">
                🏪 Store Pickup
              </span>
            ) : isLalamove ? (
              <span className="bg-orange-50 text-orange-800 border border-orange-300 px-1.5 py-0.5 rounded text-[10.5px] font-bold whitespace-nowrap inline-flex items-center justify-center leading-none">
                📦 Lalamove
              </span>
            ) : editRiders && orderId && (!support || editHead) ? (
              <InlineRiderSelect
                label={`Assign rider for order ${reference}, head ${item.unitIndex ?? 1}`}
                current={editHead ? headRider.name : lead}
                options={editHead ? [{ name: lead, label: `${lead} (Lead)` }, { name: support, label: `${support} (Backup)` }] : registeredOptions}
                disabled={editHead ? updateHeadRider.isPending : updateOrderRiders.isPending && updateOrderRiders.variables?.orderId === orderId}
                editLabel={editHead ? "⚙️ Edit Order Riders / Split..." : "⚙️ Split / Custom Rider..."}
                onEditOrder={openOrderRiders}
                onSelect={(name) => editHead
                  ? updateHeadRider.mutateAsync({ scheduleId: item.id, assignedRiderName: sameRider(name, lead) ? null : name })
                  : updateOrderRiders.mutateAsync({ orderId, riderName: name })}
              />
            ) : <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">{riderDisplay}</div>}
            {showSplit && orderId && <SplitRiderButton hasSupport={Boolean(support)} reference={reference} onClick={openOrderRiders} />}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-3 w-full">
      {/* 100% Zero-Scroll Table Container */}
      <div className={`w-full overflow-x-auto rounded-md border-2 border-black ${mode === "clean" ? "no-scrollbar" : ""} print:overflow-visible bg-white shadow-xs`}>
        <table className={`w-full table-fixed border-collapse text-left text-xs ${mode === "clean" ? "min-w-[960px]" : "min-w-[1100px]"}`}>
          {/* Proportional Column Allocation: Total = 100%, No Horizontal Overflow */}
          <colgroup>
            <col className="w-[8%] min-w-[115px]" />{/* 1. No. */}
            <col className="w-[5.5%] min-w-[96px]" />{/* 2. Tahi */}
            <col className="w-[5.5%] min-w-[96px]" />{/* 3. Salang */}
            <col className={mode === "clean" ? "w-[6.5%] min-w-[82px]" : "w-[6%] min-w-[68px]"} />{/* 4. Priority */}
            <col className="w-[9.5%] min-w-[96px]" />{/* 5. Size and head badge */}
            <col className="w-[4.5%]" />{/* 6. Weight */}
            <col className="w-[10%] min-w-[104px]" />{/* 7. Departure / Pickup */}
            <col className="w-[9%]" />{/* 8. Customer Name */}
            <col className="w-[10%]" />{/* 9. Remarks */}
            <col className="w-[8.5%]" />{/* 10. Location */}
            <col className="w-[4%]" />{/* 11. Add-ons */}
            <col className="w-[5.5%] min-w-[96px]" />{/* 12. Delivery Time */}
            <col className="w-[14%] min-w-[123px]" />{/* 13. Rider Name */}
          </colgroup>

          {/* High-Contrast Bold Table Header */}
          <thead data-export-thead="true" className="bg-black text-white">
            <tr className="border-b-2 border-black">
              <th className="px-2 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700 min-w-[115px] whitespace-nowrap font-mono font-bold">No.</th>
              <th className="min-w-[96px] whitespace-nowrap px-3 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700 bg-red-950 text-red-300">Tahi</th>
              <th className="min-w-[96px] whitespace-nowrap px-3 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Salang</th>
              <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Priority</th>
              <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700 whitespace-nowrap">Size</th>
              <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Weight</th>
              <th scope="col" className="min-w-[104px] whitespace-normal px-1.5 py-2.5 text-center font-black uppercase leading-tight text-[11px] border-r border-slate-700 bg-amber-950 text-amber-300">Departure /<br />Pickup</th>
              <th className="px-1.5 py-2.5 text-left font-black uppercase text-[11px] border-r border-slate-700">Customer</th>
              <th className="px-1.5 py-2.5 text-left font-black uppercase text-[11px] border-r border-slate-700">Remarks</th>
              <th className="px-1.5 py-2.5 text-left font-black uppercase text-[11px] border-r border-slate-700">Location</th>
              <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Add-ons</th>
              <th className="min-w-[96px] whitespace-nowrap px-3 py-2.5 text-center font-black uppercase text-[11px] border-r border-slate-700">Delivery</th>
              <th className="px-1.5 py-2.5 text-center font-black uppercase text-[11px]">Rider</th>
            </tr>
          </thead>

          {/* Table Body */}
          <tbody className="divide-y divide-slate-300 bg-white">
            {visibleRows.map((row, localIndex) => {
              const globalRowIndex = rowIndexOffset + localIndex;
              const { item, priority, isEarlyHostMod } = row;
              const hasTahi = !!item.tahiStartTime;
              const showModBadge = Boolean(item.isManualOverride || isEarlyHostMod);
              const priorityNode = hasTahi && priority !== null ? (
                isEdit ? (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-black text-[11px]">
                    P{priority}
                    {showModBadge && (
                      <span
                        className="bg-amber-600 text-white rounded text-[8px] px-1 font-bold"
                        title={isEarlyHostMod ? "Host started early for steel-pole pairing" : "Manual override active"}
                      >
                        MOD
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-black text-slate-900 text-[11px] sm:text-xs">
                    Priority {priority}
                    {isEarlyHostMod && (
                      <span className="rounded bg-amber-600 px-1 text-[8px] font-bold text-white">MOD</span>
                    )}
                  </span>
                )
              ) : (
                <span className="font-bold text-slate-400 text-xs">-</span>
              );

              return renderKitchenRow(row, priorityNode, globalRowIndex);
            })}
          </tbody>

          {/* Clean High-Contrast Footer Summary */}
          {showFooter && (
            <tfoot data-export-tfoot="true" className="bg-slate-100 border-t-2 border-black font-semibold text-slate-900 text-[11px]">
              <tr>
                <td colSpan={4} className="px-3 py-2.5 text-left font-black uppercase tracking-wider border-r border-slate-300">
                  <div>Total Roasts / Heads: {totals.heads}</div>
                  <div>Orders: {totals.orders}</div>
                </td>
                <td colSpan={6} className="px-3 py-2.5 text-left font-bold border-r border-slate-300">
                  First Tahi: <span className="text-red-700 font-black">{formatTime(
                    sortedScheduledOrders
                      .map((r) => r.tahiStartTime)
                      .filter((v): v is string => Boolean(v))
                      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0],
                  )}</span>
                  <span className="mx-2 text-slate-400">|</span>
                  First Salang: <span className="text-black font-black">{formatTime(
                    sortedScheduledOrders
                      .map((r) => r.salangStartTime)
                      .filter((v): v is string => Boolean(v))
                      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0],
                  )}</span>
                </td>
                <td colSpan={3} className="px-3 py-2.5 text-right font-black uppercase text-slate-700">
                  YUMI LECHON KITCHEN
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Inline Schedule Override Modal */}
      <InlineScheduleEditorModal
        item={selectedItem}
        open={isEditorOpen}
        onOpenChange={setIsEditorOpen}
        editHead
        allRows={renderedRows}
        onPushUndo={onPushUndo}
      />
      {riderOrderId && <RiderAssignmentDialog orderId={riderOrderId} onClose={() => setRiderOrderId(null)} />}
    </div>
  );
}

export default KitchenViewTab;
