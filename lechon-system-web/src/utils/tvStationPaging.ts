export const TV_STATION_PAGE_MS = 8_000;
export const TV_STATION_ROW_GAP_PX = 4;

export function getTvStationLayout(itemCount: number, availableHeight?: number) {
  const compact = itemCount > 4;
  const columns = compact ? 2 : 1;
  const fullHeight = availableHeight === undefined
    ? 64
    : Math.max(56, Math.min(64, Math.floor((availableHeight - 3 * TV_STATION_ROW_GAP_PX) / 4)));
  const rowHeight = compact ? 55 : fullHeight;
  const rows = availableHeight === undefined
    ? 4
    : Math.max(1, Math.min(4, Math.floor(
      (availableHeight + TV_STATION_ROW_GAP_PX) / (rowHeight + TV_STATION_ROW_GAP_PX),
    )));
  return { compact, rowHeight, pageSize: rows * columns };
}
