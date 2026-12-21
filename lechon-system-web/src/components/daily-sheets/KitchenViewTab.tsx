import { hasRole, roleAccess } from "@/utils/roles";
import { memo, useCallback, useMemo, useState } from "react";
import { useAssignHeadRider, useDailySheets, type RoastingScheduleItem, type ScheduleUndoEntry } from "@/hooks/useSchedules";
import { useRidersQuery } from "@/hooks/useRiders";
import { useUpdateOrderRiders } from "@/hooks/useLogistics";
import { RiderAssignmentDialog } from "@/components/ui/orders/RiderAssignmentDialog";
import { InlineScheduleEditorModal } from "./InlineScheduleEditorModal";
import { InlineRiderSelect, SplitRiderButton } from "./InlineRiderSelect";
import { DispatchExtrasBadge, DispatchHeadPill, DispatchSizeBadge } from "./DispatchSizeBadge";
import { getPoleColorPalette } from "@/utils/poleColorPalette";
import { Pencil } from "lucide-react";
import { WalkInBadge } from "@/components/WalkInBadge";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import { isWalkInOrder } from "@/utils/walkIn";
import { countKitchenRoster, getKitchenRosterRows, groupRiderRoster, kitchenPoleKey, kitchenRowKey, rosterNeedsDownpayment, type RenderedKitchenRow } from "@/utils/dispatchRoster";
import { canSplitMoto, getHeadRider, namedRider, sameRider } from "@/utils/splitMoto";
import { formatCapacityTime } from "@/utils/kitchenCapacity";
import { readAuthState } from "@/services/authSession";
import { BellyPoleBadgeControl, BellyPolePickerControl, LockedPoleBadgeControl } from "./PolePairingControls";
import { CookingStationControls } from "./CookingStationButton";
import {
  DispatchKitchenTable, DispatchRemarksCell, DispatchLocationCell, DispatchFulfillmentBadge,
} from "./DispatchKitchenTable";
import { dispatchEditableCellClass, formatDispatchTime, formatDispatchWeight, getDispatchFulfillment } from "./dispatchTableFormatting";
import type { CapacityBlock } from "@/hooks/useKitchenCapacity";

interface KitchenViewTabProps {
  mode?: "edit" | "clean";
  selectedDate?: string;
  canEdit?: boolean;
  isOwner?: boolean;
  canAssignRiders?: boolean;
  riderOnly?: boolean;
  branch?: string;
  rowStart?: number | null;
  rowEnd?: number | null;
  showFooter?: boolean;
  jumpTargets?: boolean;
  ovenWaves?: CapacityBlock[];
  spotlightRows?: readonly string[];
  onPushUndo?: (entry: ScheduleUndoEntry) => void;
}

