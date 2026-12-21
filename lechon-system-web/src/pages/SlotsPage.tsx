import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { OrderCalendar } from "@/components/dashboard/OrderCalendarModal";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { useOrderCalendar } from "@/hooks/useDashboard";
import { useKitchenAvailability } from "@/hooks/useKitchenCapacity";
import { cn } from "@/lib/utils";
import { getPhilippineDateString } from "@/utils/dateNormalizer";
import { canUseRiderAssignment } from "@/utils/roles";
import { normalizeCalendarDate } from "@/utils/similarityHelper";

const dateHeading = new Intl.DateTimeFormat("en-PH", {
  weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
});
const firstSupportedDate = "2000-01-01";
const lastSupportedDate = "9998-12-31";

function offsetDate(date: string, offset: number) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + offset);
  return next.toISOString().slice(0, 10);
}

function DaySlots({ date, today, onDateChange }: { date: string; today: string; onDateChange: (date: string) => void }) {
  const { data, isPending, isError, refetch } = useKitchenAvailability(date);
  const { data: calendar } = useOrderCalendar(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
  const day = calendar?.days.find((candidate) => candidate.date === date);
  const timeTbd = day?.timeTbdCount ?? 0;
  const quickDates = [
    { date: today, label: "Today" },
    { date: offsetDate(today, 1), label: "Tomorrow" },
    ...(today.slice(5, 7) === "12"
      ? [24, 25, 31].map((day) => ({ date: `${today.slice(0, 7)}-${day}`, label: `Dec ${day}` }))
        .filter((item) => item.date >= today)
      : []),
  ];

  return (
    <section aria-label="Day Slots" className="space-y-4">
      <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-stone-950">{dateHeading.format(new Date(`${date}T00:00:00Z`))}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={date <= firstSupportedDate} onClick={() => onDateChange(offsetDate(date, -1))}>
              <ChevronLeft aria-hidden /> Prev
            </Button>
            <input
              aria-label="Slot date" type="date" value={date} min={firstSupportedDate} max={lastSupportedDate}
              onChange={(event) => onDateChange(event.target.value)}
              className="h-8 rounded-md border border-stone-300 px-2 text-sm"
            />
            <Button variant="outline" size="sm" disabled={date >= lastSupportedDate} onClick={() => onDateChange(offsetDate(date, 1))}>
              Next <ChevronRight aria-hidden />
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {quickDates.map((item) => (
            <Button key={item.label} variant={date === item.date ? "default" : "outline"} size="sm"
              aria-pressed={date === item.date} onClick={() => onDateChange(item.date)}>
              {item.label}
            </Button>
          ))}
        </div>
        {day && (
          <p className="text-sm text-stone-700">
            {day.wholeHeadsCount} Whole · {day.bellyCount} Belly · {day.orderCount} {day.orderCount === 1 ? "order" : "orders"}
            {day.draftCount > 0 && ` (incl. ${day.draftCount} draft${day.draftCount === 1 ? "" : "s"})`}
          </p>
        )}
        {timeTbd > 0 && (
          <p className="text-sm font-medium text-amber-800">
            +{timeTbd} Time TBD draft{timeTbd === 1 ? "" : "s"} counted in day total (no wave assigned yet)
          </p>
        )}
        {data?.isPeakWaveMode && <p className="text-sm font-semibold text-amber-800">Peak holiday · Max XXL for new Whole Lechon bookings</p>}
      </div>

      {isPending && <p role="status" className="py-6 text-center text-stone-600">Loading slot availability…</p>}
      {isError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-rose-900">
          Could not load slot availability.
          <Button variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
        </div>
      )}
      {data && data.batches.length === 0 && <p className="rounded-lg border bg-white p-4 text-stone-700">No slots are configured for this date.</p>}
      {!!data?.batches.length && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.batches.map((slot) => {
            const full = slot.remainingPits === 0;
            const limited = !full && (slot.remainingPits <= 2 || slot.status.toLowerCase() !== "open");
            return (
              <li key={slot.batchCode} className="space-y-3 rounded-xl border border-stone-200 bg-white p-4">
                <h3 className="text-base font-bold text-stone-950">{slot.label}</h3>
                {slot.departureRangeLabel && <p className="text-xs text-stone-600">{slot.departureRangeLabel}</p>}
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <strong className={cn("rounded-md px-2 py-1 text-sm tabular-nums",
                    full ? "bg-rose-100 text-rose-900" : limited ? "bg-amber-100 text-amber-950" : "bg-emerald-100 text-emerald-950")}>
                    {full ? "FULL (0 left)" : `${slot.remainingPits} ${slot.remainingPits === 1 ? "pit" : "pits"} left`}
                  </strong>
                  <span className="text-xs text-stone-600">{slot.usedPits} / {slot.totalPits} pits booked</span>
                </div>
                <div className="flex flex-wrap gap-2 text-xs font-semibold">
                  {slot.ovenRemaining != null && (
                    <span className="rounded-md bg-orange-50 px-2 py-1 text-orange-950">♨️ Oven · {slot.ovenRemaining} left</span>
                  )}
                  {slot.zeroPitBellySlots > 0 && (
                    <span className="rounded-md bg-teal-50 px-2 py-1 text-teal-950">🥩 +{slot.zeroPitBellySlots} Zero-Pit Belly Slots</span>
                  )}
                </div>
                {slot.fittingSizes.length > 0 && <p className="text-xs text-stone-700">Fits {slot.fittingSizes.join(", ")}</p>}
              </li>
            );
          })}
        </ul>
      )}
      {!!data?.hourlyLoads.length && (
        <details className="rounded-xl border border-stone-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-stone-900">Hourly fire load</summary>
          <ul className="mt-3 flex flex-wrap gap-2">
            {data.hourlyLoads.map((hour) => (
              <li key={hour.hour} className={cn("rounded-md px-2 py-1 text-xs tabular-nums",
                hour.usedPits >= hour.totalPits ? "bg-rose-100 text-rose-900" : "bg-stone-100 text-stone-800")}>
                {hour.label} · {hour.usedPits}/{hour.totalPits}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export default function SlotsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [mode, setMode] = useState<"day" | "month">("day");
  const today = getPhilippineDateString();
  const requestedDate = normalizeCalendarDate(params.get("date"));
  const date = requestedDate && requestedDate >= firstSupportedDate && requestedDate <= lastSupportedDate ? requestedDate : today;
  const selectDate = (selected: string) => {
    if (selected >= firstSupportedDate && selected <= lastSupportedDate) {
      setParams({ date: selected }, { replace: true });
    }
  };

  return (
    <main className="mx-auto w-full max-w-6xl space-y-4 text-stone-900">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-black"><CalendarDays aria-hidden className="size-6 text-amber-700" /> Slot Availability</h1>
        <div role="group" aria-label="Availability view" className="flex flex-wrap gap-1 rounded-lg border border-stone-200 bg-white p-1">
          <Button variant={mode === "day" ? "default" : "ghost"} size="sm" aria-pressed={mode === "day"} onClick={() => setMode("day")}>
            <Clock3 aria-hidden /> Day Slots
          </Button>
          <Button variant={mode === "month" ? "default" : "ghost"} size="sm" aria-pressed={mode === "month"} onClick={() => setMode("month")}>
            <CalendarDays aria-hidden /> Month Calendar
          </Button>
        </div>
      </header>
      {mode === "day" ? (
        <DaySlots date={date} today={today} onDateChange={selectDate} />
      ) : (
        <div className="rounded-xl border border-stone-200 bg-white">
          <OrderCalendar initialDate={date} onSelectDate={selectDate} canOpenDailySheets={canUseRiderAssignment(user)}
            onViewDaySlots={(selected) => { selectDate(selected); setMode("day"); }} />
        </div>
      )}
    </main>
  );
}
