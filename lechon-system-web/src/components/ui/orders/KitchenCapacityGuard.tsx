import { useState } from "react";
import type { useKitchenCapacityBooking } from "@/hooks/useKitchenCapacityBooking";
import type { SlotRecommendation } from "@/hooks/useKitchenCapacity";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  capacityStatusText,
  capacityTone,
  formatCapacityDuration,
  formatCapacityTime,
  groupZeroPitBellySuggestions,
  selectZeroPitBellyChips,
  toCapacityFormTime,
} from "@/utils/kitchenCapacity";
import { cn } from "@/lib/utils";

interface KitchenCapacityGuardProps {
  capacity: ReturnType<typeof useKitchenCapacityBooking>;
  onScheduleChange: (targetTime: string, riderDepartureTime: string) => void;
}

const slotStyle: Record<SlotRecommendation["status"], { icon: string; tone: string }> = {
  Open: { icon: "🟢", tone: capacityTone.Open },
  Limited: { icon: "🟡", tone: capacityTone.LastSlot },
  Full: { icon: "🔴", tone: capacityTone.Full },
  EarlySalang: { icon: "🔴", tone: capacityTone.Full },
};

export function KitchenCapacityGuard({ capacity, onScheduleChange }: KitchenCapacityGuardProps) {
  const [showAllZeroPitTimes, setShowAllZeroPitTimes] = useState(false);
  if (!capacity.enabled) return null;

  const { day, result, isOwner, isChecking, isError, branch, date } = capacity;
  if (!result && !isChecking && !isError && day?.mode !== "PeakHoliday" &&
      !day?.isHalfDayHoliday && (day?.activeBranches.length ?? 0) < 2) return null;
  const earlySalang = result?.violatesEarliestSalang && result.computedSalangTime
    ? formatCapacityTime(result.computedSalangTime, true)
    : null;
  const isZeroPitBellyFit = Boolean(result?.isZeroPitBellyFit && !earlySalang);
  const fullCapacity = Boolean(result && result.projectedPits > result.maxPits);
  const recommendations = result?.isPeakRecommenderDay ? result.slotRecommendations ?? [] : [];
  const openSlots = recommendations.filter((slot) => slot.status === "Open" || slot.status === "Limited");
  const advisorVisible = result?.isPeakRecommenderDay && (fullCapacity || result.violatesEarliestSalang);
  const earliest = result?.earliestConflictFreeDeparture;
  const fittingSizes = result?.smallerSizesThatFitRequestedTime ?? [];
  const groupedZeroPitChips = groupZeroPitBellySuggestions(result?.zeroPitBellySuggestions ?? []);
  const visibleZeroPitChips = selectZeroPitBellyChips(
    groupedZeroPitChips,
    capacity.riderDepartureTime,
    showAllZeroPitTimes,
    6,
  );
  const showZeroPitBellyChips = Boolean(
    result &&
    groupedZeroPitChips.length > 0 &&
    (
      isZeroPitBellyFit ||
      fullCapacity ||
      result.requiresOwnerOverride ||
      result.violatesEarliestSalang ||
      result.status !== "Open" ||
      result.remainingAfter <= 2 ||
      result.isPeakRecommenderDay ||
      day?.mode === "Weekend" ||
      day?.mode === "PeakHoliday"
    ),
  );
  const visibleCollisions = isZeroPitBellyFit ? [] : result?.crossBatchCollisions ?? [];
  const overrideLabel = result?.sizeCapBlocked ? "Approve Jumbo / S. Jumbo" : result?.canFitWithOwnerSqueeze
    ? `Allow Squeeze (up to ${day?.branch.maxSqueezeBelliesPerPit ?? 4} bellies/pit, ${result.squeezedProjectedPits}/${result.maxPits} pits)`
    : "Force-Book";
  const chooseSlot = (targetTime: string, riderDepartureTime: string, code?: string | null) => {
    capacity.setBatch(code ? { code, branch, targetTime, riderDepartureTime } : undefined);
    capacity.setApproved(false);
    onScheduleChange(targetTime, riderDepartureTime);
  };
  const chooseRecommendation = (slot: Pick<SlotRecommendation, "suggestedDeliveryTime" | "departureTime">, code?: string) => {
    chooseSlot(toCapacityFormTime(date, slot.suggestedDeliveryTime), toCapacityFormTime(date, slot.departureTime), code);
  };
  const renderSlot = (slot: SlotRecommendation) => (
    <button
      key={slot.slotCode}
      type="button"
      title={slot.reason}
      aria-label={`${slot.label}${slot.departureRangeLabel ? `, ${slot.departureRangeLabel}` : ""}, ${slot.status === "EarlySalang" ? "Early Salang" : slot.status}, ${slot.projectedPeakPits} of ${slot.maxPits} pits`}
      aria-pressed={capacity.riderDepartureTime === toCapacityFormTime(date, slot.departureTime)}
      className={cn("rounded-md border px-2 py-1.5 text-left font-semibold aria-pressed:ring-2 aria-pressed:ring-stone-800 aria-pressed:ring-offset-1", slotStyle[slot.status].tone)}
      onClick={() => chooseRecommendation(slot, slot.slotCode)}
    >
      {slot.label} · {slotStyle[slot.status].icon} {slot.projectedPeakPits}/{slot.maxPits}
      {slot.departureRangeLabel && <span className="block text-[11px] font-medium">{slot.departureRangeLabel}</span>}
    </button>
  );

  return (
    <section className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3 text-xs" aria-label="Roasting capacity">
      {(day?.activeBranches.length ?? 0) > 1 && (
        <Label className="flex flex-wrap items-center gap-2 font-semibold">
          Roasting branch
          <select className="rounded border border-stone-300 bg-white px-2 py-1" value={branch} onChange={(event) => {
            capacity.setBranch(event.target.value);
            capacity.setBatch(undefined);
            capacity.setApproved(false);
          }}>
            {day?.activeBranches.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
          </select>
        </Label>
      )}
      {recommendations.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Departure recommendations for this cart">
          {recommendations.map(renderSlot)}
        </div>
      )}
      {result?.peakWaveLabel && result.departureRangeLabel && (
        <p className="font-semibold text-stone-700">Departure / pickup wave · {result.peakWaveLabel} · {result.departureRangeLabel}</p>
      )}
      {day?.isHalfDayHoliday && <p className="font-semibold text-amber-900">Dec 25 Half-Day Ops (Cooking until 12:00 NN)</p>}
      <div aria-live="polite">
        {isChecking ? (
          <p className="font-semibold text-stone-600">Checking pit capacity…</p>
        ) : result?.isPeakOvenFit ? (
          <p role="status" className="rounded-md border border-orange-300 bg-orange-50 p-2 font-bold text-orange-950">
            ♨️ Fits in Peak Oven · {result.peakOvenUsedBellies}/{result.peakOvenCapacityBellies} Bellies ({result.peakOvenWaveLabel} Wave)
          </p>
        ) : result && isZeroPitBellyFit ? (
          <div className="space-y-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-2 text-emerald-950">
            <p className="font-bold">
              ✅ Fits at 0 Extra Pits ({result.currentPits}/{result.maxPits} → {result.projectedPits}/{result.maxPits}) · Rides{" "}
              {result.zeroPitFitSourceLabel ?? "Shared Pole"}
              {result.zeroPitFitSalangTime && ` (Salang ${formatCapacityTime(result.zeroPitFitSalangTime, true)})`}
            </p>
            {result.zeroPitFitDepartureWindowStart && result.zeroPitFitDepartureWindowEnd && (
              <p className="text-[11px] font-semibold text-emerald-900">
                Safe departure window for this pole: {formatCapacityTime(result.zeroPitFitDepartureWindowStart, true)} –{" "}
                {formatCapacityTime(result.zeroPitFitDepartureWindowEnd, true)} (0 extra pits)
              </p>
            )}
          </div>
        ) : result ? (
          <div className={cn("flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 font-bold", capacityTone[result.status])}>
            <span>
              {result.status === "Open" ? (
                <>✅ {result.projectedPits}/{result.maxPits} pits used ({result.remainingAfter} left)</>
              ) : fullCapacity ? (
                <>🚫 Batch/Slot Full ({result.currentPits}/{result.maxPits} pits, {result.projectedPits} projected). {isOwner ? "Choose another time or approve below." : "Pick another time or ask Owner."}</>
              ) : (
                <>{capacityStatusText[result.status]} ({result.projectedPits}/{result.maxPits} pits)</>
              )}
            </span>
            {result.suggestedNextSlot && !advisorVisible && (
              <Button size="xs" type="button" variant="outline" title={result.suggestedNextSlot.label} onClick={() => {
                const slot = result.suggestedNextSlot;
                if (slot) chooseSlot(toCapacityFormTime(slot.date, slot.targetTime), toCapacityFormTime(slot.date, slot.riderDepartureTime), slot.batchCode);
              }}>Use Next Open Slot</Button>
            )}
          </div>
        ) : isError ? (
          <p className="font-semibold text-amber-900">Live pit capacity is unavailable. Capacity will be checked when you save.</p>
        ) : null}
      </div>
      {result?.sizeCapBlocked && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 font-bold text-amber-950">
        Peak dates Dec 24, 25 &amp; 31 accept up to XXL only — Owner override required for Jumbo / S. Jumbo.
      </p>}
      {Boolean(result?.piggybackedBellies) && !isZeroPitBellyFit && (
        <p className="font-medium text-stone-700">{result?.piggybackedBellies} {result?.piggybackedBellies === 1 ? "belly shares" : "bellies share"} pits with ≤M whole lechons.</p>
      )}
      {showZeroPitBellyChips && (
        <section aria-label="Zero-Pit Belly Slots" className="space-y-1.5 rounded-md border border-teal-200 bg-teal-50/70 p-2.5 text-teal-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-black">🥩 Zero-Pit Belly Slots (0 Extra Pits)</h3>
            {groupedZeroPitChips.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllZeroPitTimes((current) => !current)}
                className="cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-bold text-teal-900 underline-offset-2 hover:bg-teal-100 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                {showAllZeroPitTimes ? "Show fewer ▴" : `Show all ${groupedZeroPitChips.length} times ▾`}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {visibleZeroPitChips.map((chip) => {
              const formDeparture = toCapacityFormTime(date, chip.recommendedDepartureTime);
              const formDelivery = toCapacityFormTime(date, chip.recommendedDeliveryTime);
              const selected = capacity.riderDepartureTime === formDeparture || (
                isZeroPitBellyFit &&
                Boolean(result?.zeroPitFitSalangTime) &&
                chip.hostSalangTime.slice(0, 16) === result?.zeroPitFitSalangTime?.slice(0, 16)
              );
              return (
                <button
                  key={chip.key}
                  type="button"
                  title={chip.note ?? undefined}
                  aria-pressed={selected}
                  onClick={() => chooseSlot(formDelivery, formDeparture)}
                  className={cn(
                    "cursor-pointer rounded-md border px-2 py-1 text-left text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700",
                    selected
                      ? "border-emerald-600 bg-emerald-100 text-emerald-950 ring-2 ring-emerald-700 ring-offset-1"
                      : "border-teal-300 bg-white text-teal-950 hover:bg-teal-100",
                  )}
                >
                  {chip.chipText}
                </button>
              );
            })}
          </div>
        </section>
      )}
      {earlySalang && result?.earliestAllowedSalangTime && (
        <div role="alert" className="space-y-1 rounded-md border border-rose-300 bg-rose-50 px-2.5 py-2 text-rose-950">
          <p className="font-semibold">
            ⚠️ Earliest Salang is {earlySalang} (before {formatCapacityTime(result.earliestAllowedSalangTime, true)} kitchen open). Adjust delivery/departure time, offer a faster-cooking size, or ask Owner for a VIP override.
          </p>
          {result.suggestedEarliestDeliveryOrDepartureTime && (
            <p>Suggested {capacity.targetTime === capacity.riderDepartureTime ? "departure" : "delivery"} time · {formatCapacityTime(result.suggestedEarliestDeliveryOrDepartureTime, true)}</p>
          )}
        </div>
      )}
      {advisorVisible && (
        <section aria-label="Smart Pit Advisor" className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-2.5 text-amber-950">
          <h3 className="font-black">Smart Pit Advisor</h3>
          {earliest && (
            <div className="space-y-1">
              <p className="font-semibold">⚡ Earliest Conflict-Free Departure</p>
              <Button size="xs" type="button" variant="outline" className="h-auto whitespace-normal text-left" onClick={() => chooseRecommendation(earliest)}>
                Apply {formatCapacityTime(earliest.departureTime, true)} Departure · Salang {formatCapacityTime(earliest.salangTime, true)} · {earliest.projectedPeakPits}/{earliest.maxPits}
              </Button>
              <p>{earliest.note}</p>
            </div>
          )}
          {openSlots.length > 0 && (
            <div className="space-y-1">
              <p className="font-semibold">Open Standard Slots</p>
              <div className="flex flex-wrap gap-1.5">{openSlots.map(renderSlot)}</div>
            </div>
          )}
          <div className="space-y-1">
            <p className="font-semibold">Keep This Time (Sizes That Still Fit)</p>
            {fittingSizes.length > 0 ? <div className="flex flex-wrap gap-1">
              {fittingSizes.map((size) => <span key={size} className="rounded border border-amber-300 bg-white px-1.5 py-0.5">{size}</span>)}
            </div> : <p>No size fits at this time.</p>}
          </div>
        </section>
      )}
      {visibleCollisions.length > 0 && (
        <div role="status" className="space-y-1.5 rounded-md border border-amber-400 bg-amber-50 px-2.5 py-2 text-amber-950">
          <h3 className="font-black">⚠️ Cross-Batch Collision Warning</h3>
          {visibleCollisions.map((collision) => (
            <div key={collision.collidingBatchCode}>
              <p>Cross-Batch Pit Overlap · {collision.incomingSizes.join(", ")} starts Salang at {formatCapacityTime(collision.incomingSalangTime, true)}, overlapping {collision.collidingBatchLabel} by {formatCapacityDuration(collision.overlapMinutes)} ({collision.collidingBatchCurrentPits} → {collision.collidingBatchProjectedPits}/{collision.collidingBatchMaxPits} pits).</p>
              <p className="font-semibold">Sizes that fit without colliding · {collision.recommendedFitSizes.join(", ") || "None at this time"}.</p>
            </div>
          ))}
        </div>
      )}
      {isOwner && (result?.requiresOwnerOverride || earlySalang) && (
        <div className="space-y-2">
          <label className="flex items-start gap-2 font-semibold text-stone-900">
            <input type="checkbox" checked={capacity.approved} onChange={(event) => capacity.setApproved(event.target.checked)} />
            {earlySalang ? `👑 Owner VIP Override: Approve Early Salang (${earlySalang})` : `👑 Owner Override: ${overrideLabel}`}
          </label>
          {earlySalang && (fullCapacity || result?.sizeCapBlocked) && <p className="font-medium text-stone-700">This approval also authorizes {overrideLabel}.</p>}
          {capacity.approved && <Input aria-label="Override note" placeholder="Override note (optional)" maxLength={250} value={capacity.reason} onChange={(event) => capacity.setReason(event.target.value)} />}
        </div>
      )}
    </section>
  );
}
