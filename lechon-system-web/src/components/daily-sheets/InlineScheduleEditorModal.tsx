import { useState, useEffect, useId, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  useOverrideScheduleMutation,
  useResetSchedulesToAutoMutation,
  type RoastingScheduleItem,
  type ScheduleSnapshotRestorePayload,
  type ScheduleUndoEntry,
} from "@/hooks/useSchedules";
import { useMenuCategories } from "@/hooks/useCms";
import { useRidersQuery } from "@/hooks/useRiders";
import type { RenderedKitchenRow } from "@/utils/dispatchRoster";
import { getHeadRider, namedRider, sameRider } from "@/utils/splitMoto";
import { formatCapacityTime } from "@/utils/kitchenCapacity";
import { Clock, User, MapPin, Package, FileText, Calendar } from "lucide-react";

import axios from "axios";

interface InlineScheduleEditorModalProps {
  item: RoastingScheduleItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editHead?: boolean;
  canSubstitute?: boolean;
  allRows?: RenderedKitchenRow[];
  onPushUndo?: (entry: ScheduleUndoEntry) => void;
}

interface PoleMemberSnapshotInfo {
  scheduleId?: number;
  orderItemId: number;
  unitIndex: number;
  priority: number | null;
  tahiStartTime: string;
  salangStartTime: string;
  packagingStartTime?: string;
  riderDepartureTime: string | null;
  clearRiderDepartureTime: boolean;
  isManualOverride: boolean;
  effectiveCategoryId?: number;
  targetDeliveryTime?: string;
}

interface PoleEditingContext {
  poleLabel: string;
  checkboxLabel: string;
  poleScheduleIds: number[];
  members: PoleMemberSnapshotInfo[];
  hasAnyManualOverride: boolean;
}

