import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOrderCalendar } from "@/hooks/useDashboard";
import { cn } from "@/lib/utils";
import { getPhilippineDateString } from "@/utils/dateNormalizer";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const monthFormatter = new Intl.DateTimeFormat("en-PH", {
  month: "long", year: "numeric", timeZone: "UTC",
});
const dateFormatter = new Intl.DateTimeFormat("en-PH", {
  month: "short", day: "numeric", timeZone: "UTC",
});
const fullDateFormatter = new Intl.DateTimeFormat("en-PH", {
  weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
});
const selectedDateFormatter = new Intl.DateTimeFormat("en-PH", {
  weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

function calendarDate(date: string) {
  return new Date(`${date}T00:00:00Z`);
}

function demandTint(units: number) {
  if (units >= 25) return "bg-amber-100";
  if (units >= 16) return "bg-amber-50";
  if (units >= 8) return "bg-orange-50/60";
  if (units > 0) return "bg-stone-50";
  return "bg-white";
}

const slotColors = {
  open: "border-emerald-200 bg-emerald-100 text-emerald-950",
  limited: "border-amber-300 bg-amber-100 text-amber-950",
  full: "border-red-300 bg-red-100 text-red-950",
};

export function OrderCalendarModal({ onClose, canOpenDailySheets }: { onClose: () => void; canOpenDailySheets: boolean }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const dismiss = () => dialogRef.current?.close();
  const isOutside = (event: React.PointerEvent<HTMLDialogElement>) => {
    if ("closedBy" in HTMLDialogElement.prototype || event.target !== event.currentTarget) return false;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom;
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={(event) => { pressedOutside.current = isOutside(event); }}
      onPointerUp={(event) => {
        if (pressedOutside.current && isOutside(event)) dismiss();
        pressedOutside.current = false;
      }}
      onPointerCancel={() => { pressedOutside.current = false; }}
      className="m-auto w-[min(860px,calc(100vw-24px))] overflow-hidden rounded-xl border border-stone-300 bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[1px]"
    >
      <OrderCalendar canOpenDailySheets={canOpenDailySheets} titleId={titleId} onDismiss={dismiss} />
    </dialog>
  );
}

interface OrderCalendarProps {
  canOpenDailySheets: boolean;
  initialDate?: string;
  titleId?: string;
  onDismiss?: () => void;
  onSelectDate?: (date: string) => void;
  onViewDaySlots?: (date: string) => void;
}

export function OrderCalendar({ canOpenDailySheets, initialDate, titleId, onDismiss, onSelectDate, onViewDaySlots }: OrderCalendarProps) {
  const breakdownRef = useRef<HTMLElement>(null);
  const today = getPhilippineDateString();
  const [monthStart, setMonthStart] = useState(() => `${(initialDate ?? today).slice(0, 7)}-01`);
  const [selectedDate, setSelectedDate] = useState<string | null>(initialDate ?? null);
  const first = calendarDate(monthStart);
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth() + 1;
  const { data, isPending, isError, refetch } = useOrderCalendar(year, month);
  const selectedDay = selectedDate ? data?.days.find((day) => day.date === selectedDate) ?? null : null;
  const timeTbdCount = selectedDay?.timeTbdCount ?? 0;
  const scrollOnSelect = Boolean(onDismiss);

  useEffect(() => {
    if (scrollOnSelect && selectedDate && typeof breakdownRef.current?.scrollIntoView === "function") {
      breakdownRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [selectedDate, scrollOnSelect]);

  const chooseDate = (date: string) => {
    setSelectedDate(date);
    onSelectDate?.(date);
  };
  const changeMonth = (offset: number) => {
    const next = calendarDate(monthStart);
    next.setUTCMonth(next.getUTCMonth() + offset);
    setMonthStart(next.toISOString().slice(0, 10));
    setSelectedDate(null);
  };
  const jumpToToday = () => {
    setMonthStart(`${today.slice(0, 7)}-01`);
    chooseDate(today);
  };
  const dayLinkClass = "inline-flex items-center justify-center rounded-md bg-stone-900 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-stone-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700";

  return (
      <div className={cn("flex flex-col", onDismiss && "max-h-[90dvh]")}>
        <header className="shrink-0 space-y-3 border-b border-stone-200 px-3 py-3 sm:px-5 sm:py-4">
          <div className="flex items-center justify-between">
            <h2 id={titleId} className="text-base font-black">Order Calendar</h2>
            {onDismiss && <Button type="button" variant="ghost" size="icon" aria-label="Close order calendar" onClick={onDismiss}>
              <X className="size-4" aria-hidden />
            </Button>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-lg font-extrabold tracking-tight" aria-live="polite">{monthFormatter.format(first)}</p>
            <div className="flex items-center gap-1">
              <Button type="button" variant="outline" size="sm" disabled={year === 1 && month === 1}
                onClick={() => changeMonth(-1)}>‹ Prev</Button>
              <Button type="button" variant="outline" size="sm"
                onClick={jumpToToday}>Today</Button>
              <Button type="button" variant="outline" size="sm" disabled={year === 9999 && month === 12}
                onClick={() => changeMonth(1)}>Next ›</Button>
            </div>
          </div>
          {data && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md bg-stone-100 px-2.5 py-2 text-xs tabular-nums">
              <span className="font-bold">
                Total: {data.totalWholeHeads} Whole · {data.totalBellies} Bellies · {data.totalHeavyweight} Jumbo/S. Jumbo
              </span>
              <span className="text-stone-700">
                {data.totalOrders} orders
                {data.busiestDate && ` · Busiest ${dateFormatter.format(calendarDate(data.busiestDate))} · ${data.busiestWholeHeads}W`}
              </span>
            </div>
          )}
        </header>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-3 py-3 sm:px-5">
          {isPending && <p role="status" className="py-8 text-center text-sm text-stone-600">Loading order calendar…</p>}
          {isError && (
            <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-8 text-sm text-rose-800">
              <p>Could not load the order calendar.</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
            </div>
          )}
          {data && (
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-stone-200 bg-stone-200" aria-label="Daily order demand">
              {weekdays.map((day) => (
                <div key={day} className="bg-stone-100 py-1.5 text-center text-xs font-bold text-stone-700">{day}</div>
              ))}
              {Array.from({ length: first.getUTCDay() }, (_, index) => (
                <div key={`before-${index}`} aria-hidden className="bg-stone-50/70" />
              ))}
              {data.days.map((day) => {
                const isToday = day.date === today;
                const isSelected = day.date === selectedDate;
                const date = calendarDate(day.date);
                const description = [
                  fullDateFormatter.format(date), day.isPeakHoliday && "Peak holiday",
                  `${day.wholeHeadsCount} whole, ${day.bellyCount} belly, ${day.orderCount} orders`,
                  day.heavyweightCount > 0 && `${day.heavyweightCount} Jumbo or S. Jumbo`,
                  day.draftCount > 0 && `${day.draftCount} drafts`,
                ].filter(Boolean).join(", ");
                return (
                  <button
                    key={day.date}
                    type="button"
                    data-date={day.date}
                    onClick={() => chooseDate(day.date)}
                    aria-label={day.isFullyBooked ? `${description}, fully booked`
                      : day.hasFullSlot ? `${description}, ${day.fullSlotCount} full slots` : description}
                    aria-current={isToday ? "date" : undefined}
                    aria-pressed={isSelected}
                    className={cn(
                      "min-h-16 min-w-0 cursor-pointer space-y-1 p-1.5 text-left transition-colors hover:bg-amber-200/60 focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-700 sm:min-h-20 sm:p-2",
                      demandTint(day.wholeHeadsCount + day.bellyCount),
                      isSelected && "bg-amber-100/90 ring-2 ring-inset ring-amber-700",
                    )}
                  >
                    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className={cn("inline-flex size-5 items-center justify-center rounded-full text-xs font-bold",
                        isToday && "bg-white font-black text-stone-950 ring-2 ring-amber-700")}>{date.getUTCDate()}</span>
                      {day.isPeakHoliday && <span className="rounded-full bg-rose-100 px-1 py-px text-[10px] font-black text-rose-900">Peak</span>}
                    </span>
                    {(day.wholeHeadsCount > 0 || day.bellyCount > 0) && (
                      <span className="flex flex-wrap gap-0.5 text-[10px] font-black tabular-nums sm:gap-1 sm:text-xs">
                        {day.wholeHeadsCount > 0 && <span className="rounded bg-stone-800 px-1 py-px text-white">{day.wholeHeadsCount}W</span>}
                        {day.bellyCount > 0 && <span className="rounded bg-teal-800 px-1 py-px text-white">{day.bellyCount}B</span>}
                      </span>
                    )}
                    {day.hasFullSlot || day.isFullyBooked ? (
                      <span className={cn("block w-fit whitespace-nowrap rounded-full px-1 text-[9px] font-black leading-4 sm:px-1.5 sm:text-[10px]",
                        day.isFullyBooked ? "bg-red-700 text-white" : "bg-rose-100 text-rose-900")}>
                        {day.isFullyBooked ? "FULL" : `${day.fullSlotCount} Full`}
                      </span>
                    ) : null}
                    {day.draftCount > 0 && <span className="block text-[10px] font-semibold text-stone-600">(incl. {day.draftCount} draft{day.draftCount === 1 ? "" : "s"})</span>}
                  </button>
                );
              })}
              {Array.from({ length: (7 - (first.getUTCDay() + data.days.length) % 7) % 7 }, (_, index) => (
                <div key={`after-${index}`} aria-hidden className="bg-stone-50/70" />
              ))}
            </div>
          )}
          {data && !selectedDay && (
            <p className="mt-3 text-center text-xs font-medium text-stone-500">
              Click any date to view Whole Lechon &amp; Belly sizes.
            </p>
          )}
          {selectedDay && (
            <section
              ref={breakdownRef}
              aria-label="Selected date size breakdown"
              className="mt-3 space-y-3 rounded-lg border border-stone-300 bg-stone-50 p-3 sm:p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2.5">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-black text-stone-950">
                      {selectedDateFormatter.format(calendarDate(selectedDay.date))}
                    </h3>
                    {selectedDay.isPeakHoliday && (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black text-rose-900">Peak</span>
                    )}
                  </div>
                  <p className="text-xs font-semibold tabular-nums text-stone-700">
                    {selectedDay.wholeHeadsCount} Whole · {selectedDay.bellyCount} {selectedDay.bellyCount === 1 ? "Belly" : "Bellies"}
                    {` · ${selectedDay.orderCount} ${selectedDay.orderCount === 1 ? "order" : "orders"}`}
                    {selectedDay.draftCount > 0 && ` (incl. ${selectedDay.draftCount} draft${selectedDay.draftCount === 1 ? "" : "s"})`}
                  </p>
                </div>
              </div>
              {!!selectedDay.slotStatuses?.length && (
                <div className="space-y-1">
                  <h4 className="text-[11px] font-black uppercase tracking-wide text-stone-700">Slot Availability</h4>
                  <ul className="flex flex-wrap gap-1.5">
                    {selectedDay.slotStatuses.map((slot) => {
                      const left = slot.remainingPits ?? Math.max(0, slot.totalPits - slot.usedPits);
                      const status = left === 0 ? "full" : left <= 2 || slot.status !== "open" ? "limited" : "open";
                      const ovenLeft = slot.ovenRemaining ?? Math.max(0, slot.ovenCapacityBellies - slot.ovenUsedBellies);
                      return (
                        <li key={slot.label} className="inline-flex flex-wrap items-center gap-1">
                          <span className={cn("rounded-md border px-2 py-1 text-xs font-bold", slotColors[status])}>
                            {slot.label} · {left === 0 ? "FULL (0 left)" : `${left} left`}
                          </span>
                          {slot.peakOvenEnabled && (
                            <span aria-label={`${slot.label} Oven · ${ovenLeft} left`} className="whitespace-nowrap rounded-md border border-orange-200 bg-orange-50 px-2 py-1 text-[10px] font-bold text-orange-950">
                              ♨️ Oven · {ovenLeft} left
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {timeTbdCount > 0 && (
                <p className="text-xs font-semibold text-amber-800">
                  +{timeTbdCount} Time TBD draft{timeTbdCount === 1 ? "" : "s"} counted in day total (no wave assigned yet)
                </p>
              )}
              {canOpenDailySheets ? (
                <Link to={`/daily-sheets?date=${selectedDay.date}`} onClick={onDismiss} className={dayLinkClass}>
                  Open Daily Sheets →
                </Link>
              ) : onViewDaySlots ? (
                <button type="button" onClick={() => onViewDaySlots(selectedDay.date)} className={dayLinkClass}>View Day Slots →</button>
              ) : (
                <Link to={`/slots?date=${selectedDay.date}`} onClick={onDismiss} className={dayLinkClass}>View Day Slots →</Link>
              )}
              {selectedDay.wholeHeadsCount === 0 && selectedDay.bellyCount === 0 ? (
                <p className="text-xs font-medium text-stone-600">
                  No whole lechon or belly orders on this date.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {(selectedDay.wholeSizeBreakdown?.length ?? 0) > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-[11px] font-black uppercase tracking-wide text-stone-600">Whole Lechon Sizes</h4>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedDay.wholeSizeBreakdown!.map((entry) => (
                          <span
                            key={entry.sizeLabel}
                            className={cn(
                              "rounded-md border px-2 py-1 text-xs tabular-nums",
                              entry.isHeavyweight
                                ? "border-rose-300 bg-rose-100 font-black text-rose-950"
                                : "border-stone-300 bg-white font-bold text-stone-900",
                            )}
                          >
                            {entry.count}× {entry.sizeLabel}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {(selectedDay.bellySizeBreakdown?.length ?? 0) > 0 && (
                    <div className="space-y-1">
                      <h4 className="text-[11px] font-black uppercase tracking-wide text-teal-800">Lechon Belly Sizes</h4>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedDay.bellySizeBreakdown!.map((entry) => (
                          <span
                            key={entry.sizeLabel}
                            className="rounded-md border border-teal-300 bg-teal-50 px-2 py-1 text-xs font-bold tabular-nums text-teal-950"
                          >
                            {entry.count}× {entry.sizeLabel}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
  );
}
