export const EXPORT_WIDTH = 1920;
export const EXPORT_MIN_HEIGHT = 1080;
export const EXPORT_PIXEL_RATIO = 2;
/**
 * Target 4:3 Messenger-safe landscape canvas height (1920 x 1440 CSS px -> 3840 x 2880 px @ 2x).
 * Keeps every exported PNG readable in Facebook Messenger without blurry vertical downscaling.
 */
export const EXPORT_MAX_PAGE_HEIGHT = 1440;
/** Top (32px) + Bottom (48px) padding applied to the exported sheet container. */
export const EXPORT_CONTAINER_PADDING_Y = 80;
/** Delay between sequential multi-page downloads for Desktop & Android Tablet Chrome reliability. */
export const EXPORT_DOWNLOAD_STAGGER_MS = 450;

export interface ExportRowMetric {
  index: number;
  height: number;
  /**
   * Optional indivisible grouping key. Consecutive rows sharing the same groupKey
   * (e.g., locked Steel-Pole Host + Belly pair, or Freebies Time-TBD header + first TBD row)
   * are NEVER split across a page boundary.
   */
  groupKey?: string | null;
}

export interface ExportPaginationConfig {
  headerHeight: number;
  /** Height of Page-1 preamble (e.g., KitchenCapacityMonitor, or Freebies Totals Board). */
  preambleHeight: number;
  /** Height of any section heading immediately above the table (e.g., Freebies Section 2 title). */
  sectionHeaderHeight?: number;
  theadHeight: number;
  tfootHeight: number;
  /** Defaults to EXPORT_MAX_PAGE_HEIGHT (1440). */
  maxPageHeight?: number;
  /** Defaults to EXPORT_CONTAINER_PADDING_Y (80). */
  paddingY?: number;
  /**
   * When true (Freebies & Prep Sheet), if the full sheet overflows 1 page,
   * Page 1 becomes a dedicated Totals Board page ONLY (`kind: "totals-only"`),
   * and Pages 2..N contain ONLY Section 2 Packing & Prep Roster rows (`kind: "roster"`).
   */
  separatePreambleWhenMultiPage?: boolean;
}

export interface ExportPagePlan {
  pageNumber: number;
  totalPages: number;
  kind: "combined" | "totals-only" | "roster";
  includePreamble: boolean;
  /** Inclusive 0-based start index into the flat row list, or null for totals-only pages. */
  rowStart: number | null;
  /** Exclusive 0-based end index into the flat row list, or null for totals-only pages. */
  rowEnd: number | null;
  includeFooter: boolean;
  /** Estimated rendered content height (CSS px) for this page. */
  estimatedHeight: number;
}

export interface ExportPaginationResult {
  isMultiPage: boolean;
  totalSinglePageHeight: number;
  pages: ExportPagePlan[];
}

interface AtomicRowGroup {
  start: number;
  end: number; // exclusive
  height: number;
  groupKey: string | null;
}

function buildAtomicGroups(rows: ExportRowMetric[]): AtomicRowGroup[] {
  const groups: AtomicRowGroup[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const safeHeight = Math.max(0, Number.isFinite(row.height) ? row.height : 0);
    const key = row.groupKey?.trim() || null;
    const prev = groups[groups.length - 1];
    if (key && prev && prev.groupKey === key && prev.end === row.index) {
      prev.end = row.index + 1;
      prev.height += safeHeight;
    } else {
      groups.push({
        start: row.index,
        end: row.index + 1,
        height: safeHeight,
        groupKey: key,
      });
    }
  }
  return groups;
}

/**
 * Pure height-based pagination planner for Daily Dispatch PNG exports.
 * - Fits short days onto 1 single page (no modal, immediate download).
 * - Splits busy days cleanly by measured rendered height targeting ~4:3 landscape proportions.
 * - Preserves atomic multi-row groups (e.g., locked Steel-Pole Host + Belly pairs) across page breaks.
 * - Supports Freebies split-by-day-size rule (Page 1 dedicated Totals Board when multi-page).
 * - Keeps the footer summary cleanly on the final page without overflowing page height.
 */
