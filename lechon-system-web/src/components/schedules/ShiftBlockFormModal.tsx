import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CalendarDays, Clock, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DailyShiftBlockDto } from "@/hooks/useShiftPlanner";
import { buildShiftTimeOptions } from "@/utils/shiftPlannerHelpers";

function useNativeModalDialog(
  dialogRef: React.RefObject<HTMLDialogElement | null>,
  open: boolean,
  isBusy: boolean,
) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [dialogRef, open]);

  // Fallback light-dismiss for browsers without native `closedby="any"`
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && !isBusy) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", handlePointerDown);
    dialog.addEventListener("pointerup", handlePointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", handlePointerDown);
      dialog.removeEventListener("pointerup", handlePointerUp);
    };
  }, [dialogRef, isBusy]);
}

interface ShiftBlockFormModalProps {
  open: boolean;
  editingShift: DailyShiftBlockDto | null;
  isBusy: boolean;
  onSave: (payload: {
    label: string;
    startOffsetMinutes: number;
    endOffsetMinutes: number;
    notes: string | null;
  }) => Promise<void>;
  onClose: () => void;
}

export function ShiftBlockFormModal({
  open,
  editingShift,
  isBusy,
  onSave,
  onClose,
}: ShiftBlockFormModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const timeOptions = useMemo(() => buildShiftTimeOptions(), []);

  const [label, setLabel] = useState("");
  const [startOffset, setStartOffset] = useState(-60);
  const [endOffset, setEndOffset] = useState(540);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  useNativeModalDialog(dialogRef, open, isBusy);

  useEffect(() => {
    if (!open) return;
    if (editingShift) {
      setLabel(editingShift.label);
      setStartOffset(editingShift.startOffsetMinutes);
      setEndOffset(editingShift.endOffsetMinutes);
      setNotes(editingShift.notes ?? "");
    } else {
      setLabel("Shift 3 · Extra Peak Support");
      setStartOffset(240); // 4:00 AM
      setEndOffset(720); // 12:00 PM
      setNotes("");
    }
    setError(null);
  }, [editingShift, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) {
      setError("Shift label is required.");
      return;
    }
    if (endOffset <= startOffset) {
      setError("End time must be after start time.");
      return;
    }
    setError(null);
    await onSave({
      label: trimmed,
      startOffsetMinutes: startOffset,
      endOffsetMinutes: endOffset,
      notes: notes.trim() || null,
    });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: isBusy ? "none" : "any" } as Record<string, string>)}
      onCancel={(event) => {
        if (isBusy) {
          event.preventDefault();
          return;
        }
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      className="m-auto w-[min(460px,calc(100vw-24px))] overscroll-contain rounded-xl border border-stone-300 bg-white p-0 text-stone-900 shadow-2xl backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/55"
    >
      <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
        <h1 id={titleId} className="flex items-center gap-2 text-base font-black text-stone-900">
          <Clock className="h-4 w-4 text-amber-600" />
          {editingShift ? "Edit Shift Window" : "Add Shift Block"}
        </h1>
        <button
          type="button"
          onClick={onClose}
          disabled={isBusy}
          aria-label="Close shift block dialog"
          className="rounded-md p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
        <div>
          <label className="mb-1 block text-xs font-bold text-stone-700" htmlFor="shift-label-input">
            Shift Label
          </label>
          <input
            id="shift-label-input"
            type="text"
            autoFocus
            maxLength={80}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g., Shift 1 · Early / Morning Crew"
            className="h-9 w-full rounded-md border border-stone-300 px-3 text-sm font-medium outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-stone-700" htmlFor="shift-start-select">
              Start Time
            </label>
            <select
              id="shift-start-select"
              value={startOffset}
              onChange={(e) => setStartOffset(Number(e.target.value))}
              className="h-9 w-full rounded-md border border-stone-300 bg-white px-2 text-xs font-semibold outline-none focus:border-amber-500"
            >
              {timeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-stone-700" htmlFor="shift-end-select">
              End Time
            </label>
            <select
              id="shift-end-select"
              value={endOffset}
              onChange={(e) => setEndOffset(Number(e.target.value))}
              className="h-9 w-full rounded-md border border-stone-300 bg-white px-2 text-xs font-semibold outline-none focus:border-amber-500"
            >
              {timeOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-bold text-stone-700" htmlFor="shift-notes-input">
            Notes (Optional)
          </label>
          <input
            id="shift-notes-input"
            type="text"
            maxLength={250}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g., Saluhan handoff 8:00–9:00 AM"
            className="h-9 w-full rounded-md border border-stone-300 px-3 text-xs font-medium outline-none focus:border-amber-500"
          />
        </div>

        {error && (
          <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-stone-200 pt-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isBusy}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={isBusy}
            className="bg-amber-600 font-bold text-white hover:bg-amber-700"
          >
            {isBusy ? "Saving..." : editingShift ? "Save Changes" : "Create Shift"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

interface CopyFromDateModalProps {
  open: boolean;
  targetDate: string;
  hasExistingTargetShifts: boolean;
  isBusy: boolean;
  onCopy: (sourceDate: string, replaceExisting: boolean) => Promise<void>;
  onClose: () => void;
}

function addDaysIso(isoDate: string, delta: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

export function CopyFromDateModal({
  open,
  targetDate,
  hasExistingTargetShifts,
  isBusy,
  onCopy,
  onClose,
}: CopyFromDateModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const yesterday = addDaysIso(targetDate, -1);
  const dec24 = `${targetDate.slice(0, 4)}-12-24`;

  const [sourceDate, setSourceDate] = useState(
    targetDate.endsWith("-12-31") ? dec24 : yesterday,
  );
  const [replaceExisting, setReplaceExisting] = useState(hasExistingTargetShifts);

  useNativeModalDialog(dialogRef, open, isBusy);

  useEffect(() => {
    if (!open) return;
    setSourceDate(targetDate.endsWith("-12-31") ? dec24 : yesterday);
    setReplaceExisting(hasExistingTargetShifts);
  }, [dec24, hasExistingTargetShifts, open, targetDate, yesterday]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceDate || sourceDate === targetDate) return;
    await onCopy(sourceDate, replaceExisting);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: isBusy ? "none" : "any" } as Record<string, string>)}
      onCancel={(event) => {
        if (isBusy) {
          event.preventDefault();
          return;
        }
        onClose();
      }}
      onClose={() => {
        if (open) onClose();
      }}
      className="m-auto w-[min(430px,calc(100vw-24px))] overscroll-contain rounded-xl border border-stone-300 bg-white p-0 text-stone-900 shadow-2xl backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/55"
    >
      <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
        <h1 id={titleId} className="flex items-center gap-2 text-base font-black text-stone-900">
          <Copy className="h-4 w-4 text-indigo-600" />
          Copy Shifts &amp; Crew From Date
        </h1>
        <button
          type="button"
          onClick={onClose}
          disabled={isBusy}
          aria-label="Close copy shifts dialog"
          className="rounded-md p-1 text-stone-500 hover:bg-stone-100 hover:text-stone-900 disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
        <p className="text-xs text-stone-600">
          Clone shift windows and crew station assignments into{" "}
          <strong className="text-stone-900">{targetDate}</strong>.
        </p>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSourceDate(yesterday)}
            className="rounded-md border border-stone-300 bg-stone-50 px-2.5 py-1 text-xs font-bold text-stone-800 hover:bg-stone-100"
          >
            Previous Day ({yesterday})
          </button>
          {dec24 !== targetDate && (
            <button
              type="button"
              onClick={() => setSourceDate(dec24)}
              className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-950 hover:bg-amber-100"
            >
              🎄 Dec 24 ({dec24})
            </button>
          )}
        </div>

        <div>
          <label className="mb-1 flex items-center gap-1.5 text-xs font-bold text-stone-700" htmlFor="copy-source-date">
            <CalendarDays className="h-3.5 w-3.5 text-stone-500" />
            Source Date
          </label>
          <input
            id="copy-source-date"
            type="date"
            autoFocus
            value={sourceDate}
            onChange={(e) => setSourceDate(e.target.value)}
            className="h-9 w-full rounded-md border border-stone-300 px-3 text-sm font-semibold outline-none focus:border-indigo-500"
          />
        </div>

        {hasExistingTargetShifts && (
          <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <strong>Replace existing shifts on {targetDate}</strong> (clears current shifts before
              copying)
            </span>
          </label>
        )}

        <div className="flex justify-end gap-2 border-t border-stone-200 pt-3">
          <Button type="button" variant="outline" size="sm" onClick={onClose} disabled={isBusy}>
            Cancel
          </Button>
          <Button
            type="submit"
            size="sm"
            disabled={isBusy || !sourceDate || sourceDate === targetDate || (hasExistingTargetShifts && !replaceExisting)}
            className="bg-indigo-700 font-bold text-white hover:bg-indigo-800"
          >
            {isBusy ? "Copying..." : "Copy Roster"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
