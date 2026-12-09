import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildExportFileName,
  EXPORT_MAX_PAGE_HEIGHT,
  paginateExportRows,
  resolveCleanPrepGridCols,
  type ExportRowMetric,
} from "../dispatchExportPagination.ts";
import {
  formatDispatchLocation,
  isStorePickupAddressPlaceholder,
  sanitizeAddressForFulfillment,
} from "../fulfillmentAddress.ts";

describe("Dispatch Ops Polish (Dec 06) — Pagination & Filenames", () => {
  it("keeps a short day on 1 single page with 4K filename", () => {
    const rows: ExportRowMetric[] = Array.from({ length: 8 }, (_, index) => ({
      index,
      height: 52,
    }));

    const result = paginateExportRows(rows, {
      headerHeight: 80,
      preambleHeight: 160,
      theadHeight: 42,
      tfootHeight: 48,
    });

    assert.equal(result.isMultiPage, false);
    assert.equal(result.pages.length, 1);
    assert.equal(result.pages[0].pageNumber, 1);
    assert.equal(result.pages[0].totalPages, 1);
    assert.equal(result.pages[0].kind, "combined");
    assert.equal(result.pages[0].includePreamble, true);
    assert.equal(result.pages[0].rowStart, 0);
    assert.equal(result.pages[0].rowEnd, 8);
    assert.equal(result.pages[0].includeFooter, true);
    assert.equal(
      buildExportFileName("kitchen", "2026-12-06"),
      "Yumi-Lechon-kitchen-2026-12-06-4K.png",
    );
  });

  it("splits a busy 35-row day into Messenger-safe pages with footer only on final page", () => {
    const rows: ExportRowMetric[] = Array.from({ length: 35 }, (_, index) => ({
      index,
      height: index % 4 === 0 ? 110 : 65,
    }));

    const result = paginateExportRows(rows, {
      headerHeight: 80,
      preambleHeight: 180,
      theadHeight: 44,
      tfootHeight: 50,
      maxPageHeight: EXPORT_MAX_PAGE_HEIGHT,
    });

    assert.equal(result.isMultiPage, true);
    assert.ok(result.pages.length >= 3);

    let expectedStart = 0;
    for (let i = 0; i < result.pages.length; i++) {
      const page = result.pages[i];
      assert.equal(page.pageNumber, i + 1);
      assert.equal(page.totalPages, result.pages.length);
      assert.equal(page.includePreamble, i === 0);
      assert.equal(page.includeFooter, i === result.pages.length - 1);
      assert.equal(page.rowStart, expectedStart);
      assert.ok((page.rowEnd ?? 0) > expectedStart);
      assert.ok(page.estimatedHeight <= EXPORT_MAX_PAGE_HEIGHT);
      expectedStart = page.rowEnd!;
    }
    assert.equal(expectedStart, 35);
    assert.equal(
      buildExportFileName("rider", "2026-12-31", 2, result.pages.length),
      `Yumi-Lechon-rider-2026-12-31-Page2of${result.pages.length}.png`,
    );
  });

  it("NEVER splits a locked Steel-Pole Host + Belly pair across a page boundary", () => {
    const rows: ExportRowMetric[] = [
      ...Array.from({ length: 7 }, (_, index) => ({ index, height: 100 })),
      { index: 7, height: 90, groupKey: "pole-88" },
      { index: 8, height: 90, groupKey: "pole-88" },
      { index: 9, height: 100 },
    ];

    const result = paginateExportRows(rows, {
      headerHeight: 80,
      preambleHeight: 0,
      theadHeight: 40,
      tfootHeight: 40,
      maxPageHeight: 1000,
    });

    assert.equal(result.isMultiPage, true);
    assert.equal(result.pages.length, 2);
    assert.equal(result.pages[0].rowStart, 0);
    assert.equal(result.pages[0].rowEnd, 7);
    assert.equal(result.pages[0].includeFooter, false);
    assert.equal(result.pages[1].rowStart, 7);
    assert.equal(result.pages[1].rowEnd, 10);
    assert.equal(result.pages[1].includeFooter, true);
  });

  it("NEVER splits a 3-belly or 4-belly Belly-Only Pole group across a page boundary", () => {
    const rows: ExportRowMetric[] = [
      ...Array.from({ length: 6 }, (_, index) => ({ index, height: 100 })),
      { index: 6, height: 90, groupKey: "belly-pole-auto-1-20261224-1" },
      { index: 7, height: 90, groupKey: "belly-pole-auto-1-20261224-1" },
      { index: 8, height: 90, groupKey: "belly-pole-auto-1-20261224-1" },
      { index: 9, height: 90, groupKey: "belly-pole-auto-1-20261224-1" },
      { index: 10, height: 100 },
    ];

    const result = paginateExportRows(rows, {
      headerHeight: 80,
      preambleHeight: 0,
      theadHeight: 40,
      tfootHeight: 40,
      maxPageHeight: 1000,
    });

    assert.equal(result.isMultiPage, true);
    assert.equal(result.pages.length, 2);
    assert.equal(result.pages[0].rowStart, 0);
    assert.equal(result.pages[0].rowEnd, 6);
    assert.equal(result.pages[1].rowStart, 6);
    assert.equal(result.pages[1].rowEnd, 11);
  });

  it("applies Freebies split-by-day-size rule: 1 page combined when short, Page 1 dedicated Totals Board when multi-page", () => {
    const shortRows: ExportRowMetric[] = Array.from({ length: 4 }, (_, index) => ({
      index,
      height: 60,
    }));

    const shortPlan = paginateExportRows(shortRows, {
      headerHeight: 80,
      preambleHeight: 380,
      sectionHeaderHeight: 36,
      theadHeight: 42,
      tfootHeight: 48,
      separatePreambleWhenMultiPage: true,
    });

    assert.equal(shortPlan.isMultiPage, false);
    assert.equal(shortPlan.pages.length, 1);
    assert.equal(shortPlan.pages[0].kind, "combined");
    assert.equal(shortPlan.pages[0].includePreamble, true);

    const busyRows: ExportRowMetric[] = Array.from({ length: 24 }, (_, index) => ({
      index,
      height: 75,
    }));

    const busyPlan = paginateExportRows(busyRows, {
      headerHeight: 80,
      preambleHeight: 420,
      sectionHeaderHeight: 36,
      theadHeight: 42,
      tfootHeight: 48,
      separatePreambleWhenMultiPage: true,
    });

    assert.equal(busyPlan.isMultiPage, true);
    assert.equal(busyPlan.pages[0].pageNumber, 1);
    assert.equal(busyPlan.pages[0].kind, "totals-only");
    assert.equal(busyPlan.pages[0].includePreamble, true);
    assert.equal(busyPlan.pages[0].rowStart, null);
    assert.equal(busyPlan.pages[0].rowEnd, null);
    assert.equal(busyPlan.pages[0].includeFooter, false);
    assert.equal(busyPlan.pages[1].kind, "roster");
    assert.equal(busyPlan.pages[1].includePreamble, false);
    assert.equal(busyPlan.pages[1].rowStart, 0);
    assert.equal(busyPlan.pages[busyPlan.pages.length - 1].includeFooter, true);
    assert.equal(busyPlan.pages[busyPlan.pages.length - 1].rowEnd, 24);
  });

  it("wraps active Freebies cards into a clean 1-to-2 row grid", () => {
    assert.equal(resolveCleanPrepGridCols(11), 6);
    assert.equal(resolveCleanPrepGridCols(10), 5);
    assert.equal(resolveCleanPrepGridCols(8), 4);
    assert.equal(resolveCleanPrepGridCols(6), 3);
    assert.equal(resolveCleanPrepGridCols(4), 4);
  });
});

