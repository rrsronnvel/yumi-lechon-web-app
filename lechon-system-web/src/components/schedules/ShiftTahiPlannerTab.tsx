import { useEffect, useState } from "react";
import {
  Check,
  Clock,
  Copy,
  Handshake,
  Plus,
  Sparkles,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  useApplyShiftPresetMutation,
  useCopyShiftsFromDateMutation,
  useCreateDispatchCrewMutation,
  useCreateShiftAssignmentMutation,
  useCreateShiftBlockMutation,
  useDeleteShiftAssignmentMutation,
  useDeleteShiftBlockMutation,
  useShiftPlannerDay,
  useUpdateShiftBlockMutation,
  useUpdateShiftSettingsMutation,
  type DailyShiftBlockDto,
  type ShiftStationCode,
} from "@/hooks/useShiftPlanner";
import { formatMessengerShiftSchedule } from "@/utils/shiftPlannerHelpers";
import { TahiBottleneckVisualizer } from "./TahiBottleneckVisualizer";
import { ShiftRosterCard } from "./ShiftRosterCard";
import { CopyFromDateModal, ShiftBlockFormModal } from "./ShiftBlockFormModal";

interface ShiftTahiPlannerTabProps {
  mode: "edit" | "clean";
  selectedDate: string;
  branch?: string;
}

