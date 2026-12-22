import { canUseRiderAssignment, hasRole, roleAccess } from "@/utils/roles";
import { getPhilippineDateString } from "@/utils/dateNormalizer";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import { toPng } from "html-to-image";
import { toast } from "sonner";
import PrintLayout from "@/components/daily-sheets/PrintLayout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { KitchenViewTab } from "@/components/daily-sheets/KitchenViewTab";
import { LiveFloorControllerTab } from "@/components/daily-sheets/LiveFloorControllerTab";
import { OvenViewTab } from "@/components/daily-sheets/OvenViewTab";
import { KitchenCapacityMonitor } from "@/components/daily-sheets/KitchenCapacityMonitor";
import { DispatchAttentionPanel } from "@/components/daily-sheets/DispatchAttentionPanel";
import { RiderViewTab } from "@/components/daily-sheets/RiderViewTab";
import { FreebiesPrepViewTab } from "@/components/daily-sheets/FreebiesPrepViewTab";
import { ShiftTahiPlannerTab } from "@/components/schedules/ShiftTahiPlannerTab";
import { StorePalutoModal } from "@/components/daily-sheets/StorePalutoModal";
import { ExportSheetsModal } from "@/components/daily-sheets/ExportSheetsModal";
import { Button } from "@/components/ui/button";
import {
  EXPORT_DOWNLOAD_STAGGER_MS,
  EXPORT_MIN_HEIGHT,
  EXPORT_PIXEL_RATIO,
  EXPORT_WIDTH,
  buildExportFileName,
  paginateExportRows,
  type ExportPagePlan,
  type ExportRowMetric,
} from "@/utils/dispatchExportPagination";
import { useDailySheets, useOverrideScheduleMutation, type ScheduleUndoEntry } from "@/hooks/useSchedules";
import { useKitchenCapacityDay } from "@/hooks/useKitchenCapacity";
import { useMenuCategories } from "@/hooks/useCms";
import { getKitchenRosterRows, type KitchenRosterTarget } from "@/utils/dispatchRoster";
import { useAuth } from "@/context/AuthContext";
import {
  CalendarDays,
  Camera,
  ChevronLeft,
  ChevronRight,
  Flame,
  Gift,
  Pencil,
  Printer,
  Sparkles,
  Truck,
  Tv,
  Users,
  UtensilsCrossed,
} from "lucide-react";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const dispatchTabClass = "min-h-10 min-w-0 gap-1 whitespace-normal rounded-lg px-2 py-1.5 text-center text-[11px] leading-tight font-semibold text-stone-600 data-[state=active]:bg-white data-[state=active]:text-stone-900 sm:text-xs";

const waitForNextPaint = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function triggerBlobDownload(blob: Blob, fileName: string) {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = fileName;
  link.href = blobUrl;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000);
}

function measureOuterHeight(element: Element | null): number {
  if (!element) return 0;
  const rect = element.getBoundingClientRect();
  const styles = window.getComputedStyle(element);
  const marginTop = parseFloat(styles.marginTop) || 0;
  const marginBottom = parseFloat(styles.marginBottom) || 0;
  return rect.height + marginTop + marginBottom;
}

function isValidIsoDate(value: string | null): value is string {
  if (!value || !ISO_DATE_PATTERN.test(value) || value.startsWith("0000-")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function getPhilippineDate(): string {
  return getPhilippineDateString();
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatIsoDate(isoDate: string): string {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "UTC",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "2-digit",
  }).format(new Date(`${isoDate}T00:00:00Z`));
}

function ScheduleUndoButton({
  undoStack,
  onPopUndo,
}: {
  undoStack: ScheduleUndoEntry[];
  onPopUndo: () => void;
}) {
  const overrideMutation = useOverrideScheduleMutation();
  const latestUndo = undoStack.at(-1);

  const handleUndo = async () => {
    if (!latestUndo || overrideMutation.isPending) return;
    try {
      await overrideMutation.mutateAsync({
        orderItemId: latestUndo.primaryOrderItemId,
        unitIndex: latestUndo.primaryUnitIndex,
        restoreSnapshots: latestUndo.snapshots,
      });
      onPopUndo();
      toast.success(`Undid ${latestUndo.label}.`);
    } catch {
      toast.error("Could not undo last schedule edit.");
    }
  };

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={undoStack.length === 0 || overrideMutation.isPending}
      onClick={handleUndo}
      title={latestUndo ? `Undo ${latestUndo.label}` : "No schedule edits to undo"}
      className="h-8 border-amber-300 bg-amber-50 px-2.5 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:border-stone-200 disabled:bg-stone-50 disabled:text-stone-400"
    >
      {overrideMutation.isPending
        ? "Undoing..."
        : latestUndo
        ? `↩ Undo (${latestUndo.label})`
        : "↩ Undo"}
    </Button>
  );
}

