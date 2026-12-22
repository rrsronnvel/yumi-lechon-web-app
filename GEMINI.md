# 📖 GEMINI.md — Lead System Architect Operational Manual
**Project:** Yumi Lechon Management System (Cavite, Philippines)  
**Role:** Lead System Architect & Senior Full-Stack Engineering Agent  
**Operational Scope:** `LechonSystem.Api` (.NET 10 LTS) + `lechon-system-web` (React 19 + TypeScript + Vite)  
**Primary Domain Specification:** [`docs/MASTER_ALIGNMENT.md`](file:///c:/Users/Cholo/Desktop/yumi-lechon-web-app/docs/MASTER_ALIGNMENT.md)

---

## December 22, 2026 Isolated Shift & Tahi Planner

- `ShiftPlannerModels.cs`, `ShiftPlannerSchema.cs`, `ShiftPlannerService.cs`, and `ShiftPlannerController.cs` (`AppRoles.Dispatch` — `Owner,Admin,Manager` only; `403` for `Cashier` even with `CanAssignRiders` and `Accountant`) add isolated dispatch-only tables (`DispatchCrewMembers`, `DailyShiftSettings`, `DailyShiftBlocks`, `DailyShiftAssignments`) with zero payroll/peso fields and zero collision with Payroll or Live Floor/TV Board.
- Uses signed minute offsets relative to `ScheduleDate 00:00` PH time (`Prev 11 PM = -60`) over effective `SyncedTahiTime ?? TahiStartTime` (Charcoal + Peak Oven, incl. timed drafts) to calculate hourly `Taga-Tahi` bottlenecks (`15m/whole`, `5m/belly` editable per date) across overlapping shifts, wave prep rollups (`7 AM`..`8 PM`), and per-shift workload pills.
- `DailySheetsPage.tsx` adds the **`👥 Shift & Tahi`** tab (`ShiftTahiPlannerTab.tsx`, `TahiBottleneckVisualizer.tsx`, `ShiftRosterCard.tsx`, `ShiftBlockFormModal.tsx`) featuring 1-click **2-Shift Peak Standard** (`8:00–9:00 AM` *Saluhan* overlap), **Copy From Date**, 5 stations (`Taga-Chop`, `Taga-Tahi`, `Taga-Lechon [Pit 1–7 / Pit 8–14 / Oven]`, `Kitchen / Freebies`, `Taga-Pack`), inline `+ New Crew Name` quick-assign, zero-peso Messenger schedule copy, Clean View, Print/PDF, and 4K PNG export.

## December 21, 2026 Shift sign-in and schedule checks

- Web checks elapsed local shift time before protected routes mount. Fresh logins derive the lifetime from JWT timestamps and store the device sign-in time synchronously. Older tokens qualify for silent cleanup after a 24-hour grace period.
- Web and Mobile POS and Edit flag 11:00 PM through 4:59 AM and earlier-day Delivery departures. The 10 PM hour and Time TBD stay quiet. The AM/PM action preserves the date and departure gap. Staff can confirm and save unusual schedules.

## December 21, 2026 Draft-aware planning and rider assignment

- Defrost includes dated drafts and zero-deposit bookings. Web and Mobile display **DRAFT** and mark the copied Messenger lines. The calendar counts both timed and Time TBD drafts in day totals. Only timed drafts reserve capacity and receive backward roast schedules.
- The guarded startup repair backfills timed draft schedules. Daily Sheets highlights timed drafts in the main tables, and the confirmed-only projection feeds Live Floor and `/daily-sheets/tv`. Time TBD drafts appear in the Attention panel.
- Web `/slots` shares the Order Calendar and requests `availabilityOnly=true` from the day capacity endpoint. Mobile and Web show exact pit and Peak Oven openings. The Dec 24 and Dec 31 schedules include 8 PM, and Dec 25 uses its configured half-day waves.
- CMS staff management adds **Assign Riders (Daily Sheets & Logistics)** for Cashier accounts. Owner and Admin use `PATCH /api/users/{id}/permissions`. Enabled Cashiers can access Daily Sheets and Live Operations with rider assignment, Clean View, Print/PDF and PNG export. Production editing and approval endpoints enforce their existing roles.

## December 18, 2026 Paid-in-Full Upgrade Re-Open, PH Audit Timestamps & Live Floor / TV Polish

- **Paid-in-Full Upgrade Lockout & Promo Pill:** `OrderService.UpdateOrderAsync`, `CalculateOperationalBalanceDue`, `GetOrderDetailsAsync`, `GetOrderDirectoryAsync`, and startup `ReopenStaleSettledOrdersAsync` re-open stale `"Settled"` orders when `GrandTotal > effectiveTotalPaid` (preserving genuinely settled Hop 2 COD Delivery orders and all prior `PaymentLogs`/`IsDpRemittedToOwner` flags); Web (`OrderDetailsModal.tsx`, `OrdersPage.tsx`) and Mobile (`OrderDossierModal.tsx`) use `resolveDisplayedBalanceDue` and `resolveDossierPromoPills` so `+ Record Payment` stays visible and single-option `Option 3` pills never duplicate.
- **Audit Log `UTC` → `Asia/Manila` (`UTC+8`):** Audit/payment/remittance writers use `DateTime.UtcNow` and DTOs serialize explicit `DateTimeKind.Utc` (`Z`); Web and Mobile share deterministic Hermes-safe `philippineTimestamp.ts` (`UTC+8` math with missing-`Z` UTC normalization).
- **Live View & TV Board Polish:** `PATCH /api/live-floor/items/{scheduleId}/stage` accepts validated `salangActualStartedAtUtc`; Pit Picker adds `Now`/`-5m`/`-10m`/`-15m`/`-30m` + editable PH `HH:mm` + `Fire Start → Est. Pull` preview; TV Board adds `🔔 READY TO PULL OFF FIRE` strip, per-pit/oven `🔔 COOKED — PULL NOW` banners, and persisted Web Audio `🔊 Alarm: ON/OFF` 3-note 30s repeating chime; `DailySheetsPage` header logo navigates to `/` (`Dashboard`).

## December 17, 2026 Kitchen Live View & TV Board

- `LiveFloorSchema.cs`, `LiveFloorService.cs`, and `LiveFloorController.cs` (`AppRoles.Dispatch`, zero peso fields) track roast units across `Queued → Tahi → WaitingForSalang → Salang → Packing → Finished → Out` with locked `P#` / rush `R1..` tags (`DailyFloorTagLocks`), fixed `1..14` pit conflict guard (`409`), Peak Oven support, 1-tap whole-pole loading, independent Belly pull-off, and automatic `'Out'` sync from `LogisticsService` when orders become `Delivered` (while kitchen `'Out'` never touches order status or cash custody).
- `DailySheetsPage.tsx` adds **`Live View`** (`LiveFloorControllerTab.tsx`) and **`📺 TV Board`** (`/daily-sheets/tv` via `LiveTvBoardPage.tsx` + `LiveTvBoardView.tsx`, sidebar-free dark 3-column station map with 14-pit grid, 1s pull countdowns, sibling readiness badges, and Wake Lock) while keeping `Edit Mode`, `Clean View`, `Print / PDF`, and `4K PNG` exports untouched.

## December 17, 2026 Mobile Slots tab

- `MainShell` adds a 4th bottom tab (`📋 Orders` | `📅 Slots` | `➕ New POS` | `👑 Drawer`) for `Owner`, `Admin`, `Manager`, and `Cashier`; `Accountant` stays on the Web-only notice.
- `SlotsScreen` is strictly read-only with zero peso figures and pull-to-refresh on both **Day Slots** (date/quick chips, volume strip, size-check filters surfacing Peak Oven and 0-Extra-Pit belly fits, slot/wave cards, collapsible `3 AM – 8 PM` fire load) and **Month** (Web Order Calendar parity with `FULL` / `N Full` badges, inline slot & size breakdowns, `View Day Slots →`, and `+ Book` prefill into `New POS`). Both `GET /api/kitchen-capacity/day` and `GET /api/dashboard/order-calendar` already authorize `AppRoles.Operations`, so no backend edits were needed.

## December 16, 2026 finance operations

- **Owner bulk DP remittance** is in Web Manifest and Mobile Drawer. Preview by Philippine payment cutoff and cash or digital scope. Submit stamps the matching installments, syncs fully remitted orders, and records a per-order audit.
- **Web batch expenses** support smart receipt lines and two-column paste, with a copyable AI transcription prompt, editable rows, and a receipt-total check. The ledger opens in the current Philippine month. The October import remains 341 rows, with ₱245,677.00 COGS and ₱395,543.00 OPEX for ₱641,220.00 total. Accountant summary revenue and profit stay null.
- **Report 4** now uses successful payment records and settlement references. Previously, a 30-minute booking heuristic misclassified installments and the Total Collected KPI used cached deposits plus drawer balances. In local `LechonSystemDb` for Dec 1–31, sales were ₱5,934,190 before and after. Advance payments went from ₱644,810 to ₱885,010, handover from ₱1,887,155 to ₱1,646,955, gross collected from ₱876,760 to ₱2,563,150, and remaining from ₱3,375,935 to ₱3,379,290. Channel totals were ₱2,531,965 both times and now equal store collections.
- The local reconciliation is ₱2,531,965 store collections + ₱31,185 rider fees + ₱3,379,290 remaining − ₱8,250 overpayments = ₱5,934,190 sales.

## December 15, 2026 POS, pricing and split motorcycle deliveries

- The POS success dialog fits narrow screens and gives immediate Messenger copy feedback. Delivery Configuration saves preserve the legacy no-freebies discount after removal of its separate CMS card.
- Owner, Admin and Manager can assign a backup on deliveries with two or more whole lechons. Use the Dossier, Drawer or Dispatch Planner's split control. On a two-head order with a lead, Kitchen View can assign the second head directly. There is one customer collection and one linked backup Labor fee when Hop 1 expense logging is selected.

## December 14, 2026 Pass 2 role matrix

- Owner has every module and financial approval. Admin has Settings, Dispatch edits, and Manifest totals. Manager has Logistics, Daily Sheets viewing and export, and Inventory. Cashier has Dashboard, Orders/POS, booking lookups, and Manifest. Accountant uses Web Expenses and sees a restricted Mobile notice.
- Owner and Admin see Manifest and DP Tracker aggregate money. Manager and Cashier retain operational tabs and individual payment records. Admin can manage staff except Owner accounts, which require an Owner. Active sessions are checked against the current staff role.
- Keep Owner confirmation, payment voids, Hop 2 remittance, digital and DP verification, capacity exceptions, and price renegotiation under the Owner role. Use the Pass 1 local settings with database startup enabled and QA fixtures disabled.

## December 14, 2026 Pass 1 operations

- Freebies Prep uses six departure and pickup batches for all day types and displays fixed rows for each dish, including zero buckets. Clean View keeps its dedicated totals board on multi-page PNGs. The Order Calendar uses monthly capacity reads and shows full-slot badges plus the selected date's slot and oven availability.
- Web Dashboard and Mobile Floor Action show detailed approval cards with explicit departure or pickup, DP channel, balance, and freebies. Owners can open DP & Walk-In Tracker from the digital deposit alert. Customer copies omit internal Remarks, and both Defrost sections report unit totals.
- Settings retains Roasting Branches and shows a read-only Schedule Rules Reference. Dispatch creates clean export tables on demand, closes pairing popovers at action time, memoizes rows, coalesces refreshes, and saves pole mutations and resequenced labels together.
- Start the local API on port 5199 with `SkipDatabaseStartup=false` and `SeedQaFixtures=false`.

## Unified Date-Driven Promo Campaigns & Multi-Pig Split Promos

- **Date-Driven Promo Campaigns CMS (`PromoPackages`):** `PromoPackage` adds nullable `StartDate`/`EndDate` (`date` columns via idempotent `COL_LENGTH` guards in `Program.cs`) and `SeasonScope = "DateRange"` (requiring `StartDate <= EndDate`; cleared for non-`DateRange` scopes). `GET /api/promos/for-date?date=YYYY-MM-DD[&includeMeta=true]` (and `GET /api/promos/resolve`) resolves active Whole Lechon packages in strict 4-tier priority: (1) Peak Dates (`Dec 24, 25, 31`: `DecemberPeak` + eligible `AllowOnPeakDates` across `DecemberRegular`/`Regular`/`AllDates`/covering `DateRange`), (2) Active `DateRange` covering `date` + `AllDates`, (3) `DecemberRegular` (`Dec 1–23, 26–30`) + `AllDates`, (4) `Regular` fallback + `AllDates`, while returning backward-compatible `PromoPackage[]` by default and additive `X-Promo-Resolved-Scope`, `X-Promo-Is-Peak-Date`, and `X-Promo-Default-No-Freebies-Discount` headers. Owner-only `[Authorize(Roles = "Owner")]` `POST /api/promos/clone-campaign` clones any source scope/date-range into `DateRange` or `Regular` with collision-safe unique `Code` values and zero mutation of source packages; `PromoPackagesCms.tsx` exposes `Custom Date Range`, `Scheduled Date-Range Campaigns` pills, top **`📋 Copy Campaign`**, and per-card **`Duplicate`**.
- **Unified POS & Multi-Pig `Split Promo Per Pig` (`MIXED_SPLIT`):** Web (`OrderForm.tsx`, `EditOrderForm.tsx`) and Mobile (`PosScreen.tsx`, `EditOrderModal.tsx`) route all calendar dates through one unified `PromoPackageSelector` for Whole Lechon(s), passing `hideWholeLechon={true}` to `FreebiesSelector` (keeping Belly freebies and `"Liver Sauce Only"` auto-swap isolated) and preserving archived/out-of-scope saved promo codes plus dateless Draft fallback. When `wholePigCount >= 2`, `Split Promo Per Pig` enables per-row package picking, pig-count steppers summing to `wholePigCount`, per-row `Raw Innards` (`Dinuguan` suppressed only on that row), and per-row `Customize / Swap` (`rowEffectiveCookedQuota = packageSlotCount * pigCount - (rawInnards ? min(pigCount, packageDinuguanPerPig * pigCount) : 0)`). Canonical `FreebiesConfigJson` stores `promoSplits[]`, `rawInnardsCount`, and aggregated 10-item `promoCounts`/`counts` (`PromoPackageCode = "MIXED_SPLIT"`, `OrderService` truncating codes to `100` and labels to `200` chars; `Program.cs` startup self-heal exempts `MIXED_SPLIT`).
- **Precy Reyes Math, Manual Discount & Legacy Hydration:** `1× Option 2 (Chicken + Dinuguan)` + `1× Option 3 (Less ₱2,000, includes 1× Sarsa)` aggregates to exact `8` side items (`2× Sarsa`, `1× Pancit`, `1× Palabok`, `1× Spaghetti`, `1× Puto`, `1× Fried Chicken`, `1× Dinuguan`). Changing promos/splits auto-computes `Discount = sum(row.pigCount * row.discountAmount)`, while manual courtesy overrides (e.g., `₱2,400`) and unchanged edits are preserved with zero ghost audit entries (`freebiesEdited`/`promoEdited` guards; Mobile `editOrderDiscount.ts`). Legacy orders (`PromoPackageCode == null` with partial `pigsWithFreebies < wholePigCount`) hydrate cleanly into Split UI without mutating the saved snapshot unless edited.
- **All-Date Prep Sheet, Dossiers & Messenger `promoSplitHints`:** `SchedulingService.GetFreebiesPrepSheetAsync` and `GetDailySheetsAsync` load both `Order.PromoPackageCode` and `promoSplits[].promoPackageCode`, split Sarsa cleanly into `WholeFreebies` (`discountAmount <= 0`) and `NoFreebiesSarsaGuaranteed` (`discountAmount > 0`), track `RawInnardsHilaw.Bags` independently of cooked `Dinuguan`, and aggregate all 10 kitchen dishes across any calendar date/month; `FreebiePrepRosterRowDto.FreebiesConfigJson`, `FreebiesPrepViewTab.tsx`, `KitchenViewTab.tsx`, `OrderDetailsModal.tsx`, `OrdersPage.tsx`, and Mobile `OrderDossierModal.tsx` render per-split allocation pills and true combined totals. Web and Mobile `messengerTextParser.ts` exempt `Order/Size:` from premature `CULINARY_PREP_PATTERN` termination, strip numbered prefixes/weight ranges/trailing prices cleanly, and emit `promoSplitHints` so pasting a mixed order auto-enables `Split Promo Per Pig` after the delivery-date catalog loads and preserves any courtesy amount above the promo discount.

---

## Peak-Day Belly Oven and AM/PM departure guard

- Local Promo checkpoint `d4c20cc` on `feat/unified-promo-campaigns-and-multi-pig-splits` also removed `publish.zip`. Start the development API on port 5199 with `SkipDatabaseStartup=false` and `SeedQaFixtures=false` to apply the Promo and Oven columns.
- Carmona defaults to 10 Oven bellies per wave. Enable and size the branch Oven in Kitchen Pits & Batches as Owner. For Dec 24, 25 and 31, the allocator fits 2–5 kg bellies on charcoal first and sends overflow to the wave Oven. Owner station pins and locked charcoal poles take priority.
- Check Oven View in Daily Sheets for the wave load time, station swap and Sync Wave Salang. Clean View, Print / PDF and 4K PNG use the same roster. A same-day departure before Salang requires confirmation in the schedule editor, which offers a one-click meridiem switch.

## December 11, 2026 Peak Waves, Order Repair, and Created Today

- Peak capacity uses independent PH departure/pickup ranges on Dec 24, 25 and 31. Departures before 10 AM are in the 7 AM wave, including pre-3 AM times. Each subsequent wave starts at 10 AM, 2 PM, 5 PM or 8 PM and stops at the next boundary. Dec 25 has four waves and uses its 5 PM wave for all later departures. Existing locked poles retain their members and day-wide labels across the range changes. The Dispatch Planner labels the continuous hourly strip **Fire Timeline (Reference)**. Owner approval for Jumbo or S. Jumbo above the XXL cap is explicit and audited.
- Existing order line IDs can update only their own persisted rows. A new line with ID `0` is always inserted separately. When repairing NCM Marketing Corp #110726-008, select one M at ₱12,700 under Whole / Belly Lechon and verify the existing add-ons, total, paid amount, schedules and freezer hold.
- Web and Mobile share the created-date API contract. `createdDate` uses Philippine calendar dates, timestamps are UTC with a zone, and the directory sorts active orders and drafts by creation time.
- Verify the Dec 31 Carmona wave loads and zero-pit counts through `GET /api/kitchen-capacity/day` on the local mirror. The physical fire peak is reported separately.

## December 9, 2026 Continuous Pit Release, Peak Freebies, and Order Calendar

- **Continuous pit release** Standard and Weekend POS evaluations and the physical fire timeline use `[Salang, CookFinish)`. `SchedulingService` still allows 30 minutes for packaging before departure. A locked whole-and-belly pole clears at the host's CookFinish. A belly-only pole clears at its longest cook time from synced Salang.
- **Dispatch Planner** The fire strip defaults to `1h` and offers `30m` checkpoints. Busy-hour pills show the drop when pits reopen. The popover starts with clearing times and cook-profile-based departure guidance. Limited and full anchors show the next usable Salang wave when available.
- **Peak freebies** December 24, 25, and 31 share the `DecemberPeak` promo dates. Explicit Owner opt-ins apply across all three days. Dec 25 keeps the half-day kitchen notice and four standard anchors. Saved order promo and freebies snapshots are preserved until edited.
- The Order Calendar shows Philippine delivery-date demand by effective fulfilled category. Dated drafts contribute to Whole Lechon and Belly size totals. The selected day shows remaining slot capacity and offers **Open Daily Sheets** when the session has rider assignment access.
- **Local mirror** `C:\temp\yumi_live_dec09.bak` is for `localhost\SQLEXPRESS` development smoke checks with `SeedQaFixtures: false`.

### Web Dispatch Capacity Popovers

- A capacity popover uses the selected branch's Kitchen priorities for its amber `P#` badges. Jumping from an order or pole closes the popover, switches to Kitchen View, and highlights the matching live rows for 2.8 seconds. Clean View, print, and PNG captures use the plain roster.
- The hourly popover explains a peak above both checkpoints using its Salang time and the next clearance in that hour. The desktop `1h` strip keeps 18 pills in one row, and the Clearing orders disclosure uses a neutral emerald treatment.
- The Web Overcap Leveling Advisor appears only when the selected hour or half-hour exceeds the branch limit. It ranks `≤M` host pairings and Owner-only `4/4` squeezes ahead of `-15m` or `-30m` Salang pulls. Each option must lower the selected peak without creating a new overload or raising another overloaded peak. Suggestions only jump to the live Kitchen row or pole and leave changes to the existing manual controls.

### Same-Pole Schedule Editing, Reset to Auto Clock & Session Undo

- **Unified Same-Pole `SyncedTahi` & Auto-Follow:** Every member sharing an active pole (Auto Belly-Only, Locked Belly-Only, or Locked `≤M + Belly`) always projects and renders one identical `SyncedTahi` and `SyncedSalang`. Editing `Salang` inside `InlineScheduleEditorModal.tsx` auto-shifts `Tahi` by the same delta until `Tahi` is manually edited afterward.
- **Whole-Pole Shifting (`Shift entire {POLE X} together`):** Checked by default whenever opening `InlineScheduleEditorModal` on any pole member (`(N bellies)` or `(Host + Belly)`). Shifts `Tahi`/`Salang` atomically across all pole members (updating `OrderItemSchedules` and any locked `PiggybackPoleLinks` / `BellyPoleGroups` without splitting or detaching), enforces the `EarliestSalangTime` (`03:00 AM`) guard, and keeps `Remarks`, `Rider`, and `Departure / Pickup` scoped to the clicked row.
- **`↺ Reset to Auto Clock` & Session `↩ Undo`:** Owner-only `POST /api/schedules/items/reset-auto` clears `IsManualOverride`, restores deterministic `Departure - 30m - CookTime` clocks, preserves `RiderDepartureTime`/`AssignedRiderName`/`Remarks`, reconciles locked poles, and writes `OrderAuditLog`; UI follows the `Shift entire POLE together` checkbox. `DailySheetsPage.tsx` provides an Edit-Mode-only, date-scoped 15-step `↩ Undo` stack restoring exact affected row/pole snapshots (`restoreSnapshots` on `PUT /api/schedules/items/{orderItemId}/override`) and is strictly omitted from Clean View, Print/PDF, and PNG exports.

### Zero-Pit Belly Slot Maximizer

- **Single-Source Backend Physics (`KitchenCapacityService.cs`):** Computes safe (`0` extra pit, never Owner `4/4` squeeze) zero-pit belly openings from unused `≤M` whole heads (`WholeHostTip`, strict `HostExact` `0m` host shift, respecting `AllowBellyPiggybackOnSmallMedium`) and open safe slots on Belly-Only Poles / ungrouped non-opted-out single bellies (`BellyPoleRoom`, `< SafeBelliesPerPit`), enforcing `EarliestSalangTime` (`03:00 AM`) and the `5kg` (`135m`) +15m `CookFinish` overcap guard (`supports5Kg = false` if extending fire pushes any minute above `TotalPits`).
- **Additive API Contracts:** `GET /api/kitchen-capacity/day` appends `zeroPitBellyOpenings` and `totalZeroPitBellySlots`; `POST /api/kitchen-capacity/evaluate` appends full-day un-capped `zeroPitBellySuggestions` (with `safeDepartureWindowEnd`, `availableSlotCount`, `sourceSummary`) plus explicit zero-pit fit confirmation (`isZeroPitBellyFit`, `zeroPitFitSourceLabel`, `zeroPitFitSalangTime`, `zeroPitFitDepartureWindowStart`/`End`) for Belly-Only carts (`wholeLechonCount == 0 && bellyCount > 0`) across all day modes, suppressing false `14 → 14/14` `CrossBatchCollisions` warnings whenever a Belly-Only cart fits at `0` extra pits while keeping Whole-Lechon and pit-consuming Belly collision warnings intact.
- **Dispatch Planner & Web/Mobile POS Parity:** On tight/busy days (`>= pitLimit - 1` or Limited/Full anchor), `KitchenCapacityMonitor.tsx` displays a clickable **`🥩 +{N} Zero-Pit Belly Slots`** header pill/popover with `P#` badges and click-to-jump spotlight plus a 1-line clickable zero-pit belly hint inside `FULL` hourly popovers (hidden in Clean View/Print/PNG). `KitchenCapacityGuard.tsx` (Web) and `KitchenCapacityField.tsx` (Mobile) replace the red `FULL` / `Use Next Open Slot` bar with an emerald-green **`✅ Fits at 0 Extra Pits`** confirmation banner + safe pole departure window when `isZeroPitBellyFit === true`, suppress false collision warnings, and render grouped count-aware 1-tap chips showing the **6 closest unique times** around the entered departure time with a **`Show all {N} times ▾`** toggle while keeping Whole-Lechon carts and quiet weekdays uncluttered.

---

## December 6, 2026 Multi-Belly Steel-Pole Grouping & Daily Dispatch Ops Polish Invariants

- **Belly-Only Steel-Pole Grouping & Precedence:** Any Lechon Belly sizes (`2kg`–`5kg`) may share 1 pit (`[SyncedSalang, max(MemberCookFinish))`): Priority 1 Locked `≤M + Belly` -> Priority 2 Locked `BellyPoleGroups` (2–4 bellies) -> Priority 3 Auto `BellyPoleGroups` (2–3 bellies capped at `SafeBelliesPerPit = 3`, non-destructive display sync, respecting `BellyAutoGroupOptOuts`) -> Priority 4 Single Ungrouped Bellies. Adding a 4th belly (`4/4` Squeeze) strictly requires `Role == Owner` (`403 Forbidden` server-side; hidden in UI for non-Owners). `SyncedSalang = min(BaseSalang)`, strict `<= 30m` spread, `0m` late tolerance, earliest-Salang guard unless approved, and NO `PULL {Time}` badge on Belly-Only Poles. `POST /api/schedules/piggyback-links` atomically detaches any active Belly-Only Pole cleanly on 1-click `≤M` switch. `BellyPoleGroup` rows share `data-export-group-key="belly-pole-{groupKey}"` for atomic multi-page PNG pagination and multi-row `┌─ / ├─▶ / └─▶` framing.
- **Rider View Grand Total Redaction:** Never display a combined `TOTAL CASH TO COLLECT` grand figure in `RiderViewTab.tsx` (live Edit/View, Clean View / PNG export, or Print/PDF). Preserve all per-order financial columns (`PRICE`, `ADD-ONS`, `DEL FEE`, `DOWN PAYMENT`, `TO COLLECT`) and `TOTAL DELIVERIES: N`.
- **Pickup → Delivery Address Sanitization:** `OrderAttention.IsStorePickupAddressPlaceholder` / `SanitizeAddressForFulfillment` (Backend) and `fulfillmentAddress.ts` (Web & Mobile) clear literal `"Store Pickup"` / `"Store Counter"` / `"Pickup"` placeholders when fulfillment is Delivery (`1`) or Lalamove (`2`), preserve real addresses across Delivery ↔ Lalamove, clear rider and delivery fee when switching Delivery → Store Pickup, and never display `"Store Pickup"` in Kitchen/Rider Location cells for Delivery orders (`No address` if blank).
- **Smart Height-Based Multi-Page PNG Export:** `DailySheetsPage.tsx`, `dispatchExportPagination.ts`, and `ExportSheetsModal.tsx` (native `<dialog>`) paginate all 3 tabs against a `1920 × 1440` (4:3 @ 2x = `3840 × 2880`) Messenger-safe target. Short days download 1 immediate PNG (`Yumi-Lechon-{tab}-{date}-4K.png`); busy days open the Export Sheets modal (`Download All (Pages 1–N)` with `450ms` stagger via Blob URL downloads, individual `Page 1..N` buttons, and `Save as 1 Single Long Image`). Locked Steel-Pole Host + Belly pairs (`data-export-group-key="pole-{id}"`) must never split across pages; repeated banners (`PAGE X OF N`) and `<thead>` appear on every page; `<tfoot>` renders only on the final page.
- **Freebies Clean-View Readability & Kitchen `SIZE` Cell Audit:** In Clean View / PNG export, `FreebiesPrepViewTab.tsx` hides `0`-count cards (unless all are `0`), wraps active cards into a high-contrast 2-row grid (`resolveCleanPrepGridCols`), enlarges Section 2 roster typography/pills, and dedicates Page 1 to the Big Totals Board ONLY on multi-page days. `KitchenViewTab.tsx` suppresses unlinked `🔗 Share Pit w/...` advisory boxes in Clean View (`!isClean`) so only compact size badges, head/belly pills, and locked `POLE A..` pills render.

---

## November 23, 2026 Manifest DP Remittance, Freelance Net Remit & Mobile Performance Invariants

- **Per-Payment-Installment Remittance Tracking:** Advance payments in `PaymentLogs` carry `IsRemittedToOwner`, `RemittedAt`, and `RemittedBy`. `GET /api/logistics/downpayments` surfaces all active non-voided advance booking payments with sequential installment indexing (`InstallmentIndex`/`InstallmentCount`, e.g. `Payment 1/3`, `Payment 2/3`) and chronological sorting. Hop 2 settlement payments (`OWNER_`, `QR_SETTLE_`, `SETTLE_`, `_ORDER_`) are strictly excluded. The Owner can mark individual installments remitted via `POST /api/logistics/downpayments/logs/{paymentLogId}/toggle-remittance`. When all non-voided advance logs for an order are remitted, `Order.IsRemittedToOwner` synchronizes to `true`; unremitting any log sets `Order.IsRemittedToOwner` to `false`. Order-level toggle `POST /api/logistics/downpayments/{orderId}/toggle-remittance` synchronizes all advance payment logs.
- **Multi-Channel Split Payment Attribution:** When an order has multiple advance payment methods across its active logs (e.g., GCash + Cash), Web and Mobile render the distinct `🔀 Split (GCash + Cash)` purple badge next to Downpayment / Store Paid across Order Details Modal, Order Dossier Modal, and Master Orders Directory, while preserving the true numeric downpayment total.
- **Freelance Drop Net Remittance Guarantee on Uncollected Drops:** In `LogisticsService.GetPendingSettlementDropsAsync`, uncollected freelance drops (`CustodyStatus == 'Uncollected'` or empty) always compute `NetRemittance = Math.Max(0m, TotalCollected - RiderFee)` rather than defaulting to `0m`. `HeldByStaffAmount = null` and `RiderRemittedAmount = null` are strictly enforced for uncollected drops in DB migrations, startup self-heal, rider assignments (`AssignRiderAsync`), and custody reverts (`RevertCustodyAsync`). Web (`ManifestPage.tsx`) and Mobile (`DrawerScreen.tsx`) apply `computeEffectiveNetRemittance` defense-in-depth so Hop 1 collection modals and summary cards display accurate expected net remittances.
- **Mobile Android 5-Tap Freeze Resolution & Windowed Pagination:** `DrawerScreen.tsx` prevents UI thread lockup on large downpayment datasets (300+ items) by introducing windowed pagination with `dpVisibleCount = 25`, loading additional items via `[ Load Next 25 ]`, and resetting to 25 upon tab/filter/search changes. The 4th tab pill counter strictly tracks `dpSummary.unremittedCount`, and the header counter renders `Showing {slice} of {filtered} • Total matching: {total}`. Downpayment card items are extracted into memoized `DownpaymentRowCard` (`React.memo`), `keyboardShouldPersistTaps="handled"` is configured on all ScrollViews, and expensive list filtering `useMemo` is tab-gated (`if (activeTab !== 'downpayments') return []`). Web `DownpaymentTrackerTab.tsx` implements progressive pagination (initial 30 rows, "Show 30 More", "Show All", reset on search/filter).
- **Non-Destructive QA Fixture Seeding (November 23, 2026):** Development-only fixture `November23QaDataSeed.cs` seeds `#112326-901` (Jason Canete - 3 installments: ₱1,500 GCash, ₱2,000 Cash, ₱3,000 Cash; downpayment ₱6,500; `Split (Cash + GCash)`) and `#112326-902` (Leah de Guzman - 1 active ₱1,000 GCash DP, 1 voided ₱500 Cash DP; Adrianne assigned freelance drop with ₱11,700 net remittance) idempotently without deleting historical data.

---

## November 21, 2026 December Promo Polish Invariants

- **Custom promo allocation:** Zero-discount promo packages support free swaps within the package slot budget across all ten kitchen items. Persist custom allocations only as `promoCustomized: true` plus a complete `promoCounts` map; never infer customization merely because legacy `counts` exists.
- **Resolution order:** For promo-coded orders, explicit `promoCounts` wins over CMS `IncludedItemsJson`; otherwise the CMS preset wins. Raw Innards then suppresses Dinuguan. Belly freebies and paid add-ons are separate contributions and must never be overwritten by promo synchronization.
- **Preset reset semantics:** Selecting another package or Standard Package Items restores `IncludedItemsJson × Whole Lechon quantity`, clears the custom marker, and collapses custom mode. Quantity changes rescale the preset; a custom allocation remains valid only within the recalculated slot budget.
- **Paste race guard:** A parsed Belly `Liver Sauce Only` swap must survive the next cart/signature render and submit exactly `2 × Belly quantity` Sarsa with all alternative Belly dishes zero.
- **Unicode safety:** `PromoPackages.GroupName/Name/Description` and `Orders.PromoPackageLabel` are EF Unicode and SQL `NVARCHAR`. Parameterized EF seeds plus the narrow startup repair own canonical `Option 3 – ₱2,000 Cash Discount` text; never use unprefixed SQL literals for peso/en-dash data.

---

## November 20, 2026 December Promo & Prep Invariants

- **Promo catalog ownership:** `PromoPackages` and `/api/promos` own all seasonal choices. Codes are stable identifiers; labels are editable presentation. Never infer a December package from the legacy seven-freebie JSON after an order has a `PromoPackageCode`.
- **Date-aware selection** Web and Mobile request `/api/promos/for-date` from the selected Philippine delivery date. Non-December dates use the Regular choices. December 24, 25, and 31 expose Peak Dinuguan/Bopis and active December Regular packages with `AllowOnPeakDates` enabled. Other December dates expose Options 1–3.
- **Financial mapping:** A promo's `DiscountAmount` is per Whole Lechon and maps to the established `Order.Discount` field. Option 3 is `₱2,000 × quantity`, sets the Whole Lechon freebies config to opt-out, and still prepares one Sarsa per Whole Lechon. Switching to a zero-discount package removes only the discount previously contributed by the promo.
- **Order snapshots and old-order safety:** Persist both `PromoPackageCode` and `PromoPackageLabel` through create, edit, details, and directory contracts. Null means legacy behavior; editing an old December order must preserve its current freebies until staff deliberately selects a package.
- **Prep resolution:** Promo-coded Whole Lechon orders use the matching `IncludedItemsJson`, multiplied by Whole Lechon quantity, for Sarsa, Pancit, Palabok, Spaghetti, Dinuguan, Puto, Coke, Fried Chicken, Shanghai, and Bopis. Raw-innards instructions still suppress cooked Dinuguan. Belly counts and paid add-ons remain independent and unchanged.
- **Belly parser fix:** `Liver Sauce Only`/`sarsa only`/`palit sarsa`/`replace pancit with sarsa` on a Belly order enables a custom Belly selection, clears the second default dish, and allocates `2 × belly quantity` Sarsa slots. The UI must show the parser-generated verification notice without merging paid Sarsa into free slots.
- **Data safety:** Default promo seeding is idempotent and production-safe. `December2026PromoQaSeed` runs only in Development and only inserts missing reserved references. Startup must never delete historical QA or operational expenses, orders, customers, inventory, payments, or schedules.

---

## November 13, 2026 Operational Invariants

- **Store Pickup Digital Transfers & Owner Hop 2 Digital Verification:** In `ManifestPage.tsx`, `PickupSettlementTab.tsx`, and mobile `DrawerScreen.tsx`, Store Pickup orders with non-cash settlements (`DigitalTransferAmount > 0`, e.g. `#111326-901 Robin Evangelio` with ₱10,500 GCash) render the blue custody badge `🏦 Awaiting Digital Check (₱{amount} • {method})` and explicitly display the pending digital amount. The top blue KPI card (`🏦 Pending Owner Digital Check`) is an interactive toggle filter that unmasks pending digital orders even when physical drawer cash is ₱0. In both Web and Mobile, users with `role === 'Owner'` see `[ 👑 Verify Digital Deposit ]`. Native `window.confirm` (Web) and `Alert.alert` (Mobile) are replaced with a styled `VerifyDigitalDepositModal` / React Native `<Modal>` card detailing `#orderReference • customerName`, fulfillment type (`🏪 Store Pickup` or `🛵 Rider`), payment channel badge, reference/bank note, and large bold `₱Amount` with `[ Cancel ]` and `[ 👑 Confirm & Settle ]` buttons. The backend endpoint `POST /api/logistics/settlements/orders/{orderId}/verify-digital` records ledger payment logs, clears custody to `Settled`, and sets `BalanceDue = 0` WITHOUT mutating or inflating the advance booking `Order.Downpayment`. Mobile `👑 Drawer Handover` tab visibility invariant guarantees visibility whenever `physicalCashCount + pendingDigitalCount > 0` or `activeTab === 'hop2'`.
- **Downpayment & Walk-In Remittance Tracker Lifecycle & Search:** In `ManifestPage.tsx`, `DownpaymentTrackerTab.tsx`, and mobile `DrawerScreen.tsx`, the 4th manifest stream tab `💵 DP & Walk-In Tracker` defaults to the `[ ⏳ Unremitted (${count}) ]` queue. When the Owner marks an item remitted (`[ ✓ Mark Remitted ]`), the item transitions out of the unremitted queue into `[ ✅ Remitted to Owner ]`. The Web search bar remains visible and active across all 4 manifest tabs, switching its placeholder to `"Search customer, #order, phone, payment mode, encoder..."` on the DP Tracker tab and filtering rows case-insensitively across `customerName`, `orderReference`, `orderId`, `phoneNumber`, `downpaymentMethod`, `bookingSource`, and `encodedBy`. `Order.Downpayment` is strictly protected against inflation from final pickup/delivery collections; startup self-heal idempotently restores `#111326-901` downpayment to ₱2,200.
- **Non-Destructive QA Seeding (November 13, 2026):** Test records `#111326-901` (Robin Evangelio - Store Pickup ₱10,500 pending GCash), `#111326-902` (Bunso - Tirador - Store Pickup Shared Phone QA), and `#111326-903` (Johnmark Salipande - Walk-in Cash DP ₱4,000 Unremitted) are seeded idempotently via `SeedQaData_20261113.sql`. Scoped deletions preserve all 111 baseline customer orders (total 114 orders in `LechonSystemDb`). Startup reconciliation in `Program.cs` safeguards orders in `InStaffDrawer` with pending digital transfer amounts (`ISNULL(DigitalTransferAmount, 0) > 0`).
- **Mobile DP Tab Count & Web UI Polish:** In `DrawerScreen.tsx`, the `💵 DP & Walk-In Tracker` tab pill count strictly references `dpSummary.unremittedCount` (tracking all unremitted cash and unverified digital booking DPs, preventing zero-count masking). The search placeholder dynamically adapts to `"Search customer, #order, phone, payment mode, encoder..."` when the DP Tracker is active. In `Sidebar.tsx`, navigation items render clean Lucide icons without redundant emojis (`"Expenses Ledger"`). In `ExpensesPage.tsx`, quick-add form grid columns enforce uniform `h-4` headers (with `rightBadge` for auto-category and unit-cost badges), `h-9` inputs/buttons, and `min-w-[1080px] overflow-x-auto`, ensuring baseline vertical alignment between inputs and `+ Add Expense`.

## November 10, 2026 Daily Operations Reliability Invariants

- **Freebies & Sides Prep Sheet (3rd Tab):** In `DailySheetsPage.tsx`, the 3rd tab `"🎁 Freebies & Prep Sheet"` aggregates Whole Lechon freebies (including guaranteed 1x Sarsa for Less ₱2k orders), Belly freebies (with 4x 1.5L Coke per 5kg Belly Bilao Swap), customer paid side-dish Add-Ons, and Store Paluto requests into an 8-card Morning Aggregate Prep Board and Chronological Packing Roster Table. Image export generates `Yumi-Lechon-Freebies-Prep-${dateStr}-4K.png` via direct blob download without `navigator.share`.
- **Store Paluto / Extra Kitchen Prep Requests:** `KitchenPrepRequest` enables preparation of extra side dishes and freebies for Staff Meryenda, Owner/Family Lunch, VIP Gifts, and Store Buffer without creating fake customer orders, inflating sales revenue, or distorting the cash drawer. Persisted via `KitchenPrepRequests` table with idempotent DDL check; managed via `GET /api/schedules/freebies-prep`, `POST /api/schedules/prep-requests`, and `DELETE /api/schedules/prep-requests/{id}`.
- **Non-Destructive QA Seeding:** Test data for November 10, 2026 (`#111026-901`, `#111026-902`, and Store Paluto request) uses idempotent, non-destructive upserts in `SeedQaData_20261110.sql` that clean only test references (`-901`, `-902`), strictly preserving all 107 existing customer orders.
- Web and Mobile Messenger parsers are synchronized and regression-tested for the Richard Hernandez format: optional `Selected Promo`, `(Freebies or Less ₱2K)`, full `Delivery Address`, colonless slash-separated `Date & Time` ranges, and `(paid)` DP suffixes.
- Chat math warnings compare `parsedTotalBalance` to the current live cart balance. A rounded match auto-hides after discount/freebie state settles; a mismatch reports current balance and absolute difference.
- All manifest streams are earliest-first by `TargetDeliveryTime` ascending, then order identifier ascending. Mobile Drawer search covers customer, order reference, rider, and delivery address and reports `Showing X of Y`.
- Lalamove customer target time and courier pickup/departure time are independent. Kitchen backward scheduling always anchors on `RiderDepartureTime` when present. Rider-custody warnings require `InStaffDrawer` plus a positive held physical-cash amount; routing assignment, Lalamove, and Store Pickup alone are never sufficient.
- Daily Sheet image export always directly downloads a blob-backed 4K PNG named `Yumi-Lechon-{activeTab}-{date}-4K.png`; do not restore `navigator.share` to this action.
- Historical mojibake cleanup must remain guarded, idempotent, and update-only. Never use purge, delete, drop, truncate, reset, or destructive seed scripts. Web/Mobile `sanitizeMojibake` remains the display fallback for remarks and freebie text.

## November 4, 2026 Reporting, Parser & POS Invariants

- **Manifest Real-Time Multi-Field Search & In-Modal Order Dossier:** In `ManifestPage.tsx`, `PickupSettlementTab.tsx`, and `LalamoveSettlementTab.tsx`, cash reconciliation provides a real-time multi-field search input (`customerName`, `#orderId`, `riderName` / `No Rider`, `deliveryAddress` / landmark / remarks) with a responsive header counter (`Showing {filtered} of {total} drops/pickups/orders`) and a clear search CTA empty state. Clicking any `#OrderNumber` or customer name, or clicking `[ View Order ]` in Lalamove, triggers `<OrderDetailsModal />` (reusable slide-out customer dossier) without leaving `/manifest` or losing the active tab, search query, or scroll position. All actions (`Assign & Settle`, `Settle Drop`, `Collect at Counter`, `Remit` + `↺`) enforce a uniform aligned 152px bounding box (240px for Lalamove) preventing left/right staggered button misalignment. TanStack Query invalidation on payment logging or voiding refreshes `['manifest']`, `['order']`, `['orders']`, `['dashboard']`, and `['riders']` in real time.
- **Master Riders Auto-Registration:** When assigning a freelance rider by typing their name in Daily Sheets (`OverrideScheduleItemAsync`), Order updates (`UpdateOrderAsync`), or Logistics / Manifest settlement (`AssignRiderAsync`, `RiderSignQrSessionAsync`, `StaffValidateQrSessionAsync`), the backend invokes `RiderRegistrationHelper.EnsureRiderRegisteredAsync`. System keywords (`Unassigned`, `Store Pickup`, `Pickup`, `Lalamove`, `Lalamove Courier`, `Walk-in`, `None`, `TBD`, `-`) are blocked. Case-insensitive lookup inserts new active `Rider` entities or reactivates inactive records. Frontend mutations invalidate `['riders']` so dropdowns update instantly.
- **Kitchen Sheet Fulfillment Badges:** In `KitchenViewTab.tsx`, Store Pickup orders render a crisp `🏪 Store Pickup` badge (`bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded text-xs font-bold inline-block`) in the `RIDER` column and fallback to `Store Counter` in `LOCATION` when empty. Lalamove orders render `📦 Lalamove` (`bg-orange-50 text-orange-800 border border-orange-300 px-2 py-0.5 rounded text-xs font-bold inline-block`). Regular deliveries continue displaying the assigned rider or `Unassigned`. Both clean screenshot and standard views render these badges.
- **4K UHD Daily Sheet Image Export:** `DailySheetsPage.tsx` saves PNG manifests at 3840 pixels wide and at least 2160 pixels tall. Extra height fits longer rosters. The clean export uses a white background and antialiased text.
- **"Papakatay" Butcher Slaughter & Procurement Calculator:** `GET /api/inventory/butcher-plan?startDate={start}&endDate={end}` computes upcoming Whole Lechon order requirements vs. physical freezer stock across all 9 Whole Lechon categories ordered ascending by weight (`XXS` through `S. Jumbo`). Stock upgrades (`FulfilledItemCategoryId`) and custom VIP weights (`OrderItemSchedule.CustomWeightDisplay`) are fully honored. The interactive `PapakatayPlannerModal` in `InventoryPage.tsx` features date window presets (`Tomorrow Only`, `Next 2 Days`, `Next 3 Days`, `Next 7 Days`, and custom pickers), editable `-` / `+` steppers for rush buffers, and a 1-click `[ 📋 Copy Papakatay List ]` generator that strictly formats **weight brackets only** (e.g. `• 3x 20-21kg`, omitting size names by default unless `[ ] Include size labels` is checked).
- **Reports API contract:** `GET /api/reports/analytics?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&preset={preset}` returns `orderSummary`, `adminPerformance`, and `paymentCollection`. The controller, web route `/reports`, and sidebar item are Owner-only. Keep `ReportsController.cs`, `ReportService.cs`, `ReportDtos.cs`, and `ReportsPage.tsx` synchronized when changing response fields.
- **Reports attribution:** Admin performance uses `COALESCE(AssistedByAdmin, CreatedBy)` for active, non-draft, non-cancelled orders. `Orders.AssistedByAdmin` is nullable and may only be installed with `IF COL_LENGTH(...) IS NULL ALTER TABLE ...`; never add purge/drop/truncate/reset behavior.
- **Parser synchronization:** Web and Mobile `messengerTextParser.ts` must remain behaviorally identical, with `chatParser.ts` as the public entry point. The field separator scanner must ignore colons/dashes inside parenthetical label hints. Preserve aliases `Super Jumbo|SuperJumbo|S Jumbo -> S. Jumbo`, separate `Down Payment (DP)` and `DP Payment Method` handling, `(For Admin)` numeric cleanup, add-on unit stripping, and `Assisted by Admin` extraction.
- **Blank-date POS rule:** New, reset, cleared, and Book Another forms use empty delivery date/time values. Confirmed orders with no date must stop before API mutation and show exactly `⚠️ Please select a Delivery / Pickup Date before submitting.` Drafts may remain dateless; pasted Messenger text may populate the parsed schedule.
- **Custody semantics:** An `InStaffDrawer` order never shows NO-DP urgency. It displays the held amount/method, a zero customer balance awaiting Owner verification, and a fulfilled operational label. Digital Hop 2 methods (`GCash`, `ManualGCash`, `Maya`, `BankTransfer` / `Bank Transfer`) require phone-transfer verification wording; only Cash uses physical-envelope wording.
- **Unassigned-delivery safety:** The Freelance Rider settlement query must not require `DeliveryTripId`. Active Delivery orders dated through `PhilippineTime.Today` stay visible when balance remains or custody is `InStaffDrawer`; empty/`Unassigned` rider names must be highlighted and Hop 1 must capture the entered rider name.

## October 31, 2026 Daily Operations Invariants

- A `2kg`–`6kg` Messenger size is an implicit Belly item even without the word Belly. Aggregate repeated/multiplied weights. Lalamove/Grab/Angkas/customer-book language wins over Deliver and forces a zero delivery fee. Additive `Price` quotes and explicit balance quotes reconcile through Courtesy Discount without overriding Less-2k/freebie opt-out semantics.
- A split payment always produces distinct channel ledger entries. During Hop 1 split custody, only physical cash belongs in `HeldByStaffAmount` and `InStaffDrawer`; the digital leg is already settled. Hop 2 remits the held amount, not the original order balance. A void that restores unpaid financial balance must restore `Uncollected` custody when no active drawer holding remains.
- Daily Sheet scheduling mutation is Owner-only in both clients and API authorization. Cashiers remain read/export capable. Rider assignment outside schedule override retains its existing permissions.
- `CustomWeightDisplay` is presentation and kitchen-pull metadata only. Preserve it through schedule regeneration, include it in Kitchen/defrost outputs, and never mutate CMS weight brackets, price, or stock category.
- `FulfilledItemCategoryId` is the effective freezer/cooking category for an internal complimentary substitution. Move stock reservation and cooking schedule to it, keep booked price/category on customer receipts, and disclose the fulfilled category only on internal operational surfaces.
- All three October 31 nullable columns are installed by idempotent startup `COL_LENGTH` guards. Never use destructive purge, truncate, drop, or seed-reset operations to deploy them.

## October 29, 2026 Operational Invariants

- Order editing is role-aware: Owners may edit/reschedule past orders; Cashiers are rejected only when assigning a changed `TargetDeliveryTime` in the past. A target change must never leave `RiderDepartureTime > TargetDeliveryTime`; shift the old lead time or clamp safely.
- Normalize flexible dates before validation or ISO assembly on Web and Mobile: `YYYY-M-D` becomes `YYYY-MM-DD`. Edit target changes synchronize the rider departure date. Axios 400 UI must prefer `response.data.message`, then `response.data.title`, then `error.message`.
- Messenger size parsing is specificity ordered. `X-Large`, `X Large`, `Extra-Large`, `Extra Large`, `XL`, and `1XL` must resolve to `XL` before standalone `Large`/`L`; analogous XXL/XS/XXS aliases follow the documented order. Accept Deliver/Delivery/Address/Location, compact Cp#/Contact#/Phone/Mobile, combined `Date and Time`, paid-DP suffixes, and 7-freebies text.
- Rider Sheet financial truth is `LechonPrice = lechonSubtotal - Discount`, numeric paid add-ons, Delivery Fee, Downpayment, and `TotalToCollect = max(0, LechonPrice + AddOnsTotal + DeliveryFee - Downpayment)`. Never derive money from the descriptive `AddOns` string.
- Walk-In detection is global and reusable: `Source` case-insensitively equals `Walk-in`, or Customer/FB Name contains `(WI)`. Render `🚶 WALK-IN (WI)` on screen and `[WI • WALK-IN]` in clean/print sheets across Daily Sheets, Manifest, Orders/dossier, Logistics, Dashboard, and Mobile owner/remittance surfaces.
- Manifest settlement DTOs must carry `Source`, `TargetDeliveryTime`, and `RiderDepartureTime`; all three Manifest tabs show `DATE / SCHEDULE` immediately after Customer.
- Daily Sheets PNG export applies `html-to-image` to the hidden Clean View with a white background. Download the result through a temporary blob URL as `Yumi-Lechon-{activeTab}-{date}-4K.png`.
- Edit order initialization strictly preserves saved custom discounts (`order.discount`); freebies mode hydration never passively overwrites manual discounts, recalculating only upon explicit clicks of `[ 🚫 No Freebies ]` / `[ 🎁 Standard 7 Freebies ]`.
- Real user name attribution: All audit logs, `CreatedBy`, `OwnerConfirmedBy`, void logs, and `StaffValidatedBy` record `FullName (@username)` via `UserIdentityHelper` rather than generic role labels. Empty string diff comparisons for Add-Ons and Remarks are normalized to prevent false-positive logs.
- Daily Manifest upper date ceiling: Settlements for freelance riders, store pickups, and Lalamove releases enforce `o.TargetDeliveryTime.HasValue && o.TargetDeliveryTime.Value.Date <= PhilippineTime.Today`, hiding future bookings until their delivery date while preserving past unsettled balances (Notebook Rule).
- In Staff Drawer multi-cashier custody breakdown: Items in `InStaffDrawer` stamp `StaffValidatedBy`. Scoreboard cards render interactive custodian pills (`[ All Custodians ]`, `[ 👤 {Name}: ₱{Amount} ({Count}) ]`) for 1-click filtering, and table custody badges render `🟡 In Drawer • Held by {heldByStaffName}`.
- Directory Routing & Drafts Separation: The `Drafts` tab strictly contains only date-less inquiries (`TargetDeliveryTime == null`) or explicit unconfirmed drafts (`RoutingStatus == 'Draft'`). Orders with a confirmed calendar date (e.g., Nov 4, Dec 6) are real advance bookings and must never be routed to Drafts simply because `IsTimeTbd == true` or `Downpayment == 0`.
- `Upcoming` 3-Tier Urgency Alert Matrix: `Upcoming` includes ALL active, non-cancelled orders where `TargetDeliveryTime >= PhilippineTime.Today`. Rows feature a 3-tier severity matrix on Web and Mobile:
  - **Tier 1 — Schedule / Logistics Gap (Soft Amber):** (`isTimeTbd === true || !targetDeliveryTime || !deliveryAddress`) renders `⏳ TIME TBD` (`bg-amber-100 text-amber-900 border border-amber-300 font-semibold px-2 py-0.5 rounded text-xs`) and subtle amber border accent (`border-l-4 border-l-amber-400 bg-amber-50/30`).
  - **Tier 2 — Normal Advance Deposit Follow-Up (Soft Orange / Coral):** (`downpayment === 0 && !isTrustedCustomer && balanceDue > 0 && daysUntilDelivery > 2`) renders `⚠️ NO DP • PENDING DEPOSIT` (`bg-orange-100 text-orange-900 border border-orange-300 font-medium px-2 py-0.5 rounded text-xs`) and soft orange accent (`border-l-4 border-l-orange-400 bg-orange-50/30`).
  - **Tier 3 — Critical Urgent Follow-Up (Crimson Red):** (`downpayment === 0 && !isTrustedCustomer && balanceDue > 0 && daysUntilDelivery <= 2`) renders `🚨 URGENT: NO DP (CONFIRM OR CANCEL)` (`bg-rose-100 text-rose-900 border border-rose-500 font-bold px-2 py-0.5 rounded text-xs animate-pulse`) and pulsing rose tint (`bg-rose-50/60 border-l-4 border-l-rose-500`). When an order has both conditions, badges stack side-by-side with row accent reflecting highest severity (Rose > Orange > Amber).
- Complete 4-Pill Operational Sub-Filter for `💵 Balance Due`: Returns all active unpaid orders and provides 4 dedicated operational sub-filters:
  1. `[ ⚡ Due Today / Overdue ({count}) ]` (DEFAULT): Orders scheduled on/before today (`TargetDeliveryTime <= PhilippineTime.Today`) with active balances not in staff drawer, capturing road cash and today's counter store pickups.
  2. `[ 🟡 In Staff Drawer ({count}) ]`: Physical cash held by counter staff awaiting owner Hop 2 reconciliation (`SettlementCustodyStatus == 'InStaffDrawer'`).
  3. `[ 📅 Future Receivables ({count}) ]`: Advance COD bookings (`TargetDeliveryTime > PhilippineTime.Today && BalanceDue > 0`) allowing owner audit of upcoming commitments.
  4. `[ 📋 All Unpaid ({count}) ]`: Master accounts receivable view across all active unpaid orders.
- Kitchen Roasting Sheet Time TBD Guard: Kitchen roasting sheets (`KitchenViewTab.tsx` and `RiderViewTab.tsx`) detect `isTimeTbd: true` or missing departure times, suppressing backward time math / midnight calculations and rendering high-visibility `[ ⏳ TIME TBD ]` badges. Confirmed scheduled orders sort chronologically at top (Priority 1, 2, 3...); Time TBD orders group at the bottom under visual divider: `⚠️ AWAITING CUSTOMER SERVING TIME — DO NOT ROAST UNTIL CONFIRMED`.
- Philippine Time Date Normalization: All "Today", "Tomorrow", and calendar boundaries evaluate via `PhilippineTime.Today` (`UTC+8`) across backend and frontend. Frontend date formatting uses `getPhilippineDateString(date)` (`Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' })`), avoiding `.toISOString().slice(0, 10)` UTC rollback bugs on cloud hosting (SmarterASP).
- Past-Year Typo Guard & Data Self-Heal: Parsed or submitted years `< 2025` normalize to `PhilippineTime.Today.Year` (`2026`). Startup SQL automatically repairs any active orders where `YEAR(TargetDeliveryTime) < 2025` using `DATEADD(year, 2026 - YEAR(...), ...)`, eliminating disappearing past-year typos (e.g., `#102926-004 Jenah M. Chavez` `2016` bug).
- Dynamic Roasting Schedule Recalculation: Editing customer target time (`TargetDeliveryTime`) or pickup/departure time (`RiderDepartureTime`) resets `IsManualOverride = false` and clears existing schedules to dynamically re-calculate `Tahi` and `Salang` from departure when present. Store Pickup may default departure to target; Lalamove explicitly preserves an earlier courier pickup independently from customer serving time. In `InlineScheduleEditorModal`, changing Departure auto-shifts Tahi and Salang by the minute delta.
- 3-Row Financials Card Layout (`EditOrderModal.tsx` & `EditOrderForm.tsx`): Replaces 2-column imbalance with 3 clean horizontal rows: Row 1 (Transit Pricing — Est. Distance & Delivery Fee with rate subtitle when Delivery), Row 2 (Courtesy Discount full width), Row 3 (Locked Downpayment Banner full-width read-only with amount and payment method badge; removes interactive 4-pill toggles).
- Rider Assignment Audit Trail & Query Invalidation: Any assignment, change, or unassignment of a delivery rider (via Customer Dossier, Edit Order Form, Daily Dispatch Planner, or Logistics Command Center) immediately records an immutable `OrderAuditLog` entry (`ActionType = "Rider Updated"`, e.g., `Rider assigned: 'AL'`, `Rider changed from 'AL' to 'Aaron'`, `Rider unassigned (previously 'AL')`) and invalidates `['order']`, `['orders']`, `['daily-sheets']`, and `['logistics']` query keys for real-time synchronization.
- WalkInBadge React 19 Explicit Props Invariant: `<WalkInBadge>` must NEVER spread objects containing `key` (`<WalkInBadge {...item} />` or `<WalkInBadge {...props} />`). Props must always be passed explicitly (`source={item.source} customerName={item.customerName} facebookName={item.facebookName}`), preventing React 19 JSX runtime key-spread exceptions.
- Official Messenger Template Multiline & Cart Add-Ons Parsing: High-precision parser with section-based multiline field gathering (advancing until next field label or divider), direct add-ons extraction with Tagalog/English word numbers (`dalawang`, `isang`, `tatlong`, etc.) and leading/trailing quantities directly into POS cart items (`items`), multi-pig orders (`2 Large and 1 Belly 3kg`), weight ranges (`25-27kg` -> `L`), belly weights (`[2-5]kg belly`), flexible date/times (`BEFORE 12PM` -> 11:30 AM, `10-10:30AM` -> 10:30 AM, `around 11am` -> 11:00 AM, `12nn`, `12mn`) with automatic `isTimeTbd` detection and noon normalization, distance KM extraction, and freebie swaps / prep instructions.
- Hard Boundary Enforcement & Distance KM Strictness: Multiline field gathering terminates immediately upon encountering horizontal dividers (`/^[—\-_=\u2014\u2013\u2015\s]{3,}$/`) or disclaimer/boilerplate footers (`Spaghetti, Palabok... within 3-4 hours`). `Distance KM` strictly inspects the same or immediate next line, rejecting values followed by time units (`hour`, `oras`, `min`, `pm`, etc.) to prevent disclaimer bleed.
- Floating Culinary Notes Isolation & Freebie Swap Suppression: Unlabelled lines containing culinary prep keywords (`liver sauce only`, `walang dinuguan`, `extra crispy`, `shoutout`, etc.) are stripped of emoji/bullets and isolated into `remarks`. `Special Request :` clauses containing freebie swaps (`(2 Palabok, No pancit)`) route exclusively into the Freebies state machine (`freebiesMode = "custom"`), and are suppressed from kitchen `remarks` unless accompanied by culinary instructions (`extra crispy skin`).
- POS Intake Paste-Only Mode: In `OrderForm.tsx` and `PosScreen.tsx`, `[ 📋 Paste Messenger Form (Ctrl+V) ]` (Web) and `[ 📋 Paste Clipboard (Messenger Text) ]` (Mobile) are the sole hero intake CTAs. All OCR screenshot dropzones, browse buttons, and toggle links are completely unmounted from the render tree for peak rush-hour speed while retaining backend `AiIntakeParserService.cs` intact for future pay-as-you-go activation. Global/form `onPaste` allows seamless pasting via `Ctrl+V`.

---

## 1. 🏗️ Tech Stack, Protocols & Environment Ports

### Backend (`LechonSystem.Api`)
* **Framework:** .NET 10.0 LTS (ASP.NET Core Web API, C# 14 / nullable enabled)
* **ORM:** Entity Framework Core 10.0.8 (`Microsoft.EntityFrameworkCore.SqlServer`)
* **Database Engine:** Microsoft SQL Server Express / LocalDB
* **API Documentation:** OpenAPI / Swagger (`Swashbuckle.AspNetCore`, `Microsoft.AspNetCore.OpenApi`)
* **Dev Server Port:** `http://localhost:5199` (HTTPS profile: `https://localhost:7252`)
* **CORS Policy:** Allows `http://localhost:5173` with all headers and methods

### Frontend (`lechon-system-web`)
* **Framework:** React 19.1.0 + TypeScript 5.8+ + Vite 6.3+
* **Routing:** React Router v7 (`react-router-dom` 7.17+)
* **Styling & Design System:** Tailwind CSS v4 (`@tailwindcss/vite`, `@tailwindcss/postcss`), Geist font, `tw-animate-css`
* **UI Components:** shadcn/ui + Radix / Base-UI primitives + Lucide React (`lucide-react`)
* **Form & Validation:** React Hook Form (`react-hook-form` 7.79+), Zod (`zod` 4.4+), `@hookform/resolvers`
* **State & Server Cache:** TanStack Query v5 (`@tanstack/react-query` 5.101+)
* **HTTP Client:** Axios 1.18+ (`apiClient.ts` targeting `http://localhost:5199/api`)
* **Notifications:** Sonner (`sonner` 2.0+)
* **Charts & Visualizations:** Recharts 3.9+
* **Dev Server Port:** `http://localhost:5173`

---

## 2. 📁 Workspace Blueprint & Directory Mapping

```
yumi-lechon-web-app/
├── docs/
│   └── MASTER_ALIGNMENT.md          # 🌟 Absolute Source of Truth for business & operational logic
├── GEMINI.md                        # 📖 This Architect Operational Manual
│
├── LechonSystem.Api/                # 🚀 .NET 10 Web API Backend
│   ├── Controllers/                 # Thin HTTP layer & route handlers
│   │   ├── AnalyticsController.cs   # Revenue trends, top-selling sizes, peak sales metrics
│   │   ├── CmsController.cs         # Menu categories, price matrix, cooking clocks
│   │   ├── CustomersController.cs   # Customer intelligence lookup & preferences/complaint notes
│   │   ├── DashboardController.cs   # Zero-Inbox KPI metrics, rosters & remittance alerts
│   │   ├── InventoryController.cs   # Stock balance scoreboard, ledger logs, manual adjustments
│   │   ├── LogisticsController.cs   # Dispatch planner, live delivery status, rider assignments
│   │   ├── OrdersController.cs      # POS order intake, directory, updates, cancellations, audit logs
│   │   ├── PaymentWebhookController.cs # Payment gateway hooks and external notifications
│   │   ├── ProcurementController.cs # Supplier orders & pig restocking generation
│   │   ├── RoastingController.cs    # Roasting pits, spit tracking & temperature stages
│   │   ├── SchedulesController.cs   # Slot capacity & daily roasting schedule endpoints
│   │   └── UsersController.cs       # Owner-gated staff account management & status toggling
│   │
│   ├── Services/                    # Core business logic, workflows & calculations
│   │   ├── AiIntakeParserService.cs # High-precision Gemini Vision booking parser
│   │   ├── AnalyticsService.cs      # Sales aggregation & time-series analysis
│   │   ├── CmsService.cs            # Dynamic price history & cooking profile management
│   │   ├── CustomerService.cs       # Customer profile lookup, lazy seeding & notes upsert
│   │   ├── DashboardService.cs      # Seven-day follow-ups and tomorrow's rosters
│   │   ├── InventoryService.cs      # Bank-statement ledger, safety stock & reservations
│   │   ├── LogisticsService.cs      # Driver assignment, delivery dispatch & manifests
│   │   ├── OrderService.cs          # Order lifecycle, price snapshotting, audit diffing
│   │   ├── PaymentService.cs        # Idempotent GCash & cash reconciliation tracking
│   │   ├── ProcurementService.cs    # Restock calculation & supplier SMS generator
│   │   ├── RoastingService.cs       # Pit/spit state management
│   │   ├── SchedulingService.cs     # Dynamic backward-scheduling engine (Tahi -> Salang)
│   │   ├── SmsNotificationService.cs# Dispatches SMS alerts for customer status changes
│   │   ├── UserService.cs           # Provisioning, BCrypt hashing, status toggling & self-preservation guard
│   │   ├── ICustomerService.cs      # Interface for Customer Intelligence operations
│   │   ├── ILogisticsService.cs     # Interface for Logistics operations
│   │   ├── IProcurementService.cs   # Interface for Procurement operations
│   │   └── IUserService.cs          # Interface for Staff Account operations
│   │
│   ├── Data/
│   │   ├── LechonDbContext.cs          # EF Core DB context, relationship mappings & seed data
│   │   ├── October2026ExpenseSeed.cs   # Compiled 341-row real October expense ledger
│   │   ├── November15QaDataSeed.cs     # Development-only Nov 15 operational QA fixtures
│   │   └── SeedQaData_20261113.sql      # Opt-in historical Nov 13 QA scenarios (-901, -902, -903)
│   │
│   ├── Models/                      # Domain entities & database models
│   │   ├── BaseEntity.cs            # Id and CreatedAt baseline
│   │   ├── CustomerProfile.cs       # Customer intelligence (preferences, complaint radar, VIP, order count)
│   │   ├── Order.cs                 # Master order entity with IsDraft/IsTimeTbd lifecycle flags
│   │   ├── OrderItem.cs             # Line items with locked Price snapshots
│   │   ├── OrderItemSchedule.cs     # Calculated Tahi, Salang, Packaging, and Delivery timestamps
│   │   ├── OrderAuditLog.cs         # Immutable "Black Box" diff history of modifications
│   │   ├── PaymentLog.cs            # Financial record of logged cash/GCash drops
│   │   ├── InventoryReservation.cs  # Stock allocation (PendingPayment vs. Committed)
│   │   ├── InventoryTransaction.cs  # Immutable ledger transactions (In/Out/Adjustment)
│   │   ├── DeliveryTrip.cs          # Rider dispatch trip records & cash splits
│   │   ├── ItemCategory.cs          # Lechon weight bracket / menu category definition
│   │   ├── ProductCookingProfile.cs # Durations for Tahi, Salang, Packaging per size
│   │   ├── PriceHistoryLog.cs       # Audit trail for base price adjustments
│   │   ├── PurchaseOrder.cs         # Supplier restock orders
│   │   ├── PurchaseOrderItem.cs     # Line items for supplier restocking
│   │   ├── LowStockAlert.cs         # Stock deficit records below threshold
│   │   ├── NotificationLog.cs       # SMS/push delivery records
│   │   ├── KitchenPrepRequest.cs    # Extra kitchen prep requests (Staff Meryenda, VIP, Buffer)
│   │   ├── SystemSetting.cs         # Configurable system settings (e.g., delivery pricing)
│   │   ├── User.cs                  # User credentials, five staff roles, active status & timestamps
│   │   └── LogisticsEnums.cs / ProductionStatus.cs / ReservationStatus.cs / TransactionType.cs
│   │
│   └── DTOs/                        # High-speed data contracts & flat projections
│       ├── CreateOrderRequest.cs    # POS intake payload
│       ├── DownpaymentTrackerDtos.cs # POCO DTOs for advance downpayment & walk-in remittance tracking
│       ├── FreebiesPrepDtos.cs      # Freebies aggregate summary, roster rows & prep request payloads
│       ├── CustomerProfileDto.cs    # Customer intelligence & notes update contracts
│       ├── DailySheetDtos.cs        # DailySheetItemDto for 13-column Kitchen & Rider manifests
│       ├── ParsedOrderDraftDto.cs   # Vision/text parser structured draft contract
│       ├── UpdateOrderDto.cs        # Order modification payload
│       ├── OrderDirectoryDto.cs     # Fast flat projection for directory searches
│       ├── DeliveryPricingDto.cs    # CMS delivery base fare, rate per km & no-freebies discount
│       ├── InventoryBalanceDto.cs   # Stock scoreboard view
│       ├── InventoryTransactionDto.cs # Ledger transaction record
│       ├── RenegotiationTaskDto.cs  # Advance bookings affected by price hikes
│       ├── CreateCategoryRequest.cs # New menu category definition
│       ├── UpdatePriceRequest.cs    # Menu price modification request
│       ├── UpdateCookingProfileRequest.cs # Cooking duration update request
│       └── UserDtos.cs              # Staff listing, provisioning, password reset & status contracts
│
└── lechon-system-web/               # ⚛️ React 19 Frontend Client
    ├── src/
    │   ├── pages/                   # Application route views
    │   │   ├── DashboardPage.tsx    # Zero-Inbox Command Center, Carcass Bouncer Defrost List & Remittance Alerts
    │   │   ├── OrdersPage.tsx       # Date-filtered two-tier Directory, payment strip, POS & dossier
    │   │   ├── KitchenPage.tsx      # Real-Time KDS Kanban & Roasting Spit Queue
    │   │   ├── InventoryPage.tsx    # Live Balance Scoreboard & Audit Ledger Tabs
    │   │   ├── LogisticsPage.tsx    # Dedicated Live Operations (Today) command center & Daily Sheets launcher
    │   │   ├── ManifestPage.tsx     # Customer-by-Customer Cash Reconciliation Matrix
    │   │   ├── DailySheetsPage.tsx  # Clean printable / screenshot views for Messenger
    │   │   ├── AnalyticsPage.tsx    # Visual KPI analytics & financial trend charts
    │   │   └── CmsPage.tsx          # Price matrix, categories, foldable delivery & discount policy cards
    │   │
    │   ├── components/
    │   │   ├── cms/                 # CMS modals & dialogs (CreateUserModal, ResetPasswordModal, ChangePriceModal)
    │   │   ├── daily-sheets/        # Daily Dispatch Planner print/screenshot tabs & inline editor
    │   │   │   ├── KitchenViewTab.tsx           # 13-column Kitchen manifest sorted by Tahi time (hides prices)
    │   │   │   ├── RiderViewTab.tsx             # 10-column Rider manifest with Anti-Complacency Guard
    │   │   │   ├── FreebiesPrepViewTab.tsx      # 8-card aggregate prep board + chronological packing roster
    │   │   │   ├── StorePalutoModal.tsx         # Extra kitchen prep & meryenda request modal
    │   │   │   └── InlineScheduleEditorModal.tsx# Interactive schedule, departure & rider override modal
    │   │   ├── manifest/            # Cash reconciliation and settlement stream tabs
    │   │   │   └── DownpaymentTrackerTab.tsx # 4th manifest stream tab for advance DP & Walk-In remittance tracking
    │   │   └── ui/                  # Reusable UI library (shadcn/ui + custom components)
    │   │       ├── RootLayout.tsx   # Global app container with sidebar navigation
    │   │       ├── Sidebar.tsx      # Navigation sidebar with responsive indicators
    │   │       ├── orders/
    │   │       │   ├── OrderForm.tsx       # POS with Time-TBD, extras-only mode, CP #2 & payment presets
    │   │       │   └── EditOrderForm.tsx   # Edit parity for two-tier drafts and extras-only mode
    │   │       ├── button.tsx, card.tsx, dialog.tsx, sheet.tsx, table.tsx, badge.tsx, etc.
    │   │
    │   ├── utils/
    │   │   ├── messengerTemplates.ts # Taglish Messenger receipts, defrost list generator & departure math
    │   │   ├── messengerTextParser.ts# 4-Phase heuristic parser for pasted Messenger text & receipts
    │   │   └── similarityHelper.ts   # Multi-factor composite matching engine & placeholder phone bouncer
    │   │
    │   ├── hooks/                   # Custom TanStack Query hooks & mutators
    │   │   ├── useCustomers.ts      # Debounced customer intelligence lookup & notes mutator
    │   │   ├── useDashboard.ts      # Fetches Zero-Inbox KPIs & rosters
    │   │   ├── useOrdersDirectory.ts# Debounced order directory search & filter tabs
    │   │   ├── useOrderDetails.ts   # Deep-fetches individual customer dossier
    │   │   ├── useEditOrder.ts      # Mutates order & invalidates downstream caches
    │   │   ├── useOrderAuditLogs.ts # Retrieves immutable Black Box timeline
    │   │   ├── useKitchen.ts        # KDS roasting queue & spit state actions
    │   │   ├── useSchedules.ts      # Capacity queries & slot allocations
    │   │   ├── useFreebiesPrep.ts   # Freebies prep sheet queries & store paluto mutations
    │   │   ├── useInventory.ts      # Live stock balances & ledger adjustments
    │   │   ├── useLogistics.ts      # Driver assignments & delivery dispatches
    │   │   ├── useManifest.ts       # End-of-day reconciliation data
    │   │   ├── useLogPayment.ts     # Records three-way cash settlement
    │   │   ├── useAnalytics.ts      # Business metrics & performance data
    │   │   ├── useCms.ts            # Price hikes, category toggles & cooking profiles
    │   │   ├── useUsers.ts          # Staff account listing, provisioning, password resets & status toggling
    │   │   └── useDebounce.ts       # Debounce utility for search inputs
    │   │
    │   ├── schemas/                 # Client-side Zod validation contracts
    │   │   ├── orderSchema.ts       # Form validation for order intake and editing
    │   │   └── inventorySchema.ts   # Form validation for manual stock adjustments
    │   │
    │   ├── services/
    │   │   └── apiClient.ts         # Configured Axios instance (`http://localhost:5199/api`)
    │   │
    │   └── lib/
    │       └── utils.ts             # Tailwind class merging (`cn`) & format helpers
```

---

## 3. 🛡️ Architectural & Coding Guardrails

Every AI agent and software engineer working on this repository must strictly adhere to the following rules:

### A. Thin Controllers, Rich Services
* **Controllers** must contain zero database access code and zero business math. They strictly validate input parameters, route the call to the corresponding `IService`, and return clean HTTP status codes (`200 OK`, `201 Created`, `400 BadRequest`, `404 NotFound`).
* **Services** own all database transactions, scheduling math, validation guards, and audit trail insertions. Always inject service interfaces (`IOrderService`, `ISchedulingService`, etc.) into controllers.

### B. High-Performance Reads: `.AsNoTracking()` & Flat DTOs
* Never return raw EF entity graphs directly from read endpoints to avoid recursive loops, bloated JSON, and entity tracking memory overhead.
* All read queries must use `.AsNoTracking()` and project directly into flat DTOs using LINQ `.Select(o => new SomeDto { ... })`.
* Use debounced queries on the frontend (`useDebounce`) to prevent hammering SQL Server during live search.

### C. The "Flexible Cart, Locked Cash" Paradigm
* **The Flexible Cart:** Dispatchers can edit items, pig sizes, quantities, delivery addresses, customer contact numbers, remarks, discounts, and delivery fees. Updating cart items automatically recalibrates:
  1. The line item price snapshots.
  2. The Grand Total and calculated Smart Balance.
  3. The backward-scheduled kitchen clock (Tahi / Salang times).
* **The Locked Cash:** Never edit `PaymentLog.Amount` or delete a posted payment. All additional funds must be appended as new rows. The only reversal is the Owner-only “Pa-void po” workflow, which preserves the row and stamps `IsVoided`, `VoidedAt`, `VoidedBy`, and `VoidReason` after a mandatory reason.
* **Price Snapshotting:** Every `OrderItem` must lock in the active `ItemCategory.BasePrice` at checkout (`TotalPrice = BasePrice * Quantity`). Menu price updates in the CMS must never alter existing, confirmed historical orders.

### D. The "Black Box" Immutable Audit Log
* Every manual edit, cancellation, or payment void must log an entry in `OrderAuditLogs` with:
  - `OrderId`
  - `ActionType` (e.g., `"Order Edited"`, `"Order Cancelled"`)
  - `Changes` (Human-readable diff: e.g., `"Address changed from 'Imus' to 'Bacoor' | Upgraded size to Medium"`)
  - `ChangedBy` (Admin/Dispatcher identifier)
  - `Timestamp` (`DateTime.UtcNow`)
* **Spam Protection:** If an admin clicks save without modifying any fields (ghost edit), the backend must skip audit log creation.

### E. Frontend State Synchronization & Cache Invalidation
* All mutations in TanStack Query (`useMutation`) must aggressively invalidate relevant caches in their `onSuccess` callback using broad key patterns:
  ```typescript
  await queryClient.invalidateQueries({ queryKey: ["orders"] });
  await queryClient.invalidateQueries({ queryKey: ["order"] });
  await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  await queryClient.invalidateQueries({ queryKey: ["schedules"] });
  await queryClient.invalidateQueries({ queryKey: ["inventory"] });
  ```
* Never mutate local cache state manually when a fresh server roundtrip guarantees multi-user consistency across Kanban, Logistics, and Dashboard screens.

### F. Mandatory Compilation & Quality Gate
* **Backend Verification:** Always execute and verify `dotnet build` within `LechonSystem.Api/` after generating or modifying C# code. Ensure **0 Warnings and 0 Errors**.
* **Frontend Verification:** Always verify TypeScript types and build integrity (`npm run build` or `vite build`) within `lechon-system-web/` to guarantee zero compile errors or broken imports.

---

## 4. 📖 Core Domain Rules & Operational Blueprint

> [!IMPORTANT]
> The absolute source of truth for all business logic, kitchen timers, rider cash splits, and exception workflows is located at:
> 👉 [`docs/MASTER_ALIGNMENT.md`](file:///c:/Users/Cholo/Desktop/yumi-lechon-web-app/docs/MASTER_ALIGNMENT.md)

### Key Real-World Operational Mechanisms:

#### 1. The Dynamic Kitchen Clock (Backward Scheduling)
* Roasting duration is dictated exclusively by pig size and configured in `ProductCookingProfile`.
* Kitchen timeline is calculated **backward** from `AnchorTime = RiderDepartureTime ?? TargetDeliveryTime` (where `RiderDepartureTime` is derived from the 6-tier distance ladder or manual nudge pills, and locked to `TargetDeliveryTime` for Store Pickup):
  $$\text{Packaging Time} = \text{Anchor Time} - \text{Packaging Duration}$$
  $$\text{Salang Time} = \text{Packaging Time} - \text{Salang/Roasting Duration}$$
  $$\text{Tahi Time} = \text{Salang Time} - \text{Tahi/Preparation Duration}$$
* Kitchen Kanban sorts orders strictly by **Earliest `TahiStartTime` (Priority 1, 2, 3...)**.
* **Add-Ons Exemption:** Sauces, dinuguan, and drinks are lightweight line items and are **strictly excluded** from the freezer ledger and kitchen scheduling calculations.
* **VIP Allocation (👑):** VIP pigs receive prominent visual badges so master roasters assign the top cut / largest pig in the bracket.

#### 2. The Freezer Bouncer & Audit Ledger
* **Reservation Status Flow:**
  - `PendingPayment`: Unpaid normal reservation eligible for the seven-day follow-up radar.
  - `Committed`: Downpayment > ₱0 OR `IsTrustedCustomer == true` (VIP) locks physical inventory.
  - `Released`: Order cancellation immediately returns reserved stock to available inventory.
* **Mandatory Adjustment Reason:** All manual inventory stock-ins or deductions must require a mandatory text reason to prevent unaccounted stock loss.

#### 3. Granular Cash Reconciliation & Rider Splits
* **The Grand Total Formula:**
  $$\text{Grand Total} = (\sum \text{Lechon Items}) + (\sum \text{Add-Ons}) + \text{Delivery Fee} - \text{Discount}$$
* **Smart Remaining Balance:**
  $$\text{Remaining Balance} = \text{Grand Total} - (\sum \text{Logged Payments})$$
* **Rider Cash Drops:**
  - If paid in cash on delivery, the freelance rider keeps their delivery fee and remits only the **Net Meat Subtotal** to the store.
  - If paid 100% upfront, the manifest displays **Amount to Collect: ₱0**, while recording that the store owes the rider their delivery fee out of the cash register.
  - If an order size is downgraded after full payment, the remaining balance turns negative (**"Overpaid / Refund Due"**), alerting dispatch to send refund cash with the rider.
* **Three-Way Settlement Categorization:**
  1. `Physical Cash`: Rider hands physical notes to the cashier.
  2. `Direct GCash`: Customer sent money directly to store's main QR/phone.
  3. `Rider GCash Remittance`: Rider collected cash and transferred electronically to store GCash.
* **Granular Cash Custody Sub-Pills (Directory Parity):** Slices active unpaid balances into `Road Cash` (in rider pouches on the street), `In Staff Drawer` (unremitted floor custody), and `Advance` (future AR commitments), providing instant cross-platform audit clarity and deep-link reconciliation.
* **Owner-Only Payment Voiding (“Pa-void po”):** Cashiers may add payments but cannot edit, delete, or void them. Only an authenticated Owner may call `POST /api/orders/{orderId}/payments/{paymentLogId}/void` with a mandatory reason. The service preserves the payment, recalculates paid/balance values and channel/revenue summaries from non-voided successful logs, and records an immutable `Payment Voided` audit entry.

#### 4. The Zero-Inbox Dashboard Trigger Windows
* **4-Day Reminder Window:** Surfaces unpaid orders for staff to follow up via Facebook Messenger.
* **1-Day Follow-Up Window:** Critical warning to collect payment or trigger cancellation.
* **Urgent follow-ups:** Active orders needing follow-up today or tomorrow receive an urgent countdown in the radar.
* **Tomorrow's Operations Roster, Defrost Carcass Bouncer & 1-Click Defrost List Copier:** Unified table merging delivery verifications with tonight's freezer defrosting schedule (late additions flagged with `[RUSH / LATE DEFROST]`), paired with a 1-click `[ 📋 Copy Defrost List ]` button (`generateDefrostRosterMessage`) on both Web Dashboard and Mobile Floor Action views. Strictly enforces the Defrost Roster Carcass Bouncer (`MinimumWeightKg > 0` and non-carcass regex filters) to prevent add-ons (sauces, dinuguan, pancit, drinks, etc.) from ever polluting freezer pull-lists.
* **Dispatch Planner Rider Anti-Complacency Guard & Carcass Bouncer:** `KitchenViewTab.tsx` enforces the 13-column sequence `NO. | TAHI | SALANG | PRIORITY | SIZE | WEIGHT | DEPARTURE / PICKUP | CUSTOMER | REMARKS | LOCATION | ADD-ONS | DELIVERY | RIDER`; the retired `PACKAGING` display column gives remarks/location more room. `InlineScheduleEditorModal.tsx` edits only Tahi, Salang, Departure/Pickup, Rider, and Remarks. Both daily sheets require `MinimumWeightKg > 0`, while Rider View exposes only the departure/pickup clock.
* **Unremitted Cash Card:** Highlights riders holding unremitted funds, glowing **RED** if held past the dispatch date until settled on the manifest.
* **Peak Season Renegotiation Roster:** Automatically populated when base menu prices are updated in CMS, allowing dispatchers to log `[Customer Agreed]`, `[Waive Hike]`, or `[Customer Cancelled]`.

#### 5. Two-Tier Drafts, Time-TBD, Date Filtering & Non-Lechon Isolation
* **Tier 1:** `IsDraft && TargetDeliveryTime == null` appears only in `[ 📝 Drafts ]` with purple tentative-inquiry fallbacks.
* **Tier 2:** `IsDraft && TargetDeliveryTime != null` stays in chronological `[ 📅 Upcoming ]`, highlighted amber with Time/Venue/Size TBD tags. The Master Directory accepts an optional single-day `date` filter; Web and Mobile mount previous/next, Today, Tomorrow, and Clear controls.
* **Time TBD:** `IsTimeTbd` forces Draft on, stores the chosen date at local noon, clears rider departure, and generates no kitchen clocks until a concrete serving time is entered. Mobile target/rider controls use `hh:mm` plus `[ AM | PM ]` and the five canonical time presets.
* **Non-Lechon / Extras Only:** POS create/edit surfaces restrict the cart to active `MinimumWeightKg == 0` categories, remove roast lines, and hide Event Type, Rider Departure, and Freebies. Extras-only orders create no carcass reservation or schedule and never enter Kitchen/Rider sheets.
* **Finalization Transition:** Turning Draft off validates production fields, creates carcass reservations/backward clocks, records the audit transition, and renders `[ 🔒 Finalize & Lock Order ]`.

#### 6. Owner-Controlled Staff Account Management & Production Environment-Gated Authentication Security
* **Owner-Gated Staff Account Management:** Provisioning of new cashier or owner logins, shift password resets, and account deactivations are strictly restricted to the `[Owner]` role (`/api/users`).
* **The Deactivated Login Bouncer:** When a staff member is marked `IsActive = false`, their credentials are rejected immediately at `/api/auth/login` with `401 Unauthorized` and the message `"This account has been deactivated. Please contact the business owner."`.
* **Owner Self-Preservation Guard:** An owner cannot deactivate their own currently active account via either API or UI (`(You)` row in Web CMS has disabled action with tooltip `"Cannot deactivate your own active Owner account"`).
* **Production Environment-Gated Authentication Security:**
  - Persisted in localStorage as `lechon_api_env` (with fallback to `lechon_api_environment`), defaulting to `'local'` on localhost and `'cloud'` in production.
  - **Live Cloud (`apiEnv === 'cloud'`):** The `1-TAP QUICK-FILL TEST PRESETS` container (`[ 👑 Fill Owner ]` and `[ 🧑‍🍳 Fill Cashier ]`) is **completely hidden and unmounted** from both Web (`LoginPage.tsx`) and Mobile (`LoginScreen.tsx`), and input credentials are automatically reset to `""` to prevent demo password leakage into live cloud databases.
  - **Local Development (`apiEnv === 'local'`):** Quick-fill presets are rendered for fast local shift testing.

#### 7. Carcass Bouncer, Dynamic No-Freebies Discount, Dual-Contact & 4-Phase Intake
* **Universal Carcass Bouncer (Defrost Roster, Kitchen View & Rider Manifest):** Strictly enforces `MinimumWeightKg > 0` across `DashboardService.cs` (Defrost Roster), `SchedulingService.cs` (`GetDailySheetsAsync`, `GetDailyRosterAsync`), and `OrderService.cs` (skipping `OrderItemSchedules` and `InventoryReservations` for lightweight add-ons during creation and updates). Backed by defensive client-side regex filters (`useSchedules.ts`, `KitchenViewTab.tsx`, `RiderViewTab.tsx`, `DashboardPage.tsx`, `FloorActionView.tsx`). Ensures lightweight add-ons (sauces, dinuguan, pancit, drinks, etc.) never generate roasting spit schedules, duplicate delivery manifest entries, or pollute kitchen/rider dispatch sheets.
* **CMS Dynamic No-Freebies Discount:** Moved from hardcoded ₱2,000 to CMS-configured `NoFreebiesDiscountPerPig` (persisted in `SystemSettings`, default ₱2,000.00). Accessible to Owners via CMS Delivery & Pricing settings and automatically applied as `noFreebiesDiscountPerPig * wholePigCount` across Web and Mobile POS terminals.
* **Dual-Contact Telemetry (`CP #1` & `CP #2`):** `Order.ContactNumber` column extended to `[MaxLength(45)]` (`nvarchar(45)`) storing comma-delimited `"{CP1},{CP2}"`. Both Web and Mobile POS feature `[+ Add CP #2]` toggle buttons and validation (min 10 digits). Customer intelligence isolates CP #1 for profiles while matching historical orders with `.Contains()`. Mobile Floor Action and Order Dossier provide interactive dialer Action Sheets (`📞 CP #1` vs. `📞 CP #2`).
* **4-Phase Flexible Messenger Intake Parser:** Operates across Gemini Vision (`AiIntakeParserService.cs`) and client-side regex engines (`messengerTextParser.ts` on Web and Mobile) to parse customer booking forms and staff receipts:
  1. *Identity & Contacts:* Extracts recipient name, Facebook profile name, primary phone (CP #1), secondary phone (CP #2), dedicated landmark, and event type.
  2. *Schedule & Fulfillment:* Flexibly resolves multi-line dates, relative markers (`bukas`, `tomorrow`), 12h/24h times, and fulfillment modes (Store Pickup, Delivery, Lalamove).
  3. *Menu & Freebie Intelligence:* Maps Whole Lechon brackets (Super Jumbo down to XXS) and Lechon Belly kg sizes, extracts add-ons, detects freebie opt-outs (`less 2k`, `cash discount`) with dynamic CMS discount calculation, and sniffs Raw Innards (`hilaw na laman loob`).
  4. *Financials & Sanitization:* Parses downpayments, sniffs payment channels (GCash, Maya, Bank Transfer, Cash), extracts delivery fees, and purges marketing boilerplate from kitchen remarks.

---

## 5. 🛠️ Development & Maintenance Cheat Sheet

### Common Terminal Commands
```powershell
# Backend (Run from /LechonSystem.Api)
dotnet build                         # Compile and check for errors
dotnet run                           # Launch API on http://localhost:5199
dotnet ef migrations add <Name>      # Add EF Core migration
dotnet ef database update            # Apply migrations to SQL Server

# Frontend (Run from /lechon-system-web)
npm run dev                          # Launch Vite dev server on http://localhost:5173
npm run build                        # Run TypeScript verification + Vite bundle
npm run lint                         # Run ESLint validation
```

### Response Conventions for AI Agents
* Format responses with concise, GitHub-flavored Markdown.
* Always cite file links using clickable Markdown file URIs (e.g. `[OrderService.cs](file:///c:/Users/Cholo/Desktop/yumi-lechon-web-app/LechonSystem.Api/Services/OrderService.cs)`).
* Never make assumptions about real-world domain math without consulting [`docs/MASTER_ALIGNMENT.md`](file:///c:/Users/Cholo/Desktop/yumi-lechon-web-app/docs/MASTER_ALIGNMENT.md).

---

## 📱 Mobile Architecture (`lechon-system-mobile`)

* **Framework:** Expo SDK 58 (React Native 0.88), TypeScript.
* **Scope:** Companion app for Store Owner and Cashier (Order Directory, Customer Dossier, Quick Payment Logging, Mobile POS with Screenshot Intake, and Owner Drawer Remittance).
* **State & Networking:** TanStack Query v5 + Axios with `expo-secure-store` JWT persistence (`src/services/apiClient.ts`).
* **Verification Gate:** `npx tsc --noEmit` inside `lechon-system-mobile/` must pass with 0 errors.

### Cross-Stack Operational Rule Synchronization

These rules must remain aligned across `LechonSystem.Api`, `lechon-system-web`, and `lechon-system-mobile`:

* **Whole Lechon Freebies:** `minimumWeightKg >= 13` is the only weight trigger. One head receives seven canonical freebies; opt-out applies the CMS-configured `NoFreebiesDiscountPerPig` (default `₱2,000`) per head; Raw Innards fixes Dinuguan at zero with no replacement slot. Keep both `src/utils/freebiesHelper.ts` implementations behaviorally identical and persist `FreebiesSummary` plus `FreebiesConfigJson`.
* **Owner Confirmation:** Cashier-created active orders reserve and schedule immediately but require Owner review. Only `POST /api/orders/{id}/confirm-owner` completes the gate; pending work comes from `GET /api/dashboard/pending-owner-confirmations`.
* **Mandatory Same-Date Duplicate Radar:** Web and Mobile normalize dates to `YYYY-MM-DD`. The red alert fires only for `exactSameCalendarDay && (valid non-placeholder phone || similar customer/FB name || non-pickup address overlap)`. The retired $\pm 1$ day rule is forbidden: matching identity on Nov 8 versus Nov 9 is strictly `isRepeatCustomerOnly`, shows `⭐ Repeat Customer • Active booking on [date]`, and never triggers red. Self-match and placeholder-phone immunity remain mandatory.
* **BIR Channels:** Initial and subsequent payment logs use exactly `Cash`, `GCash`, `Maya`, or `Bank Transfer`. Positive unclassified downpayments default to GCash; zero downpayments use `None` on the order header.
* **Owner-Only Payment Voiding:** `PaymentLog.cs`, `VoidPaymentRequest.cs`, `OrderService.VoidPaymentAsync`, both dossier UIs, and `useVoidPaymentMutation` must remain synchronized. Cashiers can append only; Owners can void with a reason; the original transaction and `OrderAuditLogs` evidence are permanent. Successful mutations invalidate `['orders']`, `['order', orderId]`, `['dashboard']`, and `['manifest']`.
* **Mobile Alerts:** `src/hooks/useNotifications.ts` owns permission/channel setup, daily 9:00 AM deposit reminders, daily 4:00 PM defrost reminders, Owner queue increase alerts, Rush Defrost alerts, and the Floor Action test trigger.
* **Daily Sheets:** `SchedulingService` projects `FreebiesSummary`; Kitchen and Rider views render the semantic badge above ordinary remarks.
* **Directory/Draft parity:** `Order.IsTimeTbd`, explicit draft slicing, and date-filter query semantics must remain identical across API, Web, and Mobile. Drafts contains every draft. Upcoming also contains dated drafts when `TargetDeliveryTime.Year >= 2025` and the Philippine calendar date is today or later; dateless/sentinel drafts stay out of Upcoming. All Time includes drafts.
* **Non-Lechon parity:** `MinimumWeightKg === 0` is the extras-only boundary. These sales retain customer/routing/payment fields but must not create inventory reservations, roast schedules, or daily-sheet rows.
* **Mobile time parity:** `PosScreen.tsx` and `EditOrderModal.tsx` display 12-hour inputs but always convert to 24-hour local ISO values before API submission.

### Verification Commands

```powershell
dotnet build LechonSystem.Api
Push-Location lechon-system-web; npm run build; Pop-Location
Push-Location lechon-system-mobile; npx tsc --noEmit; Pop-Location
```

* **Directory Mapping:**
  ```
  lechon-system-mobile/
  ├── App.tsx                          # Root QueryClientProvider + AuthProvider + AuthGate
  └── src/
      ├── context/
      │   └── AuthContext.tsx          # 12-hour shift JWT hydration, role flags, API switcher
      ├── services/
      │   └── apiClient.ts             # Cloud/Local AVD base URL switcher & token interceptors
      ├── components/
      │   ├── MainShell.tsx            # 3-tab mobile shell (Orders, New POS, Drawer) + top HUD
      │   └── orders/
      │       ├── OrderDossierModal.tsx# 3-second customer dossier, payment history, Owner void & cancel controls
      │       ├── EditOrderModal.tsx   # Mobile editor with Time-TBD, extras-only mode & 12-hour controls
      │       └── FloorActionView.tsx  # Mobile Floor Action Hub (Downpayment Radar & Tonight's Defrost Roster)
      ├── screens/
      │   ├── LoginScreen.tsx          # Shift login with API switcher pill & 1-tap demo presets
      │   ├── OrdersScreen.tsx         # Date-filtered two-tier Master Directory + Floor Action switcher
      │   ├── PosScreen.tsx            # AI POS with extras-only mode, Time-TBD & AM/PM controls
      │   └── DrawerScreen.tsx         # 2-Hop Cash Custody & Tri-Modal Settlement Hub
      ├── hooks/
      │   ├── useOrders.ts             # Directory/details plus payment add/void and lifecycle mutations
      │   ├── useFloorAction.ts        # Tomorrow's defrost roster and seven-day follow-up queries
      │   ├── usePos.ts                # Catalog, inventory balances, screenshot parser & order creation
      │   └── useManifest.ts           # Rider/Pickup/Lalamove settlements & 2-Hop QR custody mutations
      └── utils/
          ├── deliveryDateWarnings.ts  # Timezone-aware date helpers and quick-fix utilities for Asia/Manila
          ├── messengerTemplates.ts    # Taglish Messenger receipts, defrost list generator & downpayment reminders
          ├── messengerTextParser.ts   # Client-side heuristic parser for pasted Messenger text
          └── similarityHelper.ts      # Multi-factor composite matching engine & placeholder phone bouncer
  ```

### 2026-10-30 Operational Parity Contract

* **Parser entry point:** Web and Mobile forms import `parseChatText` from `src/utils/chatParser.ts`. Keep payment-method, CP #1/#2, delivery, date/time, event, special-request/freebie, and footer rules synchronized in both `messengerTextParser.ts` implementations.
* **Settlement arithmetic:** Delivery balance is operationally zero after the store net is fully remitted under `Settled`, or under `InStaffDrawer` with sufficient rider remittance. The delivery fee is shown separately as `RiderFeeSettledAtDoor`; never reintroduce it as customer debt. A custody banner additionally requires a positive balance.
* **Philippine date boundary:** Upcoming/Today/Tomorrow/Past comparisons use `Asia/Manila` calendar keys. Zero-DP active bookings stay in operational views and daily sheets with explicit confirmation warnings.
* **Hop 1 parity:** Cash, Rider GCash, Direct GCash, and Bank Transfer are supported. Mobile displays the native `/qr-settle/{token}` QR and a target schedule/Past Shift badge on every remittance card.
* **Rider assignment:** Delivery dossiers and edit forms call `/api/logistics/assign-rider`, permit registered or custom names, and invalidate order, schedules, manifest, and logistics caches.
* **Audit normalization:** Add-Ons, Remarks, Delivery Address, and Landmark must be trimmed and normalized to `""` before update comparisons so null/blank transitions do not create phantom audit entries.
* **Data safety:** `QaDataSeeder` is opt-in only through `EnableQaDataSeeder=true`; do not enable it during routine builds, restarts, or operational support.

### 2026-11-05 Digital Custody and Paste-Math Contract

* **Physical drawer integrity:** `HeldByStaffAmount` contains physical cash only. Full Bank Transfer/Direct GCash/GCash/Maya payments use `AwaitingOwnerDigitalVerification` plus `DigitalTransferMethod`, `DigitalTransferAmount`, and `DigitalReferenceNote`; the physical drawer KPI must exclude them.
* **Two-hop digital close:** Staff log the transfer and required reference in Hop 1 without a rider QR. The Owner verifies the credited account amount in Hop 2. Split payments display and verify physical cash separately from their digital portion. The custody revert action remains enabled in both modes.
* **Rider fee payout:** For a full direct-to-Owner digital Delivery payment with `DeliveryFee > 0`, show the Owner reminder to send that fee to the assigned rider through GCash in Hop 1, Hop 2, and dossier views.
* **Rider-name hygiene:** Bank/wallet/channel names must never auto-register as riders. Existing `Bdo` is made inactive only; records are never purged.
* **Paste reset:** A new Messenger paste clears the prior cart, discount, delivery fee, downpayment, and mismatch alert before applying the parsed draft.
* **No inferred discounts:** Only explicit Discount or `Less 2k` / `Less 2,000` / `No Freebies` text may set a discount. Preserve raw chat Total Balance as nullable `parsedTotalBalance` and require an explicit user action for either mismatch direction.
* **Schema safety:** Any future order columns must follow the existing idempotent `IF COL_LENGTH(...) IS NULL ALTER TABLE ...` startup pattern in `Program.cs`. Never use purge, drop, truncate, or destructive reset scripts against operational data.

### 2026-11-06 Operations Integrity Contract

* **Dated drafts:** Upcoming includes non-cancelled valid targets (year 2025+) dated today/future even when `IsDraft`; Drafts continues to include all drafts. Web Orders must retain both the desktop seven-column table and the `< md` card layout.
* **Schedule wall-clock rule:** Never call `ToUniversalTime`, convert from UTC, or add eight hours to target/departure/Tahi/Salang timestamps. Treat them as Philippine `DateTimeKind.Unspecified`, anchor override clock values to the target date, and preserve manual Tahi/Salang when Departure changes. Auto-computation is explicit; freezer-size substitution may still auto-adjust.
* **Dossier payments:** `POST /api/orders/{id}/payments` must append `PaymentLog`, set `RecordedBy`, update `Order.Downpayment`, derive remaining balance, and append the full `[Payment Recorded]` audit entry. Ordinary partial payments stay `Uncollected`; they must never create `InStaffDrawer`. Both dossier clients invalidate detail, directory, and audit queries.
* **Belly freebies:** 2/3kg receive Sarsa+Dinuguan, 4kg Sarsa+Puto, and 5kg Sarsa+Pancit/Palabok. Staff may swap quantities/items at zero cost. Persist the Belly selection and note through `FreebiesConfigJson`/`FreebiesSummary`; keep Web/Mobile helpers and parsers synchronized.
* **Parser additions:** Preserve multiline addresses under `Pickup or Deliver`, accept `Letchon belly`, normalize `nov 7, / 12pm` to the current 2026 year, and strip emoji markers from FREEBIES lines while retaining the custom selection/note.
* **Rider deletion:** Only Owners may call `DELETE /api/riders/{id}`. Registry deletion must never mutate historical `DeliveryTrip.RiderName` or remove orders/trips. CMS add/delete actions invalidate `['riders']` immediately.
* **Repair safety:** Startup payment and schedule repair is update/append-only. Never delete operational payments, orders, customer data, audit logs, or schedules while reconciling cached state.

### 2026-11-13 Expense Ledger and Accountant Isolation Contract

* **Accountant is expense-only:** `Accountant` may access only `/expenses` and `[Authorize(Roles = "Owner,Accountant")]` expense CRUD, summary, and auto-reclassification endpoints. Orders, schedules, logistics, POS, manifests, daily sheets, CMS, operational dashboards, order counts, revenue, and profit reports are forbidden.
* **Payload redaction is the security boundary:** For an Accountant claim, `GrossRevenue`, `NetFoodRevenue`, `DeliveryFeeRevenue`, `DiscountTotal`, `GrossProfit`, `OperatingNetProfit`, and `NetCashFlowAfterOwnerOutflows` must be serialized as `null`. Hiding React cards is never an acceptable substitute.
* **Canonical mapping:** COGS is exactly Meat / Main Products and Ingredients & Freebies. OPEX is exactly Fuel, Packaging, Utilities, Labor, Rent, Equipment & Supplies, Taxes and Government Fees, Marketing, Staff Meal, and Others. `Owner / Non-Operating Outflow` is `NON_OP` and must not distort operating profit.
* **Server owns classification:** `ExpenseCategorizer` validates all categories and derives `CostType` on create, update, and reclassification. Evaluate packaging before meat so a belly box stays Packaging; manual frontend overrides apply only to the active entry row.
* **Philippine expense dates:** Persist `ExpenseDate` as a date-valued `DateTimeKind.Unspecified`. Do not apply UTC conversion or an eight-hour shift.
* **Math:** `Gross Profit = Net Food Revenue - COGS`; `Operating Net Profit = Net Food Revenue - COGS - OPEX`; `Net Cash Flow = Operating Net Profit - NON_OP`. Annual expense totals include operating and non-operating records; operating totals do not include `NON_OP`.
* **Additive data safety:** `ExpenseRecord` schema and the default Accountant account are installed idempotently in `Program.cs`. October's compiled seed is occurrence-aware and never deletes user data. The retired 17-row November fixture is removed only when `EncodedBy == "System QA Seed"`; every user-entered November row remains untouched.
* **Primary files:** `ExpenseRecord.cs`, `ExpenseDtos.cs`, `ExpenseCategorizer.cs`, `ExpensesController.cs`, `ExpensesPage.tsx`, `expenseCategorizer.ts`, and `expenseCategorizer.test.ts`. Keep frontend/backend keyword behavior aligned.
* **Verification:** Stop the old process on port 5199 before the final API run, then require `dotnet build LechonSystem.Api`, `npm --prefix lechon-system-web run build`, mobile `npx tsc --noEmit`, `npm --prefix lechon-system-mobile run lint`, and `node --experimental-strip-types --test lechon-system-web/src/utils/__tests__/expenseCategorizer.test.ts` to pass.

### 2026-11-15 Daily Operations Integrity Contract

* **DP tracker truth:** Successful, non-voided advance installments with positive amounts contribute to remittance counts, including paid drafts. Confirmed legacy orders can use the positive cached DP fallback. Draft or date-TBD rows appear after scheduled events.
* **Prep shifts:** The eight Freebies/Prep cards expose `TotalCount`, `MorningCount`, and `AfternoonCount`. Effective needed times before `12:31:00` are AM; all later or unscheduled contributions are PM; the two shift counts must always sum to total. Both pills must remain visible in clean 4K export.
* **Inventory completion:** `DeductOrderStockIfCompletedAsync` is the single idempotent StockOut path. Aggregate `FulfilledItemCategoryId ?? ItemCategoryId`, identify rows by order/category, exclude completed/posted orders from Locked (14D), and never display negative physical stock. Startup reconciles qualifying orders since `2026-10-27` without deleting orders, customers, reservations, or ledger history.
* **Schedule anchoring:** Keep the schedule target aligned with the event date. Preserve manual hours and overnight cooking offsets, including a Lalamove pickup explicitly stored on the preceding date.
* **Tablet clocks:** Kitchen, Rider, and Freebies time columns remain non-wrapping, padded, at least 96px wide, and enclosed in horizontal overflow containers.
* **POS completion state:** Successful Web/Mobile creation keeps the success reference visible but clears Messenger paste state, cart, and all fields. Exact customer name + phone + event date + item-summary matches use `⚠️ ORDER ALREADY SAVED IN SYSTEM (#ref)` and explain that resubmission is only for a separate booking.
* **October ledger:** `October2026ExpenseSeed` contains exactly 341 rows with COGS `₱245,677.00`, OPEX `₱395,543.00`, and total `₱641,220.00`. Paper Plate row 89 maps quantity/unit to `15` / `by 24 pcs`; Dalandan row 112 defaults blank payment to Cash. November remains unseeded.
* **Development fixtures:** `November15QaDataSeed` is Development-only and idempotently creates `111526-901`, `111526-902`, and the 3:30 PM Staff Meryenda request. Never run these fixtures in Production.

### 2026-11-25 Kitchen Capacity and Dispatch Contract

* **Kitchen rows and Rider cash** Each whole head gets its own schedule row keyed by `(OrderItemId, UnitIndex)`. Preserve independent manual clocks during quantity and event edits. Belly remains a quantity-bearing line. Rider collection and delivery fees are grouped by `OrderId`, with ordered quantities counted once per item line.
* **Pits and calendar** Carmona defaults to 14 pits and Silang starts inactive. Follow the Capacity V2 rules below for pit sharing, clock-labeled slots, and concurrent occupancy.
* **Save authorization** Both clients display `/api/kitchen-capacity/evaluate` results. The API remains authoritative. Above the safe limit, an authenticated Owner must explicitly approve squeeze or force-book, and the save records the approval and reason in `OrderAuditLog`.
* **Dossier promo totals** Show the saved promo allocation when available and fall back to the catalog by package code. Keep Fried Chicken, Shanghai, and Bopis visible whenever they are included in the allocation.
* **Development QA** `November25QaDataSeed` inserts `112626-901`, `112626-902`, `122426-910`, and `122426-911` when absent. These fixtures add 13 pits to Dec 24 Batch 2. Existing bookings, including the older December promo fixture, also consume pits. Startup schedule repair runs in Development and Production and appends missing whole heads without changing their existing manual clocks.

### 2026-11-26 Web Sign-In and Split Moto Rider Contract

* **Web session bootstrap** Check the stored JWT and expiry before rendering protected routes. Clear stale credentials, route directly to `/login`, and defer authenticated modules and queries. Login and public QR actions remain available without a staff session.
* **Dispatch layout and assignment** Departure / Pickup wraps within its column and whole-head badges retain a single line. For delivery orders with two or more whole heads, the order identifies the lead and backup while individual schedule rows identify the carrier for each head.
* **Single collector** The lead rider collects the whole balance and remits the balance less `DeliveryFee`. Backup riders collect ₱0. Keep a single Rider Sheet and Manifest collection row per order.
* **Backup ride expense** The backup fee is a store-shouldered Labor expense. Hop 1 posts it by default in the custody transaction and stores `SupportRiderExpenseId`. Leave that link intact for subsequent custody reversals and re-settlements.
* **Development fixture** `112626-903` has three M heads with Adrianne as lead and Randy as backup. Verify ₱33,600 collected, ₱500 lead fee, ₱33,100 net remittance, and one ₱500 expense after Hop 1 and re-settlement of a QA clone.

### 2026-12-01 Kitchen Capacity and Dispatch V2

* **Occupancy** An automatic roast starts at `RiderDepartureTime - 30 minutes - CookMinutes` using its effective cooking category. The pit becomes available as soon as roasting finishes.
* **Fire load** The Dispatch Planner shows hourly and half-hourly fire load from 3 AM to 8 PM. Booking anchors are 7 AM, 10 AM, 2 PM, and 5 PM, plus 8 PM on December 24 and 31. December 25 retains its noon notice. A slot popover details direct orders, shared bellies, and heavyweight spillover.
* **Authorization** Set `EarliestSalangTime` and `AllowBellyPiggybackOnSmallMedium` per branch in the Owner CMS. The default floor is 3:00 AM. The API blocks Staff below the floor and requires explicit Owner VIP approval, recorded in `OrderAuditLog`. Cross-batch collisions show the overlap, projected load, and fit sizes as booking advice.
* **Dispatch and directory** Keep heavyweight badges inside the Size column with per-head pills below. Use the same badge artwork in the 4K export and show the daily counts on the board. Apply the Jumbo / S. Jumbo directory chip together with the active filters.
* **Development QA** `December01CapacityV2QaSeed` inserts `120326-920` and `123126-920` only when absent. The smoke script checks pit sharing, spillover, exact turnaround, delivery travel time, Staff and Owner authorization, and the December Option 2 Shanghai count. Use additive schema changes and insert-only fixtures.

### 2026-12-01 Freelance Rider Shortages and List Performance

* **Drawer custody** Keep the read-only expected net remittance separate from the actual counted cash and rider name. Persist actual cash in `HeldByStaffAmount`; capture the signed variance and optional note on the order. Hop 2 counts the actual cash, including a valid ₱0. Keep pending digital credit separate from physical drawer cash.
* **Rider debt** A negative variance is recoverable from the rider who remitted. The customer balance remains settled through Hop 2. Owner and Cashier can collect via `/api/logistics/rider-shortages/{orderId}/collect`. Keep recovery attribution and notes in the immutable order audit. Custody reversal clears the variance and its collection fields.
* **List reads** Keep the directory projection narrow. Return the normalized freebies summary on list reads and fetch the full configuration, payment logs, and audit history through per-order routes. Keep the no-tracking logistics projections and JSON compression enabled.
* **Rendering** Web Orders starts at 30 rows and resets on filter changes. Mobile Orders starts at 20 and all Mobile Drawer streams start at 25. Keep the memoized cards, 200 ms search debounce, and query freshness of 30 seconds for Orders and 25 for Drawer. Preserve visited screens on bottom-tab switches and invalidate affected lists after mutations.

### 2026-12-02 Dispatch, Sales Attribution, and Cash Downpayments

* **Local database** Read `LechonSystem.Api/appsettings.Development.json` and verify the SQL Server host is local before issuing any restore command. The December 2 snapshot is `C:\temp\yumi_live_dec02.bak`. Keep `SeedQaFixtures: false` on the live mirror. Fixed-date fixtures run only in Development with the toggle enabled.
* **Advisory pit sharing** Use saved Salang and departure clocks for same-slot pairings and leave those clocks as booked. Each XXS–M head can host one belly when its branch allows sharing. Use the same priority and pair metadata for the kitchen roster, slot breakdown, and 4K export.
* **Sales attribution** Web and Mobile expose roster chips at POS, Edit Order, and Order Details. Owner manages the roster from Settings CMS. Persist canonical roster names and audit changes. Group blank attribution under `Unassigned / Direct` in Report 3 and CSV.
* **Counter custody** Cash downpayment custody applies across booking sources. Keep store-counter custody beside the original booking source in the DP & Walk-In Tracker and include unremitted Cash in the held-by-staff total.

### 2026-12-03 Order Editing, Follow-Ups, and Smart Capacity

* **Edit hydration** Hydrate the exact edit snapshot in both clients. Treat promo, whole quantity, distance, fulfillment, and schedule changes as explicit user actions. A plain open and save preserves the stored discount, delivery fee, departure, promo/freebies, and draft flags without adding an order-update audit entry.
* **Dispatch** Show one row for scheduled extras-only orders and count only whole heads and belly units in the roast footer. Keep the dated needs-attention panel outside the 4K capture and print layout. Completing an order refreshes both dispatch and capacity.
* **Follow-ups** Use Philippine today through day 7, inclusive. Surface dated drafts, Time TBD, missing Delivery/Lalamove addresses, and eligible unpaid deposits. The No DP predicate requires positive total and balance, no positive downpayment, and a non-VIP customer.
* **Smart capacity** Simulate exact overlapping roast windows at each booking anchor. Weekends and December 24/31 can suggest a feasible anchor or reuse a pit at the previous roast's CookFinish. Keep delivery travel time when applying a suggestion. Regular weekdays retain the standard capacity and earliest-Salang checks.

### 2026-12-03 Interactive Steel-Pole Belly Piggyback Pairing

* **Strict `±30m` Steel-Pole Physics** Single Source of Truth `KitchenPiggybackMatcher`: only `XXS`/`XS`/`S`/`M` whole heads host at most 1 Belly (`2–5kg`). `SyncedSalang = min(HostBaseSalang, BellyBaseSalang)` with identical synced `Tahi`. `HostExact` (`0 <= diff <= 30m`) keeps Host untouched (`0m`); `HostEarly` (`-30m <= diff < 0`) pulls Host `1–30m` early and flags Host `MOD`. Server rejects `|diff| > 30m` and `< 03:00` Earliest Salang with `400 Bad Request` unless Host already holds approved early Salang. `BellyPullOffTime = SyncedSalang + BellyCookMinutes`.
* **Multi-Belly Splitting vs Rider View** Multi-quantity Belly items split into individual `Belly 1/N` Kitchen View schedule rows while `Rider View (Cash Splits)` keeps strictly 1 financial row per order (`groupRiderRoster` `headTotal: 1`). `TOTAL ROASTS / HEADS` counts each whole head and individual belly unit while excluding Non-Lechon rows.
* **Lock/Unlock Persistence & Resilience** `PiggybackPoleLinks` (`Original*` clocks & `Original*IsManualOverride`) and `PiggybackStandaloneBellies` persist cleanly (`POST/DELETE /api/schedules/piggyback-links`, `POST /api/schedules/piggyback-standalone`). `DELETE` restores exact baseline clocks and `MOD` state. Order edits (`>30m` drift or Host upgrade `>M`), cancellations, and manual schedule overrides reconcile/unlink stale poles automatically, always acquiring `KitchenCapacitySchema.LockAsync` before `SplitRiderSchema.LockOrderAsync`.
* **14-Pit Capacity Priority & Interval Guard** Evaluate Locked Poles first (`lockedPoleItems`, `SyncedSalang` in Hourly Fire-Load Strip), Explicit Standalone Bellies second (`standaloneBellies`), and Unlinked Bellies third only within strict `±30m` of an unused `≤M` Host (`piggybackedItems`). Scope `LoadWorkload` strictly to `KitchenDate` within `[from, through]` so next-day pickups/deliveries never leak onto prior-day fire-load strips, and guard `ResolveStart` against negative or `> min(480m, cookMinutes + 120m)` stale `SalangStartTime` spans. Keep `SynchronizeItemSchedulesAsync` and `AnchorClockToTargetDate` consistent across AM/PM edits. Preserve existing live-mirror rows and always test destructive/stateful writes in an isolated clone DB (`LechonSystemDb_SteelPoleQA`) rather than `LechonSystemDb`.

