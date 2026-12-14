import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Popover } from "@base-ui/react/popover";
import { X } from "lucide-react";
import { toast } from "sonner";
import axios from "axios";
import {
  poleMutationKey,
  useCreatePiggybackLinkMutation,
  useDeleteBellyPoleGroupMutation,
  useDeletePiggybackLinkMutation,
  useRemoveBellyFromPoleGroupMutation,
  useSetBellyAutoGroupOptOutMutation,
  useSetStandaloneBellyMutation,
  useUpsertBellyPoleGroupMutation,
  type BellyPoleCandidateDto,
  type BellyPoleGroupDto,
  type BellyUnitRefPayload,
  type PiggybackCandidate,
  type PiggybackPoleLink,
  type RoastingScheduleItem,
} from "@/hooks/useSchedules";
import { formatCapacityTime } from "@/utils/kitchenCapacity";
import { cn } from "@/lib/utils";
import { getPoleColorPalette } from "@/utils/poleColorPalette";

function extractErrorMessage(error: unknown, fallback: string) {
  if (axios.isAxiosError<{ message?: string; title?: string }>(error)) {
    return error.response?.data?.message || error.response?.data?.title || error.message || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

function usePoleAction(setOpen: (open: boolean) => void) {
  const client = useQueryClient();
  const pending = useRef(false);
  return async (action: () => Promise<void>, errorMessage: string) => {
    if (pending.current || client.isMutating({ mutationKey: poleMutationKey })) return;
    pending.current = true;
    setOpen(false);
    try {
      await action();
    } catch (error) {
      toast.error(extractErrorMessage(error, errorMessage));
    } finally {
      pending.current = false;
    }
  };
}

const getUnitIndex = (item: RoastingScheduleItem) => item.orderUnitIndex ?? item.unitIndex ?? 1;

function HostPiggybackSection({
  title,
  candidates,
  isBusy,
  onPair,
}: {
  title: string;
  candidates: PiggybackCandidate[];
  isBusy: boolean;
  onPair: (candidate: PiggybackCandidate) => Promise<void>;
}) {
  if (candidates.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-[10.5px] font-black uppercase tracking-wide text-teal-900">{title}</p>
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
            onClick={() => onPair(candidate)}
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
  );
}

function BellyCandidatesList({
  candidates,
  isOwner,
  isBusy,
  onSelect,
}: {
  candidates: BellyPoleCandidateDto[];
  isOwner: boolean;
  isBusy: boolean;
  onSelect: (candidate: BellyPoleCandidateDto) => Promise<void>;
}) {
  const visible = useMemo(() => candidates.filter((c) => !c.requiresOwnerSqueeze || isOwner), [candidates, isOwner]);
  if (visible.length === 0) return null;

  return (
    <div className="space-y-1.5">
      {visible.map((candidate, index) => {
        const isSqueeze = candidate.requiresOwnerSqueeze;
        const capLabel = isSqueeze
          ? `${candidate.resultingMemberCount}/4 SQUEEZE`
          : `${candidate.resultingMemberCount}/${candidate.resultingMemberCount > 3 ? 4 : 3}`;
        const actionVerb =
          candidate.kind === "JoinGroup"
            ? candidate.currentMemberCount >= 2 && !candidate.targetPoleLabel
              ? "Add Belly"
              : `Join ${candidate.targetPoleLabel || "Belly Pole"}`
            : "Combine Bellies";
        const memberSummary = candidate.previewMembers
          .map((m) => `#${m.orderReference} ${m.size}`)
          .join(" + ");

        return (
          <button
            key={`${candidate.kind}-${candidate.targetGroupId ?? "new"}-${index}`}
            type="button"
            disabled={isBusy}
            onClick={() => onSelect(candidate)}
            className={cn(
              "w-full rounded-md border p-2 text-left transition-colors disabled:opacity-50",
              isSqueeze
                ? "border-amber-400 bg-amber-50/90 hover:bg-amber-100"
                : "border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100",
            )}
          >
            <p className="font-bold text-stone-900">
              {isSqueeze ? "👑 " : "🥩 "}
              {isSqueeze ? `Owner Squeeze (${capLabel})` : `${actionVerb} (${capLabel})`} · Synced{" "}
              {formatCapacityTime(candidate.syncedSalangTime, true)} ({candidate.spreadMinutes}m spread)
            </p>
            <p className="mt-0.5 text-[10.5px] font-medium text-stone-700">{memberSummary}</p>
          </button>
        );
      })}
    </div>
  );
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
  const runAction = usePoleAction(setOpen);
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
    await runAction(async () => {
      await deleteLink.mutateAsync(link.id);
      toast.success(`Unlinked ${link.poleLabel} and restored original Tahi & Salang times.`);
    }, "Could not unlink steel pole.");
  };

  return (
    <div className="mt-1">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          type="button"
          disabled={deleteLink.isPending}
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

export function BellyPoleBadgeControl({
  item,
  group,
  scheduleDate,
  isEdit,
  isOwner = false,
}: {
  item: RoastingScheduleItem;
  group: BellyPoleGroupDto;
  scheduleDate: string;
  isEdit: boolean;
  isOwner?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const runAction = usePoleAction(setOpen);
  const upsertGroup = useUpsertBellyPoleGroupMutation();
  const deleteGroup = useDeleteBellyPoleGroupMutation();
  const removeMember = useRemoveBellyFromPoleGroupMutation();
  const setOptOut = useSetBellyAutoGroupOptOutMutation();
  const createPiggybackLink = useCreatePiggybackLinkMutation();

  const unitIndex = getUnitIndex(item);
  const memberIdx = group.members.findIndex(
    (m) => (m.scheduleId != null && m.scheduleId === item.id) || (m.orderId === item.orderId && m.unitIndex === unitIndex),
  );
  const isFirstMember = memberIdx <= 0;
  const palette = getPoleColorPalette(group.poleLabel, { isSqueeze: group.isSqueeze });
  const capacityRatio = group.isSqueeze
    ? `${group.memberCount}/${group.maxSqueezeCapacity} SQUEEZE`
    : `${group.memberCount}/${group.safeCapacity}`;

  const badgeContent = isFirstMember ? (
    <>
      <span className="inline-flex flex-wrap items-center justify-center gap-1 leading-tight">
        <span>🔗 {group.poleLabel}</span>
        {!group.isLocked && isEdit && (
          <span className="rounded bg-white/25 px-1 text-[8px] font-black uppercase tracking-wider">AUTO</span>
        )}
      </span>
      <span className="block text-[9px] leading-tight opacity-95">BELLY POLE ({capacityRatio})</span>
    </>
  ) : (
    <>
      <span className="block leading-tight">↳ {group.poleLabel}</span>
      <span className="block text-[9px] leading-tight">SAME POLE</span>
    </>
  );

  const memberSummary = group.members
    .map((m) => `${m.priority ? `P${m.priority} ` : ""}${m.size} (#${m.orderReference})`)
    .join(" + ");
  const hoverSummary = `${group.poleLabel} Belly-Only Pole (${capacityRatio}): ${memberSummary} · Synced Tahi ${formatCapacityTime(group.syncedTahiTime, true)} · Salang ${formatCapacityTime(group.syncedSalangTime, true)}`;

  const pillStyle = isFirstMember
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

  const piggybackCandidates = item.piggybackCandidates ?? [];
  const bellyCandidates = (item.bellyPoleCandidates ?? []).filter(
    (c) => !c.requiresOwnerSqueeze || isOwner,
  );
  const isBusy =
    upsertGroup.isPending ||
    deleteGroup.isPending ||
    removeMember.isPending ||
    setOptOut.isPending ||
    createPiggybackLink.isPending;

  const toMemberRefs = (members: BellyPoleGroupDto["members"]): BellyUnitRefPayload[] =>
    members.map((m) => ({
      orderId: m.orderId,
      unitIndex: m.unitIndex,
      scheduleId: m.scheduleId ?? null,
    }));

  const handleLockAuto = async () => {
    await runAction(async () => {
      const saved = await upsertGroup.mutateAsync({
        scheduleDate,
        groupId: null,
        members: toMemberRefs(group.members),
      });
      toast.success(`Locked ${saved.poleLabel} (${saved.memberCount}/${saved.safeCapacity} Bellies · 1 Pit).`);
    }, "Could not lock Belly-Only steel pole.");
  };

  const handleAddFromCandidate = async (candidate: BellyPoleCandidateDto) => {
    await runAction(async () => {
      const saved = await upsertGroup.mutateAsync({
        scheduleDate,
        groupId: group.isLocked ? (group.groupId ?? null) : null,
        members: toMemberRefs(candidate.previewMembers),
      });
      toast.success(
        `Updated ${saved.poleLabel} (${saved.memberCount}/${saved.isSqueeze ? saved.maxSqueezeCapacity : saved.safeCapacity}${saved.isSqueeze ? " Squeeze" : ""}).`,
      );
    }, "Could not add belly to steel pole.");
  };

  const handleUnlinkThisBelly = async () => {
    const orderId = item.orderId;
    if (!orderId) return;
    await runAction(async () => {
      if (group.isLocked && group.groupId) {
        await removeMember.mutateAsync({
          groupId: group.groupId,
          bellyOrderId: orderId,
          bellyUnitIndex: unitIndex,
          optOutAutoGroup: true,
        });
      } else {
        await setOptOut.mutateAsync({
          scheduleDate,
          bellyOrderId: orderId,
          bellyUnitIndex: unitIndex,
          bellyScheduleId: item.id,
          isOptedOut: true,
        });
      }
      toast.success(`Unlinked this belly from ${group.poleLabel} and restored baseline timings.`);
    }, "Could not unlink belly.");
  };

  const handleUngroupAll = async () => {
    await runAction(async () => {
      if (group.isLocked && group.groupId) {
        await deleteGroup.mutateAsync({ groupId: group.groupId, optOutAutoGroup: true });
      } else {
        await setOptOut.mutateAsync({
          scheduleDate,
          bellyOrderId: group.members[0].orderId,
          bellyUnitIndex: group.members[0].unitIndex,
          bellyScheduleId: group.members[0].scheduleId ?? null,
          isOptedOut: true,
          units: toMemberRefs(group.members),
        });
      }
      toast.success(`Ungrouped all bellies in ${group.poleLabel} and restored baseline timings.`);
    }, "Could not ungroup Belly-Only steel pole.");
  };

  const handleSwitchToHost = async (candidate: PiggybackCandidate) => {
    const orderId = item.orderId;
    if (!orderId) return;
    await runAction(async () => {
      const created = await createPiggybackLink.mutateAsync({
        scheduleDate,
        hostOrderId: candidate.hostOrderId,
        hostHeadIndex: candidate.hostHeadIndex,
        bellyOrderId: orderId,
        bellyUnitIndex: unitIndex,
        hostScheduleId: candidate.hostScheduleId,
        bellyScheduleId: item.id,
      });
      toast.success(
        `Switched belly onto ${created.poleLabel} with ${candidate.hostSize} (#${candidate.hostOrderReference}).`,
      );
    }, "Could not switch belly to ≤M Whole host.");
  };

  return (
    <div className="mt-1">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          type="button"
          disabled={isBusy}
          style={pillStyle}
          title={`${hoverSummary} — Click to manage Belly-Only pole`}
          className={cn(
            pillClassName,
            "min-h-[24px] cursor-pointer transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900",
          )}
          aria-label={`${group.poleLabel} Belly-Only pole options`}
        >
          {badgeContent}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start" className="z-50">
            <Popover.Popup className="max-h-[min(460px,var(--available-height))] w-[min(350px,calc(100vw-24px))] space-y-2.5 overflow-y-auto rounded-lg border border-stone-300 bg-white p-3 text-left text-xs shadow-lg">
              <div className="flex items-start justify-between gap-2">
                <Popover.Title className="text-xs font-black text-stone-900">
                  {group.isLocked ? "🔒" : "🤖"} {group.poleLabel} · Belly-Only Pole ({capacityRatio})
                </Popover.Title>
                <Popover.Close
                  aria-label="Close belly pole details"
                  className="rounded p-0.5 text-stone-600 hover:bg-stone-100"
                >
                  <X className="size-3.5" />
                </Popover.Close>
              </div>
              <div className="space-y-1 rounded-md border border-stone-200 bg-stone-50 p-2 text-[11px] text-stone-800">
                <p className="font-semibold text-stone-900">
                  Synced Tahi: {formatCapacityTime(group.syncedTahiTime, true)} · Synced Salang:{" "}
                  {formatCapacityTime(group.syncedSalangTime, true)}
                </p>
                {group.members.map((m, idx) => (
                  <p key={`${m.orderId}-${m.unitIndex}-${idx}`} className="text-[11px]">
                    • {m.priority ? `P${m.priority} ` : ""}
                    <span className="font-bold">{m.size}</span> (#{m.orderReference} {m.customerName})
                    {m.shiftMinutes !== 0 ? ` · ${m.shiftMinutes}m` : ""}
                  </p>
                ))}
              </div>

              {bellyCandidates.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-black uppercase tracking-wide text-indigo-900">
                    Add Belly to {group.poleLabel}
                  </p>
                  <BellyCandidatesList
                    candidates={bellyCandidates}
                    isOwner={isOwner}
                    isBusy={isBusy}
                    onSelect={handleAddFromCandidate}
                  />
                </div>
              )}

              {piggybackCandidates.length > 0 && (
                <div className="border-t border-stone-200 pt-2">
                  <HostPiggybackSection
                    title="Switch This Belly w/ ≤M Whole (0 Extra Pits)"
                    candidates={piggybackCandidates}
                    isBusy={isBusy}
                    onPair={handleSwitchToHost}
                  />
                </div>
              )}

              <div className="space-y-1.5 border-t border-stone-200 pt-2">
                {!group.isLocked && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleLockAuto}
                    className="w-full rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-center text-xs font-bold text-indigo-950 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    🔒 Lock Belly Pole ({group.memberCount}/{group.safeCapacity})
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleUnlinkThisBelly}
                  className="w-full rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-center text-xs font-bold text-rose-900 hover:bg-rose-100 disabled:opacity-50"
                >
                  🔓 Unlink This Belly
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleUngroupAll}
                  className="w-full rounded-md border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-center text-xs font-bold text-stone-800 hover:bg-stone-100 disabled:opacity-50"
                >
                  Ungroup All ({group.memberCount} Bellies)
                </button>
              </div>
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
  bellyCandidates = [],
  isOwner = false,
}: {
  item: RoastingScheduleItem;
  scheduleDate: string;
  candidates: PiggybackCandidate[];
  bellyCandidates?: BellyPoleCandidateDto[];
  isOwner?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const runAction = usePoleAction(setOpen);
  const createLink = useCreatePiggybackLinkMutation();
  const setStandalone = useSetStandaloneBellyMutation();
  const upsertBellyGroup = useUpsertBellyPoleGroupMutation();
  const setBellyOptOut = useSetBellyAutoGroupOptOutMutation();

  const visibleBellyCandidates = useMemo(
    () => bellyCandidates.filter((candidate) => !candidate.requiresOwnerSqueeze || isOwner),
    [bellyCandidates, isOwner],
  );
  const isOptedOutAuto = Boolean(item.isBellyAutoGroupOptedOut);
  const hasAnyOptions = candidates.length > 0 || visibleBellyCandidates.length > 0 || isOptedOutAuto;

  if (!hasAnyOptions || !item.orderId || !scheduleDate) return null;

  const best = candidates[0];
  const bestBelly = visibleBellyCandidates[0];
  const isStandalone = Boolean(item.isStandaloneBelly);
  const unitIndex = getUnitIndex(item);
  const isBusy =
    createLink.isPending ||
    setStandalone.isPending ||
    upsertBellyGroup.isPending ||
    setBellyOptOut.isPending;

  const triggerLabel = isStandalone
    ? "⬜ Standalone"
    : isOptedOutAuto && !best
    ? "♻️ Auto Off"
    : best
    ? best.matchType === "HostExact"
      ? `💡 Pair Pole (P${best.hostPriority} · Host Exact)`
      : `💡 Pair Pole (P${best.hostPriority} · Host ${best.hostShiftMinutes}m)`
    : bestBelly
    ? `🥩 Group Belly (${bestBelly.resultingMemberCount}/${bestBelly.requiresOwnerSqueeze ? 4 : 3})`
    : "💡 Pair Pole";

  const triggerClass = isStandalone || (isOptedOutAuto && !best)
    ? "border border-stone-300 bg-stone-100 text-stone-700 hover:bg-stone-200"
    : best
    ? best.matchType === "HostExact"
      ? "border border-dashed border-teal-500 bg-teal-50/75 text-teal-950 hover:bg-teal-100"
      : "border border-dashed border-amber-500 bg-amber-50/85 text-amber-950 hover:bg-amber-100"
    : "border border-dashed border-indigo-400 bg-indigo-50/80 text-indigo-950 hover:bg-indigo-100";

  const handlePair = async (candidate: PiggybackCandidate) => {
    await runAction(async () => {
      const created = await createLink.mutateAsync({
        scheduleDate,
        hostOrderId: candidate.hostOrderId,
        hostHeadIndex: candidate.hostHeadIndex,
        bellyOrderId: item.orderId!,
        bellyUnitIndex: unitIndex,
        hostScheduleId: candidate.hostScheduleId,
        bellyScheduleId: item.id,
      });
      toast.success(
        `Locked ${created.poleLabel} (${candidate.hostSize} + ${item.size || "Belly"}) at ${formatCapacityTime(created.syncedSalangTime, true)}.`,
      );
    }, "Could not pair steel pole.");
  };

  const handleGroupBellies = async (candidate: BellyPoleCandidateDto) => {
    await runAction(async () => {
      const saved = await upsertBellyGroup.mutateAsync({
        scheduleDate,
        groupId: candidate.targetGroupId ?? null,
        members: candidate.previewMembers.map((m) => ({
          orderId: m.orderId,
          unitIndex: m.unitIndex,
          scheduleId: m.scheduleId ?? null,
        })),
      });
      toast.success(
        `Locked ${saved.poleLabel} (${saved.memberCount}/${saved.isSqueeze ? saved.maxSqueezeCapacity : saved.safeCapacity} Bellies · 1 Pit).`,
      );
    }, "Could not group bellies on steel pole.");
  };

  const handleReenableAuto = async () => {
    await runAction(async () => {
      await setBellyOptOut.mutateAsync({
        scheduleDate,
        bellyOrderId: item.orderId!,
        bellyUnitIndex: unitIndex,
        bellyScheduleId: item.id,
        isOptedOut: false,
      });
      toast.success("Re-enabled automatic Belly-Only steel-pole grouping.");
    }, "Could not re-enable auto belly grouping.");
  };

  const handleStandaloneToggle = async (nextStandalone: boolean) => {
    await runAction(async () => {
      await setStandalone.mutateAsync({
        scheduleDate,
        bellyOrderId: item.orderId!,
        bellyUnitIndex: unitIndex,
        isStandalone: nextStandalone,
        bellyScheduleId: item.id,
      });
      toast.success(
        nextStandalone
          ? "Marked as Standalone Belly Pole."
          : "Cleared Standalone Belly flag.",
      );
    }, "Could not update standalone belly status.");
  };

  return (
    <div className="mt-1">
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          type="button"
          disabled={isBusy}
          className={cn(
            "inline-block max-w-full min-h-[24px] cursor-pointer rounded px-1.5 py-0.5 text-[9.5px] font-bold leading-tight transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-900",
            triggerClass,
          )}
        >
          {triggerLabel}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="start" className="z-50">
            <Popover.Popup className="max-h-[min(460px,var(--available-height))] w-[min(355px,calc(100vw-24px))] space-y-2.5 overflow-y-auto rounded-lg border border-stone-300 bg-white p-3 text-left text-xs shadow-lg">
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
              <HostPiggybackSection
                title="Pair w/ ≤M Whole Lechon (0 Extra Pits)"
                candidates={candidates}
                isBusy={isBusy}
                onPair={handlePair}
              />
              {visibleBellyCandidates.length > 0 && (
                <div className={cn("space-y-1.5", candidates.length > 0 && "border-t border-stone-200 pt-2")}>
                  <p className="text-[10.5px] font-black uppercase tracking-wide text-indigo-900">
                    Belly-Only Pole (2–4 Bellies · 1 Pit)
                  </p>
                  <BellyCandidatesList
                    candidates={visibleBellyCandidates}
                    isOwner={isOwner}
                    isBusy={isBusy}
                    onSelect={handleGroupBellies}
                  />
                </div>
              )}
              <div className="space-y-1.5 border-t border-stone-200 pt-2">
                {isOptedOutAuto && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleReenableAuto}
                    className="w-full rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-center text-xs font-bold text-indigo-950 hover:bg-indigo-100 disabled:opacity-50"
                  >
                    ♻️ Re-enable Auto Belly Grouping
                  </button>
                )}
                {candidates.length > 0 && (
                  !isStandalone ? (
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
                  )
                )}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
