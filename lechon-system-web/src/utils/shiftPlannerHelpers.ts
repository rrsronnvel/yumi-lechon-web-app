import type {
  DailyShiftAssignmentDto,
  ShiftPlannerDayResponseDto,
  ShiftStationCode,
} from "@/hooks/useShiftPlanner";

export interface ShiftStationMeta {
  code: ShiftStationCode;
  icon: string;
  label: string;
  subtitle: string;
  accentBg: string;
  accentBorder: string;
  accentText: string;
}

export const SHIFT_STATIONS: readonly ShiftStationMeta[] = [
  {
    code: "TagaChop",
    icon: "🔪",
    label: "Taga-Chop",
    subtitle: "Lechon Fillings Prep",
    accentBg: "bg-orange-50/70",
    accentBorder: "border-orange-200",
    accentText: "text-orange-950",
  },
  {
    code: "TagaTahi",
    icon: "🧵",
    label: "Taga-Tahi",
    subtitle: "Stuffing, Sewing & Skewering",
    accentBg: "bg-amber-50/80",
    accentBorder: "border-amber-200",
    accentText: "text-amber-950",
  },
  {
    code: "TagaLechon",
    icon: "🔥",
    label: "Taga-Lechon (Salang)",
    subtitle: "Pit 1–7 · Pit 8–14 · Peak Oven",
    accentBg: "bg-rose-50/70",
    accentBorder: "border-rose-200",
    accentText: "text-rose-950",
  },
  {
    code: "KitchenFreebies",
    icon: "🍲",
    label: "Kitchen / Freebies",
    subtitle: "Sides & Sauces",
    accentBg: "bg-emerald-50/70",
    accentBorder: "border-emerald-200",
    accentText: "text-emerald-950",
  },
  {
    code: "TagaPack",
    icon: "📦",
    label: "Taga-Pack",
    subtitle: "Chopping / Boxing & Handoff",
    accentBg: "bg-sky-50/70",
    accentBorder: "border-sky-200",
    accentText: "text-sky-950",
  },
] as const;

export interface TagaLechonSubGroupMeta {
  code: "Pit 1-7" | "Pit 8-14" | "Oven";
  title: string;
  shortLabel: string;
  badgeClass: string;
}

export const TAGA_LECHON_SUBGROUPS: readonly TagaLechonSubGroupMeta[] = [
  {
    code: "Pit 1-7",
    title: "Team A (Pit 1–7)",
    shortLabel: "Pit 1–7",
    badgeClass: "border-rose-200 bg-rose-100/80 text-rose-900",
  },
  {
    code: "Pit 8-14",
    title: "Team B (Pit 8–14)",
    shortLabel: "Pit 8–14",
    badgeClass: "border-orange-200 bg-orange-100/80 text-orange-900",
  },
  {
    code: "Oven",
    title: "♨️ Peak Oven",
    shortLabel: "Oven",
    badgeClass: "border-purple-200 bg-purple-100/80 text-purple-900",
  },
] as const;

