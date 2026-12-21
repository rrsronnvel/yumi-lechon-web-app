import type { getScheduleWarning } from "@/utils/scheduleGuardHelper";

type ScheduleWarning = ReturnType<typeof getScheduleWarning>;

export function ScheduleGuardWarning({ warning, onSwitch }: {
  warning: ScheduleWarning;
  onSwitch: (fix: NonNullable<ScheduleWarning["fix"]>) => void;
}) {
  const fix = warning.fix;
  if (!fix) return null;

  return (
    <div role="alert" className="mt-2 rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-xs text-amber-950 shadow-sm">
      <p className="font-black">{warning.isPreviousDayDeparture ? "⚠️ AM/PM CHECK" : "⚠️ UNUSUAL HOUR (AM/PM CHECK)"}</p>
      <p className="mt-1">{warning.message}</p>
      <button type="button" onClick={() => onSwitch(fix)}
        className="mt-2 cursor-pointer rounded-md border border-amber-400 bg-white px-3 py-1.5 font-bold hover:bg-amber-100">
        ☀️ Switch to {fix.label}
      </button>
    </div>
  );
}