export function paginateExportRows(
  rows: ExportRowMetric[],
  config: ExportPaginationConfig,
): ExportPaginationResult {
  const maxPageHeight = Math.max(600, config.maxPageHeight ?? EXPORT_MAX_PAGE_HEIGHT);
  const paddingY = Math.max(0, config.paddingY ?? EXPORT_CONTAINER_PADDING_Y);
  const headerHeight = Math.max(0, config.headerHeight);
  const preambleHeight = Math.max(0, config.preambleHeight);
  const sectionHeaderHeight = Math.max(0, config.sectionHeaderHeight ?? 0);
  const theadHeight = Math.max(0, config.theadHeight);
  const tfootHeight = Math.max(0, config.tfootHeight);

  const groups = buildAtomicGroups(rows);
  const totalRowsHeight = groups.reduce((sum, g) => sum + g.height, 0);

  const totalSinglePageHeight =
    paddingY +
    headerHeight +
    preambleHeight +
    sectionHeaderHeight +
    theadHeight +
    totalRowsHeight +
    tfootHeight;

  // Short day: everything fits cleanly on 1 page!
  if (totalSinglePageHeight <= maxPageHeight || rows.length === 0) {
    return {
      isMultiPage: false,
      totalSinglePageHeight,
      pages: [
        {
          pageNumber: 1,
          totalPages: 1,
          kind: "combined",
          includePreamble: preambleHeight > 0,
          rowStart: rows.length > 0 ? 0 : null,
          rowEnd: rows.length > 0 ? rows.length : null,
          includeFooter: true,
          estimatedHeight: totalSinglePageHeight,
        },
      ],
    };
  }

  const rawPages: Omit<ExportPagePlan, "pageNumber" | "totalPages">[] = [];
  const separatePreamble = Boolean(config.separatePreambleWhenMultiPage);

  if (separatePreamble) {
    // Freebies multi-page rule: Page 1 = Dedicated Big Totals Board ONLY.
    rawPages.push({
      kind: "totals-only",
      includePreamble: true,
      rowStart: null,
      rowEnd: null,
      includeFooter: false,
      estimatedHeight: paddingY + headerHeight + preambleHeight,
    });
  }

  const baseChromeForRosterPage = (isFirstRosterPageWithPreamble: boolean) =>
    paddingY +
    headerHeight +
    (isFirstRosterPageWithPreamble ? preambleHeight : 0) +
    sectionHeaderHeight +
    theadHeight;

  let currentGroups: AtomicRowGroup[] = [];
  let currentRowsHeight = 0;
  let isFirstRosterPage = true;

  const currentPageHasPreamble = () => isFirstRosterPage && !separatePreamble && preambleHeight > 0;

  const flushPage = (includeFooter: boolean) => {
    if (currentGroups.length === 0) return;
    const hasPreamble = currentPageHasPreamble();
    const rowStart = currentGroups[0].start;
    const rowEnd = currentGroups[currentGroups.length - 1].end;
    const estimatedHeight =
      baseChromeForRosterPage(hasPreamble) +
      currentRowsHeight +
      (includeFooter ? tfootHeight : 0);

    rawPages.push({
      kind: separatePreamble ? "roster" : "combined",
      includePreamble: hasPreamble,
      rowStart,
      rowEnd,
      includeFooter,
      estimatedHeight,
    });

    currentGroups = [];
    currentRowsHeight = 0;
    isFirstRosterPage = false;
  };

  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const chromeHeight = baseChromeForRosterPage(currentPageHasPreamble());
    const availableForRows = Math.max(120, maxPageHeight - chromeHeight);

    if (currentGroups.length > 0 && currentRowsHeight + group.height > availableForRows) {
      flushPage(false);
    }

    currentGroups.push(group);
    currentRowsHeight += group.height;
  }

  // Footer fit check on the final page: if adding tfoot overflows maxPageHeight and we have > 1 group,
  // move the last atomic group onto a fresh final page so footer stays crisp inside the 4:3 budget.
  if (currentGroups.length > 0) {
    const chromeHeight = baseChromeForRosterPage(currentPageHasPreamble());
    const withFooterHeight = chromeHeight + currentRowsHeight + tfootHeight;
    if (withFooterHeight > maxPageHeight && currentGroups.length > 1) {
      const spillGroup = currentGroups.pop()!;
      currentRowsHeight -= spillGroup.height;
      flushPage(false);
      currentGroups = [spillGroup];
      currentRowsHeight = spillGroup.height;
    }
    flushPage(true);
  }

  const totalPages = rawPages.length;
  const pages: ExportPagePlan[] = rawPages.map((page, idx) => ({
    ...page,
    pageNumber: idx + 1,
    totalPages,
  }));

  return {
    isMultiPage: totalPages > 1,
    totalSinglePageHeight,
    pages,
  };
}

export function buildExportFileName(
  tabSlug: string,
  selectedDate: string,
  pageNumber?: number,
  totalPages?: number,
): string {
  if (pageNumber && totalPages && totalPages > 1) {
    return `Yumi-Lechon-${tabSlug}-${selectedDate}-Page${pageNumber}of${totalPages}.png`;
  }
  return `Yumi-Lechon-${tabSlug}-${selectedDate}-4K.png`;
}

/**
 * Computes a readable 1- to 2-row grid column count for Freebies Clean View / PNG export
 * so active prep cards are large and never crammed into an unreadable 11-column strip.
 */
export function resolveCleanPrepGridCols(cardCount: number): number {
  if (cardCount <= 1) return 1;
  if (cardCount <= 4) return cardCount;
  if (cardCount <= 6) return 3;
  if (cardCount <= 8) return 4;
  if (cardCount <= 10) return 5;
  return 6;
}