export default function DailySheetsPage() {
  const { user } = useAuth();
  const isOwner = hasRole(user?.role, roleAccess.owner);
  const canEditSchedule = hasRole(user?.role, roleAccess.settings);
  const canAssignRiders = canUseRiderAssignment(user);
  const riderOnly = user?.role === "Cashier";
  const canUseLiveFloor = hasRole(user?.role, roleAccess.dispatch);
  const canAccessShiftPlanner = hasRole(user?.role, roleAccess.dispatch);
  const [mode, setMode] = useState<"edit" | "clean" | "live">("edit");
  const [activeTab, setActiveTab] = useState<string>("kitchen");
  const [isStorePalutoOpen, setIsStorePalutoOpen] = useState(false);
  const [isSavingImage, setIsSavingImage] = useState(false);
  const [mountFullExport, setMountFullExport] = useState(false);
  const exportInProgress = useRef(false);
  const [exportPages, setExportPages] = useState<ExportPagePlan[]>([]);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportBusyAction, setExportBusyAction] = useState<string | null>(null);
  const [downloadedPages, setDownloadedPages] = useState<Set<number>>(new Set());
  const [activeExportPage, setActiveExportPage] = useState<ExportPagePlan | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<string>();
  const [capacityJump, setCapacityJump] = useState<{ date: string; branch?: string; target: KitchenRosterTarget }>();
  const [undoStack, setUndoStack] = useState<ScheduleUndoEntry[]>([]);
  const kitchenPanelRef = useRef<HTMLDivElement>(null);
  const ovenPanelRef = useRef<HTMLDivElement>(null);
  const [ovenJump, setOvenJump] = useState<{ date: string; branch?: string; id: number }>();
  const exportSheetRef = useRef<HTMLDivElement>(null);
  const exportPageRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const philippineToday = useMemo(() => getPhilippineDate(), []);
  const requestedDate = searchParams.get("date");
  const selectedDate = isValidIsoDate(requestedDate) ? requestedDate : philippineToday;
  const tomorrow = addDays(philippineToday, 1);
  const { data: dailySheets } = useDailySheets(selectedDate);
  const attentionDrafts = dailySheets?.targetDate === selectedDate ? dailySheets.needsAttentionDrafts ?? [] : [];
  const peakDate = /-12-(24|25|31)$/.test(selectedDate);
  const showCapacity = mode !== "live" && activeTab !== "shifts" && (mode === "edit" || activeTab === "kitchen" || activeTab === "oven");
  const defaultCapacity = useKitchenCapacityDay(selectedDate, undefined, showCapacity || peakDate);
  const activeBranches = defaultCapacity.data?.activeBranches ?? [];
  const alternateBranch = activeBranches.find((branch) => branch.code === selectedBranch && !branch.isDefault)?.code;
  const branchCapacity = useKitchenCapacityDay(selectedDate, alternateBranch, (showCapacity || peakDate) && Boolean(alternateBranch));
  const capacity = alternateBranch ? branchCapacity : defaultCapacity;
  const hasOvercap = capacity.data?.hourlyLoads?.some((load) => load.peakPitsUsed > load.maxPits) ?? false;
  const { data: cookingProfiles } = useMenuCategories(mode === "edit" && hasOvercap && !riderOnly);
  const kitchenBranch = alternateBranch ?? defaultCapacity.data?.branch.code;
  const ovenRows = useMemo(() => dailySheets?.targetDate === selectedDate
    ? (dailySheets.ovenItems ?? dailySheets.items).filter((row) =>
      row.effectiveCookingStation === "Oven" && (row.kitchenBranch ?? "CARMONA") === (kitchenBranch ?? "CARMONA"))
    : [], [dailySheets, kitchenBranch, selectedDate]);
  const ovenWaves = capacity.data?.date === selectedDate && capacity.data.isPeakWaveMode ? capacity.data.batches : [];
  const showOven = peakDate && (ovenWaves.some((wave) => wave.peakOvenEnabled) || ovenRows.length > 0);
  const activeOvenJump = activeTab === "oven" && ovenJump?.date === selectedDate && ovenJump.branch === kitchenBranch ? ovenJump : undefined;

  const jumpToOven = (scheduleId: number) => {
    setOvenJump({ date: selectedDate, branch: kitchenBranch, id: scheduleId });
    setActiveTab("oven");
  };

  useEffect(() => {
    if (!activeOvenJump) return;
    const frame = requestAnimationFrame(() => {
      const row = ovenPanelRef.current?.querySelector<HTMLTableRowElement>(`[data-oven-row="${activeOvenJump.id}"]`);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    });
    const timeout = window.setTimeout(() => setOvenJump(undefined), 2800);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [activeOvenJump]);

  useEffect(() => {
    if (activeTab === "oven" && (!peakDate || (capacity.data?.date === selectedDate && !showOven))) {
      setActiveTab("kitchen");
    }
    if (activeTab === "shifts" && !canAccessShiftPlanner) {
      setActiveTab("kitchen");
    }
  }, [activeTab, canAccessShiftPlanner, peakDate, capacity.data?.date, selectedDate, showOven]);

  const ovenProps = { rows: ovenRows, waves: ovenWaves, date: selectedDate, branch: kitchenBranch ?? "CARMONA" };
  const kitchenRows = useMemo(() => getKitchenRosterRows(
    dailySheets?.targetDate === selectedDate ? dailySheets.items : [], kitchenBranch,
  ), [dailySheets, selectedDate, kitchenBranch]);
  const activeJump = mode === "edit" && activeTab === "kitchen" &&
    capacityJump?.date === selectedDate && capacityJump.branch === kitchenBranch ? capacityJump : undefined;

  const jumpToKitchen = (target: KitchenRosterTarget) => {
    setCapacityJump({ date: selectedDate, branch: kitchenBranch, target });
    setActiveTab("kitchen");
  };

  useEffect(() => {
    if (!activeJump) return;
    const frame = requestAnimationFrame(() => {
      const rows = kitchenPanelRef.current?.querySelectorAll<HTMLTableRowElement>("[data-kitchen-row]");
      const row = rows && Array.from(rows).find((item) => item.dataset.kitchenRow === activeJump.target.rowKeys[0]);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    });
    const timeout = window.setTimeout(() => setCapacityJump(undefined), 2800);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [activeJump]);

  useEffect(() => {
    if (capacityJump && !activeJump) setCapacityJump(undefined);
  }, [activeJump, capacityJump]);
  const formattedDate =
    dailySheets?.targetDate === selectedDate
      ? dailySheets.formattedDate
      : formatIsoDate(selectedDate);

  useEffect(() => {
    if (requestedDate === selectedDate) return;

    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("date", selectedDate);
    setSearchParams(nextParams, { replace: true });
  }, [requestedDate, searchParams, selectedDate, setSearchParams]);

  useEffect(() => {
    setIsExportModalOpen(false);
    setExportPages([]);
    setDownloadedPages(new Set());
    setActiveExportPage(null);
  }, [activeTab, selectedDate, kitchenBranch]);

  useEffect(() => {
    setUndoStack([]);
  }, [selectedDate]);

  const pushUndoEntry = (entry: ScheduleUndoEntry) => {
    setUndoStack((prev) => [...prev, entry].slice(-15));
  };

  const popUndoEntry = () => {
    setUndoStack((prev) => prev.slice(0, -1));
  };

  const selectDate = (date: string) => {
    if (!isValidIsoDate(date)) return;

    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("date", date);
    setSearchParams(nextParams);
  };

  const handlePrint = () => {
    if (exportInProgress.current) return;
    exportInProgress.current = true;
    const finishPrint = () => {
      exportInProgress.current = false;
      setMountFullExport(false);
    };
    window.addEventListener("afterprint", finishPrint, { once: true });
    try {
      flushSync(() => setMountFullExport(true));
      window.print();
    } catch {
      window.removeEventListener("afterprint", finishPrint);
      finishPrint();
      toast.error("Could not open the print dialog.");
    }
  };

  const tabSlug =
    activeTab === "freebies"
      ? "Freebies-Prep"
      : activeTab === "oven"
      ? "Oven"
      : activeTab === "shifts"
      ? "Shift-Tahi-Planner"
      : activeTab;
  const sheetTitle =
    activeTab === "kitchen"
      ? "Kitchen Production Roster"
      : activeTab === "oven"
      ? "Peak Oven Production Roster"
      : activeTab === "rider"
      ? "Rider Logistics & Settlement Manifest"
      : activeTab === "shifts"
      ? "Staff Shift & Tahi Schedule"
      : "Freebies & Sides Prep Sheet";
  const sheetCopyLabel =
    activeTab === "kitchen"
      ? "Roasting Pit Copy"
      : activeTab === "oven"
      ? "Oven Copy · Belly Only"
      : activeTab === "rider"
      ? "Logistics Settlement Copy"
      : activeTab === "shifts"
      ? "Operations & Crew Roster Copy"
      : "Kitchen Prep & Packing Copy";

  const captureNodeToPngDownload = async (node: HTMLDivElement, fileName: string, waitForFonts = true) => {
    if (waitForFonts && document.fonts?.ready) {
      await document.fonts.ready;
    }
    const dataUrl = await toPng(node, {
      width: EXPORT_WIDTH,
      height: Math.max(EXPORT_MIN_HEIGHT, node.scrollHeight),
      pixelRatio: EXPORT_PIXEL_RATIO,
      backgroundColor: "#ffffff",
      cacheBust: true,
      style: {
        width: `${EXPORT_WIDTH}px`,
        minWidth: `${EXPORT_WIDTH}px`,
        maxWidth: "none",
        maxHeight: "none",
        overflow: "visible",
        padding: "32px",
        paddingBottom: "48px",
        backgroundColor: "#ffffff",
        textRendering: "optimizeLegibility",
      },
    });
    const blob = await (await fetch(dataUrl)).blob();
    triggerBlobDownload(blob, fileName);
  };

  const capturePlannedPage = async (page: ExportPagePlan) => {
    setActiveExportPage(page);
    await waitForNextPaint();
    const pageNode = exportPageRef.current;
    if (!pageNode) throw new Error("Export page renderer is not ready.");
    const fileName = buildExportFileName(tabSlug, selectedDate, page.pageNumber, page.totalPages);
    try {
      await captureNodeToPngDownload(pageNode, fileName);
    } finally {
      setActiveExportPage(null);
    }
    setDownloadedPages((prev) => {
      const next = new Set(prev);
      next.add(page.pageNumber);
      return next;
    });
  };

  const handleSaveAsImage = async () => {
    if (exportInProgress.current) return;
    exportInProgress.current = true;
    setIsSavingImage(true);
    setMountFullExport(true);
    try {
      await waitForNextPaint();
      const exportNode = exportSheetRef.current;
      if (!exportNode) throw new Error("Export renderer is not ready.");
      if (document.fonts?.ready) {
        await document.fonts.ready;
      }

      const headerHeight = measureOuterHeight(exportNode.querySelector('[data-export-header="true"]'));
      const preambleHeight = measureOuterHeight(exportNode.querySelector('[data-export-preamble="true"]'));
      const sectionHeaderHeight = measureOuterHeight(
        exportNode.querySelector('[data-export-section-header="true"]'),
      );
      const theadHeight = measureOuterHeight(exportNode.querySelector('[data-export-thead="true"]'));
      const tfootHeight = measureOuterHeight(exportNode.querySelector('[data-export-tfoot="true"]'));
      const rowElements = Array.from(
        exportNode.querySelectorAll<HTMLTableRowElement>("tr[data-export-row-index]"),
      );
      const rowMetrics: ExportRowMetric[] = rowElements.map((rowEl) => ({
        index: Number(rowEl.dataset.exportRowIndex),
        height: rowEl.getBoundingClientRect().height,
        groupKey: rowEl.dataset.exportGroupKey || null,
      }));

      const plan = paginateExportRows(rowMetrics, {
        headerHeight,
        preambleHeight,
        sectionHeaderHeight,
        theadHeight,
        tfootHeight,
        separatePreambleWhenMultiPage: activeTab === "freebies",
      });

      if (!plan.isMultiPage) {
        const fileName = buildExportFileName(tabSlug, selectedDate);
        await captureNodeToPngDownload(exportNode, fileName, false);
        toast.success("Daily sheet PNG saved.");
        return;
      }

      setExportPages(plan.pages);
      setDownloadedPages(new Set());
      setIsExportModalOpen(true);
    } catch (error) {
      toast.error("Could not save the daily sheet image.", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setMountFullExport(false);
      setIsSavingImage(false);
      exportInProgress.current = false;
    }
  };

  const handleDownloadAllPages = async () => {
    if (exportBusyAction || exportPages.length === 0) return;
    setExportBusyAction("all");
    try {
      for (let i = 0; i < exportPages.length; i++) {
        await capturePlannedPage(exportPages[i]);
        if (i < exportPages.length - 1) {
          await sleep(EXPORT_DOWNLOAD_STAGGER_MS);
        }
      }
      toast.success(`Saved all ${exportPages.length} pages.`);
    } catch (error) {
      toast.error("Could not complete multi-page export.", {
        description: error instanceof Error ? error.message : "Try downloading individual pages below.",
      });
    } finally {
      setExportBusyAction(null);
    }
  };

  const handleDownloadSinglePage = async (page: ExportPagePlan) => {
    if (exportBusyAction) return;
    setExportBusyAction(`page-${page.pageNumber}`);
    try {
      await capturePlannedPage(page);
      toast.success(`Saved Page ${page.pageNumber} of ${page.totalPages}.`);
    } catch (error) {
      toast.error(`Could not save Page ${page.pageNumber}.`, {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setExportBusyAction(null);
    }
  };

  const handleDownloadSingleLongImage = async () => {
    if (exportInProgress.current || exportBusyAction) return;
    exportInProgress.current = true;
    setExportBusyAction("single");
    setMountFullExport(true);
    try {
      await waitForNextPaint();
      const exportNode = exportSheetRef.current;
      if (!exportNode) throw new Error("Export renderer is not ready.");
      const fileName = buildExportFileName(tabSlug, selectedDate);
      await captureNodeToPngDownload(exportNode, fileName);
      toast.success("Full single-image PNG saved.");
    } catch (error) {
      toast.error("Could not save the full sheet image.", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setMountFullExport(false);
      setExportBusyAction(null);
      exportInProgress.current = false;
    }
  };

  return (
    <PrintLayout>
      <div className="mb-4 space-y-3 border-b border-stone-200 pb-3 print:hidden">
        <div className="flex flex-col items-stretch justify-between gap-3 md:flex-row md:items-center">
          {mode === "edit" ? (
            <div className="flex min-w-0 items-center gap-3">
              <Link
                to="/"
                title="Back to Dashboard"
                aria-label="Back to Dashboard"
                className="shrink-0 rounded-full cursor-pointer transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <img
                  src="/yumi-logo.png"
                  alt="Yumi's Lechon Logo"
                  className="h-9 w-9 rounded-full object-cover shadow-sm ring-2 ring-amber-400/80"
                />
              </Link>
              <div className="min-w-0">
                <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight text-stone-900 sm:text-2xl">
                  <Sparkles className="h-5 w-5 text-amber-600" /> Daily Dispatch Planner
                </h1>
                <p className="mt-0.5 text-xs font-medium text-stone-500">
                  Scheduled Date: <span className="font-bold text-stone-800">{formattedDate}</span>
                </p>
              </div>
            </div>
          ) : mode === "live" ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/"
                title="Back to Dashboard"
                aria-label="Back to Dashboard"
                className="shrink-0 rounded-full cursor-pointer transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <img
                  src="/yumi-logo.png"
                  alt="Yumi's Lechon Logo"
                  className="h-9 w-9 rounded-full object-cover shadow-sm ring-2 ring-amber-400/80"
                />
              </Link>
              <span className="inline-flex items-center gap-1.5 rounded bg-amber-600 px-2.5 py-1 text-xs font-black uppercase tracking-wider text-white">
                <Flame className="h-3.5 w-3.5" /> Live Kitchen Floor
              </span>
              <span className="text-xs font-medium text-stone-600">
                Tablet floor controller • <span className="font-bold text-stone-800">{formattedDate}</span>
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/"
                title="Back to Dashboard"
                aria-label="Back to Dashboard"
                className="shrink-0 rounded-full cursor-pointer transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
              >
                <img
                  src="/yumi-logo.png"
                  alt="Yumi's Lechon Logo"
                  className="h-9 w-9 rounded-full object-cover shadow-sm ring-2 ring-amber-400/80"
                />
              </Link>
              <span className="inline-flex items-center gap-1.5 rounded bg-[#181312] px-2.5 py-1 text-xs font-black uppercase tracking-wider text-white">
                <Camera className="h-3.5 w-3.5 text-amber-400" /> Clean Screenshot View
              </span>
              <span className="text-xs font-medium text-stone-600">
                Zero-scroll high-contrast view • Ready to capture for Group Chat
              </span>
            </div>
          )}

          <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:justify-end">
            {mode === "clean" && (
              <div className="flex items-center rounded-lg border border-stone-300 bg-stone-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab("kitchen")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition-all ${
                    activeTab === "kitchen"
                      ? "border border-stone-200 bg-white text-stone-900 shadow-xs"
                      : "text-stone-600 hover:text-stone-900"
                  }`}
                >
                  <UtensilsCrossed className="h-3.5 w-3.5" /> Kitchen Sheet
                </button>
                {showOven && <button type="button" onClick={() => setActiveTab("oven")}
                  className={`rounded-md px-3 py-1 font-bold ${activeTab === "oven" ? "bg-white text-stone-900 shadow-xs" : "text-stone-600"}`}>
                  ♨️ Oven Sheet
                </button>}
                <button
                  type="button"
                  onClick={() => setActiveTab("rider")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition-all ${
                    activeTab === "rider"
                      ? "border border-stone-200 bg-white text-stone-900 shadow-xs"
                      : "text-stone-600 hover:text-stone-900"
                  }`}
                >
                  <Truck className="h-3.5 w-3.5" /> Rider Sheet
                </button>
                {!riderOnly && <button
                  type="button"
                  onClick={() => setActiveTab("freebies")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition-all ${
                    activeTab === "freebies"
                      ? "border border-stone-200 bg-white text-stone-900 shadow-xs"
                      : "text-stone-600 hover:text-stone-900"
                  }`}
                >
                  <Gift className="h-3.5 w-3.5" /> Freebies Sheet
                </button>}
                {canAccessShiftPlanner && <button
                  type="button"
                  onClick={() => setActiveTab("shifts")}
                  className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-bold transition-all ${
                    activeTab === "shifts"
                      ? "border border-stone-200 bg-white text-stone-900 shadow-xs"
                      : "text-stone-600 hover:text-stone-900"
                  }`}
                >
                  <Users className="h-3.5 w-3.5" /> Shift &amp; Tahi
                </button>}
              </div>
            )}

            {mode !== "live" && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handlePrint}
                  disabled={isSavingImage}
                  className="h-8 border-stone-300 px-2.5 text-xs font-semibold"
                  title="Print or Save as PDF"
                >
                  <Printer className="mr-1 h-3.5 w-3.5" /> Print / PDF
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleSaveAsImage}
                  disabled={isSavingImage}
                  className="h-8 border-indigo-300 bg-indigo-50 px-2.5 text-xs font-bold text-indigo-900 hover:bg-indigo-100"
                  title="Save the full clean sheet as a high-resolution PNG"
                >
                  {isSavingImage ? "Preparing PNG…" : "📸 Save as Image"}
                </Button>
              </>
            )}

            {canUseLiveFloor && (
              <a
                href={`/daily-sheets/tv?date=${selectedDate}${kitchenBranch ? `&branch=${encodeURIComponent(kitchenBranch)}` : ""}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-stone-800 bg-stone-900 px-2.5 text-xs font-bold text-amber-300 shadow-xs hover:bg-stone-800"
                title="Open full-screen read-only Kitchen TV Station Map in a new tab"
              >
                <Tv className="h-3.5 w-3.5" /> 📺 TV Board
              </a>
            )}

            {mode === "edit" && canEditSchedule && (
              <ScheduleUndoButton undoStack={undoStack} onPopUndo={popUndoEntry} />
            )}

            <div className="inline-flex rounded-lg border border-stone-300 bg-stone-100 p-0.5 shadow-xs">
              {canAssignRiders && <Button
                type="button"
                size="sm"
                variant={mode === "edit" ? "default" : "ghost"}
                onClick={() => setMode("edit")}
                className={`h-7 px-2.5 text-xs font-bold ${
                  mode === "edit"
                    ? "bg-[#C81E1E] text-white shadow-xs hover:bg-[#A81818]"
                    : "text-stone-600 hover:bg-stone-200/60 hover:text-stone-900"
                }`}
              >
                <Pencil className="mr-1 h-3.5 w-3.5" /> {canEditSchedule ? "Edit Mode" : "Assign Riders"}
              </Button>}
              <Button
                type="button"
                size="sm"
                variant={mode === "clean" ? "default" : "ghost"}
                onClick={() => setMode("clean")}
                className={`h-7 px-2.5 text-xs font-bold ${
                  mode === "clean"
                    ? "bg-[#181312] text-white shadow-xs"
                    : "text-stone-600 hover:bg-stone-200/60 hover:text-stone-900"
                }`}
              >
                <Camera className="mr-1 h-3.5 w-3.5" /> Clean View
              </Button>
              {canUseLiveFloor && (
                <Button
                  type="button"
                  size="sm"
                  variant={mode === "live" ? "default" : "ghost"}
                  onClick={() => setMode("live")}
                  className={`h-7 px-2.5 text-xs font-bold ${
                    mode === "live"
                      ? "bg-amber-600 text-white shadow-xs hover:bg-amber-700"
                      : "text-stone-600 hover:bg-stone-200/60 hover:text-stone-900"
                  }`}
                >
                  <Flame className="mr-1 h-3.5 w-3.5" /> Live View
                </Button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 rounded-lg border border-stone-200 bg-stone-50 px-2 py-2 sm:px-3">
          <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-stone-600">
            <CalendarDays className="h-4 w-4 text-amber-700" /> Dispatch Date
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 w-9 border-stone-300 p-0"
            aria-label="Previous day"
            title="Previous day"
            onClick={() => selectDate(addDays(selectedDate, -1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <label htmlFor="dispatch-date" className="sr-only">
            Selected dispatch date
          </label>
          <input
            id="dispatch-date"
            type="date"
            value={selectedDate}
            onChange={(event) => selectDate(event.target.value)}
            className="h-9 min-w-[145px] flex-1 rounded-md border border-stone-300 bg-white px-2 text-sm font-semibold text-stone-900 shadow-xs outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200 sm:max-w-[180px] sm:flex-none sm:px-3"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 w-9 border-stone-300 p-0"
            aria-label="Next day"
            title="Next day"
            onClick={() => selectDate(addDays(selectedDate, 1))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <div className="flex w-full items-center justify-center gap-1.5 border-t border-stone-300 pt-2 sm:ml-1 sm:w-auto sm:border-t-0 sm:border-l sm:pt-0 sm:pl-3">
            <Button
              type="button"
              size="sm"
              variant={selectedDate === philippineToday ? "default" : "outline"}
              className="h-8 px-3 text-xs font-bold"
              onClick={() => selectDate(philippineToday)}
            >
              Today
            </Button>
            <Button
              type="button"
              size="sm"
              variant={selectedDate === tomorrow ? "default" : "outline"}
              className="h-8 px-3 text-xs font-bold"
              onClick={() => selectDate(tomorrow)}
            >
              Tomorrow
            </Button>
          </div>
        </div>
      </div>

      <div className="w-full bg-white print:hidden">
        {mode === "clean" && (
          <div className="mb-4 flex flex-col items-start justify-between gap-2 border-b-2 border-black pb-3 sm:flex-row sm:items-end">
            <div>
              <div className="flex items-center gap-2">
                <span className="rounded-xs bg-black px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-white">
                  YUMI LECHON
                </span>
                <h1 className="text-xl font-black uppercase tracking-tight text-black sm:text-2xl">
                  {sheetTitle}
                </h1>
              </div>
              <p className="mt-1 text-xs font-bold text-slate-700">
                Target Operations: <span className="font-extrabold text-black">{formattedDate}</span> • Printed: {formatIsoDate(philippineToday)}
              </p>
            </div>
            <div className="text-right">
              <span className="inline-block border-2 border-black bg-slate-50 px-2.5 py-1 text-xs font-black uppercase tracking-wide text-black">
                {sheetCopyLabel}
              </span>
            </div>
          </div>
        )}

        {mode === "edit" && canEditSchedule && (
          <div className="mb-4 flex items-center justify-between rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
            <div className="flex min-w-0 items-start gap-2">
              <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                Edit Mode
              </span>
              <span>
                Click on any <strong>Tahi</strong>, <strong>Salang</strong>, <strong>Departure / Pickup</strong>, <strong>Remarks</strong>, or <strong>Rider Name</strong> cell to level production or assign riders.
              </span>
            </div>
          </div>
        )}

        {mode === "live" ? (
          <LiveFloorControllerTab
            selectedDate={selectedDate}
            branch={kitchenBranch}
            isOwnerOrAdmin={canEditSchedule}
          />
        ) : (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          {mode === "edit" && (
            <TabsList className={`mx-auto mb-4 grid w-full min-w-0 ${showOven && canAccessShiftPlanner ? "max-w-5xl grid-cols-2 sm:grid-cols-5" : (showOven && !riderOnly) || canAccessShiftPlanner ? "max-w-4xl grid-cols-2 sm:grid-cols-4" : showOven || !riderOnly ? "max-w-4xl grid-cols-3" : "max-w-4xl grid-cols-2"} items-stretch gap-1 rounded-xl bg-stone-200/60 p-2 sm:gap-2`}>
              <TabsTrigger value="kitchen" className={dispatchTabClass}>
                <UtensilsCrossed className="h-3.5 w-3.5" /> <span className="min-w-0">Kitchen View (Timings)</span>
              </TabsTrigger>
              {showOven && (
                <TabsTrigger value="oven" className={dispatchTabClass}>
                  <span className="min-w-0">♨️ Oven View (Belly Only)</span>
                </TabsTrigger>
              )}
              <TabsTrigger value="rider" className={dispatchTabClass}>
                <Truck className="h-3.5 w-3.5" /> <span className="min-w-0">Rider View (Cash Splits)</span>
              </TabsTrigger>
              {!riderOnly && <TabsTrigger value="freebies" className={dispatchTabClass}>
                <Gift className="h-3.5 w-3.5" /> <span className="min-w-0">🎁 Freebies & Prep Sheet</span>
              </TabsTrigger>}
              {canAccessShiftPlanner && <TabsTrigger value="shifts" className={dispatchTabClass}>
                <Users className="h-3.5 w-3.5" /> <span className="min-w-0">👥 Shift &amp; Tahi</span>
              </TabsTrigger>}
            </TabsList>
          )}

          {showCapacity && (
            <KitchenCapacityMonitor
              day={capacity.data}
              branches={activeBranches}
              selectedBranch={kitchenBranch}
              onBranchChange={setSelectedBranch}
              isError={capacity.isError}
              forExport={mode === "clean"}
              isOwner={isOwner}
              cookingProfiles={cookingProfiles}
              kitchenRows={mode === "edit" ? kitchenRows : undefined}
              onJumpToKitchen={mode === "edit" ? jumpToKitchen : undefined}
              onJumpToOven={mode === "edit" && showOven ? jumpToOven : undefined}
            />
          )}
          <TabsContent ref={kitchenPanelRef} value="kitchen" className="mt-0 focus-visible:outline-none">
            <KitchenViewTab mode={mode} selectedDate={selectedDate} canEdit={canEditSchedule} isOwner={isOwner} canAssignRiders={canAssignRiders} riderOnly={riderOnly} branch={kitchenBranch}
              ovenWaves={ovenWaves} jumpTargets={mode === "edit"} spotlightRows={activeJump?.target.rowKeys} onPushUndo={mode === "edit" && canEditSchedule ? pushUndoEntry : undefined} />
          </TabsContent>

          {showOven && (
            <TabsContent ref={ovenPanelRef} value="oven" className="mt-0 focus-visible:outline-none">
              <OvenViewTab {...ovenProps} mode={mode} canEdit={canEditSchedule} canAssignRiders={canAssignRiders} riderOnly={riderOnly} spotlightId={activeOvenJump?.id}
                onPushUndo={mode === "edit" && canEditSchedule ? pushUndoEntry : undefined} />
            </TabsContent>
          )}

          <TabsContent value="rider" className="mt-0 focus-visible:outline-none">
            <RiderViewTab mode={mode} selectedDate={selectedDate} canEdit={canEditSchedule} canAssignRiders={canAssignRiders} riderOnly={riderOnly} onPushUndo={mode === "edit" && canEditSchedule ? pushUndoEntry : undefined} />
          </TabsContent>

          {!riderOnly && <TabsContent value="freebies" className="mt-0 focus-visible:outline-none">
            <FreebiesPrepViewTab
              mode={mode}
              selectedDate={selectedDate}
              canEdit={canEditSchedule}
              onAddStorePaluto={() => setIsStorePalutoOpen(true)}
            />
          </TabsContent>}

          {canAccessShiftPlanner && <TabsContent value="shifts" className="mt-0 focus-visible:outline-none">
            <ShiftTahiPlannerTab
              mode={mode}
              selectedDate={selectedDate}
              branch={kitchenBranch}
            />
          </TabsContent>}
        </Tabs>
        )}
      </div>

      {attentionDrafts.length > 0 && (
        <DispatchAttentionPanel key={selectedDate} drafts={attentionDrafts} dateLabel={formattedDate} canEditOrders={!riderOnly} />
      )}

      {/* Offscreen Full Sheet (Used for Height Measurement, Single-Page PNG, Archive Long PNG, and Print/PDF) */}
      {mountFullExport && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-[-10000px] top-0 z-[-1] w-[1920px] overflow-visible bg-white print:static print:w-full"
        >
          <div
            ref={exportSheetRef}
            className="w-full overflow-visible bg-white p-8 pb-12 text-black no-scrollbar print:p-0"
          >
            <div data-export-header="true" className="mb-4 flex items-end justify-between gap-2 border-b-2 border-black pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-xs bg-black px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-white">
                    YUMI LECHON
                  </span>
                  <h1 className="text-2xl font-black uppercase tracking-tight text-black">
                    {sheetTitle}
                  </h1>
                </div>
                <p className="mt-1 text-xs font-bold text-slate-700">
                  Target Operations: <span className="font-extrabold text-black">{formattedDate}</span> • Generated: {formatIsoDate(philippineToday)}
                </p>
              </div>
              <span className="inline-block border-2 border-black bg-slate-50 px-2.5 py-1 text-xs font-black uppercase tracking-wide text-black">
                {sheetCopyLabel}
              </span>
            </div>
            {activeTab === "kitchen" ? (
              <>
                <div data-export-preamble="true">
                  <KitchenCapacityMonitor day={capacity.data} isError={capacity.isError} forExport />
                </div>
                <KitchenViewTab mode="clean" selectedDate={selectedDate} canEdit={false} branch={kitchenBranch} />
              </>
            ) : activeTab === "oven" ? (
              <OvenViewTab {...ovenProps} />
            ) : activeTab === "rider" ? (
              <RiderViewTab mode="clean" selectedDate={selectedDate} canEdit={false} riderOnly={riderOnly} />
            ) : activeTab === "shifts" ? (
              <ShiftTahiPlannerTab mode="clean" selectedDate={selectedDate} branch={kitchenBranch} />
            ) : (
              <FreebiesPrepViewTab mode="clean" selectedDate={selectedDate} canEdit={false} />
            )}
          </div>
        </div>
      )}

      {/* Offscreen Single Paginated Sheet Renderer (For Multi-Page 4:3 PNG Export) */}
      {activeExportPage && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-[-10000px] top-0 z-[-1] w-[1920px] overflow-visible bg-white print:hidden"
        >
          <div
            ref={exportPageRef}
            className="w-full overflow-visible bg-white p-8 pb-12 text-black no-scrollbar"
          >
            <div className="mb-4 flex items-end justify-between gap-2 border-b-2 border-black pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-xs bg-black px-2 py-0.5 text-[10px] font-black uppercase tracking-widest text-white">
                    YUMI LECHON
                  </span>
                  <h1 className="text-2xl font-black uppercase tracking-tight text-black">
                    {sheetTitle}
                  </h1>
                </div>
                <p className="mt-1 text-xs font-bold text-slate-700">
                  Target Operations: <span className="font-extrabold text-black">{formattedDate}</span> • Generated: {formatIsoDate(philippineToday)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-block border-2 border-black bg-black px-3 py-1 text-sm font-black uppercase tracking-wider text-white">
                  PAGE {activeExportPage.pageNumber} OF {activeExportPage.totalPages}
                </span>
                <span className="inline-block border-2 border-black bg-slate-50 px-2.5 py-1 text-xs font-black uppercase tracking-wide text-black">
                  {sheetCopyLabel}
                </span>
              </div>
            </div>

            {activeTab === "kitchen" ? (
              <>
                {activeExportPage.includePreamble && (
                  <KitchenCapacityMonitor day={capacity.data} isError={capacity.isError} forExport />
                )}
                <KitchenViewTab
                  mode="clean"
                  selectedDate={selectedDate}
                  canEdit={false}
                  branch={kitchenBranch}
                  rowStart={activeExportPage.rowStart}
                  rowEnd={activeExportPage.rowEnd}
                  showFooter={activeExportPage.includeFooter}
                />
              </>
            ) : activeTab === "oven" ? (
              <OvenViewTab {...ovenProps} rowStart={activeExportPage.rowStart} rowEnd={activeExportPage.rowEnd} />
            ) : activeTab === "rider" ? (
              <RiderViewTab
                mode="clean"
                selectedDate={selectedDate}
                canEdit={false}
                riderOnly={riderOnly}
                rowStart={activeExportPage.rowStart}
                rowEnd={activeExportPage.rowEnd}
                showFooter={activeExportPage.includeFooter}
              />
            ) : activeExportPage.kind === "totals-only" ? (
              <FreebiesPrepViewTab
                mode="clean"
                selectedDate={selectedDate}
                canEdit={false}
                sectionMode="totals-only"
                totalsBoardMode="dedicated-page"
                showFooter={false}
              />
            ) : (
              <FreebiesPrepViewTab
                mode="clean"
                selectedDate={selectedDate}
                canEdit={false}
                sectionMode="roster-only"
                rowStart={activeExportPage.rowStart}
                rowEnd={activeExportPage.rowEnd}
                showFooter={activeExportPage.includeFooter}
              />
            )}
          </div>
        </div>
      )}

      <ExportSheetsModal
        open={isExportModalOpen}
        sheetTitle={sheetTitle}
        formattedDate={formattedDate}
        pages={exportPages}
        busyAction={exportBusyAction}
        downloadedPages={downloadedPages}
        onDownloadAll={handleDownloadAllPages}
        onDownloadPage={handleDownloadSinglePage}
        onDownloadSingleLong={handleDownloadSingleLongImage}
        onClose={() => {
          if (!exportBusyAction) {
            setIsExportModalOpen(false);
          }
        }}
      />

      <StorePalutoModal
        isOpen={isStorePalutoOpen}
        open={isStorePalutoOpen}
        onClose={() => setIsStorePalutoOpen(false)}
        onOpenChange={setIsStorePalutoOpen}
        selectedDate={selectedDate}
        targetDate={selectedDate}
      />
    </PrintLayout>
  );
}
