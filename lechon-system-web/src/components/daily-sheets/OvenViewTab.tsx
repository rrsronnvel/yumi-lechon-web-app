import { memo, useMemo, useState, type ReactNode } from "react";
import { isAxiosError } from "axios";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import { WalkInBadge } from "@/components/WalkInBadge";
import { Button } from "@/components/ui/button";
import { RiderAssignmentDialog } from "@/components/ui/orders/RiderAssignmentDialog";
import type { CapacityBlock } from "@/hooks/useKitchenCapacity";
import { useUpdateOrderRiders } from "@/hooks/useLogistics";
import { useRidersQuery } from "@/hooks/useRiders";
import { useSyncOvenWaveSalangMutation, type RoastingScheduleItem, type ScheduleUndoEntry } from "@/hooks/useSchedules";
import { getHeadRider, namedRider } from "@/utils/splitMoto";
import { CookingStationControls } from "./CookingStationButton";
import {
  DispatchFulfillmentBadge, DispatchKitchenTable, DispatchLocationCell, DispatchRemarksCell,
} from "./DispatchKitchenTable";
import { dispatchEditableCellClass, formatDispatchTime, formatDispatchWeight, getDispatchFulfillment } from "./dispatchTableFormatting";
import { DispatchHeadPill, DispatchSizeBadge } from "./DispatchSizeBadge";
import { InlineRiderSelect, SplitRiderButton } from "./InlineRiderSelect";
import { InlineScheduleEditorModal } from "./InlineScheduleEditorModal";

interface OvenViewTabProps {
  rows: RoastingScheduleItem[];
  waves: CapacityBlock[];
  date: string;
  branch: string;
  mode?: "edit" | "clean";
  canEdit?: boolean;
  canAssignRiders?: boolean;
  riderOnly?: boolean;
  spotlightId?: number;
  rowStart?: number | null;
  rowEnd?: number | null;
  onPushUndo?: (entry: ScheduleUndoEntry) => void;
}

const timeCell = "min-w-[96px] px-3 py-2.5 text-center text-xs sm:text-[13px] border-r border-slate-300 whitespace-nowrap";

function OvenTimeCell({ time, className, onEdit, label, children }: {
  time?: string;
  className: string;
  onEdit?: () => void;
  label: string;
  children?: ReactNode;
}) {
  return (
    <td className={`${timeCell} ${className} ${onEdit ? dispatchEditableCellClass : ""}`}>
      {onEdit ? (
        <button type="button" aria-label={label} onClick={onEdit}
          className="inline-flex w-full items-center justify-center gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-amber-600">
          {formatDispatchTime(time)}
          <Pencil aria-hidden="true" className="size-2.5 shrink-0 text-amber-600 opacity-40 group-hover:opacity-100" />
        </button>
      ) : formatDispatchTime(time)}
      {children}
    </td>
  );
}

