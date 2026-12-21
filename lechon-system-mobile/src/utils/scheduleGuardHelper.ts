interface ScheduleInput {
  targetDeliveryTime?: string | null;
  riderDepartureTime?: string | null;
  isTimeTbd?: boolean;
  fulfillment: number | string;
}

const AM_PM_SHIFT_MS = 12 * 60 * 60 * 1000;
const dateLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// Treat Philippine schedule inputs as wall-clock values, independent of the device timezone.
function parseScheduleTime(value?: string | null): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const minute = `${match[1]}T${match[2]}:${match[3]}`;
  const clock = new Date(`${minute}Z`);
  return Number.isFinite(clock.getTime()) && clock.toISOString().slice(0, 16) === minute ? clock : null;
}

function formatClock(clock: Date): string {
  const hour = clock.getUTCHours();
  const minute = clock.getUTCMinutes();
  const time = `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
  if (hour === 0) return minute === 0 ? `${time} (Midnight)` : `${time} (after midnight)`;
  if (hour === 12 && minute === 0) return `${time} (Noon)`;
  if (hour === 23) return `${time} (late night)`;
  return time;
}

function isOvernight(clock: Date | null): boolean {
  return clock !== null && (clock.getUTCHours() >= 23 || clock.getUTCHours() < 5);
}

export function flipTargetAmPm(targetDeliveryTime?: string | null) {
  const target = parseScheduleTime(targetDeliveryTime);
  if (!target) return null;
  const direction = target.getUTCHours() < 12 ? 1 : -1;
  const flipped = new Date(target.getTime() + direction * AM_PM_SHIFT_MS);
  return { targetDeliveryTime: flipped.toISOString().slice(0, 16), label: formatClock(flipped) };
}

export function getScheduleWarning(input: ScheduleInput) {
  const target = input.isTimeTbd ? null : parseScheduleTime(input.targetDeliveryTime);
  const departure = target ? parseScheduleTime(input.riderDepartureTime) : null;
  const targetDate = target?.toISOString().slice(0, 10);
  const departureDate = departure?.toISOString().slice(0, 10);
  const isOvernightTarget = isOvernight(target);
  const isOvernightDeparture = isOvernight(departure);
  const isPreviousDayDeparture = Number(input.fulfillment) === 1 &&
    Boolean(targetDate && departureDate && departureDate < targetDate);
  const hasWarning = isOvernightTarget || isOvernightDeparture || isPreviousDayDeparture;
  if (!target || !hasWarning) {
    return { hasWarning, isOvernightTarget, isOvernightDeparture, isPreviousDayDeparture, fix: null, message: "", confirmation: "" };
  }

  const flipped = flipTargetAmPm(input.targetDeliveryTime)!;
  const gap = Number(input.fulfillment) === 0 ? 0
    : departure ? target.getTime() - departure.getTime()
    : Number(input.fulfillment) === 1 ? 30 * 60 * 1000 : 0;
  const flippedDeparture = new Date(Date.parse(`${flipped.targetDeliveryTime}Z`) - gap);
  const targetLabel = formatClock(target);
  const departureClock = departure ? formatClock(departure) : "";
  const departureLabel = departure ? `${dateLabel.format(departure)}, ${departureClock}` : "not set";
  const departureTitle = Number(input.fulfillment) === 2 ? "Lalamove pickup" : "Rider departure";
  const details = [];
  if (isOvernightTarget) details.push(`Target is ${targetLabel}.`);
  if (isPreviousDayDeparture) details.push(`Rider departure lands on the previous day (${departureLabel}).`);
  else if (isOvernightDeparture && (!isOvernightTarget || departureClock !== targetLabel)) {
    details.push(`${departureTitle} is ${departureClock}.`);
  }

  return {
    hasWarning, isOvernightTarget, isOvernightDeparture, isPreviousDayDeparture,
    fix: { ...flipped, riderDepartureTime: flippedDeparture.toISOString().slice(0, 16) },
    message: `${details.join(" ")} Did you mean ${flipped.label}?`,
    confirmation: `Target delivery is ${dateLabel.format(target)}, ${targetLabel}. ${departureTitle} is ${departureLabel}. Save this schedule?`,
  };
}