export function formatOffsetClock(offsetMinutes: number): string {
  const prefix = offsetMinutes < 0 ? "Prev " : offsetMinutes >= 1440 ? "Next " : "";
  const mod = ((offsetMinutes % 1440) + 1440) % 1440;
  const hour24 = Math.floor(mod / 60);
  const minute = mod % 60;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${prefix}${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

export function formatMinutesAsHours(totalMinutes: number): string {
  if (totalMinutes <= 0) return "0m";
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = totalMinutes / 60;
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
}

export function buildShiftTimeOptions(): { value: number; label: string }[] {
  const options: { value: number; label: string }[] = [];
  for (let offset = -360; offset <= 1560; offset += 30) {
    options.push({ value: offset, label: formatOffsetClock(offset) });
  }
  return options;
}

function formatCrewList(assignments: DailyShiftAssignmentDto[]): string {
  if (assignments.length === 0) return "— (TBD)";
  return assignments
    .map((a) => (a.customTimeNote ? `${a.crewFullName} (${a.customTimeNote})` : a.crewFullName))
    .join(", ");
}

/**
 * Formats a clean, phone-readable Messenger GC shift schedule.
 * Strictly omits any peso (₱) or financial figures.
 */
export function formatMessengerShiftSchedule(day: ShiftPlannerDayResponseDto): string {
  const lines: string[] = [];
  lines.push("👥 YUMI LECHON — STAFF SHIFT & TAHI SCHEDULE");
  lines.push(`📅 ${day.formattedDate}`);

  const draftNote = day.draftRoastCount > 0 ? ` (incl. ${day.draftRoastCount} draft${day.draftRoastCount === 1 ? "" : "s"})` : "";
  const tahiRange =
    day.firstTahiLabel && day.lastTahiLabel
      ? ` • Tahi: ${day.firstTahiLabel} – ${day.lastTahiLabel}`
      : "";
  lines.push(`🔥 Target Load: ${day.totalWhole}W · ${day.totalBellies}B${draftNote}${tahiRange}`);

  const alerts = day.hourlyTahiLoads.filter(
    (h) => h.status === "Bottleneck" || h.status === "Unstaffed",
  );
  if (alerts.length > 0) {
    const worst = [...alerts].sort((a, b) => b.overloadMinutes - a.overloadMinutes)[0];
    lines.push(
      `⚠️ Peak Tahi Alert: ${worst.label} (${worst.wholeCount}W · ${worst.bellyCount}B = ${worst.requiredTahiMinutes}m | Need ${worst.recommendedTagaTahi}, Have ${worst.scheduledTagaTahi})`,
    );
  }

  if (day.overlapSummaries.length > 0) {
    for (const overlap of day.overlapSummaries) {
      lines.push(`🤝 Saluhan Handoff: ${overlap.overlapLabel}`);
    }
  }

  if (day.shifts.length === 0) {
    lines.push("");
    lines.push("No shifts scheduled yet.");
    return lines.join("\n").replace(/₱/g, "");
  }

  for (const shift of day.shifts) {
    lines.push("");
    lines.push(`━━ ${shift.label} ━━`);
    lines.push(`⏰ ${shift.startLabel} – ${shift.endLabel} (${shift.durationLabel})`);
    if (shift.notes) {
      lines.push(`📝 ${shift.notes}`);
    }

    const byStation = (code: ShiftStationCode) =>
      shift.assignments.filter((a) => a.station === code);

    const chop = byStation("TagaChop");
    const tahi = byStation("TagaTahi");
    const lechon = byStation("TagaLechon");
    const kitchen = byStation("KitchenFreebies");
    const pack = byStation("TagaPack");

    lines.push(`🔪 Taga-Chop: ${formatCrewList(chop)}`);
    lines.push(`🧵 Taga-Tahi: ${formatCrewList(tahi)}`);

    const pitA = lechon.filter((a) => a.subGroup === "Pit 1-7");
    const pitB = lechon.filter((a) => a.subGroup === "Pit 8-14");
    const oven = lechon.filter((a) => a.subGroup === "Oven");
    const otherLechon = lechon.filter(
      (a) => a.subGroup !== "Pit 1-7" && a.subGroup !== "Pit 8-14" && a.subGroup !== "Oven",
    );

    lines.push("🔥 Taga-Lechon (Salang):");
    lines.push(`   • Team A (Pit 1–7): ${formatCrewList(pitA)}`);
    lines.push(`   • Team B (Pit 8–14): ${formatCrewList(pitB)}`);
    if (day.hasOven || oven.length > 0) {
      lines.push(`   • Peak Oven: ${formatCrewList(oven)}`);
    }
    if (otherLechon.length > 0) {
      lines.push(`   • General Pits: ${formatCrewList(otherLechon)}`);
    }

    lines.push(`🍲 Kitchen / Freebies: ${formatCrewList(kitchen)}`);
    lines.push(`📦 Taga-Pack: ${formatCrewList(pack)}`);
  }

  lines.push("");
  lines.push("Please arrive 15 mins before shift for briefing & smooth saluhan. Salamat team! 💪");

  // Extra defensive guarantee: never emit any peso sign.
  return lines.join("\n").replace(/₱/g, "");
}
