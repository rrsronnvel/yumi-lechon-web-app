export const TV_STATION_PAGE_MS = 8_000;
export const TV_STATION_ROW_GAP_PX = 4;

export function getTvStationLayout(itemCount: number, availableHeight?: number, viewportHeight = 0) {
  const compact = itemCount > 4;
  const columns = compact ? 2 : 1;
  const fullHeight = availableHeight === undefined
    ? 64
    : Math.max(56, Math.min(64, Math.floor((availableHeight - 3 * TV_STATION_ROW_GAP_PX) / 4)));
  const rowHeight = compact ? 55 : fullHeight;
  const maxRows = compact && viewportHeight >= 960 ? 5 : 4;
  const rows = availableHeight === undefined
    ? maxRows
    : Math.max(1, Math.min(maxRows, Math.floor(
      (availableHeight + TV_STATION_ROW_GAP_PX) / (rowHeight + TV_STATION_ROW_GAP_PX),
    )));
  return { compact, rowHeight, rows, pageSize: rows * columns };
}
