import { useEffect, useId, useRef } from "react";
import { Check, Download, FileImage, Images, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ExportPagePlan } from "@/utils/dispatchExportPagination";

export interface ExportSheetsModalProps {
  open: boolean;
  sheetTitle: string;
  formattedDate: string;
  pages: ExportPagePlan[];
  busyAction: string | null;
  downloadedPages: Set<number>;
  onDownloadAll: () => void;
  onDownloadPage: (page: ExportPagePlan) => void;
  onDownloadSingleLong: () => void;
  onClose: () => void;
}

function describePageCaption(page: ExportPagePlan): string {
  if (page.kind === "totals-only") {
    return "Totals Board";
  }
  if (page.rowStart !== null && page.rowEnd !== null) {
    return `Rows ${page.rowStart + 1}–${page.rowEnd}`;
  }
  return `Page ${page.pageNumber}`;
}

export function ExportSheetsModal({
  open,
  sheetTitle,
  formattedDate,
  pages,
  busyAction,
  downloadedPages,
  onDownloadAll,
  onDownloadPage,
  onDownloadSingleLong,
  onClose,
}: ExportSheetsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const isBusy = busyAction !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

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
  }, [isBusy]);

  const totalPages = pages.length;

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
      className="m-auto w-[min(520px,calc(100vw-24px))] rounded-xl border border-stone-300 bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[1px]"
    >
      <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-5 py-4">
        <div className="min-w-0">
          <h1 id={titleId} className="flex items-center gap-2 text-base font-black text-stone-900">
            <Images className="h-4.5 w-4.5 shrink-0 text-indigo-700" />
            Export Sheets ({totalPages} Pages)
          </h1>
          <p className="mt-0.5 text-xs font-medium text-stone-600">
            {sheetTitle} • <span className="font-bold text-stone-800">{formattedDate}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={isBusy}
          aria-label="Close export sheets dialog"
          className="rounded-md p-1 text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-900 disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-4 px-5 py-4">
        <p className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs leading-relaxed text-indigo-950">
          Busy day detected — split into <strong>{totalPages} crisp landscape pages</strong> so
          Facebook Messenger stays sharp and readable on phones &amp; tablets.
        </p>

        {/* Primary Action: Download All Pages Sequentially */}
        <Button
          type="button"
          autoFocus
          disabled={isBusy}
          onClick={onDownloadAll}
          className="h-11 w-full bg-indigo-700 text-sm font-black text-white shadow-xs hover:bg-indigo-800"
        >
          {busyAction === "all" ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Downloading Pages…
            </>
          ) : (
            <>
              <Download className="mr-2 h-4 w-4" />
              📸 Download All (Pages 1–{totalPages})
            </>
          )}
        </Button>

        {/* Individual Page Fallback Buttons (Tablet Chrome Friendly) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-stone-500">
            <span>Or save pages individually</span>
            <span>4K PNG</span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {pages.map((page) => {
              const isPageBusy = busyAction === `page-${page.pageNumber}`;
              const isDone = downloadedPages.has(page.pageNumber);
              return (
                <button
                  key={page.pageNumber}
                  type="button"
                  disabled={isBusy}
                  onClick={() => onDownloadPage(page)}
                  className={`flex flex-col items-center justify-center rounded-lg border px-3 py-2 text-center transition-colors disabled:opacity-50 ${
                    isDone
                      ? "border-emerald-300 bg-emerald-50 text-emerald-950 hover:bg-emerald-100"
                      : "border-stone-300 bg-stone-50 text-stone-900 hover:border-indigo-400 hover:bg-indigo-50/60"
                  }`}
                >
                  <span className="flex items-center gap-1 text-xs font-black">
                    {isPageBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-700" />
                    ) : isDone ? (
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                    ) : null}
                    Page {page.pageNumber}
                  </span>
                  <span className="mt-0.5 text-[10px] font-semibold text-stone-500">
                    {describePageCaption(page)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Secondary Override: Single Long Image for Desktop Archiving */}
        <div className="flex items-center justify-between border-t border-stone-200 pt-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={onDownloadSingleLong}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-stone-600 underline decoration-stone-300 underline-offset-4 transition-colors hover:text-stone-950 hover:decoration-stone-600 disabled:opacity-50"
          >
            {busyAction === "single" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileImage className="h-3.5 w-3.5" />
            )}
            Save as 1 Single Long Image
          </button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isBusy}
            onClick={onClose}
            className="text-xs font-bold text-stone-600"
          >
            Close
          </Button>
        </div>
      </div>
    </dialog>
  );
}
