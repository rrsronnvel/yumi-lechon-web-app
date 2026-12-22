import { useState } from "react";
import { Clock, Edit3, Plus, Trash2, UserPlus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type {
  DailyShiftAssignmentDto,
  DailyShiftBlockDto,
  DispatchCrewMemberDto,
  ShiftStationCode,
} from "@/hooks/useShiftPlanner";
import {
  SHIFT_STATIONS,
  TAGA_LECHON_SUBGROUPS,
  formatMinutesAsHours,
} from "@/utils/shiftPlannerHelpers";

interface ShiftRosterCardProps {
  shift: DailyShiftBlockDto;
  crewDirectory: DispatchCrewMemberDto[];
  hasOven: boolean;
  cleanMode?: boolean;
  isBusy?: boolean;
  onEditShift: (shift: DailyShiftBlockDto) => void;
  onDeleteShift: (shift: DailyShiftBlockDto) => void;
  onAssignCrew: (payload: {
    shiftId: number;
    crewMemberId: number;
    station: ShiftStationCode;
    subGroup?: string | null;
    customTimeNote?: string | null;
  }) => Promise<void>;
  onCreateAndAssignCrew: (payload: {
    shiftId: number;
    fullName: string;
    station: ShiftStationCode;
    subGroup?: string | null;
    customTimeNote?: string | null;
  }) => Promise<void>;
  onRemoveAssignment: (assignmentId: number) => Promise<void>;
}

interface PickerTarget {
  station: ShiftStationCode;
  subGroup: string | null;
}

export function ShiftRosterCard({
  shift,
  crewDirectory,
  hasOven,
  cleanMode = false,
  isBusy = false,
  onEditShift,
  onDeleteShift,
  onAssignCrew,
  onCreateAndAssignCrew,
  onRemoveAssignment,
}: ShiftRosterCardProps) {
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const [newCrewName, setNewCrewName] = useState("");
  const [customTimeNote, setCustomTimeNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const openPicker = (station: ShiftStationCode, subGroup: string | null = null) => {
    setPickerTarget((prev) =>
      prev && prev.station === station && prev.subGroup === subGroup
        ? null
        : { station, subGroup },
    );
    setNewCrewName("");
    setCustomTimeNote("");
  };

  const handleQuickAssignExisting = async (crew: DispatchCrewMemberDto) => {
    if (!pickerTarget || submitting) return;
    setSubmitting(true);
    try {
      await onAssignCrew({
        shiftId: shift.id,
        crewMemberId: crew.id,
        station: pickerTarget.station,
        subGroup: pickerTarget.subGroup,
        customTimeNote: customTimeNote.trim() || null,
      });
      setCustomTimeNote("");
    } catch {
      toast.error(`Could not assign ${crew.fullName}.`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAddAndAssign = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!pickerTarget || submitting) return;
    const trimmed = newCrewName.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      await onCreateAndAssignCrew({
        shiftId: shift.id,
        fullName: trimmed,
        station: pickerTarget.station,
        subGroup: pickerTarget.subGroup,
        customTimeNote: customTimeNote.trim() || null,
      });
      setNewCrewName("");
      setCustomTimeNote("");
    } catch {
      toast.error(`Could not add & assign "${trimmed}".`);
    } finally {
      setSubmitting(false);
    }
  };

  const renderAssignmentPill = (assignment: DailyShiftAssignmentDto) => (
    <span
      key={assignment.id}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-bold ${
        cleanMode
          ? "border-stone-800 bg-white text-black"
          : "border-stone-300 bg-white text-stone-900 shadow-2xs"
      }`}
    >
      <span>{assignment.crewFullName}</span>
      {assignment.customTimeNote && (
        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-950">
          {assignment.customTimeNote}
        </span>
      )}
      {!cleanMode && (
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void onRemoveAssignment(assignment.id)}
          aria-label={`Remove ${assignment.crewFullName} from ${assignment.station}`}
          className="rounded-full p-0.5 text-stone-400 transition-colors hover:bg-rose-100 hover:text-rose-700 disabled:opacity-40"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );

  const renderInlinePicker = (station: ShiftStationCode, subGroup: string | null) => {
    if (
      cleanMode ||
      !pickerTarget ||
      pickerTarget.station !== station ||
      pickerTarget.subGroup !== subGroup
    ) {
      return null;
    }

    const alreadyInThisSlot = new Set(
      shift.assignments
        .filter(
          (a) =>
            a.station === station &&
            (a.subGroup ?? null) === (subGroup ?? null),
        )
        .map((a) => a.crewMemberId),
    );

    const matchingStationCrew = crewDirectory.filter(
      (c) => c.defaultStation === station && !alreadyInThisSlot.has(c.id),
    );
    const otherCrew = crewDirectory.filter(
      (c) => c.defaultStation !== station && !alreadyInThisSlot.has(c.id),
    );

    return (
      <div
        data-testid={`assign-picker-${shift.id}-${station}${subGroup ? `-${subGroup}` : ""}`}
        className="mt-2 rounded-lg border border-indigo-200 bg-white p-2.5 shadow-xs"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-black uppercase tracking-wide text-indigo-900">
            Assign Crew {subGroup ? `· ${subGroup}` : ""}
          </span>
          <button
            type="button"
            onClick={() => setPickerTarget(null)}
            aria-label="Close assign picker"
            className="rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Optional Custom Time Note */}
        <div className="mb-2">
          <input
            type="text"
            value={customTimeNote}
            onChange={(e) => setCustomTimeNote(e.target.value)}
            maxLength={60}
            placeholder="Optional time note (e.g., Early Out 3 PM, In 2 AM)"
            className="h-8 w-full rounded-md border border-stone-300 bg-stone-50 px-2.5 text-xs text-stone-900 outline-none focus:border-indigo-500 focus:bg-white"
          />
        </div>

        {/* Saved Crew Chips */}
        {matchingStationCrew.length > 0 && (
          <div className="mb-2">
            <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-stone-500">
              Suggested for this station
            </p>
            <div className="flex flex-wrap gap-1.5">
              {matchingStationCrew.map((crew) => (
                <button
                  key={crew.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleQuickAssignExisting(crew)}
                  className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-950 transition-colors hover:bg-indigo-100 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" /> {crew.fullName}
                </button>
              ))}
            </div>
          </div>
        )}

        {otherCrew.length > 0 && (
          <div className="mb-2">
            <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-stone-500">
              Other saved crew
            </p>
            <div className="flex flex-wrap gap-1.5">
              {otherCrew.map((crew) => (
                <button
                  key={crew.id}
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleQuickAssignExisting(crew)}
                  className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-50 px-2 py-0.5 text-[11px] font-semibold text-stone-700 transition-colors hover:border-stone-400 hover:bg-stone-100 disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" /> {crew.fullName}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Instant + New Crew Name input */}
        <form onSubmit={handleQuickAddAndAssign} className="mt-2 flex items-center gap-1.5">
          <input
            type="text"
            value={newCrewName}
            onChange={(e) => setNewCrewName(e.target.value)}
            maxLength={100}
            placeholder="+ New Crew Name (saves & assigns immediately)"
            className="h-8 min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2.5 text-xs font-medium text-stone-900 outline-none focus:border-indigo-500"
          />
          <Button
            type="submit"
            size="sm"
            disabled={!newCrewName.trim() || submitting}
            className="h-8 bg-indigo-700 px-2.5 text-xs font-bold text-white hover:bg-indigo-800"
          >
            <UserPlus className="mr-1 h-3.5 w-3.5" />
            Add &amp; Assign
          </Button>
        </form>
      </div>
    );
  };

  const visibleSubGroups = TAGA_LECHON_SUBGROUPS.filter((sg) => {
    if (sg.code !== "Oven") return true;
    const hasOvenAssignments = shift.assignments.some(
      (a) => a.station === "TagaLechon" && a.subGroup === "Oven",
    );
    return hasOven || hasOvenAssignments;
  });

  const { workload } = shift;

  return (
    <article
      data-testid={`shift-roster-card-${shift.id}`}
      className={`overflow-hidden rounded-xl border ${
        cleanMode ? "border-2 border-black bg-white" : "border-stone-300 bg-white shadow-xs"
      }`}
    >
      {/* Shift Header */}
      <div
        className={`flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3 ${
          cleanMode ? "border-black bg-stone-100" : "border-stone-200 bg-stone-50"
        }`}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-black tracking-tight text-stone-950 sm:text-base">
              {shift.label}
            </h3>
            <span className="inline-flex items-center gap-1 rounded-md border border-stone-300 bg-white px-2 py-0.5 text-xs font-extrabold text-stone-900">
              <Clock className="h-3.5 w-3.5 text-amber-700" />
              {shift.startLabel} – {shift.endLabel}
            </span>
            <span className="rounded bg-stone-900 px-2 py-0.5 text-[11px] font-black text-white">
              {shift.durationLabel}
            </span>
          </div>
          {shift.notes && (
            <p className="mt-1 text-xs font-medium text-stone-600">{shift.notes}</p>
          )}
        </div>

        {!cleanMode && (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={() => onEditShift(shift)}
              className="h-7 border-stone-300 px-2 text-xs font-bold text-stone-700"
            >
              <Edit3 className="mr-1 h-3 w-3" /> Edit
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={() => onDeleteShift(shift)}
              className="h-7 border-rose-200 px-2 text-xs font-bold text-rose-700 hover:bg-rose-50"
            >
              <Trash2 className="mr-1 h-3 w-3" /> Remove
            </Button>
          </div>
        )}
      </div>

      {/* Live Shift Workload Strip */}
      <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 bg-white px-4 py-2 text-xs">
        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 font-bold text-amber-950">
          🧵 {workload.tahiWholeCount}W · {workload.tahiBellyCount}B Tahi (
          {formatMinutesAsHours(workload.tahiTotalMinutes)})
        </span>
        <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 font-bold text-rose-950">
          🔥 Peak {workload.peakConcurrentPits}/{workload.maxPits} Pits
          {workload.ovenBellyCount > 0 ? ` · ♨️ ${workload.ovenBellyCount} Oven` : ""}
        </span>
        <span
          title={workload.topFreebiesSummary ?? "Freebies & sides in shift"}
          className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 font-bold text-emerald-950"
        >
          🍲 {workload.freebiesItemTotal} Freebies
          {workload.topFreebiesSummary ? (
            <span className="hidden font-medium text-emerald-800 sm:inline">
              ({workload.topFreebiesSummary})
            </span>
          ) : null}
        </span>
        <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 font-bold text-sky-950">
          📦 {workload.departingOrdersCount}{" "}
          {workload.departingOrdersCount === 1 ? "Order" : "Orders"} to Pack
        </span>
      </div>

      {/* 5 Station Lanes */}
      <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2 xl:grid-cols-5">
        {SHIFT_STATIONS.map((station) => {
          const stationAssignments = shift.assignments.filter(
            (a) => a.station === station.code,
          );
          const isTagaLechon = station.code === "TagaLechon";
          const isTagaTahi = station.code === "TagaTahi";

          return (
            <div
              key={station.code}
              data-testid={`station-lane-${shift.id}-${station.code}`}
              className={`flex flex-col rounded-lg border p-3 ${
                cleanMode
                  ? "border-stone-400 bg-white"
                  : `${station.accentBorder} ${station.accentBg}`
              } ${isTagaLechon ? "md:col-span-2 xl:col-span-1" : ""}`}
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <h4 className={`text-xs font-black ${station.accentText}`}>
                    {station.icon} {station.label}
                  </h4>
                  <p className="text-[10px] font-semibold text-stone-500">
                    {station.subtitle}
                  </p>
                </div>

                {!isTagaLechon && !cleanMode && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openPicker(station.code, null)}
                    className="inline-flex shrink-0 items-center gap-0.5 rounded-md border border-stone-300 bg-white px-2 py-1 text-[11px] font-bold text-stone-800 shadow-2xs transition-colors hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-900 disabled:opacity-40"
                  >
                    <Plus className="h-3 w-3" /> Assign
                  </button>
                )}
              </div>

              {/* Live Taga-Tahi Per-Person Load Badge */}
              {isTagaTahi && (
                <div className="mb-2 rounded-md border border-amber-300 bg-white/90 px-2 py-1 text-[11px] font-bold text-amber-950">
                  {workload.tagaTahiAssignedCount > 0 ? (
                    <span>
                      Load: <strong>{workload.minutesPerTagaTahi} mins/person</strong> (
                      {workload.tagaTahiAssignedCount} assigned)
                    </span>
                  ) : workload.tahiTotalMinutes > 0 ? (
                    <span className="text-rose-700">
                      ⚠️ {workload.tahiTotalMinutes}m unassigned Tahi load
                    </span>
                  ) : (
                    <span className="text-stone-500">0m Tahi load in shift</span>
                  )}
                </div>
              )}

              {/* Taga-Lechon Sub-Groups (Team A Pit 1-7, Team B Pit 8-14, Peak Oven) */}
              {isTagaLechon ? (
                <div className="space-y-2">
                  {visibleSubGroups.map((sg) => {
                    const sgAssignments = stationAssignments.filter(
                      (a) => a.subGroup === sg.code,
                    );
                    return (
                      <div
                        key={sg.code}
                        data-testid={`subgroup-${shift.id}-${sg.code}`}
                        className="rounded-md border border-stone-200 bg-white/90 p-2"
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-1">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-black ${sg.badgeClass}`}
                          >
                            {sg.title}
                          </span>
                          {!cleanMode && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openPicker("TagaLechon", sg.code)}
                              className="inline-flex items-center gap-0.5 rounded border border-stone-300 bg-white px-1.5 py-0.5 text-[10px] font-bold text-stone-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-900"
                            >
                              <Plus className="h-2.5 w-2.5" /> Assign
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sgAssignments.length > 0 ? (
                            sgAssignments.map(renderAssignmentPill)
                          ) : (
                            <span className="text-[11px] italic text-stone-400">Unassigned</span>
                          )}
                        </div>
                        {renderInlinePicker("TagaLechon", sg.code)}
                      </div>
                    );
                  })}

                  {/* Any ungrouped Taga-Lechon assignments */}
                  {stationAssignments.some(
                    (a) => a.subGroup !== "Pit 1-7" && a.subGroup !== "Pit 8-14" && a.subGroup !== "Oven",
                  ) && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {stationAssignments
                        .filter(
                          (a) =>
                            a.subGroup !== "Pit 1-7" &&
                            a.subGroup !== "Pit 8-14" &&
                            a.subGroup !== "Oven",
                        )
                        .map(renderAssignmentPill)}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {stationAssignments.length > 0 ? (
                      stationAssignments.map(renderAssignmentPill)
                    ) : (
                      <span className="text-[11px] italic text-stone-400">
                        No crew assigned yet
                      </span>
                    )}
                  </div>
                  {renderInlinePicker(station.code, null)}
                </>
              )}
            </div>
          );
        })}
      </div>
    </article>
  );
}