const formatToHHMM = (timeString?: string | null): string => {
  if (!timeString) return "";
  try {
    if (timeString.length <= 8 && timeString.includes(":")) {
      const [h, m] = timeString.split(":");
      return `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
    }
    const d = new Date(timeString);
    if (isNaN(d.getTime())) return "";
    const h = String(d.getHours()).padStart(2, "0");
    const m = String(d.getMinutes()).padStart(2, "0");
    return `${h}:${m}`;
  } catch {
    return "";
  }
};

const formatReadableDate = (timeString?: string | null): string => {
  if (!timeString) return "-";
  try {
    const d = new Date(timeString);
    if (isNaN(d.getTime())) return timeString;
    return d.toLocaleString("en-PH", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return timeString;
  }
};

const getOrderDateStr = (referenceDateStr?: string | null): string => {
  if (!referenceDateStr) {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  // Pure local date or ISO without Z / timezone offset (e.g. "2026-10-26T12:00:00")
  if (typeof referenceDateStr === "string" && /^\d{4}-\d{2}-\d{2}/.test(referenceDateStr)) {
    if (!referenceDateStr.includes("Z") && !/[+-]\d{2}:\d{2}$/.test(referenceDateStr)) {
      return referenceDateStr.substring(0, 10);
    }
  }

  // If it has timezone offset or Z, parse as Date and extract local calendar date
  const d = new Date(referenceDateStr);
  if (!isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};

const buildIsoTime = (referenceDateStr: string | undefined, timeHHMM: string): string | undefined => {
  if (!timeHHMM || !timeHHMM.trim()) return undefined;
  const orderDateStr = getOrderDateStr(referenceDateStr);
  const parts = timeHHMM.trim().split(":");
  if (parts.length < 2) return undefined;
  const hours = parts[0].padStart(2, "0");
  const minutes = parts[1].padStart(2, "0");
  return `${orderDateStr}T${hours}:${minutes}:00`;
};

const timeToMinutes = (hhmm: string): number | null => {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
};

const minutesToTime = (totalMinutes: number): string => {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

function formatUndoPriorityPrefix(priorities: (number | null | undefined)[], fallbackRef: string): string {
  const unique = [...new Set(priorities.filter((p): p is number => typeof p === "number" && p > 0))].sort(
    (a, b) => a - b
  );
  if (unique.length === 0) return fallbackRef;
  if (unique.length === 1) return `P${unique[0]}`;
  const isContiguous = unique.every((p, idx) => idx === 0 || p === unique[idx - 1] + 1);
  return isContiguous ? `P${unique[0]}–P${unique[unique.length - 1]}` : unique.map((p) => `P${p}`).join(", ");
}

function toSnapshotPayload(member: PoleMemberSnapshotInfo): ScheduleSnapshotRestorePayload {
  return {
    orderItemId: member.orderItemId,
    unitIndex: member.unitIndex,
    scheduleId: member.scheduleId,
    tahiStartTime: member.tahiStartTime,
    salangStartTime: member.salangStartTime,
    packagingStartTime: member.packagingStartTime,
    riderDepartureTime: member.riderDepartureTime,
    clearRiderDepartureTime: member.clearRiderDepartureTime,
    isManualOverride: member.isManualOverride,
  };
}

function resolvePoleEditingContext(
  item: RoastingScheduleItem | null,
  allRows: RenderedKitchenRow[]
): PoleEditingContext | null {
  if (!item) return null;

  const findRowByScheduleOrUnit = (
    scheduleId?: number | null,
    orderId?: number,
    unitIndex?: number
  ): RenderedKitchenRow | undefined => {
    if (scheduleId != null) {
      const byId = allRows.find((r) => r.item.id === scheduleId);
      if (byId) return byId;
    }
    if (orderId != null && unitIndex != null) {
      return allRows.find(
        (r) =>
          r.item.orderId === orderId &&
          (r.item.orderUnitIndex ?? r.item.unitIndex ?? 1) === unitIndex
      );
    }
    return undefined;
  };

  if (item.piggybackLink) {
    const link = item.piggybackLink;
    const hostRow =
      findRowByScheduleOrUnit(link.hostScheduleId, link.hostOrderId, link.hostHeadIndex) ??
      (!item.isBelly ? { item, priority: item.priority ?? null } : undefined);
    const bellyRow =
      findRowByScheduleOrUnit(link.bellyScheduleId, link.bellyOrderId, link.bellyUnitIndex) ??
      (item.isBelly ? { item, priority: item.priority ?? null } : undefined);

    const members: PoleMemberSnapshotInfo[] = [
      {
        scheduleId: link.hostScheduleId ?? hostRow?.item.id,
        orderItemId: hostRow?.item.orderItemId ?? 0,
        unitIndex: hostRow?.item.unitIndex ?? 1,
        priority: hostRow?.priority ?? link.hostPriority ?? null,
        tahiStartTime: link.originalHostTahiTime ?? hostRow?.item.tahiStartTime ?? link.syncedTahiTime,
        salangStartTime: link.originalHostSalangTime ?? hostRow?.item.salangStartTime ?? link.syncedSalangTime,
        packagingStartTime: hostRow?.item.packagingStartTime,
        riderDepartureTime: hostRow?.item.riderDepartureTime ?? null,
        clearRiderDepartureTime: hostRow ? hostRow.item.riderDepartureTime == null : false,
        isManualOverride:
          link.originalHostIsManualOverride ??
          (link.matchType === "HostEarly" ? false : Boolean(hostRow?.item.isManualOverride)),
        effectiveCategoryId: hostRow?.item.fulfilledItemCategoryId ?? hostRow?.item.bookedItemCategoryId,
        targetDeliveryTime: hostRow?.item.targetDeliveryTime,
      },
      {
        scheduleId: link.bellyScheduleId ?? bellyRow?.item.id,
        orderItemId: bellyRow?.item.orderItemId ?? 0,
        unitIndex: bellyRow?.item.unitIndex ?? 1,
        priority: bellyRow?.priority ?? link.bellyPriority ?? null,
        tahiStartTime: link.originalBellyTahiTime ?? bellyRow?.item.tahiStartTime ?? link.syncedTahiTime,
        salangStartTime: link.originalBellySalangTime ?? bellyRow?.item.salangStartTime ?? link.syncedSalangTime,
        packagingStartTime: bellyRow?.item.packagingStartTime,
        riderDepartureTime: bellyRow?.item.riderDepartureTime ?? null,
        clearRiderDepartureTime: bellyRow ? bellyRow.item.riderDepartureTime == null : false,
        isManualOverride: link.originalBellyIsManualOverride ?? Boolean(bellyRow?.item.isManualOverride),
        effectiveCategoryId: bellyRow?.item.fulfilledItemCategoryId ?? bellyRow?.item.bookedItemCategoryId,
        targetDeliveryTime: bellyRow?.item.targetDeliveryTime,
      },
    ];

    const poleScheduleIds = members
      .map((m) => m.scheduleId)
      .filter((id): id is number => typeof id === "number" && id > 0);
    const hasExplicitLinkMod =
      link.originalHostIsManualOverride !== undefined || link.originalBellyIsManualOverride !== undefined;
    const hasAnyManualOverride = hasExplicitLinkMod
      ? Boolean(link.originalHostIsManualOverride || link.originalBellyIsManualOverride)
      : Boolean(
          (hostRow?.item.isManualOverride && link.matchType !== "HostEarly") ||
            bellyRow?.item.isManualOverride
        );

    return {
      poleLabel: link.poleLabel,
      checkboxLabel: `Shift entire ${link.poleLabel} together (Host + Belly)`,
      poleScheduleIds,
      members,
      hasAnyManualOverride,
    };
  }

  if (item.bellyPoleGroup) {
    const group = item.bellyPoleGroup;
    const members: PoleMemberSnapshotInfo[] =
      group.members.length > 0
        ? group.members.map((m) => {
            const row =
              findRowByScheduleOrUnit(m.scheduleId, m.orderId, m.unitIndex) ??
              (m.scheduleId === item.id ||
              (m.orderId === item.orderId && m.unitIndex === (item.orderUnitIndex ?? item.unitIndex ?? 1))
                ? { item, priority: item.priority ?? null }
                : undefined);
            return {
              scheduleId: m.scheduleId ?? row?.item.id,
              orderItemId: row?.item.orderItemId ?? 0,
              unitIndex: row?.item.unitIndex ?? m.unitIndex,
              priority: row?.priority ?? m.priority ?? null,
              tahiStartTime: m.baseTahiTime ?? row?.item.tahiStartTime ?? group.syncedTahiTime,
              salangStartTime: m.baseSalangTime ?? row?.item.salangStartTime ?? group.syncedSalangTime,
              packagingStartTime: row?.item.packagingStartTime,
              riderDepartureTime: row?.item.riderDepartureTime ?? m.riderDepartureTime ?? null,
              clearRiderDepartureTime: row ? row.item.riderDepartureTime == null : false,
              isManualOverride: Boolean(m.originalIsManualOverride || row?.item.isManualOverride),
              effectiveCategoryId: row?.item.fulfilledItemCategoryId ?? row?.item.bookedItemCategoryId,
              targetDeliveryTime: row?.item.targetDeliveryTime,
            };
          })
        : allRows
            .filter((r) => r.item.bellyPoleGroup?.groupKey === group.groupKey)
            .map((row) => ({
              scheduleId: row.item.id,
              orderItemId: row.item.orderItemId ?? row.item.id,
              unitIndex: row.item.unitIndex ?? 1,
              priority: row.priority,
              tahiStartTime: row.item.tahiStartTime,
              salangStartTime: row.item.salangStartTime,
              packagingStartTime: row.item.packagingStartTime,
              riderDepartureTime: row.item.riderDepartureTime ?? null,
              clearRiderDepartureTime: row.item.riderDepartureTime == null,
              isManualOverride: Boolean(row.item.isManualOverride),
              effectiveCategoryId: row.item.fulfilledItemCategoryId ?? row.item.bookedItemCategoryId,
              targetDeliveryTime: row.item.targetDeliveryTime,
            }));

    const count = group.memberCount || members.length;
    const poleScheduleIds = members
      .map((m) => m.scheduleId)
      .filter((id): id is number => typeof id === "number" && id > 0);
    const hasAnyManualOverride = members.some((m) => m.isManualOverride);

    return {
      poleLabel: group.poleLabel,
      checkboxLabel: `Shift entire ${group.poleLabel} together (${count} ${count === 1 ? "belly" : "bellies"})`,
      poleScheduleIds,
      members,
      hasAnyManualOverride,
    };
  }

  return null;
}

export function InlineScheduleEditorModal({
  item,
  open,
  onOpenChange,
  editHead = false,
  canSubstitute = true,
  allRows = [],
  onPushUndo,
}: InlineScheduleEditorModalProps) {
  const { data: registeredRiders = [] } = useRidersQuery();
  const { data: menuCategories = [] } = useMenuCategories();
  const shiftPoleCheckboxId = useId();
  const confirmDepartureId = useId();

  const [tahiTime, setTahiTime] = useState("");
  const [salangTime, setSalangTime] = useState("");
  const [departureTime, setDepartureTime] = useState("");
  const [confirmedDeparturePair, setConfirmedDeparturePair] = useState("");
  const [ovenRider, setOvenRider] = useState("");
  const [remarks, setRemarks] = useState("");
  const [customWeightDisplay, setCustomWeightDisplay] = useState("");
  const [fulfilledCategoryId, setFulfilledCategoryId] = useState<number | null>(null);
  const [shiftEntirePole, setShiftEntirePole] = useState(true);
  const [hasManuallyEditedTahi, setHasManuallyEditedTahi] = useState(false);
  const [tahiLeadMinutes, setTahiLeadMinutes] = useState<number | null>(null);

  const overrideMutation = useOverrideScheduleMutation();
  const resetAutoMutation = useResetSchedulesToAutoMutation();

  const poleContext = useMemo(() => resolvePoleEditingContext(item, allRows), [item, allRows]);

  useEffect(() => {
    if (item && open) {
      const initialTahi = formatToHHMM(
        item.piggybackLink?.syncedTahiTime ?? item.bellyPoleGroup?.syncedTahiTime ?? item.tahiStartTime
      );
      const initialSalang = formatToHHMM(
        item.piggybackLink?.syncedSalangTime ?? item.bellyPoleGroup?.syncedSalangTime ?? item.salangStartTime
      );
      setTahiTime(initialTahi);
      setSalangTime(initialSalang);
      setDepartureTime(
        formatToHHMM(item.cookingDepartureTime ?? item.riderDepartureTime ?? item.targetDeliveryTime)
      );
      setConfirmedDeparturePair("");
      setOvenRider(namedRider(item.riderName) ?? "");
      setRemarks(item.remarks || "");
      setCustomWeightDisplay(item.customWeightDisplay || "");
      setFulfilledCategoryId(item.fulfilledItemCategoryId ?? null);
      setShiftEntirePole(true);
      setHasManuallyEditedTahi(false);
      const tahiMins = timeToMinutes(initialTahi);
      const salangMins = timeToMinutes(initialSalang);
      setTahiLeadMinutes(
        tahiMins !== null && salangMins !== null && salangMins >= tahiMins
          ? salangMins - tahiMins
          : null
      );
    }
  }, [item, open]);

  if (!item) return null;

  const targetId = item.orderItemId || item.id;
  const riderName = editHead ? getHeadRider(item).name : namedRider(item.riderName);
  const riderPhone = registeredRiders.find((rider) => sameRider(rider.fullName, riderName))?.phoneNumber;
  const initialTahiHHMM = formatToHHMM(
    item.piggybackLink?.syncedTahiTime ?? item.bellyPoleGroup?.syncedTahiTime ?? item.tahiStartTime
  );
  const initialSalangHHMM = formatToHHMM(
    item.piggybackLink?.syncedSalangTime ?? item.bellyPoleGroup?.syncedSalangTime ?? item.salangStartTime
  );
  const originalDeparture = item.cookingDepartureTime ?? item.riderDepartureTime ?? item.targetDeliveryTime;
  const initialDepartureHHMM = formatToHHMM(originalDeparture);
  const refDate = item.targetDeliveryTime || undefined;
  const effectiveSalang = item.piggybackLink?.syncedSalangTime ?? item.bellyPoleGroup?.syncedSalangTime ?? item.salangStartTime;
  const departureStamp = departureTime === initialDepartureHHMM ? buildIsoTime(originalDeparture, departureTime) : buildIsoTime(refDate, departureTime);
  const salangStamp = buildIsoTime(salangTime === initialSalangHHMM ? effectiveSalang || refDate : refDate, salangTime);
  const departureBeforeSalang = Boolean(departureStamp && salangStamp &&
    departureStamp.slice(0, 10) === salangStamp.slice(0, 10) && departureStamp < salangStamp);
  const departureMinutes = timeToMinutes(departureTime);
  const oppositeMeridiem = departureMinutes !== null && departureMinutes < 720 ? "PM" : "AM";
  const oppositeClock = departureMinutes === null ? "" : minutesToTime((departureMinutes + 720) % 1440);
  const departurePair = `${departureStamp}|${salangStamp}`;
  const departureConfirmed = confirmedDeparturePair === departurePair;
  const isOven = item.effectiveCookingStation === "Oven";

  const isMemberClockShifted = (member: {
    effectiveCategoryId?: number;
    salangStartTime?: string;
    tahiStartTime?: string;
    riderDepartureTime?: string | null;
    targetDeliveryTime?: string;
  }): boolean => {
    const cat = menuCategories.find((c) => c.id === member.effectiveCategoryId);
    if (!cat) return false;
    const depHHMM = formatToHHMM(member.riderDepartureTime ?? member.targetDeliveryTime);
    const depMins = timeToMinutes(depHHMM);
    const salangMins = timeToMinutes(formatToHHMM(member.salangStartTime));
    const tahiMins = timeToMinutes(formatToHHMM(member.tahiStartTime));
    if (depMins === null || salangMins === null || tahiMins === null) return false;
    const expectedSalang = ((depMins - 30 - (cat.salangDurationMinutes ?? 180)) % 1440 + 1440) % 1440;
    const expectedTahi = ((expectedSalang - (cat.tahiDurationMinutes ?? 60)) % 1440 + 1440) % 1440;
    return salangMins !== expectedSalang || tahiMins !== expectedTahi;
  };

  const singleMemberBaseline = poleContext
    ? poleContext.members.find(
        (m) =>
          m.scheduleId === item.id ||
          (m.orderItemId === targetId && m.unitIndex === (item.unitIndex ?? 1))
      )
    : undefined;

  const singleRowModOrShifted = Boolean(
    singleMemberBaseline
      ? singleMemberBaseline.isManualOverride || isMemberClockShifted(singleMemberBaseline)
      : item.isManualOverride ||
          isMemberClockShifted({
            effectiveCategoryId: item.fulfilledItemCategoryId ?? item.bookedItemCategoryId,
            salangStartTime: item.salangStartTime,
            tahiStartTime: item.tahiStartTime,
            riderDepartureTime: item.riderDepartureTime,
            targetDeliveryTime: item.targetDeliveryTime,
          })
  );

  const showResetToAutoButton = poleContext && shiftEntirePole
    ? poleContext.hasAnyManualOverride || poleContext.members.some((m) => isMemberClockShifted(m))
    : singleRowModOrShifted;

  const handleSalangChange = (nextSalang: string) => {
    setSalangTime(nextSalang);
    if (hasManuallyEditedTahi || tahiLeadMinutes === null) return;
    const nextSalangMins = timeToMinutes(nextSalang);
    if (nextSalangMins === null) return;
    setTahiTime(minutesToTime(nextSalangMins - tahiLeadMinutes));
  };

  const handleTahiChange = (nextTahi: string) => {
    setTahiTime(nextTahi);
    setHasManuallyEditedTahi(true);
  };

  const autoComputeProductionTimes = () => {
    const effectiveCatId = fulfilledCategoryId ?? item.bookedItemCategoryId;
    const targetCategory = menuCategories.find((category) => category.id === effectiveCatId);
    const anchorMinutes = timeToMinutes(
      departureTime || formatToHHMM(item.riderDepartureTime ?? item.targetDeliveryTime)
    );
    if (anchorMinutes === null) return;

    const packagingDuration = 30;
    const salangDuration = targetCategory?.salangDurationMinutes ?? 180;
    const tahiDuration = targetCategory?.tahiDurationMinutes ?? 60;
    const packagingMinutes = anchorMinutes - packagingDuration;
    const newSalangMinutes = packagingMinutes - salangDuration;
    setSalangTime(minutesToTime(newSalangMinutes));
    setTahiTime(minutesToTime(newSalangMinutes - tahiDuration));
    setHasManuallyEditedTahi(false);
    setTahiLeadMinutes(tahiDuration);
  };

  const handleSubstitutionChange = (newCatId: number | null, fallbackBookedCatId?: number) => {
    setFulfilledCategoryId(newCatId);

    // Dynamic Schedule Recalculation (Auto-Shift Tahi & Salang Earlier) on Size Upgrade / Substitution
    const effectiveCatId = newCatId ?? (item.bookedItemCategoryId || fallbackBookedCatId);
    const targetCategory = menuCategories.find((c) => c.id === effectiveCatId);

    if (targetCategory) {
      const salangDuration = targetCategory.salangDurationMinutes ?? 180;
      const tahiDuration = targetCategory.tahiDurationMinutes ?? 60;
      const packagingDuration = 30;

      const anchorHHMM = departureTime || formatToHHMM(item.riderDepartureTime ?? item.targetDeliveryTime);
      const anchorMinutes = timeToMinutes(anchorHHMM);

      if (anchorMinutes !== null) {
        const packagingMinutes = anchorMinutes - packagingDuration;
        const newSalangMinutes = packagingMinutes - salangDuration;
        const newTahiMinutes = newSalangMinutes - tahiDuration;

        setSalangTime(minutesToTime(newSalangMinutes));
        setTahiTime(minutesToTime(newTahiMinutes));
        setHasManuallyEditedTahi(false);
        setTahiLeadMinutes(tahiDuration);
      }
    }
  };

  const buildUndoEntry = (
    actionNoun: string,
    applyToWholePole: boolean
  ): ScheduleUndoEntry | null => {
    const clickedRowSnapshot: ScheduleSnapshotRestorePayload = singleMemberBaseline
      ? toSnapshotPayload(singleMemberBaseline)
      : {
          orderItemId: targetId,
          unitIndex: item.unitIndex ?? 1,
          scheduleId: item.id,
          tahiStartTime: item.tahiStartTime,
          salangStartTime: item.salangStartTime,
          packagingStartTime: item.packagingStartTime,
          riderDepartureTime: item.riderDepartureTime ?? null,
          clearRiderDepartureTime: item.riderDepartureTime == null,
          isManualOverride: Boolean(item.isManualOverride),
        };

    const snapshots =
      applyToWholePole && poleContext && poleContext.members.length > 0
        ? poleContext.members.map(toSnapshotPayload)
        : [clickedRowSnapshot];

    const clickedRowPriority =
      allRows.find((r) => r.item.id === item.id)?.priority ?? item.priority ?? null;
    const priorities =
      applyToWholePole && poleContext
        ? poleContext.members.map((m) => m.priority)
        : [clickedRowPriority];
    const fallbackRef = `#${item.orderReference || item.orderId || item.id}`;
    const prefix = formatUndoPriorityPrefix(priorities, fallbackRef);

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      label: `${prefix} ${actionNoun}`,
      primaryOrderItemId: targetId,
      primaryUnitIndex: editHead ? item.unitIndex : undefined,
      snapshots,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (departureBeforeSalang && !departureConfirmed) return;

    const salangChanged = salangTime !== initialSalangHHMM;
    const tahiChanged = tahiTime !== initialTahiHHMM;
    const departureChanged = departureTime !== initialDepartureHHMM;
    const willShiftPole = Boolean(poleContext && shiftEntirePole && (salangChanged || tahiChanged));
    const actionNoun = salangChanged ? "Salang" : tahiChanged ? "Tahi" : departureChanged ? "Departure" : null;
    const pendingUndo = actionNoun ? buildUndoEntry(actionNoun, willShiftPole) : null;

    try {
      const formattedDeparture = isOven && !departureChanged ? undefined : departureStamp;

      await overrideMutation.mutateAsync({
        orderItemId: targetId,
        unitIndex: editHead ? item.unitIndex : undefined,
        tahiStartTime: !isOven || tahiChanged ? buildIsoTime(refDate, tahiTime) : undefined,
        salangStartTime: !isOven || salangChanged ? salangStamp : undefined,
        riderDepartureTime: formattedDeparture,
        departureTime: formattedDeparture,
        confirmDepartureBeforeSalang: departureBeforeSalang && departureConfirmed,
        remarks: isOven ? remarks.trim() : remarks.trim() || undefined,
        riderName: isOven && item.fulfillment === 1 && ovenRider !== (namedRider(item.riderName) ?? "") ? ovenRider : undefined,
        customWeightDisplay: isOven ? undefined : customWeightDisplay,
        fulfilledItemCategoryId: isOven || !canSubstitute ? undefined : fulfilledCategoryId ?? 0,
        shiftEntirePole: Boolean(poleContext && shiftEntirePole),
        poleScheduleIds: poleContext && shiftEntirePole ? poleContext.poleScheduleIds : undefined,
      });

      if (pendingUndo && onPushUndo) {
        onPushUndo(pendingUndo);
      }

      toast.success(
        willShiftPole && poleContext
          ? `Shifted ${poleContext.poleLabel} timings together`
          : `Schedule overridden for ${item.customerName || `Order #${item.orderId || item.id}`}`
      );
      onOpenChange(false);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(
          err.response?.data?.message || "Failed to update schedule override."
        );
      } else {
        toast.error("Failed to update schedule override.");
      }
    }
  };

  const handleResetToAutoClock = async () => {
    const applyWholePole = Boolean(poleContext && shiftEntirePole);
    const pendingUndo = buildUndoEntry("Reset Auto", applyWholePole);

    try {
      const targets =
        applyWholePole && poleContext
          ? poleContext.members.map((m) => ({
              orderItemId: m.orderItemId,
              unitIndex: m.unitIndex,
              scheduleId: m.scheduleId,
            }))
          : [
              {
                orderItemId: targetId,
                unitIndex: item.unitIndex ?? 1,
                scheduleId: item.id,
              },
            ];

      await resetAutoMutation.mutateAsync({
        orderItemId: targetId,
        unitIndex: item.unitIndex ?? 1,
        scheduleId: item.id,
        resetEntirePole: applyWholePole,
        targets,
      });

      if (pendingUndo && onPushUndo) {
        onPushUndo(pendingUndo);
      }

      toast.success(
        applyWholePole && poleContext
          ? `Reset ${poleContext.poleLabel} to auto clock.`
          : `Reset schedule to auto clock for ${item.customerName || `Order #${item.orderId || item.id}`}.`
      );
      onOpenChange(false);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        toast.error(
          err.response?.data?.message || "Failed to reset schedule to auto clock."
        );
      } else {
        toast.error("Failed to reset schedule to auto clock.");
      }
    }
  };

  const isBusy = overrideMutation.isPending || resetAutoMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-amber-600" />
            <DialogTitle>Production &amp; Logistics Override</DialogTitle>
          </div>
          <DialogDescription>
            Adjust production timings or remarks for Order #{item.orderReference || item.orderId || item.id}{editHead && (item.unitTotal ?? 1) > 1 ? ` · Head ${item.unitIndex}/${item.unitTotal}` : ""}.
          </DialogDescription>
        </DialogHeader>

        {/* Read-Only Dossier Card */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-0.5">
              <span className="text-muted-foreground flex items-center gap-1 font-medium">
                <User className="w-3.5 h-3.5" /> Customer Name
              </span>
              <p className="font-semibold text-slate-900 text-sm">{item.customerName || "-"}</p>
            </div>
            <div className="space-y-0.5">
              <span className="text-muted-foreground flex items-center gap-1 font-medium">
                <Package className="w-3.5 h-3.5" /> Size &amp; Weight
              </span>
              <p className="font-semibold text-slate-900 text-sm">
                {item.size || "-"} {item.weight ? `(${item.weight.replace(/\s*kg\b/gi, "").replace(/\.00\b/g, "").replace(/\.0\b/g, "").trim()})` : ""}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-200">
            <div className="space-y-0.5">
              <span className="text-muted-foreground flex items-center gap-1 font-medium">
                <Calendar className="w-3.5 h-3.5" /> Target Delivery Time
              </span>
              <p className="font-semibold text-red-600">{formatReadableDate(item.targetDeliveryTime)}</p>
            </div>
            <div className="space-y-0.5">
              <span className="text-muted-foreground flex items-center gap-1 font-medium">
                <MapPin className="w-3.5 h-3.5" /> Destination Address
              </span>
              <p className="font-medium text-slate-800 line-clamp-2" title={item.location}>
                {item.location || "-"}
              </p>
            </div>
          </div>
        </div>

        {/* Form Inputs */}
        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          {poleContext && (
            <div className="rounded-lg border border-teal-300 bg-teal-50/70 px-3 py-2.5">
              <label
                htmlFor={shiftPoleCheckboxId}
                className="flex min-h-[28px] cursor-pointer items-start gap-2.5 text-xs font-bold text-teal-950"
              >
                <input
                  id={shiftPoleCheckboxId}
                  type="checkbox"
                  checked={shiftEntirePole}
                  onChange={(e) => setShiftEntirePole(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-teal-500 text-teal-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
                />
                <span>
                  {poleContext.checkboxLabel}
                  <span className="mt-0.5 block text-[11px] font-normal text-teal-900">
                    {shiftEntirePole
                      ? "Shifts Tahi & Salang across all pole members together without breaking the pole. Remarks, Rider & Departure apply only to this row."
                      : "Unchecked: updates only this row and may re-cluster or unlink it from the pole."}
                  </span>
                </span>
              </label>
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              onClick={autoComputeProductionTimes}
            >
              🔄 Auto-Compute Tahi &amp; Salang from Departure
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tahiTime" className="text-xs font-semibold text-slate-700">
                Tahi Time
              </Label>
              <Input
                id="tahiTime"
                type="time"
                value={tahiTime}
                onChange={(e) => handleTahiChange(e.target.value)}
                className="font-mono text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="salangTime" className="text-xs font-semibold text-slate-700">
                Salang Time
              </Label>
              <Input
                id="salangTime"
                type="time"
                value={salangTime}
                onChange={(e) => { handleSalangChange(e.target.value); setConfirmedDeparturePair(""); }}
                className="font-mono text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="departureTime" className="text-xs font-semibold text-amber-900">
                Departure / Pickup
              </Label>
              <Input
                id="departureTime"
                type="time"
                value={departureTime}
                onChange={(e) => { setDepartureTime(e.target.value); setConfirmedDeparturePair(""); }}
                className="font-mono text-sm border-amber-300"
              />
            </div>
          </div>

          {departureBeforeSalang && departureStamp && salangStamp && (
            <div className="space-y-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
              <p role="alert" className="font-black">
                ⚠️ {formatCapacityTime(departureStamp, true)} is earlier than Salang ({formatCapacityTime(salangStamp, true)}) — did you mean {oppositeMeridiem}?
              </p>
              <Button type="button" size="sm" variant="outline" onClick={() => {
                setDepartureTime(oppositeClock);
                setConfirmedDeparturePair("");
              }}>Switch to {oppositeMeridiem}</Button>
              <label htmlFor={confirmDepartureId} className="flex items-center gap-2 text-xs font-bold">
                <input id={confirmDepartureId} type="checkbox" checked={departureConfirmed}
                  onChange={(event) => setConfirmedDeparturePair(event.target.checked ? departurePair : "")} />
                I intentionally want Departure earlier than Salang
              </label>
            </div>
          )}

          {isOven && item.fulfillment === 1 && (
            <label className="block space-y-1 text-xs font-semibold">
              Rider
              <select className="block w-full rounded-md border p-2" value={ovenRider} onChange={(event) => setOvenRider(event.target.value)}>
                <option value="">Unassigned</option>
                {ovenRider && !registeredRiders.some((rider) => sameRider(rider.fullName, ovenRider)) && <option>{ovenRider}</option>}
                {registeredRiders.filter((rider) => rider.isActive || sameRider(rider.fullName, ovenRider))
                  .map((rider) => <option key={rider.id} value={rider.fullName}>{rider.fullName}</option>)}
              </select>
            </label>
          )}

          <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="customWeightDisplay" className="text-xs font-semibold text-slate-700">
                Custom Weight Display (Screenshot / Pit Target)
              </Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-[11px]"
                onClick={() => setCustomWeightDisplay("")}
              >
                Reset to Default
              </Button>
            </div>
            <Input
              id="customWeightDisplay"
              value={customWeightDisplay}
              onChange={(event) => setCustomWeightDisplay(event.target.value.slice(0, 32))}
              placeholder={`Default: ${item.standardWeightRange || item.weightRange || item.weight || "-"} (e.g. type 24 or 50)`}
            />
            {Number(customWeightDisplay) > Number(item.maximumWeightKg || 0) && (
              <button
                type="button"
                className="rounded-full border border-orange-300 bg-orange-100 px-3 py-1 text-left text-[11px] font-bold text-orange-900"
                onClick={() => {
                  const tahi = timeToMinutes(tahiTime);
                  const salang = timeToMinutes(salangTime);
                  if (tahi !== null) setTahiTime(minutesToTime(tahi - 30));
                  if (salang !== null) setSalangTime(minutesToTime(salang - 30));
                }}
              >
                🔥 Heavy Pig: Click [+30m Roast Buffer] to move Tahi &amp; Salang 30 mins earlier
              </button>
            )}
          </div>

          {/* Freezer Stock Substitution (Free Upgrade) */}
          {canSubstitute && (() => {
            const bookedCatId = item.bookedItemCategoryId || (menuCategories.find((c) => c.name.toLowerCase() === (item.bookedSizeName || item.size || "").toLowerCase())?.id);
            const bookedCategory = bookedCatId ? menuCategories.find((c) => c.id === bookedCatId) : null;
            const bookedCatName = item.bookedSizeName || (bookedCategory ? bookedCategory.name : item.size) || "Booked";
            const lechonUpgradeOptions = menuCategories.filter(
              (cat) => cat.isActive && cat.minimumWeightKg > 0 && cat.id !== bookedCatId
            );

            return (
              <div className="space-y-1.5 p-3 rounded-lg border border-indigo-200 bg-indigo-50/50">
                <Label htmlFor="stockSubstitution" className="text-xs font-bold text-indigo-900 flex items-center gap-1.5">
                  <span>🔄 Freezer Stock Substitution (Free Upgrade)</span>
                </Label>
                <select
                  id="stockSubstitution"
                  value={fulfilledCategoryId ?? ""}
                  onChange={(e) => {
                    const newCatId = e.target.value ? Number(e.target.value) : null;
                    handleSubstitutionChange(newCatId, bookedCatId);
                  }}
                  className={`w-full h-10 rounded-md bg-white px-3 text-xs focus:outline-none transition-colors ${
                    fulfilledCategoryId
                      ? "border-2 border-indigo-600 font-semibold text-indigo-950 bg-indigo-50/30"
                      : "border border-slate-300 text-slate-700"
                  }`}
                >
                  <option value="">Same as Booked ({bookedCatName})</option>
                  {lechonUpgradeOptions.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name} ({cat.minimumWeightKg}-{cat.maximumWeightKg}kg) — Free Stock Upgrade
                    </option>
                  ))}
                </select>
                {fulfilledCategoryId ? (
                  <p className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                    <span>ℹ</span> Will reserve freezer stock for upgraded size while keeping customer's booked price locked.
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Substitute a larger lechon from freezer stock at no extra charge if booked size is out of stock.
                  </p>
                )}
              </div>
            );
          })()}

          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs font-semibold text-slate-700">
            <User className="h-3.5 w-3.5" />
            {item.fulfillment === 0 ? "Store Pickup" : item.fulfillment === 2 ? "Lalamove Courier" : riderName || "Unassigned Rider"}
            {riderPhone && <span className="font-mono font-normal">· {riderPhone}</span>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="remarks" className="text-xs font-semibold text-slate-700 flex items-center gap-1">
              <FileText className="w-3.5 h-3.5" /> Dispatch Remarks
            </Label>
            <Input
              id="remarks"
              type="text"
              placeholder="e.g., Spicy belly, extra crispy, call before arrival"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>

          <DialogFooter className="pt-3 sm:items-center">
            {showResetToAutoButton && (
              <Button
                type="button"
                variant="outline"
                onClick={handleResetToAutoClock}
                disabled={isBusy}
                className="border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-100 sm:mr-auto"
              >
                {resetAutoMutation.isPending ? "Resetting..." : "↺ Reset to Auto Clock"}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isBusy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isBusy || (departureBeforeSalang && !departureConfirmed)}
              className="bg-amber-600 hover:bg-amber-700 text-white"
            >
              {overrideMutation.isPending ? "Saving..." : "Save Overrides"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default InlineScheduleEditorModal;