export function OvenViewTab({
  rows, waves, date, branch, canEdit = false, canAssignRiders = canEdit, riderOnly = false, mode = canEdit ? "edit" : "clean",
  spotlightId, rowStart, rowEnd, onPushUndo,
}: OvenViewTabProps) {
  const [editing, setEditing] = useState<RoastingScheduleItem | null>(null);
  const [riderOrderId, setRiderOrderId] = useState<number | null>(null);
  const sync = useSyncOvenWaveSalangMutation();
  const isClean = mode === "clean";
  const canEditSchedule = !isClean && canEdit;
  const canEditRiders = !isClean && canAssignRiders;
  const { data: registeredRiders } = useRidersQuery(canEditRiders);
  const updateOrderRiders = useUpdateOrderRiders();
  const riderOptions = useMemo(() => [
    { name: "", label: "Unassigned" },
    ...(registeredRiders ?? []).filter((rider) => rider.isActive).map((rider) => ({ name: rider.fullName })),
  ], [registeredRiders]);
  const groupedWaves = useMemo(() => {
    const rowsByWave = new Map<string, RoastingScheduleItem[]>();
    for (const row of rows) {
      if (row.effectiveCookingStation !== "Oven" || !row.peakOvenWaveCode) continue;
      const items = rowsByWave.get(row.peakOvenWaveCode) ?? [];
      items.push(row);
      rowsByWave.set(row.peakOvenWaveCode, items);
    }
    return waves.map((wave) => ({
      wave,
      items: (rowsByWave.get(wave.batchCode) ?? [])
        .sort((a, b) => a.salangStartTime.localeCompare(b.salangStartTime) || a.id - b.id),
    }));
  }, [rows, waves]);
  const emptyWaves = groupedWaves.filter(({ items }) => items.length === 0);
  let exportIndex = 0;
  const inPage = (index: number) => (rowStart == null || index >= rowStart) && (rowEnd == null || index < rowEnd);

  const syncWave = async (waveCode: string) => {
    try {
      await sync.mutateAsync({ date, branchCode: branch, waveCode });
      toast.success("Wave Salang synced.");
    } catch (error) {
      toast.error(isAxiosError<{ message?: string }>(error) ? error.response?.data?.message ?? "Could not sync Wave Salang." : "Could not sync Wave Salang.");
    }
  };

  if (waves.length === 0) return <p className="p-6 text-center text-sm text-stone-600">Loading Peak Oven waves…</p>;

  return (
    <div className="w-full space-y-2">
      <DispatchKitchenTable clean={isClean} priorityLabel="Oven #">
        {groupedWaves.map(({ wave, items }) => {
          if (items.length === 0) return null;
          const groupIndex = exportIndex++;
          const entries = items.map((item, ovenIndex) => ({ item, index: exportIndex++, ovenNumber: ovenIndex + 1 }));
          const onPage = entries.filter(({ index }) => inPage(index));
          if (!inPage(groupIndex) && onPage.length === 0) return null;
          const earliestSalang = items[0].salangStartTime;
          const unified = items.every((item) => item.salangStartTime === earliestSalang);
          return (
            <tbody key={wave.batchCode} className="divide-y divide-slate-300 bg-white print:break-inside-avoid">
              <tr data-export-row-index={groupIndex} data-export-group-key={wave.batchCode}>
                <th scope="rowgroup" colSpan={13} className="border-y-2 border-black bg-amber-950 px-3 py-2.5 text-amber-50">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <span className="text-sm font-black">
                      Batch {wave.batchCode.replace("PEAK_B", "")} · {wave.label}
                      {wave.departureRangeLabel && <span className="ml-1.5 text-xs font-semibold text-amber-200">({wave.departureRangeLabel})</span>}
                    </span>
                    <span className="rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 font-black text-amber-950 tabular-nums">
                      {items.length}/{wave.ovenCapacityBellies ?? 10} Bellies
                    </span>
                    <span className="font-bold">♨️ Oven Load: {formatDispatchTime(earliestSalang)}</span>
                    {canEditSchedule && (
                      <Button type="button" size="xs" variant="outline"
                        className="ml-auto border-amber-300 bg-white text-amber-950 hover:bg-amber-100 print:hidden"
                        disabled={sync.isPending || unified} onClick={() => void syncWave(wave.batchCode)}>Sync Wave Salang</Button>
                    )}
                  </div>
                </th>
              </tr>
              {onPage.map(({ item, index, ovenNumber }) => (
                <OvenRosterRow
                  key={item.id}
                  item={item}
                  index={index}
                  ovenNumber={ovenNumber}
                  waveCode={wave.batchCode}
                  isFocusable={!isClean || spotlightId != null}
                  isSpotlight={item.id === spotlightId}
                  isClean={isClean}
                  canEditSchedule={canEditSchedule}
                  canEditRiders={canEditRiders && !item.isDraft}
                  riderOnly={riderOnly}
                  isSavingRider={updateOrderRiders.isPending && updateOrderRiders.variables?.orderId === item.orderId}
                  riderOptions={riderOptions}
                  assignRider={updateOrderRiders.mutateAsync}
                  setEditing={setEditing}
                  setRiderOrderId={setRiderOrderId}
                />
              ))}
            </tbody>
          );
        })}
      </DispatchKitchenTable>
      {!isClean && emptyWaves.length > 0 && (
        <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600 print:hidden">
          <span className="font-semibold">Empty Oven Waves:</span>{" "}
          {emptyWaves.map(({ wave }) => `${wave.label} (0/${wave.ovenCapacityBellies ?? 10})`).join(" · ")}
        </p>
      )}
      {canEditSchedule && editing && <InlineScheduleEditorModal item={editing} open editHead
        onOpenChange={(open) => { if (!open) setEditing(null); }} onPushUndo={onPushUndo} />}
      {canEditRiders && riderOrderId && <RiderAssignmentDialog orderId={riderOrderId} onClose={() => setRiderOrderId(null)} />}
    </div>
  );
}

interface OvenRosterRowProps {
  item: RoastingScheduleItem;
  index: number;
  ovenNumber: number;
  waveCode: string;
  isFocusable: boolean;
  isSpotlight: boolean;
  isClean: boolean;
  canEditSchedule: boolean;
  canEditRiders: boolean;
  riderOnly: boolean;
  isSavingRider: boolean;
  riderOptions: { name: string; label?: string }[];
  assignRider: ReturnType<typeof useUpdateOrderRiders>["mutateAsync"];
  setEditing: (item: RoastingScheduleItem) => void;
  setRiderOrderId: (orderId: number | null) => void;
}