describe("Dispatch Ops Polish (Dec 06) — Pickup to Delivery Address Sanitization", () => {
  it("detects Store Pickup placeholders case-insensitively without matching real addresses", () => {
    assert.equal(isStorePickupAddressPlaceholder("Store Pickup"), true);
    assert.equal(isStorePickupAddressPlaceholder("  store   pickup  "), true);
    assert.equal(isStorePickupAddressPlaceholder("Walk-in Store Pickup"), true);
    assert.equal(isStorePickupAddressPlaceholder("Store Counter"), true);
    assert.equal(isStorePickupAddressPlaceholder("Pickup"), true);

    assert.equal(isStorePickupAddressPlaceholder("Blk 4 Lot 9 Carmona Estates"), false);
    assert.equal(isStorePickupAddressPlaceholder("Near Store Pickup Gate 2, Silang"), false);
    assert.equal(isStorePickupAddressPlaceholder(""), false);
    assert.equal(isStorePickupAddressPlaceholder(null), false);
  });

  it("clears Store Pickup placeholder on Delivery/Lalamove while preserving real addresses", () => {
    assert.equal(sanitizeAddressForFulfillment("Store Pickup", 1), "");
    assert.equal(sanitizeAddressForFulfillment("store pickup", 2), "");
    assert.equal(sanitizeAddressForFulfillment("Store Pickup", 0), "Store Pickup");
    assert.equal(
      sanitizeAddressForFulfillment("123 Aguinaldo Hwy, Silang", 1),
      "123 Aguinaldo Hwy, Silang",
    );
    assert.equal(
      sanitizeAddressForFulfillment("123 Aguinaldo Hwy, Silang", 2),
      "123 Aguinaldo Hwy, Silang",
    );
  });

  it("never renders Store Pickup as location for Delivery orders in Dispatch Planner", () => {
    assert.deepEqual(formatDispatchLocation("Store Pickup", false, "Store Counter"), {
      text: "No address",
      isMissing: true,
    });
    assert.deepEqual(formatDispatchLocation("", false, "Store Pickup"), {
      text: "No address",
      isMissing: true,
    });
    assert.deepEqual(formatDispatchLocation("Store Pickup", true, "Store Counter"), {
      text: "Store Counter",
      isMissing: false,
    });
    assert.deepEqual(formatDispatchLocation("Brgy. Lantic, Carmona", false, "Store Counter"), {
      text: "Brgy. Lantic, Carmona",
      isMissing: false,
    });
  });
});