export function KitchenViewTab({
  mode = "edit",
  selectedDate,
  canEdit = true,
  isOwner,
  canAssignRiders = canEdit,
  riderOnly = false,
  branch,
  rowStart,
  rowEnd,
  showFooter = true,
  jumpTargets = false,
  ovenWaves,
  spotlightRows,
  onPushUndo,
}: KitchenViewTabProps) {
  const storedRole = readAuthState().session?.user?.role;
  const resolvedIsOwner = isOwner ?? (canEdit && (!storedRole || hasRole(storedRole, roleAccess.owner)));
  const { data: dailySheets, isLoading, isError } = useDailySheets(selectedDate);
  const [selectedItem, setSelectedItem] = useState<RoastingScheduleItem | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [riderOrderId, setRiderOrderId] = useState<number | null>(null);
  const { data: registeredRiders } = useRidersQuery(mode === "edit" && canAssignRiders);
  const updateOrderRiders = useUpdateOrderRiders();
  const updateHeadRider = useAssignHeadRider();

  const renderedRows = useMemo(() => getKitchenRosterRows(dailySheets?.items ?? [], branch), [dailySheets?.items, branch]);
  const { totals, firstTahi, firstSalang } = useMemo(() => {
    const roster = renderedRows.map(({ item }) => item);
    const earliest = (key: "tahiStartTime" | "salangStartTime") => roster
      .map((item) => item[key]).filter(Boolean)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    return {
      totals: countKitchenRoster(roster),
      firstTahi: earliest("tahiStartTime"),
      firstSalang: earliest("salangStartTime"),
    };
  }, [renderedRows]);
  const { wholeHeadsByOrder, secondHeads } = useMemo(() => {
    const items = dailySheets?.items ?? [];
    const wholeHeadsByOrder = new Map(groupRiderRoster(items).map(({ orderId, wholeLechonQty }) => [orderId, wholeLechonQty]));
    const firstByOrder = new Map<number, RoastingScheduleItem>();
    const secondHeads = new Set<number>();
    for (const item of items) {
      if (!item.orderId || wholeHeadsByOrder.get(item.orderId) !== 2 || item.isBelly || item.isNonLechon ||
          Number(item.minimumWeightKg ?? item.minWeight ?? 0) <= 0 || /belly/i.test(item.categoryName || item.size || "")) continue;
      const first = firstByOrder.get(item.orderId);
      if (!first) {
        firstByOrder.set(item.orderId, item);
        continue;
      }
      const orderByLine = (item.orderItemId ?? item.id) - (first.orderItemId ?? first.id);
      const orderByHead = (item.unitIndex ?? 1) - (first.unitIndex ?? 1);
      secondHeads.add((orderByLine || orderByHead) > 0 ? item.id : first.id);
    }
    return { wholeHeadsByOrder, secondHeads };
  }, [dailySheets?.items]);
  const registeredOptions = useMemo(() => [
    { name: "", label: "Unassigned" },
    ...(registeredRiders ?? []).filter((rider) => rider.isActive).map((rider) => ({ name: rider.fullName })),
  ], [registeredRiders]);
  const spotlightSet = useMemo(() => new Set(spotlightRows), [spotlightRows]);
  const ovenByCode = useMemo(() => new Map(
    (ovenWaves ?? []).filter((wave) => wave.peakOvenEnabled).map((wave) => [wave.batchCode, wave]),
  ), [ovenWaves]);

  const handleCellClick = useCallback((item: RoastingScheduleItem) => {
    if (mode === "clean" || !canEdit) return;
    setSelectedItem(item);
    setIsEditorOpen(true);
  }, [canEdit, mode]);

  if (isLoading)
    return <div className="p-8 text-center text-muted-foreground font-medium">Loading roasting schedule...</div>;
  if (isError)
    return <div className="p-8 text-center text-red-500 font-medium">Failed to load roasting schedule.</div>;
  if (renderedRows.length === 0)
    return <div className="p-8 text-center text-muted-foreground">No orders scheduled for the selected date.</div>;

  const visibleRows = rowStart != null && rowEnd != null ? renderedRows.slice(rowStart, rowEnd) : renderedRows;
  const rowIndexOffset = rowStart ?? 0;
  const effectiveScheduleDate =
    selectedDate || dailySheets?.targetDate || renderedRows[0]?.item.targetDeliveryTime?.slice(0, 10) || "";

  const isClean = mode === "clean";
  const isEdit = mode === "edit" && canEdit;


  return (
    <div className="space-y-3 w-full">
      {/* 100% Zero-Scroll Table Container */}
      <DispatchKitchenTable clean={isClean}>
        {/* Table Body */}
        <tbody className="divide-y divide-slate-300 bg-white">
          {visibleRows.map((row, localIndex) => {
            const globalRowIndex = rowIndexOffset + localIndex;
            return <KitchenRosterRow
              key={kitchenRowKey(row.item)}
              {...row}
              mode={mode}
              isEdit={isEdit}
              isClean={isClean}
              globalRowIndex={globalRowIndex}
              resolvedIsOwner={resolvedIsOwner}
              effectiveScheduleDate={effectiveScheduleDate}
              canAssignRiders={canAssignRiders}
              riderOnly={riderOnly}
              jumpTarget={mode === "edit" && jumpTargets}
              spotlight={Boolean(mode === "edit" && jumpTargets && spotlightSet.has(kitchenRowKey(row.item)))}
              wholeHeads={wholeHeadsByOrder.get(row.item.orderId) ?? 0}
              isSecondOfTwo={secondHeads.has(row.item.id)}
              ovenWave={ovenByCode.get(row.item.peakOvenWaveCode ?? "")}
              registeredOptions={registeredOptions}
              savingHeadRider={updateHeadRider.isPending}
              savingOrderRider={updateOrderRiders.isPending && updateOrderRiders.variables?.orderId === row.item.orderId}
              assignHeadRider={updateHeadRider.mutateAsync}
              assignOrderRider={updateOrderRiders.mutateAsync}
              onEditRiders={setRiderOrderId}
              handleCellClick={handleCellClick}
            />;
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
                First Tahi: <span className="text-red-700 font-black">{formatDispatchTime(firstTahi)}</span>
                <span className="mx-2 text-slate-400">|</span>
                First Salang: <span className="text-black font-black">{formatDispatchTime(firstSalang)}</span>
              </td>
              <td colSpan={3} className="px-3 py-2.5 text-right font-black uppercase text-slate-700">
                YUMI LECHON KITCHEN
              </td>
            </tr>
          </tfoot>
        )}
      </DispatchKitchenTable>

      {/* Inline Schedule Override Modal */}
      <InlineScheduleEditorModal
        item={selectedItem}
        open={isEditorOpen}
        onOpenChange={setIsEditorOpen}
        editHead
        canSubstitute={resolvedIsOwner}
        allRows={renderedRows}
        onPushUndo={onPushUndo}
      />
      {riderOrderId && <RiderAssignmentDialog orderId={riderOrderId} onClose={() => setRiderOrderId(null)} />}
    </div>
  );
}

interface KitchenRosterRowProps extends RenderedKitchenRow {
  mode: "edit" | "clean";
  isEdit: boolean;
  isClean: boolean;
  globalRowIndex: number;
  resolvedIsOwner: boolean;
  effectiveScheduleDate: string;
  canAssignRiders: boolean;
  riderOnly: boolean;
  jumpTarget: boolean;
  spotlight: boolean;
  wholeHeads: number;
  isSecondOfTwo: boolean;
  ovenWave?: CapacityBlock;
  registeredOptions: { name: string; label?: string }[];
  savingHeadRider: boolean;
  savingOrderRider: boolean;
  assignHeadRider: ReturnType<typeof useAssignHeadRider>["mutateAsync"];
  assignOrderRider: ReturnType<typeof useUpdateOrderRiders>["mutateAsync"];
  onEditRiders: (id: number | null) => void;
  handleCellClick: (item: RoastingScheduleItem) => void;
}

const KitchenRosterRow = memo(function KitchenRosterRow({
  item, pairedHostPriority, pairedBellyPriority, isLockedHost, isLockedBelly, bellyPolePosition,
  priority, isEarlyHostMod, mode, isEdit, isClean, globalRowIndex, resolvedIsOwner, effectiveScheduleDate,
  canAssignRiders, jumpTarget, spotlight, wholeHeads, isSecondOfTwo, ovenWave, registeredOptions, savingHeadRider,
  savingOrderRider, assignHeadRider, assignOrderRider, onEditRiders, handleCellClick, riderOnly,
}: KitchenRosterRowProps) {
  const hasPriorityTahi = !!item.tahiStartTime;
  const showModBadge = Boolean(item.isManualOverride || isEarlyHostMod);
  const priorityNode = hasPriorityTahi && priority !== null ? (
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
      ...(edge === "left" && !item.isDraft ? { borderLeft: `6px solid ${polePalette.hex}` } : {}),
      ...(edge === "right" ? { borderRight: `2px solid ${polePalette.hex}` } : {}),
    };
  };
  const hasTahi = !!item.tahiStartTime;
  const isTimeTbd = !item.riderDepartureTime && !item.targetDeliveryTime;
  const displayTahiTime = item.piggybackLink?.syncedTahiTime ?? item.bellyPoleGroup?.syncedTahiTime ?? item.tahiStartTime;
  const displaySalangTime = item.piggybackLink?.syncedSalangTime ?? item.bellyPoleGroup?.syncedSalangTime ?? item.salangStartTime;
  const editableCellClass = isEdit && hasTahi && !isTimeTbd
    ? dispatchEditableCellClass
    : "";
  const sizeName = item.size || item.categoryName || "-";
  const minW = Number(item.minimumWeightKg ?? item.minWeight ?? 0);
  const displayWeight = minW > 0
    ? formatDispatchWeight(item.customWeightDisplay || item.weightRange || item.weight)
    : "-";
  const isWalkIn = isWalkInOrder(item);
  const needsDpConfirmation = rosterNeedsDownpayment(item);

  const { isStorePickup, isLalamove } = getDispatchFulfillment(item);
  const orderId = item.orderId;
  const reference = item.orderReference || String(orderId ?? item.id);
  const lead = namedRider(item.riderName);
  const support = namedRider(item.supportRiderName);
  const headRider = getHeadRider(item);
  const editRiders = mode === "edit" && canAssignRiders && !item.isDraft && !isStorePickup && !isLalamove;
  const isWholeHead = hasTahi && !isTimeTbd && minW > 0 && !item.isBelly && !/belly/i.test(item.categoryName || item.size || "");
  const piggybackHosts = item.suggestedPiggybackHosts
    ?? (item.suggestedPiggybackHost ? [item.suggestedPiggybackHost] : []);
  const candidates = item.piggybackCandidates ?? [];
  const bellyCandidates = item.bellyPoleCandidates ?? [];
  const hasLockedLink = Boolean(item.piggybackLink);
  const hasBellyGroup = Boolean(item.bellyPoleGroup);
  const showEditPicker =
    isEdit &&
    !item.isDraft &&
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
  const editHead = Boolean(editRiders && lead && isWholeHead && (support || isSecondOfTwo));
  const showSplit = editRiders && !riderOnly && Boolean(support || canSplitMoto(wholeHeads));
  const riderOptions = editHead ? [
    { name: lead, label: `${lead} (Lead)` },
    ...(support
      ? [{ name: support, label: `${support} (Backup)` }]
      : registeredOptions.filter(({ name }) => name && !sameRider(name, lead))
        .map(({ name }) => ({ name, label: `${name} (Assign as Backup)` }))),
  ] : registeredOptions;
  const openOrderRiders = () => onEditRiders(orderId ?? null);
  const riderDisplay = (
    <>
      <span className={headRider.name ? "break-words text-blue-800 font-bold" : "text-slate-500 italic font-normal"}>{headRider.name || "Unassigned"}</span>
      {support && headRider.role && (
        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-black ${headRider.role === "Backup" ? "border-amber-300 bg-amber-100 text-amber-950" : "border-blue-200 bg-blue-50 text-blue-900"}`}>{headRider.role}</span>
      )}
    </>
  );

  const rowKey = kitchenRowKey(item);

  return (
    <tr
      key={rowKey}
      tabIndex={jumpTarget ? -1 : undefined}
      data-kitchen-row={jumpTarget ? rowKey : undefined}
      data-capacity-spotlight={spotlight ? "" : undefined}
      data-export-row-index={globalRowIndex}
      data-export-group-key={kitchenPoleKey({ item, isLockedHost, isLockedBelly, bellyPolePosition })}
      style={polePalette && !item.isDraft ? { backgroundColor: polePalette.tintBgHex } : undefined}
      className={`${
        item.isDraft
          ? "bg-amber-50/90 border-l-4 border-amber-500"
          : polePalette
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
        {item.isDraft && orderId && mode === "edit" && !riderOnly ? (
          <a href={`/orders?openOrderId=${orderId}`} className="text-amber-900 underline">#{reference}</a>
        ) : `#${reference}`}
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
            <span>{formatDispatchTime(displayTahiTime)}</span>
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
            <span>{formatDispatchTime(displaySalangTime)}</span>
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
        {isEdit && item.id > 0 && item.isBelly && minW >= 2 && minW <= 5 &&
          ovenWave && (
            <CookingStationControls item={item} station="Oven" canOverride={resolvedIsOwner}
              ovenFull={ovenWave.ovenRemainingBellies === 0} />
          )}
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
            <span>{formatDispatchTime(item.riderDepartureTime ?? item.targetDeliveryTime)}</span>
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
          {item.isDraft && <span className="rounded border border-amber-500 bg-amber-200 px-1.5 py-0.5 text-[9px] font-black text-amber-950">DRAFT</span>}
          <WalkInBadge
            source={item.source}
            customerName={item.customerName}
            facebookName={item.facebookName}
            clean={!isEdit}
          />
          <PersonalFbBadge source={item.source} clean={isClean} />
          {needsDpConfirmation && (
            <span className="rounded border border-amber-500 bg-amber-100 px-1.5 py-0.5 text-[9px] font-black text-amber-950">
              {item.isDraft ? "NO DP" : "[⚠️ NO DP - CONFIRM FIRST]"}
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

      <DispatchRemarksCell item={item} style={rowCellStyle()} isClean={isClean}
        onEdit={isEdit && hasTahi && !isTimeTbd ? () => handleCellClick(item) : undefined} />

      <DispatchLocationCell item={item} isStorePickup={isStorePickup} style={rowCellStyle()} />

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
          formatDispatchTime(item.targetDeliveryTime)
        )}
      </td>

      {/* 13. Rider Name */}
      <td
        style={rowCellStyle("right")}
        className="px-1 py-2 text-center text-[11px] font-bold border-r border-slate-300"
      >
        <div className="flex min-w-0 flex-col items-center gap-1">
          {isStorePickup || isLalamove ? <DispatchFulfillmentBadge isStorePickup={isStorePickup} /> : editRiders && orderId && (!support || editHead) ? (
            <InlineRiderSelect
              label={`Assign rider for order ${reference}, head ${item.unitIndex ?? 1}`}
              current={editHead ? headRider.name : lead}
              options={riderOptions}
              disabled={editHead ? savingHeadRider : savingOrderRider}
              editLabel={editHead ? "⚙️ Edit Order Riders / Split..." : "⚙️ Split / Custom Rider..."}
              onEditOrder={riderOnly ? undefined : openOrderRiders}
              onSelect={(name) => editHead
                ? assignHeadRider({ scheduleId: item.id, assignedRiderName: sameRider(name, lead) ? null : name })
                : assignOrderRider({ orderId, riderName: name })}
            />
          ) : <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">{riderDisplay}</div>}
          {showSplit && orderId && <SplitRiderButton hasSupport={Boolean(support)} reference={reference} onClick={openOrderRiders} />}
        </div>
      </td>
    </tr>
  );
});

export default KitchenViewTab;