const OvenRosterRow = memo(function OvenRosterRow({
  item, index, ovenNumber, waveCode, isFocusable, isSpotlight, isClean, canEditSchedule, canEditRiders,
  isSavingRider, riderOptions, assignRider, setEditing, setRiderOrderId, riderOnly,
}: OvenRosterRowProps) {
  const departure = item.cookingDepartureTime ?? item.riderDepartureTime ?? item.targetDeliveryTime;
  const longHold = Boolean(item.cookFinishTime && Date.parse(departure) - Date.parse(item.cookFinishTime) > 3_600_000);
  const { isStorePickup, isLalamove } = getDispatchFulfillment(item);
  const orderId = item.orderId;
  const reference = item.orderReference || String(orderId ?? item.id);
  const unitTotal = item.unitTotal ?? 1;
  const lead = namedRider(item.riderName);
  const support = namedRider(item.supportRiderName);
  const rider = getHeadRider(item);
  const onEdit = canEditSchedule ? () => setEditing(item) : undefined;
  const openOrderRiders = () => setRiderOrderId(orderId ?? null);
  return (
    <tr key={item.id} data-oven-row={isFocusable ? item.id : undefined} tabIndex={isFocusable ? -1 : undefined}
      data-export-row-index={index} data-export-group-key={waveCode}
      className={item.isDraft ? "bg-amber-50/90 border-l-4 border-amber-500" : isSpotlight ? "bg-amber-200 outline-2 outline-orange-600" : "bg-white text-slate-900 hover:bg-amber-50/40"}>
      <td className="min-w-[115px] whitespace-nowrap border-r border-slate-300 px-2 py-2 text-center font-mono text-xs font-bold text-slate-800">
        #{reference}
      </td>
      <OvenTimeCell time={item.tahiStartTime} className="font-black text-red-600" onEdit={onEdit} label={`Edit Tahi for ${reference}`} />
      <OvenTimeCell time={item.salangStartTime} className="font-extrabold text-slate-900" onEdit={onEdit} label={`Edit Salang for ${reference}`} />
      <td className="whitespace-nowrap border-r border-slate-300 px-1.5 py-2 text-center">
        <span className="inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-100 px-1.5 py-0.5 text-[11px] font-black text-orange-950">
          O{ovenNumber}
          {(item.isManualOverride || item.cookingStationOverride === "Oven") && (
            <span title="Manual override active" className="rounded bg-amber-700 px-1 text-[8px] font-bold text-white">MOD</span>
          )}
        </span>
      </td>
      <td className="whitespace-normal break-words border-r border-slate-300 px-1 py-2 text-center text-xs font-bold leading-tight text-slate-800">
        <DispatchSizeBadge name={item.size || item.categoryName || "Belly"} />
        {unitTotal > 1 && (
          <div className="mt-0.5"><DispatchHeadPill index={item.unitIndex ?? 1} total={unitTotal} isBelly /></div>
        )}
        {canEditSchedule && <CookingStationControls item={item} station="Charcoal" />}
      </td>
      <td className="whitespace-nowrap border-r border-slate-300 px-1.5 py-2 text-center text-[11px] font-medium text-slate-700">
        {formatDispatchWeight(item.customWeightDisplay || item.weightRange || item.weight)}
      </td>
      <OvenTimeCell time={departure} className="font-mono font-bold text-amber-900" onEdit={onEdit}
        label={`Edit Departure / Pickup for ${reference}`}>
        {longHold && <div className="text-[10px] font-semibold text-amber-800">Hold over 60 min</div>}
      </OvenTimeCell>
      <td className="break-words border-r border-slate-300 px-1.5 py-2 font-bold leading-tight text-slate-900">
        <div className="flex flex-wrap items-center gap-1">
          <span>{item.customerName || "-"}</span>
          {item.isDraft && <span className="rounded border border-amber-500 bg-amber-200 px-1.5 py-0.5 text-[9px] font-black text-amber-950">DRAFT</span>}
          {item.isDraft && item.needsDownpayment && <span className="rounded border border-amber-500 bg-amber-100 px-1.5 py-0.5 text-[9px] font-black text-amber-950">NO DP</span>}
          <WalkInBadge source={item.source} customerName={item.customerName} facebookName={item.facebookName} clean={isClean} />
          <PersonalFbBadge source={item.source} clean={isClean} />
        </div>
      </td>
      <DispatchRemarksCell item={item} isClean={isClean} onEdit={onEdit} />
      <DispatchLocationCell item={item} isStorePickup={isStorePickup} />
      <td className="break-words border-r border-slate-300 px-1.5 py-2 text-center text-[11px] font-medium text-slate-700">
        {item.addOns || "-"}
      </td>
      <td className={`${timeCell} font-bold text-slate-900`}>{formatDispatchTime(item.targetDeliveryTime)}</td>
      <td className="border-r border-slate-300 px-1 py-2 text-center text-[11px] font-bold">
        <div className="flex min-w-0 flex-col items-center gap-1">
          {isStorePickup || isLalamove ? <DispatchFulfillmentBadge isStorePickup={isStorePickup} /> : (
            canEditRiders && orderId && !support ? (
              <InlineRiderSelect label={`Assign rider for order ${reference}, head ${item.unitIndex ?? 1}`}
                current={lead} options={riderOptions} editLabel="⚙️ Split / Custom Rider..."
                disabled={isSavingRider}
                onEditOrder={riderOnly ? undefined : openOrderRiders} onSelect={(name) => assignRider({ orderId, riderName: name })} />
            ) : (
              <span className={rider.name ? "break-words font-bold text-blue-800" : "font-normal italic text-slate-500"}>
                {rider.name || "Unassigned"}
              </span>
            )
          )}
          {canEditRiders && !riderOnly && orderId && support && !isStorePickup && !isLalamove && (
            <SplitRiderButton hasSupport reference={reference} onClick={openOrderRiders} />
          )}
        </div>
      </td>
    </tr>
  );
});