export function ShiftTahiPlannerTab({
  mode,
  selectedDate,
  branch,
}: ShiftTahiPlannerTabProps) {
  const cleanMode = mode === "clean";
  const { data, isLoading, isError, refetch } = useShiftPlannerDay(selectedDate, branch, true);

  const updateSettings = useUpdateShiftSettingsMutation();
  const applyPreset = useApplyShiftPresetMutation();
  const copyFromDate = useCopyShiftsFromDateMutation();
  const createShift = useCreateShiftBlockMutation();
  const updateShift = useUpdateShiftBlockMutation();
  const deleteShift = useDeleteShiftBlockMutation();
  const createAssignment = useCreateShiftAssignmentMutation();
  const deleteAssignment = useDeleteShiftAssignmentMutation();
  const createCrew = useCreateDispatchCrewMutation();

  const [wholePace, setWholePace] = useState(15);
  const [bellyPace, setBellyPace] = useState(5);
  const [copiedMessenger, setCopiedMessenger] = useState(false);

  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [editingShift, setEditingShift] = useState<DailyShiftBlockDto | null>(null);
  const [copyModalOpen, setCopyModalOpen] = useState(false);

  useEffect(() => {
    if (!data?.settings) return;
    setWholePace(data.settings.wholePigTahiMinutes);
    setBellyPace(data.settings.bellyTahiMinutes);
  }, [data?.settings]);

  const paceDirty =
    data != null &&
    (wholePace !== data.settings.wholePigTahiMinutes ||
      bellyPace !== data.settings.bellyTahiMinutes);

  const isMutating =
    updateSettings.isPending ||
    applyPreset.isPending ||
    copyFromDate.isPending ||
    createShift.isPending ||
    updateShift.isPending ||
    deleteShift.isPending ||
    createAssignment.isPending ||
    deleteAssignment.isPending ||
    createCrew.isPending;

  const handleSavePace = async () => {
    try {
      await updateSettings.mutateAsync({
        scheduleDate: selectedDate,
        wholePigTahiMinutes: Math.max(5, Math.min(45, Math.round(wholePace || 15))),
        bellyTahiMinutes: Math.max(2, Math.min(20, Math.round(bellyPace || 5))),
      });
      toast.success("Tahi pace benchmarks updated.");
    } catch {
      toast.error("Could not update Tahi pace benchmarks.");
    }
  };

  const handleApplyPeakStandard = async () => {
    const hasExisting = (data?.shifts.length ?? 0) > 0;
    if (
      hasExisting &&
      !window.confirm(
        "Replace existing shifts on this date with the 2-Shift Peak Standard (Prev 11 PM – 9 AM & 8 AM – Closing)?",
      )
    ) {
      return;
    }

    try {
      await applyPreset.mutateAsync({
        scheduleDate: selectedDate,
        replaceExisting: hasExisting,
      });
      toast.success("Loaded 2-Shift Peak Standard with 8:00–9:00 AM Saluhan overlap.");
    } catch {
      toast.error("Could not load the 2-Shift Peak Standard.");
    }
  };

  const handleCopyMessenger = async () => {
    if (!data) return;
    const text = formatMessengerShiftSchedule(data);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessenger(true);
      toast.success("Messenger Shift Schedule copied!");
      window.setTimeout(() => setCopiedMessenger(false), 2500);
    } catch {
      toast.error("Could not copy to clipboard.");
    }
  };

  const handleSaveShiftModal = async (payload: {
    label: string;
    startOffsetMinutes: number;
    endOffsetMinutes: number;
    notes: string | null;
  }) => {
    try {
      if (editingShift) {
        await updateShift.mutateAsync({
          id: editingShift.id,
          ...payload,
        });
        toast.success(`Updated ${payload.label}.`);
      } else {
        await createShift.mutateAsync({
          scheduleDate: selectedDate,
          ...payload,
        });
        toast.success(`Added ${payload.label}.`);
      }
      setShiftModalOpen(false);
      setEditingShift(null);
    } catch {
      toast.error("Could not save shift block.");
    }
  };

  const handleDeleteShift = async (shift: DailyShiftBlockDto) => {
    if (!window.confirm(`Remove "${shift.label}" and its crew assignments?`)) return;
    try {
      await deleteShift.mutateAsync(shift.id);
      toast.success(`Removed ${shift.label}.`);
    } catch {
      toast.error("Could not remove shift block.");
    }
  };

  const handleCopyFromDate = async (sourceDate: string, replaceExisting: boolean) => {
    try {
      await copyFromDate.mutateAsync({
        sourceDate,
        targetDate: selectedDate,
        replaceExisting,
      });
      toast.success(`Copied shift roster from ${sourceDate}.`);
      setCopyModalOpen(false);
    } catch (err: unknown) {
      const message =
        typeof err === "object" &&
        err !== null &&
        "response" in err &&
        typeof (err as { response?: { data?: { message?: string } } }).response?.data?.message ===
          "string"
          ? (err as { response?: { data?: { message?: string } } }).response!.data!.message!
          : "Could not copy shifts from that date.";
      toast.error(message);
    }
  };

  const handleAssignCrew = async (payload: {
    shiftId: number;
    crewMemberId: number;
    station: ShiftStationCode;
    subGroup?: string | null;
    customTimeNote?: string | null;
  }) => {
    await createAssignment.mutateAsync(payload);
  };

  const handleCreateAndAssignCrew = async (payload: {
    shiftId: number;
    fullName: string;
    station: ShiftStationCode;
    subGroup?: string | null;
    customTimeNote?: string | null;
  }) => {
    const crew = await createCrew.mutateAsync({
      fullName: payload.fullName,
      defaultStation: payload.station,
      defaultSubGroup: payload.subGroup ?? null,
    });
    await createAssignment.mutateAsync({
      shiftId: payload.shiftId,
      crewMemberId: crew.id,
      station: payload.station,
      subGroup: payload.subGroup ?? null,
      customTimeNote: payload.customTimeNote ?? null,
    });
    toast.success(`Added & assigned ${crew.fullName}.`);
  };

  const handleRemoveAssignment = async (assignmentId: number) => {
    try {
      await deleteAssignment.mutateAsync(assignmentId);
    } catch {
      toast.error("Could not remove crew assignment.");
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-xl border border-stone-200 bg-white p-8 text-center text-sm font-medium text-stone-500">
        Loading Shift &amp; Tahi Planner for {selectedDate}…
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center">
        <p className="text-sm font-bold text-rose-900">
          Could not load Shift &amp; Tahi Planner data.
        </p>
        <Button type="button" size="sm" variant="outline" onClick={() => void refetch()} className="mt-3">
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Action & Pace Strip */}
      <div
        className={`flex flex-col gap-3 rounded-xl border p-3.5 lg:flex-row lg:items-center lg:justify-between ${
          cleanMode ? "border-2 border-black bg-stone-50" : "border-stone-200 bg-stone-50"
        }`}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-md bg-stone-900 px-2.5 py-1 font-black text-white">
            <Users className="h-3.5 w-3.5 text-amber-400" />
            Total Roasts: {data.totalWhole}W · {data.totalBellies}B
          </span>
          {data.draftRoastCount > 0 && (
            <span className="rounded-md border border-amber-300 bg-amber-100 px-2 py-1 font-bold text-amber-950">
              (incl. {data.draftRoastCount} draft{data.draftRoastCount === 1 ? "" : "s"})
            </span>
          )}
          {data.firstTahiLabel && data.lastTahiLabel && (
            <span className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2.5 py-1 font-bold text-stone-800">
              <Clock className="h-3.5 w-3.5 text-amber-700" />
              First Tahi: {data.firstTahiLabel} → Last Tahi: {data.lastTahiLabel}
            </span>
          )}

          {cleanMode ? (
            <span className="rounded-md border border-stone-400 bg-white px-2.5 py-1 font-bold text-stone-900">
              Tahi Pace: {data.settings.wholePigTahiMinutes}m / whole ·{" "}
              {data.settings.bellyTahiMinutes}m / belly
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-stone-300 bg-white px-2.5 py-1">
              <span className="text-[11px] font-black text-stone-700">Tahi Pace:</span>
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-700">
                Whole
                <input
                  type="number"
                  min={5}
                  max={45}
                  aria-label="Whole pig Tahi minutes"
                  value={wholePace}
                  onChange={(e) => setWholePace(Number(e.target.value))}
                  className="h-6 w-12 rounded border border-stone-300 px-1 text-center text-xs font-black text-stone-900"
                />
                m
              </label>
              <span className="text-stone-300">·</span>
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-stone-700">
                Belly
                <input
                  type="number"
                  min={2}
                  max={20}
                  aria-label="Belly Tahi minutes"
                  value={bellyPace}
                  onChange={(e) => setBellyPace(Number(e.target.value))}
                  className="h-6 w-12 rounded border border-stone-300 px-1 text-center text-xs font-black text-stone-900"
                />
                m
              </label>
              {paceDirty && (
                <Button
                  type="button"
                  size="sm"
                  disabled={updateSettings.isPending}
                  onClick={() => void handleSavePace()}
                  className="ml-1 h-6 bg-amber-600 px-2 text-[11px] font-bold text-white hover:bg-amber-700"
                >
                  Save Pace
                </Button>
              )}
            </div>
          )}
        </div>

        {!cleanMode && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={data.shifts.length === 0 ? "default" : "outline"}
              disabled={isMutating}
              onClick={() => void handleApplyPeakStandard()}
              className={
                data.shifts.length === 0
                  ? "h-8 bg-amber-600 px-3 text-xs font-black text-white shadow-xs hover:bg-amber-700"
                  : "h-8 border-amber-300 bg-amber-50 px-2.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
              }
            >
              <Sparkles className="mr-1 h-3.5 w-3.5" />
              ✨ Load 2-Shift Peak Standard
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isMutating}
              onClick={() => setCopyModalOpen(true)}
              className="h-8 border-stone-300 bg-white px-2.5 text-xs font-bold text-stone-800"
            >
              <Copy className="mr-1 h-3.5 w-3.5" />
              📋 Copy From Date
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isMutating}
              onClick={() => {
                setEditingShift(null);
                setShiftModalOpen(true);
              }}
              className="h-8 border-stone-300 bg-white px-2.5 text-xs font-bold text-stone-800"
            >
              <Plus className="mr-1 h-3.5 w-3.5" />
              + Add Shift
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleCopyMessenger()}
              className="h-8 border-emerald-300 bg-emerald-50 px-2.5 text-xs font-bold text-emerald-950 hover:bg-emerald-100"
            >
              {copiedMessenger ? (
                <>
                  <Check className="mr-1 h-3.5 w-3.5 text-emerald-700" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="mr-1 h-3.5 w-3.5" />
                  📋 Copy Messenger Schedule
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      {/* Part 1: Live Taga-Tahi Bottleneck Visualizer */}
      <TahiBottleneckVisualizer
        hourlyTahiLoads={data.hourlyTahiLoads}
        waveSummaries={data.waveSummaries}
        wholePigTahiMinutes={data.settings.wholePigTahiMinutes}
        bellyTahiMinutes={data.settings.bellyTahiMinutes}
        cleanMode={cleanMode}
      />

      {/* Part 2: Standardized Shift Roster Across 5 Stations */}
      <div className="space-y-3">
        {data.shifts.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed border-amber-300 bg-amber-50/40 p-8 text-center">
            <h3 className="text-base font-black text-stone-900">
              No Shift Roster Configured for {data.formattedDate}
            </h3>
            <p className="mx-auto mt-1 max-w-lg text-xs font-medium text-stone-600">
              Use the 1-click <strong>2-Shift Peak Standard</strong> (Shift 1: Prev 11:00 PM – 9:00
              AM · Shift 2: 8:00 AM – {data.isPeakDate && !selectedDate.endsWith("-12-25") ? "8:00 PM" : "6:00 PM"} with built-in{" "}
              <strong>8:00–9:00 AM Saluhan overlap</strong>) or copy crew assignments from a
              previous date.
            </p>
            {!cleanMode && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  disabled={isMutating}
                  onClick={() => void handleApplyPeakStandard()}
                  className="bg-amber-600 font-black text-white hover:bg-amber-700"
                >
                  <Sparkles className="mr-1.5 h-4 w-4" />
                  ✨ Load 2-Shift Peak Standard
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isMutating}
                  onClick={() => setCopyModalOpen(true)}
                  className="border-stone-300 bg-white font-bold"
                >
                  <Copy className="mr-1.5 h-4 w-4" />
                  📋 Copy From Previous Date
                </Button>
              </div>
            )}
          </div>
        ) : (
          data.shifts.map((shift, index) => {
            const nextShift = data.shifts[index + 1];
            const overlapBetween = nextShift
              ? data.overlapSummaries.find(
                  (o) =>
                    (o.shiftAId === shift.id && o.shiftBId === nextShift.id) ||
                    (o.shiftAId === nextShift.id && o.shiftBId === shift.id),
                )
              : null;

            return (
              <div key={shift.id} className="space-y-3">
                <ShiftRosterCard
                  shift={shift}
                  crewDirectory={data.crewDirectory}
                  hasOven={data.hasOven}
                  cleanMode={cleanMode}
                  isBusy={isMutating}
                  onEditShift={(target) => {
                    setEditingShift(target);
                    setShiftModalOpen(true);
                  }}
                  onDeleteShift={(target) => void handleDeleteShift(target)}
                  onAssignCrew={handleAssignCrew}
                  onCreateAndAssignCrew={handleCreateAndAssignCrew}
                  onRemoveAssignment={handleRemoveAssignment}
                />

                {overlapBetween && (
                  <div
                    data-testid="saluhan-overlap-banner"
                    className={`flex flex-wrap items-center justify-center gap-2 rounded-lg border px-4 py-2 text-xs font-black ${
                      cleanMode
                        ? "border-2 border-emerald-900 bg-emerald-50 text-emerald-950"
                        : "border-emerald-300 bg-emerald-50 text-emerald-950 shadow-2xs"
                    }`}
                  >
                    <Handshake className="h-4 w-4 text-emerald-700" />
                    <span>🤝 Saluhan Overlap: {overlapBetween.overlapLabel}</span>
                    <span className="rounded bg-emerald-200/80 px-2 py-0.5 text-[10px] font-black text-emerald-950">
                      {overlapBetween.durationMinutes}m Handoff Window
                    </span>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Native <dialog> Modals */}
      {!cleanMode && (
        <>
          <ShiftBlockFormModal
            open={shiftModalOpen}
            editingShift={editingShift}
            isBusy={createShift.isPending || updateShift.isPending}
            onSave={handleSaveShiftModal}
            onClose={() => {
              setShiftModalOpen(false);
              setEditingShift(null);
            }}
          />
          <CopyFromDateModal
            open={copyModalOpen}
            targetDate={selectedDate}
            hasExistingTargetShifts={data.shifts.length > 0}
            isBusy={copyFromDate.isPending}
            onCopy={handleCopyFromDate}
            onClose={() => setCopyModalOpen(false)}
          />
        </>
      )}
    </div>
  );
}
