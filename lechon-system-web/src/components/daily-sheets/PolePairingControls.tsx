import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { X } from "lucide-react";
import { toast } from "sonner";
import axios from "axios";
import {
  useCreatePiggybackLinkMutation,
  useDeletePiggybackLinkMutation,
  useSetStandaloneBellyMutation,
  type PiggybackCandidate,
  type PiggybackPoleLink,
  type RoastingScheduleItem,
} from "@/hooks/useSchedules";
import { formatCapacityTime } from "@/utils/kitchenCapacity";
import { cn } from "@/lib/utils";
import { getPoleColorPalette } from "./DispatchSizeBadge";

function extractErrorMessage(error: unknown, fallback: string) {
  if (axios.isAxiosError<{ message?: string; title?: string }>(error)) {
    return error.response?.data?.message || error.response?.data?.title || error.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

export function LockedPoleBadgeControl({
  link,
  isHost,
  isEdit,
  hostPriority,
  bellyPriority,
}: {
  link: PiggybackPoleLink;
  isHost: boolean;
  isEdit: boolean;
  hostPriority: number | null;
  bellyPriority: number | null;
}) {
  const [open, setOpen] = useState(false);
  const deleteLink = useDeletePiggybackLinkMutation();
  const palette = getPoleColorPalette(link.poleLabel);
  const resolvedHostP = hostPriority ?? link.hostPriority ?? "?";
  const resolvedBellyP = bellyPriority ?? link.bellyPriority ?? "?";
  const pullClock = formatCapacityTime(link.bellyPullOffTime, true);
  const badgeContent = isHost ? (
    <>
      <span className="block leading-tight">🔗 {link.poleLabel} </span>
      <span className="block text-[9px] leading-tight opacity-95">SAME POLE ↓</span>
    </>
  ) : (
    <>
      <span className="block leading-tight">↳ {link.poleLabel} </span>
      <span className="block text-[9px] leading-tight">PULL {pullClock}</span>
    </>
  );
  const hoverSummary = `${link.poleLabel}: P${resolvedHostP} ${link.hostSize} (#${link.hostOrderReference}) + P${resolvedBellyP} ${link.bellySize} (#${link.bellyOrderReference}) · Synced Tahi ${formatCapacityTime(link.syncedTahiTime, true)} · Salang ${formatCapacityTime(link.syncedSalangTime, true)} · Pull Belly ${pullClock}`;
  const pillStyle = isHost
    ? {
        backgroundColor: palette.pillFillHex,
        borderColor: palette.pillFillHex,
        color: "#FFFFFF",
      }
    : {
        backgroundColor: palette.bellyBadgeBgHex,
        borderColor: palette.bellyBadgeBorderHex,
        color: palette.bellyBadgeTextHex,
      };
  const pillClassName = cn(
    "inline-flex max-w-full flex-col items-center justify-center rounded-md border px-1.5 py-1 text-center text-[9.5px] font-black tracking-tight leading-tight whitespace-normal break-words shadow-2xs",
  );

  if (!isEdit) {
    return (
      <div className="mt-1">
        <span className={pillClassName} style={pillStyle} title={hoverSummary}>
          {badgeContent}
        </span>
      </div>
    );
  }

  const handleUnlink = async () => {
    try {
      await deleteLink.mutateAsync(link.id);
      toast.success(`Unlinked ${link.poleLabel} and restored original Tahi & Salang times.`);
      setOpen(false);
    } catch (error) {
      toast.error(extractErrorMessage(error, "Could not unlink steel pole."));
    }
  };

  return (
    <div className="mt-1">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          type="button"
          style={pillStyle}
          title={`${hoverSummary} — Click to manage or unlink`}
          className={cn(
            pillClassName,
            "min-h-[24px] cursor-pointer transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900",
          )}
          aria-label={`${link.poleLabel} locked pairing options`}
        >
          {badgeContent}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start" className="z-50">
            <Popover.Popup className="w-[min(320px,calc(100vw-24px))] space-y-2.5 rounded-lg border border-stone-300 bg-white p-3 text-left text-xs shadow-lg">
              <div className="flex items-start justify-between gap-2">
                <Popover.Title className="text-xs font-black text-stone-900">
                  🔒 {link.poleLabel} · Steel Pole Locked
                </Popover.Title>
                <Popover.Close
                  aria-label="Close pole details"
                  className="rounded p-0.5 text-stone-600 hover:bg-stone-100"
                >
                  <X className="size-3.5" />
                </Popover.Close>
              </div>
              <div className="space-y-1 rounded-md border border-stone-200 bg-stone-50 p-2 text-[11px] text-stone-800">
                <p>
                  <span className="font-bold">Gear:</span> P{resolvedHostP} · {link.hostSize} (#
                  {link.hostOrderReference} {link.hostCustomerName})
                </p>
                <p>
                  <span className="font-bold">Tip:</span> P{resolvedBellyP} · {link.bellySize} (#
                  {link.bellyOrderReference} {link.bellyCustomerName})
                </p>
                <p className="font-semibold text-stone-900">
                  Synced Tahi: {formatCapacityTime(link.syncedTahiTime, true)} · Synced Salang:{" "}
                  {formatCapacityTime(link.syncedSalangTime, true)}
                </p>
                <p className="font-bold text-teal-900">
                  Pull Belly at {formatCapacityTime(link.bellyPullOffTime, true)}
                </p>
              </div>
              <button
                type="button"
                disabled={deleteLink.isPending}
                onClick={handleUnlink}
                className="w-full rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-center text-xs font-bold text-rose-900 hover:bg-rose-100 disabled:opacity-50"
              >
                {deleteLink.isPending ? "Unlinking..." : "🔓 Unlink Pole (Restore Original Times)"}
              </button>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function BellyPolePickerControl({
  item,
  scheduleDate,
  candidates,
}: {
  item: RoastingScheduleItem;
  scheduleDate: string;
  candidates: PiggybackCandidate[];
}) {
  const [open, setOpen] = useState(false);
  const createLink = useCreatePiggybackLinkMutation();
  const setStandalone = useSetStandaloneBellyMutation();

  if (candidates.length === 0 || !item.orderId || !scheduleDate) return null;

  const best = candidates[0];
  const isStandalone = Boolean(item.isStandaloneBelly);
  const isBusy = createLink.isPending || setStandalone.isPending;

  const triggerLabel = isStandalone
    ? "⬜ Standalone"
    : best.matchType === "HostExact"
    ? `💡 Pair Pole (P${best.hostPriority} · Host Exact)`
    : `💡 Pair Pole (P${best.hostPriority} · Host ${best.hostShiftMinutes}m)`;

  const triggerClass = isStandalone
    ? "border border-stone-300 bg-stone-100 text-stone-700 hover:bg-stone-200"
    : best.matchType === "HostExact"
    ? "border border-dashed border-teal-500 bg-teal-50/75 text-teal-950 hover:bg-teal-100"
    : "border border-dashed border-amber-500 bg-amber-50/85 text-amber-950 hover:bg-amber-100";

  const handlePair = async (candidate: PiggybackCandidate) => {
    try {
      const created = await createLink.mutateAsync({
        scheduleDate,
        hostOrderId: candidate.hostOrderId,
        hostHeadIndex: candidate.hostHeadIndex,
        bellyOrderId: item.orderId!,
        bellyUnitIndex: item.orderUnitIndex ?? item.unitIndex ?? 1,
        hostScheduleId: candidate.hostScheduleId,
        bellyScheduleId: item.id,
      });
      toast.success(
        `Locked ${created.poleLabel} (${candidate.hostSize} + ${item.size || "Belly"}) at ${formatCapacityTime(created.syncedSalangTime, true)}.`,
      );
      setOpen(false);
    } catch (error) {
      toast.error(extractErrorMessage(error, "Could not pair steel pole."));
    }
  };

  const handleStandaloneToggle = async (nextStandalone: boolean) => {
    try {
      await setStandalone.mutateAsync({
        scheduleDate,
        bellyOrderId: item.orderId!,
        bellyUnitIndex: item.orderUnitIndex ?? item.unitIndex ?? 1,
        isStandalone: nextStandalone,
        bellyScheduleId: item.id,
      });
      toast.success(
        nextStandalone
          ? "Marked as Standalone Belly Pole."
          : "Cleared Standalone Belly flag.",
      );
      setOpen(false);
    } catch (error) {
      toast.error(extractErrorMessage(error, "Could not update standalone belly status."));
    }
  };

  return (
    <div className="mt-1">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          type="button"
          className={cn(
            "inline-block max-w-full min-h-[24px] cursor-pointer rounded px-1.5 py-0.5 text-[9.5px] font-bold leading-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900",
            triggerClass,
          )}
        >
          {triggerLabel}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start" className="z-50">
            <Popover.Popup className="max-h-[min(420px,var(--available-height))] w-[min(350px,calc(100vw-24px))] space-y-2 overflow-y-auto rounded-lg border border-stone-300 bg-white p-3 text-left text-xs shadow-lg">
              <div className="flex items-start justify-between gap-2">
                <Popover.Title className="text-xs font-black text-stone-900">
                  Pair Steel Pole (Strict ±30m)
                </Popover.Title>
                <Popover.Close
                  aria-label="Close pole picker"
                  className="rounded p-0.5 text-stone-600 hover:bg-stone-100"
                >
                  <X className="size-3.5" />
                </Popover.Close>
              </div>
              <div className="space-y-1.5">
                {candidates.map((candidate) => {
                  const isExact = candidate.matchType === "HostExact";
                  const shiftText = isExact
                    ? candidate.bellyShiftMinutes === 0
                      ? "Exact 0m match"
                      : `Belly ${candidate.bellyShiftMinutes}m early`
                    : `Host ${candidate.hostShiftMinutes}m early`;
                  return (
                    <button
                      key={`${candidate.hostOrderId}-${candidate.hostHeadIndex}-${candidate.hostScheduleId}`}
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePair(candidate)}
                      className={cn(
                        "w-full rounded-md border p-2 text-left transition-colors disabled:opacity-50",
                        isExact
                          ? "border-teal-200 bg-teal-50/70 hover:bg-teal-100"
                          : "border-amber-200 bg-amber-50/70 hover:bg-amber-100",
                      )}
                    >
                      <p className="font-bold text-stone-900">
                        {isExact ? "🟢" : "🟡"} P{candidate.hostPriority} · {candidate.hostSize} (Salang{" "}
                        {formatCapacityTime(candidate.hostBaseSalangTime, true)}) —{" "}
                        {isExact ? "Host Exact" : `Host ${candidate.hostShiftMinutes}m Early`}
                      </p>
                      <p className="mt-0.5 text-[11px] font-medium text-stone-700">
                        Sync both to {formatCapacityTime(candidate.syncedSalangTime, true)} · {shiftText} · Pull Belly at{" "}
                        {formatCapacityTime(candidate.bellyPullOffTime, true)}
                      </p>
                      <p className="mt-0.5 text-[10px] text-stone-500">
                        #{candidate.hostOrderReference} · {candidate.hostCustomerName}
                      </p>
                    </button>
                  );
                })}
              </div>
              <div className="border-t border-stone-200 pt-2">
                {!isStandalone ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleStandaloneToggle(true)}
                    className="w-full rounded-md border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-center text-xs font-bold text-stone-800 hover:bg-stone-100 disabled:opacity-50"
                  >
                    ⬜ Keep Standalone Belly Pole
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleStandaloneToggle(false)}
                    className="w-full rounded-md border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-center text-xs font-bold text-stone-800 hover:bg-stone-100 disabled:opacity-50"
                  >
                    ↩️ Clear Standalone Flag
                  </button>
                )}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
