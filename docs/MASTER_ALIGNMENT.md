\*\*

# Master Business Operations & System Alignment Document

Project: Lechon Order & Inventory Management System

Location: Cavite, Philippines

Architecture Phase: Phase 5 (Advanced Logistics & Cash Reconciliation)

### December 22 Isolated Shift & Tahi Planner (Daily Dispatch)

- **Strictly Isolated Dispatch Crew & Shift Roster (`DispatchCrewMembers`, `DailyShiftSettings`, `DailyShiftBlocks`, `DailyShiftAssignments`):** Lightweight dispatch-only tables (zero wage, rate, biometrics, or payroll fields) keep zero schema or naming collision with Payroll while leaving Live Kitchen Floor, TV Board, POS, and existing Daily Sheets tabs untouched.
- **Live `Taga-Tahi` Bottleneck Visualizer:** Extracts every scheduled non-cancelled timed roast (Charcoal + Peak Oven, including timed drafts with `(incl. N drafts)`) using effective `SyncedTahiTime ?? TahiStartTime` mapped to signed minute offsets relative to `ScheduleDate 00:00` PH time (`Prev 11 PM = -60`, avoiding midnight-wrap bugs). Compares hourly workload (`default 15m/whole`, `5m/belly`, editable per date) against scheduled `Taga-Tahi` headcount across overlapping shifts (`Idle`, `Unstaffed`, `Balanced`, `Tight >85%`, `Bottleneck >100%`), provides click-to-inspect `P#` queues, and summarizes wave Tahi windows (`7 AM`..`8 PM`) for `Taga-Chop` fillings prep.
- **Standardized 5-Station Shift Roster & Sharing:** Supports 1-click **2-Shift Peak Standard** (`Prev 11:00 PM – 9:00 AM` & `8:00 AM – 6:00/8:00 PM` with `8:00–9:00 AM` *Saluhan* overlap), **Copy From Date** (e.g., Dec 24 → Dec 31), automatic per-shift workload pills (Tahi load, peak pits/oven, freebies, orders to pack), 5 station lanes (`Taga-Chop`, `Taga-Tahi`, `Taga-Lechon [Pit 1–7 / Pit 8–14 / Oven]`, `Kitchen / Freebies`, `Taga-Pack`), instant inline crew creation/assignment, zero-peso Messenger GC text copy, Clean View, Print/PDF, and 4K PNG export.
- **Strict Role Guard:** Available exclusively to `Owner`, `Admin`, and `Manager` (`AppRoles.Dispatch`); hidden and returns `403 Forbidden` for `Cashier` (even with `canAssignRiders = true`) and `Accountant`.

### December 21 Shift sign-in and schedule checks

- Web expires stored shifts before opening the Dashboard using elapsed device time and the JWT's own lifetime. This gives clock-skewed tablets a full shift after sign-in. Legacy tokens get a 24-hour grace period beyond the JWT expiry before silent cleanup, and a server rejection of the active session still shows the sign-in message.
- Web and Mobile POS and Edit flag scheduled times from 11:00 PM through 4:59 AM and Delivery departures on an earlier calendar date. The 10 PM hour is a normal evening window. Time TBD skips the check. The quick fix flips the target on the same date and carries the departure offset forward. Staff can confirm an intentional overnight booking before saving.

### December 21 Draft-aware planning and rider assignment

- The defrost roster includes dated Whole Lechon and Belly from active drafts and bookings with zero downpayment. The fulfilled category and custom weight take precedence. Scheduled items follow their Philippine Tahi date. Dated orders without a Tahi clock appear on their delivery date with a **Time TBD** prep label. Web and Mobile mark draft rows **DRAFT** and append `(Draft)` in Messenger copy.
- Timed drafts create backward kitchen schedules and reserve wave and hourly pit capacity. The database startup repair fills missing schedules for existing timed drafts. Daily Sheets shows these orders in amber with **DRAFT** and, when a deposit is due, **NO DP**. Dated Time TBD drafts count toward calendar demand and appear in **Incomplete Drafts & Needs Attention** until they have concrete schedules. Freezer reservations begin at finalization. Live Floor, its tag and stage actions, and the TV Board use confirmed orders.
- Order Calendar includes dated drafts in Whole, Belly, size and order totals. Selected-day capacity shows exact remaining pits and Peak Oven openings. Time TBD drafts contribute to the day totals without consuming pits. Web and Mobile show the same counts. The 8 PM wave appears on Dec 24 and Dec 31. Dec 25 uses its four configured waves.
- Web **Slots** at `/slots` gives Owner, Admin, Manager and Cashier accounts a read-only day and month view. The aggregate capacity response omits order identity and financial data. Cashiers without rider assignment access can open **View Day Slots** from the calendar.
- Owner and Admin can grant a Cashier **Assign Riders (Daily Sheets & Logistics)** in Staff & Terminal Accounts. The API applies grants and revocations to the next request on an existing session. The Web sidebar updates on sign-in or window focus. Enabled Cashiers can select riders and use Clean View, Print/PDF and PNG export. Schedule changes and Live Floor require the existing staff permissions. Manifest financial totals remain restricted to Owner and Admin.

### December 18 Paid-in-Full Upgrade Re-Open, PH Audit Timestamps & Live Floor / TV Polish

- **Paid-in-Full Upgrade Balance Re-Open & Single Promo Pill:** Upgrading a previously paid-in-full order (`SettlementCustodyStatus == "Settled"`, e.g. `#121626-032`) to a higher `GrandTotal` via `PUT /api/orders/{id}` re-opens `SettlementCustodyStatus` to `"Uncollected"`, logs an audit note, preserves prior `PaymentLogs` and `IsDpRemittedToOwner` flags untouched, and exposes the true `BalanceDue = GrandTotal - EffectiveTotalPaid` across Dossier & Directory so **`+ Record Payment`** remains available. An idempotent startup repair (`OrderService.ReopenStaleSettledOrdersAsync`) heals stuck upgraded orders while leaving genuinely settled COD Delivery orders (where the rider retained `DeliveryFee` at the door) untouched. Web and Mobile dossiers deduplicate identical single-option promo/freebies pills (`Option 3 (Less ₱2k) • 1x Sarsa Only`).
- **Audit Log & Payment UTC → PH (`UTC+8`) Parity:** All audit, payment, and remittance timestamps stamp `DateTime.UtcNow` and serialize with explicit `DateTimeKind.Utc` (trailing `Z`). Web and Mobile share deterministic Hermes-safe `UTC+8` formatters (`philippineTimestamp.ts`) that normalize any timezone-less UTC strings to `Z` so Audit Logs, Payment History, and Remittances render exact Philippine time without an 8-hour lag.
- **Live View & TV Board Final Polish:** Pit Picker adds **`Actual Salang Start Time (PH)`** (default `Now`, `-5m/-10m/-15m/-30m` quick chips, editable PH `HH:mm` input, live `Fire Start → Est. Pull` preview, persisted via `salangActualStartedAtUtc` including whole-pole loads). TV Board adds a top-of-center **`🔔 READY TO PULL OFF FIRE`** strip, per-pit/oven **`🔔 COOKED — PULL NOW`** banners (naming specific overdue tags on shared poles), and a persisted **`🔊 Alarm: ON` / `🔇 Alarm: OFF`** Web Audio 3-note chime (fires immediately on `0:00` and repeats every 30s until pulled or muted). `DailySheetsPage` makes the top-left Yumi's Lechon logo link back to Dashboard (`/`).

### December 17 Kitchen Live View & Read-Only TV Board

- **Live Floor Station Tracking (`OrderItemSchedules` + `DailyFloorTagLocks`):** Tracks every roast unit across 6 active kitchen stations (`Queued`, `Tahi`, `WaitingForSalang`, `Salang`, `Packing`, `Finished`) plus `Out` with fixed charcoal pit occupancy (`1..14`, returning `409 Conflict` on cross-pole pit collision), Peak Oven roasting, 1-tap whole-pole loading (`applyToWholePole`), independent early Belly pull-offs, and step-back undo.
- **Locked `P#` + Rush `R#` Tagging:** Dispatch staff can lock today's chronological `P1..PN` physical pig tags so schedule edits never shift tag numbers; newly added rush orders lazily receive `R1, R2...`. Owner/Admin can unlock before peak operations.
- **Zero Financial Leakage & Custody Isolation:** Live Floor endpoints (`[Authorize(Roles = AppRoles.Dispatch)]`) omit all peso/money fields. Marking `'Out'` from Live Floor never alters `Order.RoutingStatus` or cash custody, while Logistics delivery/release completion automatically advances remaining floor schedules to `'Out'`.
- **Web Tablet Controller (`Live View`) & Full-Screen `📺 TV Board` (`/daily-sheets/tv`):** `/daily-sheets` adds a 3rd **`Live View`** mode (touch cards, Pit Picker modal, mini 14-pit bar, search/stage filters, 10s polling) alongside untouched `Edit Mode`/`Clean View`/`Print`/`4K PNG`, plus a sidebar-free read-only dark TV Board showing all 14 pits, Peak Oven, live pull countdowns, and multi-unit order sibling readiness.

### December 17 Mobile Slots tab (read-only capacity & calendar)

- `MainShell` adds a 4th bottom tab (`📋 Orders` | `📅 Slots` | `➕ New POS` | `👑 Drawer`) for `Owner`, `Admin`, `Manager`, and `Cashier` with visited-tab retention. `Accountant` remains isolated to the Web-only Expenses notice with Logout.
- `SlotsScreen` is strictly read-only with zero peso or money figures and zero order/schedule mutations. **Day Slots** shows PH date navigation, quick date chips (`Today`, `Tomorrow`, upcoming `Dec 24`, `Dec 25`, `Dec 31`), conditional multi-branch switcher, day volume counts (`Whole · Bellies · Drafts` and peak pit load), size-check filter pills (`All`, `XXS–M`, `L–XL`, `XXL–S. Jumbo`, `Belly 2–4kg`, `Belly 5kg` highlighting Peak Oven and 0-Extra-Pit belly fits even when charcoal pits are `FULL`), glanceable slot/wave cards, and a collapsible `Hourly Fire Load (3 AM – 8 PM)` grid.
- **Month** mirrors the Web Order Calendar (`GET /api/dashboard/order-calendar`) with monthly totals, `Peak` / `W` / `B` / `FULL` / `N Full` cells, inline slot status and size breakdowns, `View Day Slots →`, and `+ Book` / `+ Book This Date` handoffs that pre-fill `New POS` (`prefillSlot`) without resetting unrequested forms.

### December 16 finance operations

- In the Web Manifest and Mobile Drawer DP & Walk-In Tracker, the Owner can preview and mark unremitted advance installments and legacy deposits through an inclusive Philippine payment date. The preview splits cash and digital deposits. Each affected order keeps an audit entry.
- The digital DP banner counts all unverified digital installments. Only new deposits recorded by Admin, Manager, or Cashier produce the Owner notification. Mobile uses an optional OS notification and keeps POS entry and receipts free of blocking digital DP prompts.
- Owner and Accountant can paste receipt lines or separate description and amount columns in the Web Expense Ledger. The batch preview checks the receipt total and allows row edits before saving. The ledger starts in the current Philippine month, with a shortcut to the October 2026 import when the selected month is empty.
- Report 4 uses the Report 1 order cohort. Payment channels sum to store collections. Store collections plus rider-retained delivery fees give gross customer payments. Store collections plus rider-retained fees and outstanding balances, less overpayments, reconcile to sales.

### December 15 POS, pricing and split motorcycle deliveries

- Delivery orders with at least two whole lechons can use two motorcycle riders. Assign the backup in the Dossier, Drawer or Dispatch Planner. Kitchen View also lets Dispatch staff select a backup directly on the second of two heads once a lead is assigned. The order starts with one rider until staff make an explicit split.
- Owner, Admin and Manager can assign riders at order and head level. Timing, pole, oven and remarks edits remain available to Owner and Admin.
- The POS success dialog shows both balances and puts Messenger copy above the booking and close buttons. CMS retains Delivery Configuration and the Menu Categories & Price Matrix. Delivery rate saves preserve the stored legacy no-freebies discount.

### December 14 Pass 2 access and Manifest privacy

| Module | Roles |
| --- | --- |
| Dashboard, Orders, POS, Manifest and Mobile Drawer | Owner, Admin, Manager, Cashier |
| Logistics, Daily Sheets and Inventory | Owner, Admin, Manager |
| Daily Sheets schedule, pole, oven and remarks edits | Owner, Admin |
| Settings and Staff & Terminal Accounts | Owner, Admin |
| Expense Ledger | Owner, Accountant |
| Reports, Analytics and financial approvals | Owner |

- Manager has Daily Sheets viewing and exports and can assign riders and complete deliveries from Logistics. Cashier keeps the pricing, promo, rider, category, stock, capacity, customer, and Dashboard lookups used to book and edit orders.
- Manager and Cashier retain individual settlement records, filters, Hop 1, courier release, and dossiers. The aggregate custody and DP cards and custodian peso totals are visible to Owner and Admin. The individual ledger APIs carry item amounts so staff can reconcile an order.
- Admin can configure Settings and manage staff accounts. Owner accounts require an Owner for creation, edits, password resets, and activation changes. Self-deactivation is blocked.
- Order approval, payment voiding, Hop 2, digital and DP verification, capacity exceptions and price renegotiations require an Owner. Admin, Manager, and Cashier orders await Owner confirmation.
- Accountant lands on Web Expenses and receives null revenue and profit fields. Mobile shows the Web-only Expenses notice and Logout.

### December 14 Pass 1 operations

- The Freebies & Sides Prep Sheet uses six Philippine departure or pickup batches every day. The cutoffs are 9:01 AM, 11:01 AM, 12:01 PM, 2:01 PM, and 4:01 PM. Early pickups go into Batch 1, dated Time TBD orders go into Batch 6, and Store Paluto uses Time Needed. Clean View hides dishes with zero total when other dishes have demand. Multi-page images keep the totals on Page 1.
- The Order Calendar shows FULL when every departure slot is full and the count when only some slots are full. Selecting a date shows booking availability for each anchor or Peak wave and the oven load where enabled.
- The For Approval cards show departure or pickup, deposit and payment channel, balance, items, promo, and freebies. Confirm Order is an Owner action. New unverified digital deposits appear in the Owner's Web Dashboard and Mobile alerts with a link to DP & Walk-In Tracker.
- Customer confirmations, verification messages, and follow-ups omit internal Remarks. The Defrost list shows unit totals in its Whole Lechon and Belly headers on both clients.
- Kitchen Pits & Batches retains Roasting Branches and shows a read-only Schedule Rules Reference. Daily Sheets prepares the clean export only when Print / PDF or Save as Image is requested.

### Unified Date-Driven Promo Campaigns & Multi-Pig Split Promos

- **Date-Driven Promo Campaigns CMS:** `PromoPackages` adds nullable `StartDate` and `EndDate` (`date`) columns and `SeasonScope = "DateRange"` (requiring `StartDate <= EndDate` and clearing dates on non-`DateRange` scopes). `GET /api/promos/for-date` (and `GET /api/promos/resolve`) resolves active Whole Lechon offers in strict 4-tier priority: (1) Peak Dates (`Dec 24, 25, 31`: `DecemberPeak` + eligible `AllowOnPeakDates` packages), (2) Active `DateRange` covering the date + `AllDates`, (3) `DecemberRegular` (`Dec 1–23, 26–30`) + `AllDates`, and (4) `Regular` fallback + `AllDates`. All CMS writes—including `POST /api/promos/clone-campaign` for cloning a campaign into `DateRange` (e.g., January 2027) or `Regular` with unique codes and untouched sources—remain strictly `Owner`-only (`403 Forbidden` for Cashiers).
- **Unified POS & `Split Promo Per Pig`:** All dates (`Regular`, `DateRange`, `DecemberRegular`, `DecemberPeak`) use one CMS-driven Whole Lechon selector across Web and Mobile while keeping Lechon Belly freebies and `"Liver Sauce Only"` auto-swaps isolated. Orders with `2+` Whole Lechons offer `Same Promo for All` (default) or `Split Promo Per Pig`, allowing mixed packages with per-row pig counts, independent `Raw Innards` (`Walang Dinuguan`) toggles, and per-row `Customize / Swap` quotas (`rowSlotBudget = packageSlots * rowPigs - rowRawInnardsDeduction`). Split orders persist `PromoPackageCode = "MIXED_SPLIT"`, a combined `PromoPackageLabel`, `promoSplits[]`, `rawInnardsCount`, and root 10-dish sums inside `FreebiesConfigJson`.
- **Precy Reyes Math, Courtesy Discounts & Legacy Safety:** Mixing `1× Option 2 (Chicken + Dinuguan)` (`₱13,500`) and `1× Option 3 (Less ₱2,000, 1× Sarsa)` (`₱11,500`) aggregates to exact `8` side items (`2× Sarsa`, `1× Pancit`, `1× Palabok`, `1× Spaghetti`, `1× Puto`, `1× Fried Chicken`, `1× Dinuguan`). Auto-discount sums `row.pigCount * row.discountAmount` (`₱2,000`) while preserving manual courtesy discounts (`₱2,400`) on create and unchanged edit with zero ghost audit entries. Legacy orders (`PromoPackageCode == null`) and archived/out-of-scope promo codes hydrate cleanly for viewing, editing, and Prep Sheet aggregation across every calendar month.
- **Prep Sheet, Dossiers & Messenger Intake:** Prep Sheets (`SchedulingService` + `FreebiesPrepViewTab`) aggregate all 10 kitchen dishes plus `Raw Innards` bags across single-promo, `promoSplits`, and legacy orders on any calendar date, keeping `WholeFreebies` Sarsa separate from `NoFreebiesSarsaGuaranteed` and keeping cooked `Dinuguan` independent per split row. Kitchen View, Rider/Order Dossiers (Web & Mobile), and 4K PNG exports display per-split allocation pills and true combined totals. Web and Mobile use identical Messenger parsing rules for numbered multi-pig mixed lines (including `Chiken`/`Letson` variants and inline `Walang Dinuguan`) into `promoSplitHints`, auto-hydrating `Split Promo Per Pig` from the selected delivery date’s catalog and counting the split discount once.

### Peak-Day Belly Oven

- Owners manage the Oven in **Settings → Kitchen Pits & Batches**. Carmona starts enabled with 10 bellies per wave. Owners can set a capacity of 1–50. Dec 24, 25 and 31 share the existing departure waves.
- For 2–5 kg Lechon Belly, Kitchen Capacity fills charcoal using safe shared poles and free pits, then sends the overflow to the Oven. A manual station assignment takes priority. Whole Lechon uses charcoal and keeps the XXL Cashier limit. POS displays an Oven fit when the requested cart fits across stations.
- The Oven View groups bellies by departure wave and shows when to load each wave. Owners can move a row between stations or sync the wave to its earliest Salang. The Oven View supports Clean View, Print / PDF and 4K PNG. Rider View and Freebies & Prep include all orders.
- The schedule editor warns when an edited departure falls before Salang on the same date. An Owner can switch AM/PM in one click or confirm the earlier departure before saving.

### Peak departure waves, order repair, and encoding tally

- Dec 24 and Dec 31 use 7 AM, 10 AM, 2 PM, 5 PM and 8 PM waves. Dec 25 uses the first four and keeps its half-day notice. Use the Philippine departure or pickup clock (`RiderDepartureTime ?? TargetDeliveryTime`). The 7 AM wave covers departures before 10 AM, including pre-3 AM edge cases. The next boundaries are 10 AM, 2 PM, 5 PM and 8 PM, inclusive at the start of each wave. The last wave runs through midnight, beginning at 5 PM on Dec 25 and at 8 PM on Dec 24 and 31. Each wave has Carmona's own 14-pit budget. Automatic belly sharing stays within each range. A manual pole spanning a boundary keeps its members together. Its pit is counted in the host's wave or the lead belly's wave. The Fire Timeline shows physical overlaps for planning. Standard and Weekend bookings use the continuous fire interval.
- The POS accepts custom departure times. It keeps the 30-minute packaging buffer and the 3 AM Salang approval floor. An Owner must explicitly approve new Jumbo or S. Jumbo on a peak date. An unchanged existing booking keeps its size and approval.
- For NCM Marketing Corp #110726-008, select Whole / Belly Lechon and book one M at ₱12,700, 22–24 kg. Verify Dec 11 at 6 PM with 5 PM departure, ₱1,940 add-ons and discount, ₱250 delivery, ₱12,950 total, and ₱11,950 balance on the ₱1,000 deposit. Verify the Kitchen View roast and M freezer hold after saving.
- Master Orders **Created Today** on Web and **Created** on Mobile show orders encoded on the selected PH day, including drafts. The tally counts whole heads, bellies, and orders per assisted admin. Cancelled orders remain available in the Cancelled tab.

### Continuous Pit Release, Peak Freebies, and Order Calendar — December 9, 2026

- On Standard and Weekend days, capacity counts roasts from Salang until CookFinish. The 30-minute packaging allowance before departure stays in scheduling. A whole-and-belly pole clears with the host. A belly-only pole clears when its longest-cooking member finishes.
- Daily Sheets shows hourly and half-hourly fire load. Busy hours show drops, and each popover leads with pit clearances, two checkpoints, and departures that fit if a new roast starts in the open window. Limited and full booking anchors show the next usable wave. Web and Mobile POS use the same fire intervals.
- December 25 joins December 24 and 31 for peak freebies and CMS promo opt-ins. December 25 keeps the half-day kitchen notice and four standard anchors.
- The Dashboard header opens the Order Calendar. It shows active orders and dated drafts by Philippine delivery date, with `wholeSizeBreakdown` descending from S. Jumbo to XXS and `bellySizeBreakdown` ascending from 2kg to 5kg. Counts use `FulfilledItemCategoryId ?? ItemCategoryId`. The selected day shows remaining pits and links to Daily Sheets for authorized staff or Day Slots for other Cashiers.

### Dispatch Capacity Popover Polish

- The live capacity board is available above all three dispatch tabs. A matched order or pole in a popover shows its Kitchen View priorities. Clicking it closes the popover, opens Kitchen View, and scrolls to the first matching row. An amber spotlight marks the row or every member of the pole for 2.8 seconds.
- An hourly popover shows the exact peak time when it exceeds both 30-minute checkpoints. It includes the next pit clearance and the gap when available. The desktop hourly strip keeps all 18 pills on one line, and the Clearing orders toggle uses a subdued emerald style.
- Clean View, print, and PNG exports render without jump or spotlight attributes.

### Web Overcap Leveling Advisor

- Open an hourly or 30-minute fire-load popover above the branch pit limit to see up to four suggested fixes, with Kitchen `P#` badges and the projected load for that window.
- The advisor ranks steel-pole pairing first, including an Owner-only fourth belly, then checks 15-minute and 30-minute early Salang pulls. It keeps departure times fixed, respects the Salang floor, and tests the full fire timeline for new overloads or higher peaks in other overloaded hours.
- Select a suggestion to jump to the Kitchen row or pole. For windows several pits over capacity, recheck the board after each manual change because the projections use the current schedule.

### Same-Pole Schedule Editing & Dispatch Planner Safety Net

- **Unified Same-Pole `SyncedTahi` & `Tahi` Auto-Follow:** `KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync` and `SchedulingService.GetDailySheetsAsync` project one unified `SyncedTahiTime` and `SyncedSalangTime` across every member of an active Belly-Only Pole (Auto or Locked) or Locked `≤M + Belly` Pole, and `KitchenViewTab` displays the pole's synced times so two rows on the same pole never show mismatched `Tahi` or `Salang` clocks. Editing `Salang` in `InlineScheduleEditorModal` automatically shifts `Tahi` by the same delta until `Tahi` is edited manually.
- **Atomic `Shift entire {POLE X} together`:** When editing any pole member in `InlineScheduleEditorModal`, the **`Shift entire POLE together`** checkbox is checked by default (`(N bellies)` or `(Host + Belly)`), shifting `Tahi`/`Salang` across all pole members atomically (`PUT /api/schedules/items/{orderItemId}/override`), validating the branch `EarliestSalangTime` (`03:00 AM`) guard, updating locked `PiggybackPoleLinks` / `BellyPoleGroups` synced times without breaking the pole, and keeping `Remarks`, `Rider`, and `Departure / Pickup` scoped to the clicked row.
- **`↺ Reset to Auto Clock` & Session `↩ Undo`:** `POST /api/schedules/items/reset-auto` restores deterministic `Departure - 30m - CookTime` schedules (`IsManualOverride = false`, preserving `RiderDepartureTime`, `AssignedRiderName`, and `Remarks`, and re-syncing/reconciling locked poles) for either the clicked row or the entire pole when checked. `DailySheetsPage` maintains an Edit-Mode-only, date-scoped 15-step `↩ Undo` stack that restores exact affected row/pole snapshots via `restoreSnapshots` and never renders in Clean View, Print/PDF, or PNG exports.

### Zero-Pit Belly Slot Maximizer

- **Backend Physics (`KitchenCapacityService`):** Deterministically surfaces all safe (`0` extra pit, never Owner `4/4` squeeze) belly openings from two sources: unused `≤M` whole lechon heads (`WholeHostTip`, strict `0m` host shift, bookable `2–4kg` departures `HostSalang + 150m..+180m` and `5kg` departures `HostSalang + 165m..+195m`, respecting `AllowBellyPiggybackOnSmallMedium`) and open safe rooms on Belly-Only Poles / non-opted-out ungrouped single bellies (`BellyPoleRoom`, `< SafeBelliesPerPit`). Enforces `EarliestSalangTime` (`03:00 AM`) and a `5kg` +15m extension guard (`supports5Kg = false` whenever extending `CookFinish` pushes any minute past `TotalPits`).
- **Additive Capacity APIs:** `GET /api/kitchen-capacity/day` returns `zeroPitBellyOpenings` and `totalZeroPitBellySlots`; `POST /api/kitchen-capacity/evaluate` returns full-day un-capped `zeroPitBellySuggestions` (`safeDepartureWindowEnd`, `availableSlotCount`, `sourceSummary`) and explicit zero-pit fit confirmation (`isZeroPitBellyFit`, `zeroPitFitSourceLabel`, `zeroPitFitSalangTime`, `zeroPitFitDepartureWindowStart`/`End`) for Belly-Only carts across all day modes, suppressing false `CrossBatchCollisions` warnings on 0-extra-pit fits while preserving Whole-Lechon and pit-consuming Belly collision warnings.
- **Dispatch Planner & POS Parity:** `KitchenCapacityMonitor` renders **`🥩 +{N} Zero-Pit Belly Slots`** on tight/busy days (header pill + chronological popover with `P#` badges and click-to-jump spotlight) and a 1-line clickable zero-pit belly hint inside `FULL` hourly popovers, completely omitted in Clean View, Print/PDF, and PNG exports. Web (`KitchenCapacityGuard`) and Mobile (`KitchenCapacityField`) show an emerald-green **`✅ Fits at 0 Extra Pits`** banner + safe departure window helper when `isZeroPitBellyFit === true`, suppress false collision warnings, and display grouped count-aware 1-tap chips (6 closest unique departure times by default + `Show all {N} times ▾` toggle) applying both departure and delivery times together.

### Daily Dispatch Ops Polish & Multi-Belly Steel-Pole Grouping — December 6, 2026

- **Multi-Belly Steel-Pole Grouping (Auto 2–3 / Pit & Owner-Only 4/4 Squeeze):**
  - **Physics & Capacity Precedence:** Any Lechon Belly sizes (`2kg`–`5kg`) may share a Belly-Only Steel Pole. Standard safe capacity is `SafeBelliesPerPit = 3` (2–3 bellies = **1 pit total**), and Owner squeeze capacity is `MaxSqueezeBelliesPerPit = 4`. Auto-grouping NEVER exceeds `3` bellies/pole; adding a 4th belly strictly requires authenticated `Owner` role (`403 Forbidden` server-side for non-Owners; squeeze button hidden in UI for non-Owners). All members load together at `SyncedSalang = min(BaseSalang)` with matching `Tahi` shifts, strict `<= 30m` spread, `0m` late tolerance, earliest-Salang guard unless earliest member holds early approval, and **zero** per-row `PULL {Time}` badges (reserved exclusively for `≤M Whole + 1 Belly`). Deterministic precedence: **Priority 1** Locked `≤M + Belly` (`PiggybackPoleLinks`) -> **Priority 2** Locked Belly-Only Poles (`BellyPoleGroups` + `BellyPoleGroupMembers`) -> **Priority 3** Auto Belly-Only Poles (`2–3` bellies, non-destructive display sync, respecting `BellyAutoGroupOptOuts` & standalone flags) -> **Priority 4** Single Ungrouped Bellies.
  - **Schema, API & Self-Heal:** Additive SQL DDL in `PiggybackSchema.cs` creates `BellyPoleGroups`, `BellyPoleGroupMembers`, and `BellyAutoGroupOptOuts`. `SchedulesController` exposes `POST /api/schedules/belly-pole-groups`, `DELETE /api/schedules/belly-pole-groups/{groupId}`, `DELETE /api/schedules/belly-pole-groups/{groupId}/members/{bellyOrderId}/{bellyUnitIndex}`, and `POST /api/schedules/belly-auto-group-opt-out`. Shared `ResequencePoleLabelsAsync` sequences `POLE A..Z` across both tables. `CreatePiggybackPoleLinkAsync` supports atomic 1-click switching from a Belly-Only Pole onto a `≤M` Whole host, `Program.cs` startup repair exempts belly pole schedule IDs, and `KitchenCapacityService` emits one grouped pit entry per Belly-Only Pole from synced Salang to its latest member CookFinish.
  - **Kitchen UI & Atomic Export:** `dispatchRoster.ts` keeps 2–4 member `BellyPoleGroup` rows contiguous (`bellyPolePosition: first | middle | last`), `KitchenViewTab.tsx` frames multi-row poles with `┌─ / ├─▶ / └─▶` connectors and `data-export-group-key="belly-pole-{groupKey}"` (never split across multi-page PNG breaks), and `PolePairingControls.tsx` exposes `BellyPoleBadgeControl` (`🔗 POLE X · BELLY POLE (N/3)` / `(4/4 SQUEEZE)` / `↳ POLE X · SAME POLE`, Edit-only `AUTO` micro-tag) and a 2-section `Pair Steel Pole` picker hidden in Clean View.
- **Rider View Grand Total Redaction:** `RiderViewTab.tsx` omits the combined `TOTAL CASH TO COLLECT` footer figure across all modes (live Edit/View, Clean View / PNG export, and Print/PDF) while preserving all per-order financial columns (`PRICE`, `ADD-ONS`, `DEL FEE`, `DOWN PAYMENT`, `TO COLLECT`) and `TOTAL DELIVERIES: N`. Manifest (`/manifest`) and Owner dashboards are unaffected.
- **Pickup → Delivery Address Sanitization (`#120526-012` Fix):** Literal `"Store Pickup"` / `"Store Counter"` / `"Pickup"` placeholders are never preserved when converting Store Pickup → Delivery or Lalamove. Web (`fulfillmentAddress.ts`, `EditOrderForm.tsx`, `OrderForm.tsx`, `orderSchema.ts`), Mobile (`fulfillmentAddress.ts`, `EditOrderModal.tsx`, `PosScreen.tsx`), and Backend (`OrderAttention.cs`, `OrderService.cs`, `SchedulingService.cs`) strip placeholder strings for Delivery/Lalamove, preserve real addresses when switching between Delivery and Lalamove, clear rider/delivery fee cleanly when switching Delivery → Store Pickup, flag missing delivery addresses in `OrderAttention.IsMissingLocation`, and display `No address` (never `"Store Pickup"`) on Kitchen View and Rider View.
- **Smart Height-Based Multi-Page PNG Export (All 3 Dispatch Tabs):** `dispatchExportPagination.ts`, `ExportSheetsModal.tsx` (native `<dialog>`), and `DailySheetsPage.tsx` paginate offscreen `1920px` exports by measured rendered height against a Messenger-safe 4:3 landscape target (`1440px` CSS / `3840×2880` @ 2x). Short days download immediately as `Yumi-Lechon-{tab}-{date}-4K.png` with zero modals; multi-page days open the **Export Sheets** modal with **`Download All (Pages 1–N)`** (`450ms` stagger via direct Blob URL downloads, never `navigator.share`), individual **`Page 1..N`** fallback buttons (`Yumi-Lechon-{tab}-{date}-Page{i}of{N}.png`), and **`Save as 1 Single Long Image`**. Every exported page repeats the banner, bold `PAGE X OF N` badge, and `<thead>`; locked Steel-Pole Host + Belly pairs (`data-export-group-key="pole-{id}"`) are atomic and never split across page breaks; footers render only on the final page.
- **Freebies Clean-View Readability & Split-by-Day-Size Rule:** In Clean View / PNG export (`FreebiesPrepViewTab.tsx`), `0`-count summary cards are hidden (unless all categories are `0`), active cards wrap into a large high-contrast 2-row grid (`resolveCleanPrepGridCols`), and Section 2 roster typography/pills are enlarged. On multi-page days, Page 1 is a **Dedicated Big Totals Board ONLY** (`sectionMode="totals-only"`, `totalsBoardMode="dedicated-page"`) and Pages 2..N contain Section 2 Packing Roster rows ONLY; short days fit both sections on 1 PNG.
- **Kitchen Clean-View `SIZE` Cell Audit:** `KitchenViewTab.tsx` gates unlinked `🔗 Share Pit w/...` advisory hints with `!isClean` so Clean View / PNG exports render only compact size badges, head/belly index pills, and clean locked `POLE A..` pills.

### Manifest DP Installment Remittance, Freelance Net Remit & Mobile 5-Tap Freeze Invariants — November 23, 2026

- **Per-Payment-Installment Remittance Tracking:** Advance payments in `PaymentLogs` carry `IsRemittedToOwner`, `RemittedAt`, and `RemittedBy`. `GET /api/logistics/downpayments` surfaces all active non-voided advance booking payments with sequential installment indexing (`InstallmentIndex`/`InstallmentCount`, e.g. `Payment 1/3`, `Payment 2/3`) and chronological sorting. Hop 2 settlement payments (`OWNER_`, `QR_SETTLE_`, `SETTLE_`, `_ORDER_`) are strictly excluded. The Owner can mark individual installments remitted via `POST /api/logistics/downpayments/logs/{paymentLogId}/toggle-remittance`. When all non-voided advance logs for an order are remitted, `Order.IsRemittedToOwner` synchronizes to `true`; unremitting any log sets `Order.IsRemittedToOwner` to `false`. Order-level toggle `POST /api/logistics/downpayments/{orderId}/toggle-remittance` synchronizes all advance payment logs.
- **Multi-Channel Split Payment Attribution:** When an order has multiple advance payment methods across its active logs (e.g., GCash + Cash), Web and Mobile render the distinct `🔀 Split (GCash + Cash)` purple badge next to Downpayment / Store Paid across Order Details Modal, Order Dossier Modal, and Master Orders Directory, while preserving the true numeric downpayment total.
- **Freelance Drop Net Remittance Guarantee on Uncollected Drops:** In `LogisticsService.GetPendingSettlementDropsAsync`, uncollected freelance drops (`CustodyStatus == 'Uncollected'` or empty) always compute `NetRemittance = Math.Max(0m, TotalCollected - RiderFee)` rather than defaulting to `0m`. `HeldByStaffAmount = null` and `RiderRemittedAmount = null` are strictly enforced for uncollected drops in DB migrations, startup self-heal, rider assignments (`AssignRiderAsync`), and custody reverts (`RevertCustodyAsync`). Web (`ManifestPage.tsx`) and Mobile (`DrawerScreen.tsx`) apply `computeEffectiveNetRemittance` defense-in-depth so Hop 1 collection modals and summary cards display accurate expected net remittances.
- **Mobile Android 5-Tap Freeze Resolution & Windowed Pagination:** `DrawerScreen.tsx` prevents UI thread lockup on large downpayment datasets (300+ items) by introducing windowed pagination with `dpVisibleCount = 25`, loading additional items via `[ Load Next 25 ]`, and resetting to 25 upon tab/filter/search changes. The 4th tab pill counter strictly tracks `dpSummary.unremittedCount`, and the header counter renders `Showing {slice} of {filtered} • Total matching: {total}`. Downpayment card items are extracted into memoized `DownpaymentRowCard` (`React.memo`), `keyboardShouldPersistTaps="handled"` is configured on all ScrollViews, and expensive list filtering `useMemo` is tab-gated (`if (activeTab !== 'downpayments') return []`). Web `DownpaymentTrackerTab.tsx` implements progressive pagination (initial 30 rows, "Show 30 More", "Show All", reset on search/filter).
- **Non-Destructive QA Fixture Seeding (November 23, 2026):** Development-only fixture `November23QaDataSeed.cs` seeds `#112326-901` (Jason Canete - 3 installments: ₱1,500 GCash, ₱2,000 Cash, ₱3,000 Cash; downpayment ₱6,500; `Split (Cash + GCash)`) and `#112326-902` (Leah de Guzman - 1 active ₱1,000 GCash DP, 1 voided ₱500 Cash DP; Adrianne assigned freelance drop with ₱11,700 net remittance) idempotently without deleting historical data.

### December Promo Custom Swaps & Unicode Hardening — November 21, 2026

- **Preset plus custom mode** Every zero-discount December Regular or December Peak package offers a one-click preset and a slot-limited `Customize / Swap` mode across Sarsa, Pancit, Palabok, Spaghetti, Dinuguan, Bopis, Fried Chicken, Shanghai, Puto, and 1.5L Coke. The slot budget is the selected package's default item total multiplied by Whole Lechon quantity. Changing the selected package restores its defaults.
- **Persisted override contract:** A deliberately edited package allocation is stored in `FreebiesConfigJson` with `promoCustomized: true` and an explicit `promoCounts` dictionary containing all ten supported items. `PromoPackageCode` and the base `PromoPackageLabel` remain attached to the order. Preset selections omit/clear the marker so the current CMS package definition remains authoritative.
- **Prep precedence:** The Prep Sheet and Kitchen View use `promoCounts` whenever `promoCustomized` is true, including explicit zero quantities. Only orders without that marker fall back to `PromoPackage.IncludedItemsJson × Whole Lechon quantity`. Raw-innards handling still suppresses cooked Dinuguan, while Belly allocations and paid add-ons remain independent.
- **Belly paste atomicity:** Messenger `Liver Sauce Only`/`sarsa only` swaps are applied after cart hydration and protected from cart/signature synchronization. A 3kg Belly paste must persist as custom `2x Sarsa, 0x Dinuguan` through the visible slot card and submitted JSON.
- **Unicode schema and repair:** Promo display fields and `Orders.PromoPackageLabel` are explicitly Unicode in EF and startup DDL. Startup performs additive `ALTER COLUMN ... NVARCHAR` hardening and narrowly repairs corrupted `?2,000` labels/descriptions to the canonical `₱2,000` text without deleting or replacing any operational record.

### December Seasonal Promo CMS & Kitchen Prep Alignment — November 20, 2026

- **CMS-owned promo packages** `PromoPackages` supplies Regular, December Regular (Options 1–3), and December Peak (December 24, 25, and 31) offers. Each active package has a stable `Code`, display/group metadata, season scope, discount per Whole Lechon, an `IncludedItemsJson` kitchen-item dictionary, and Owner-controlled `AllowOnPeakDates`. Startup DDL and the 13 default records are additive and idempotent.
- **Date applicability** Web and Mobile POS resolve offers using the delivery date and the campaign priority described above. Option 3 applies `₱2,000 × assigned Whole Lechon quantity` through `Order.Discount` and retains one Sarsa/Liver Sauce per assigned pig.
- **Immutable order snapshots and compatibility:** `Orders.PromoPackageCode` and `Orders.PromoPackageLabel` snapshot the selected offer. Prep calculations use the saved split rows or resolve the single package by code and scale its included items by Whole Lechon quantity. Orders without a promo code continue through the unchanged legacy seven-freebie/Less-₱2k logic, and all Lechon Belly rules remain intact: 2/3kg Sarsa+Dinuguan, 4kg Sarsa+Puto, 5kg Sarsa+Pancit/Palabok/Spaghetti, two slots per belly, and one 5kg Bilao slot equals four Cokes.
- **December kitchen channels:** The Prep Sheet adds Fried Chicken, Shanghai, and Bopis with total, AM (`≤ 12:30 PM`), and PM (`12:31 PM+`) counts. These cards appear in December or whenever non-zero. Store Paluto can request the same dishes, and packing/kitchen rows display the exact promo snapshot plus per-item pills.
- **Messenger intake:** Web and Mobile parsers map explicit Option 1/2/3 and peak text to stable promo codes. A Belly instruction containing `Liver Sauce Only`, `sarsa only`, `palit sarsa`, or `replace pancit with sarsa` automatically consumes both Belly freebie slots as Sarsa (`2 × belly quantity`) and surfaces a verification notice; paid extra Sarsa remains a separate add-on.
- **Development fixtures:** `December2026PromoQaSeed` is Development-only, insert-only, and idempotent for reserved references `120526-901` through `120526-903` and `122426-901` through `122426-902`. Production receives the promo catalog but never the five QA orders. Startup and seeding must not purge orders, customers, inventory, payments, or expenses.

### Daily Operations Enhancements — November 13, 2026

- **Store Pickup Digital Transfers & Owner Hop 2 Digital Verification:** In `ManifestPage.tsx`, `PickupSettlementTab.tsx`, and mobile `DrawerScreen.tsx`, Store Pickup orders with pending non-cash payments (`pendingDigitalAmount > 0`, e.g. `#111326-901 Robin Evangelio` with ₱10,500 Direct GCash) render a prominent blue custody pill `🏦 Awaiting Digital Check (₱{amount} • {method})` and explicitly display the pending digital amount. The top blue KPI card (`🏦 Pending Owner Digital Check`) serves as an interactive toggle filter that unmasks pending digital orders even when physical drawer cash is ₱0. In both Web and Mobile, users with `role === 'Owner'` see `[ 👑 Verify Digital Deposit ]`. Native `window.confirm` and `Alert.alert` are replaced by dedicated styled modal cards (`VerifyDigitalDepositModal` on Web, React Native `<Modal>` on Mobile) detailing `#orderReference • customerName`, fulfillment type, payment channel, reference note, and large bold `₱Amount` with `[ Cancel ]` and `[ 👑 Confirm & Settle ]` buttons. Calling `POST /api/logistics/settlements/orders/{orderId}/verify-digital` records ledger payment logs and sets `BalanceDue = 0` via `Settled` custody WITHOUT mutating or inflating the advance booking `Order.Downpayment`. Mobile `👑 Drawer Handover` tab visibility invariant guarantees visibility whenever `physicalCashCount + pendingDigitalCount > 0` or `activeTab === 'hop2'`.
- **Downpayment & Walk-In Remittance Tracker Lifecycle & Search:** In `ManifestPage.tsx`, `DownpaymentTrackerTab.tsx`, and mobile `DrawerScreen.tsx`, the 4th manifest stream tab `💵 DP & Walk-In Tracker` defaults to the `[ ⏳ Unremitted (${count}) ]` queue. Marking an item remitted transitions it out of the unremitted queue into `[ ✅ Remitted to Owner ]`. The Web search bar remains visible and active across all 4 manifest tabs, updating its placeholder to `"Search customer, #order, phone, payment mode, encoder..."` on the DP Tracker tab and filtering rows case-insensitively across `customerName`, `orderReference`, `orderId`, `phoneNumber`, `downpaymentMethod`, `bookingSource`, and `encodedBy`. `Order.Downpayment` is strictly protected against inflation from final pickup/delivery collections; startup self-heal idempotently restores `#111326-901` downpayment to ₱2,200.
- **Past-Date / Wrong-Year Warning Banner & 1-Tap Year Fix:** In Web (`OrderForm.tsx`, `EditOrderForm.tsx`) and Mobile (`PosScreen.tsx`, `EditOrderModal.tsx`), selecting a delivery date earlier than today's Philippine date (`Asia/Manila`, UTC+8) displays a high-visibility amber/rose warning banner directly below the target date input: `⚠️ PAST DATE DETECTED: Selected date ({date}) is in the past! It will not appear in Upcoming or Tomorrow tabs.` If the entered year is earlier than the current Philippine year (e.g. `2025` instead of `2026`), a 1-tap `[ 📅 Fix Year to {currentYear} ]` button replaces the year component while strictly preserving month, day, and time, alongside a `[ 📅 Set to Today ]` button. Pre-submit confirmation guards (`window.confirm` on Web, `Alert.alert` on Mobile) intercept submissions of past dates.
- **POS Duplicate Order Radar Shared-Phone Clarification:** In `similarityHelper.ts`, `OrderForm.tsx`, `PosScreen.tsx`, and `EditOrderModal.tsx`, duplicate detection segregates true same-day duplicate orders from shared-phone contacts. When a same-day order matches ONLY by phone number and the customer name differs from the existing booking, the red alert is suppressed in favor of an amber informational notice: `ℹ️ SHARED PHONE NUMBER ON THIS DATE — Phone number {phone} is already used on Order #{ref} under a different customer name ("{name}" • {items}) for {date}. If this is a separate order using the same contact number, you may safely proceed.` The red `🚨 POSSIBLE DUPLICATE ORDER DETECTED!` banner and pre-submit confirmation modal are reserved strictly for genuine name or name+phone matches.
- **Non-Destructive QA Seeding (November 13, 2026):** Test records `#111326-901` (Robin Evangelio - Store Pickup ₱10,500 pending GCash), `#111326-902` (Bunso - Tirador - Store Pickup Shared Phone QA), and `#111326-903` (Johnmark Salipande - Walk-in Cash DP ₱4,000 Unremitted) are seeded idempotently via `SeedQaData_20261113.sql`. Scoped deletions preserve all 111 baseline customer orders (total 114 orders in `LechonSystemDb`). Startup reconciliation in `Program.cs` safeguards orders in `InStaffDrawer` with pending digital transfer amounts (`ISNULL(DigitalTransferAmount, 0) > 0`).
- **Mobile DP Tab Count & Web UI Polish:** In `DrawerScreen.tsx`, the `💵 DP & Walk-In Tracker` tab pill count references `dpSummary.unremittedCount` (tracking all unremitted cash and unverified digital booking DPs, preventing zero-count masking). The search placeholder dynamically adapts to `"Search customer, #order, phone, payment mode, encoder..."` when the DP Tracker is active. In `Sidebar.tsx`, navigation items render clean Lucide icons without redundant emojis (`"Expenses Ledger"`). In `ExpensesPage.tsx`, quick-add form grid columns enforce uniform `h-4` headers (with `rightBadge` for auto-category and unit-cost badges), `h-9` inputs/buttons, and `min-w-[1080px] overflow-x-auto`, ensuring baseline vertical alignment between inputs and `+ Add Expense`.

### Daily Operations Reliability — November 10, 2026

- **Freebies & Sides Prep Sheet (3rd Daily Sheet Tab):** `DailySheetsPage.tsx` integrates the third operational tab `"🎁 Freebies & Prep Sheet"` alongside Kitchen and Rider sheets. Backed by `FreebiesPrepViewTab.tsx`, it delivers a consolidated preparation view combining customer Whole Lechon freebies, Belly freebies, customer paid side-dish Add-Ons, and Store Paluto requests. Image export produces a direct 4K UHD download named `Yumi-Lechon-Freebies-Prep-${dateStr}-4K.png` without `navigator.share`.
- **Morning Aggregate Prep Board (8 Cards):** Section 1 of the Freebies & Sides Prep Sheet summarizes total preparation across the day into 8 high-contrast cards: `Sarsa (Liver Sauce)` (total tubs/bottles; guaranteed 1x Liver Sauce included even for whole lechons with "No Freebies / Less ₱2k"), `Pancit`, `Palabok`, `Spaghetti`, `Dinuguan (Cooked)` (automatically excluding orders requesting raw innards), `Puto`, `1.5L Coke` (including 4x 1.5L Coke per 5kg Belly Bilao Swap), and `🥩 Raw Innards (Hilaw)` bags (for whole lechon orders requesting `Walang Dinuguan`).
- **Chronological Packing & Prep Roster Table:** Section 2 renders a unified table sorted chronologically by `TimeNeeded` (`RiderDepartureTime ?? TargetDeliveryTime` for orders, `TargetTime` for Paluto requests) with columns for `TIME NEEDED`, `ORDER / RECIPIENT`, `TYPE / ITEM`, `FULFILLMENT / ROUTE`, `FREEBIES & SIDES TO PACK (CHECKLIST)` (with distinct visual pills for No Freebies 1x Sarsa, Raw Innards, Bilao Swaps, Paid Add-Ons, and Paluto), and `REMARKS / SPECIAL REQUESTS` (sanitized with `sanitizeMojibake`). Unconfirmed `⏳ TIME TBD` orders group under a bottom divider.
- **Store Paluto / Extra Kitchen Prep Segregation:** `KitchenPrepRequest` allows kitchen staff and coordinators to prepare side dishes and freebies for Staff Meryenda, Owner / Family Lunch, VIP Gifts, and Store Buffer via `StorePalutoModal.tsx`. It persists in `KitchenPrepRequests` table without creating customer order numbers, inflating cash balances, or distorting sales revenue. Endpoints: `GET /api/schedules/freebies-prep`, `POST /api/schedules/prep-requests`, and `DELETE /api/schedules/prep-requests/{id}`.
- **Reactive Messenger balance reconciliation:** Web and Mobile retain the pasted `parsedTotalBalance`, but compare it against the current live cart balance after catalog pricing, Less-2k/freebie opt-out discounts, delivery fee, and downpayment have settled. Matching rounded values hide the warning automatically; genuine mismatches always show the live balance and live absolute difference.
- **Richard Hernandez template compatibility:** Both `messengerTextParser.ts` implementations accept optional `Selected Promo`, parenthetical `₱2K` label hints, `Delivery Address`, colonless `Date & Time` lines with slash-separated time ranges (using the range start), and paid annotations such as `5000(paid)`. Web and Mobile keep an identical regression fixture.
- **Newest-first manifest operations:** Every Drawer Handover, Freelance Rider, Store Pickup, and Lalamove list sorts by `TargetDeliveryTime DESC`, then order identifier descending. Mobile Drawer adds the same real-time customer/order/rider/address search, clear action, and `Showing X of Y` feedback as Web.
- **Independent Lalamove clocks:** `TargetDeliveryTime` remains the customer serving/arrival expectation while `RiderDepartureTime` is the courier pickup and kitchen anchor. Whenever a departure exists, Tahi, Salang, and packaging are calculated backward from it. Lalamove and Store Pickup never gain a rider-custody warning merely from routing; the warning requires positive physical cash held in an `InStaffDrawer` custody state.
- **Direct 4K PNG download:** Daily Sheets downloads `Yumi-Lechon-{activeTab}-{date}-4K.png` through a temporary blob URL. Staff can then choose Messenger's HD upload option.
- **Non-destructive mojibake repair:** API startup performs guarded, idempotent `UPDATE ... REPLACE(...)` repairs for the known gift and peso corruption in available order/schedule text columns; it never deletes or resets records. `sanitizeMojibake` provides a final Web/Mobile rendering boundary for gift, peso, en-dash, and em-dash artifacts in remarks and freebie displays.

### Daily Operations & Owner Reporting — November 4, 2026

- **Manifest Real-Time Multi-Field Search & In-Modal Order Dossier:** In `ManifestPage.tsx`, `PickupSettlementTab.tsx`, and `LalamoveSettlementTab.tsx`, cash reconciliation provides a real-time multi-field search input (`customerName`, `#orderId`, `riderName` / `No Rider`, `deliveryAddress` / landmark / remarks) with a responsive header counter (`Showing {filtered} of {total} drops/pickups/orders`) and a clear search CTA empty state. Clicking any `#OrderNumber` or customer name, or clicking `[ View Order ]` in Lalamove, triggers `<OrderDetailsModal />` (reusable slide-out customer dossier) without leaving `/manifest` or losing the active tab, search query, or scroll position. All actions (`Assign & Settle`, `Settle Drop`, `Collect at Counter`, `Remit` + `↺`) enforce a uniform aligned 152px bounding box (240px for Lalamove) preventing left/right staggered button misalignment. TanStack Query invalidation on payment logging or voiding refreshes `['manifest']`, `['order']`, `['orders']`, `['dashboard']`, and `['riders']` in real time.
- **Master Riders Auto-Registration:** When assigning a freelance rider by typing their name in Daily Sheets (`OverrideScheduleItemAsync`), Order updates (`UpdateOrderAsync`), or Logistics / Manifest settlement (`AssignRiderAsync`, `RiderSignQrSessionAsync`, `StaffValidateQrSessionAsync`), the backend invokes `RiderRegistrationHelper.EnsureRiderRegisteredAsync`. System keywords (`Unassigned`, `Store Pickup`, `Pickup`, `Lalamove`, `Lalamove Courier`, `Walk-in`, `None`, `TBD`, `-`) are blocked. Case-insensitive lookup inserts new active `Rider` entities or reactivates inactive records. Frontend mutations in Web and Mobile invalidate `['riders']` so dropdowns update instantly.
- **Kitchen Sheet Fulfillment Badges:** In `KitchenViewTab.tsx`, Store Pickup orders render a crisp `🏪 Store Pickup` badge (`bg-amber-50 text-amber-900 border border-amber-300 px-2 py-0.5 rounded text-xs font-bold inline-block`) in the `RIDER` column and fallback to `Store Counter` in `LOCATION` when empty. Lalamove orders render `📦 Lalamove` (`bg-orange-50 text-orange-800 border border-orange-300 px-2 py-0.5 rounded text-xs font-bold inline-block`). Regular deliveries continue displaying the assigned rider or `Unassigned`. Both clean screenshot and standard views render these badges with proportional column allocation.
- **4K UHD Daily Sheet Image Export:** `DailySheetsPage.tsx` rasterizes the clean sheet at 3840 pixels wide and at least 2160 pixels tall, with extra height for longer rosters and a white background.
- **"Papakatay" Butcher Slaughter & Procurement Calculator:** `GET /api/inventory/butcher-plan?startDate={start}&endDate={end}` computes upcoming Whole Lechon order requirements vs. physical freezer stock across all 9 Whole Lechon categories ordered ascending by weight (`XXS` through `S. Jumbo`). Stock upgrades (`FulfilledItemCategoryId`) and custom VIP weights (`OrderItemSchedule.CustomWeightDisplay`) are fully honored. The interactive `PapakatayPlannerModal` in `InventoryPage.tsx` features date window presets (`Tomorrow Only`, `Next 2 Days`, `Next 3 Days`, `Next 7 Days`, and custom pickers), editable `-` / `+` steppers for rush buffers, and a 1-click `[ 📋 Copy Papakatay List ]` generator that strictly formats **weight brackets only** (e.g. `• 3x 20-21kg`, omitting size names by default unless `[ ] Include size labels` is checked).
- **Dedicated Owner Reports (`/reports`):** The Owner-only Reports & Analytics module exposes three date-filtered views: Order Summary (status counts, gross revenue, average order value, and lechon-size sales), Admin Performance (orders assisted, sales generated, and completed/commission-ready counts), and Payment & Collection (gross sales, downpayments, handover collections, channel totals, and outstanding balances). `GET /api/reports/analytics` is protected by `[Authorize(Roles = "Owner")]`; the web route and sidebar entry are also Owner-gated.
- **Assisted-admin commission attribution:** `Orders.AssistedByAdmin` is a nullable `nvarchar(64)` operational field populated by Messenger intake or the collapsed `👤 + Assisted by Admin` POS control. Reports group active sales by `COALESCE(AssistedByAdmin, CreatedBy)`. The column is installed only by the idempotent `IF COL_LENGTH('Orders', 'AssistedByAdmin') IS NULL ALTER TABLE ...` startup guard and never by a destructive reset.
- **Manifest inclusion safeguard:** Every active Delivery dated on or before `PhilippineTime.Today` remains in Freelance Rider reconciliation when it has a customer balance or active `InStaffDrawer` custody, even when `DeliveryTrip`, `RiderName`, or both are missing. Unassigned rows show `⚠️ Unassigned Rider` and open Hop 1 with Rider Name entry expanded so the name is persisted with settlement.
- **Drawer-aware order truth:** `InStaffDrawer` suppresses every NO-DP warning, presents the held amount/channel instead of red customer debt, and renders the operational handover state as `Picked Up` for Store Pickup or `Delivered` for Delivery. Dossiers show the staff-collected split and `Customer Balance Due: ₱0 (Awaiting Owner Verification)`.
- **Digital Hop 2 verification:** When drawer custody uses GCash, ManualGCash, Maya, or Bank Transfer, the Owner speed bump verifies the transfer amount on the receiving phone and uses channel-specific close-order wording. Cash custody continues to require a physical envelope count.
- **Blank POS schedule default:** Web and Mobile order creation/reset/book-another flows begin with no delivery date or time. Confirmed submission is blocked with `⚠️ Please select a Delivery / Pickup Date before submitting.`; pasted Messenger forms may hydrate the parsed date automatically.
- **Messenger template parser contract:** Field splitting ignores punctuation inside parenthetical label hints. `Super Jumbo`, `SuperJumbo`, and `S Jumbo` map to `S. Jumbo`; separate DP amount/payment-method lines are supported; `(For Admin)` distance/charge markers are stripped; add-on container units (`bilao`, `tub`, `tray`, `order`, `pack`, `pcs`) do not pollute category matching; and `Assisted by Admin` hydrates commission attribution.

### Daily Operations Enhancements — October 31, 2026

- Messenger intake treats standalone `2kg`–`6kg` weights as Belly items, aggregates duplicate and multiplied weights, honors third-party courier language over the template's delivery choice, evaluates additive quoted prices, and reconciles catalog totals with an explicit Courtesy Discount. Belly culinary inclusion lines are retained as kitchen remarks.
- Payments may be recorded as two distinct channels. A cash/digital Hop 1 split settles the digital portion immediately and stores only the physical cash in `Orders.HeldByStaffAmount` for Hop 2. Voiding a settlement payment with a restored financial balance returns the order to `Uncollected` unless an active drawer holding still exists.
- Daily Sheet mutation is Owner-only at both the UI and `SchedulesController`; Cashiers retain date navigation, sheet switching, clean view, image export, and printing.
- `OrderItemSchedules.CustomWeightDisplay` is an operational pit target that persists independently of category price and inventory. It appears on Kitchen Sheets and defrost instructions, survives time rescheduling, and can be reset to the standard category range.
- `OrderItems.FulfilledItemCategoryId` is an internal stock/cooking substitution. Inventory reservation, defrost, category display, and cooking duration use the fulfilled category, while price and customer-facing receipts remain locked to the booked category. Internal dossiers expose the substitution audit badge.
- These nullable columns are installed only through idempotent `IF COL_LENGTH(...) IS NULL ALTER TABLE ...` startup guards. Existing records are never purged, truncated, dropped, or reset.

### Operational Corrections — October 29, 2026

- Order edit override: an Owner may edit or reschedule any existing order even after its original time has passed. A Cashier is blocked only when changing `TargetDeliveryTime` to a new past date/time; corrections to non-time fields remain allowed. When a changed target would leave `RiderDepartureTime` on a stale date or later than delivery, the backend preserves the prior lead time where possible and guarantees `RiderDepartureTime <= TargetDeliveryTime`.
- Flexible date intake: Web and Mobile normalize `YYYY-M-D` to strict `YYYY-MM-DD` before validation or ISO construction, so `2026-11-1` becomes `2026-11-01`. Edit screens keep the rider departure date synchronized with the target date and surface the API `message`, `title`, or Axios message instead of a generic 400.
- Messenger parser specificity: whole-lechon sizes are evaluated in descending specificity: `S. Jumbo`, `Jumbo`, `XXL`, `XL`, `XXS`, `XS`, `Large`, `Medium`, `Small`. In particular, `X-Large`, `X Large`, and `Extra Large` resolve to `XL` before standalone `Large`/`L`. Real Messenger labels such as Deliver/Delivery/Address/Location, compact Cp#/Contact#/Phone/Mobile, combined date ranges, paid DP annotations, and `with 7 freebies` are supported.
- Rider Sheet cash truth: the financial columns are `PRICE` (net lechon after discount), `ADD-ONS`, `DEL FEE`, `DOWN PAYMENT`, and `TO COLLECT`. `TO COLLECT` and the footer use `BalanceDue = max(0, LechonPrice + AddOnsTotal + DeliveryFee - Downpayment)`.
- Walk-in paper-folder signal: an order is Walk-In when `Source == "Walk-in"` (case-insensitive) or Customer/FB Name contains `(WI)`. The prominent `🚶 WALK-IN (WI)` / print `[WI • WALK-IN]` marker appears across Daily Sheets, Manifest, Orders/dossiers, Logistics, Dashboard, and Mobile order/owner/remittance views.
- Personal Facebook bookings use the violet `👤 PERSONAL FB` marker beside the customer in operational views and `[PERSONAL FB]` on Clean View and print sheets.
- Manifest scheduling: Freelance Rider, Store Pickup, and Lalamove tables show `DATE / SCHEDULE` immediately after the customer, with delivery date and time on separate lines. Settlement DTOs carry both target delivery and rider departure timestamps.
- Mobile-friendly image export: Daily Dispatch Planner provides `📸 Save as Image`, backed by the hidden clean-sheet renderer and `html-to-image` at UHD density on a white background. It exports the complete active Kitchen/Rider table without mobile clipping and always downloads `Yumi-Lechon-{activeTab}-{date}-4K.png`; native sharing is intentionally bypassed so Messenger cannot skip its HD upload toggle.
- Saved custom discount preservation: Hydration and form reset in `EditOrderForm.tsx` (Web) and `EditOrderModal.tsx` (Mobile) strictly preserve `order.discount`. The freebies mode watcher does not passively overwrite saved manual discounts upon opening. Freebie discount auto-calculation is strictly isolated to explicit user clicks of `[ 🚫 No Freebies ]` or `[ 🎁 Standard 7 Freebies ]`.
- Real user account attribution: User actions across the system stamp `FullName (@username)` (e.g. `Cristel May Alinas (@ishtel)`, `Robi Alinas (@alinas)`, `Store Cashier (@cashier)`) into `Order.CreatedBy`, `Order.OwnerConfirmedBy`, `OrderAuditLogs.ChangedBy`, `PaymentLog.VoidedBy`, and `SettlementQrSession.StaffValidatedBy`. Roles remain strictly for authorization policies. Empty diff comparisons for Add-Ons and Remarks are normalized to prevent false-positive audit logs.
- Daily Manifest upper date ceiling: Freelance Rider (`GetPendingSettlementDropsAsync`), Store Pickup (`GetPendingPickupSettlementsAsync`), and Lalamove Pre-Release (`GetPendingLalamoveSettlementsAsync`) enforce `o.TargetDeliveryTime.HasValue && o.TargetDeliveryTime.Value.Date <= PhilippineTime.Today`. Advance bookings (`> PhilippineTime.Today`) are excluded until their delivery date, preventing uncollected total inflation while preserving today's and past unsettled orders (Notebook Rule). VIP (`isTrustedCustomer`) and Walk-in markers are projected across all 3 settlement tabs.
- Multi-cashier custody breakdown in Staff Drawer: Items in `InStaffDrawer` track `StaffValidatedBy`. The `In Staff Drawer` scoreboard card in `ManifestPage.tsx` and mobile `DrawerScreen.tsx` presents interactive custodian breakdown pills (`[ All Custodians ]`, `[ 👤 {Name}: ₱{Amount} ({Count}) ]`) that filter the table and list views, with custody status badges displaying `🟡 In Drawer • Held by {heldByStaffName}`.
- Rider Assignment Audit Trail & Dossier Parity: Any assignment, change, or unassignment of an outsourced delivery rider (via Customer Dossier, Edit Order Form, Daily Dispatch Planner, or Logistics Command Center) immediately records an immutable `OrderAuditLog` entry (`ActionType = "Rider Updated"`, e.g., `Rider assigned: 'AL'`, `Rider changed from 'AL' to 'Aaron'`, `Rider unassigned (previously 'AL')`) and invalidates `['order']`, `['orders']`, `['daily-sheets']`, and `['logistics']` queries for real-time synchronization.
- WalkInBadge React 19 Explicit Props Invariant: `<WalkInBadge>` must NEVER spread objects containing `key` (`<WalkInBadge {...item} />` or `<WalkInBadge {...props} />`). Props must always be passed explicitly (`source={item.source} customerName={item.customerName} facebookName={item.facebookName}`), preventing React 19 JSX runtime key-spread exceptions.
- Official Messenger Template Multiline & Cart Add-Ons Parsing: High-precision parser with section-based multiline field gathering (advancing until next field label or divider), direct add-ons extraction with Tagalog/English word numbers (`dalawang`, `isang`, `tatlong`, etc.) and leading/trailing quantities directly into POS cart items (`items`), multi-pig orders (`2 Large and 1 Belly 3kg`), weight ranges (`25-27kg` -> `L`), belly weights (`[2-5]kg belly`), flexible date/times (`BEFORE 12PM` -> 11:30 AM, `10-10:30AM` -> 10:30 AM, `around 11am` -> 11:00 AM, `12nn`, `12mn`) with automatic `isTimeTbd` detection and noon normalization, distance KM extraction, and freebie swaps / prep instructions.

### 1. Core Philosophy & System Purpose

This system is not a Silicon Valley "Uber-style" startup app. It is a highly practical, custom-fit business tool designed to eliminate human error, automate tedious math, and protect the family’s operational sanity without forcing the staff to learn completely new, complicated workflows.

How the System Actually Helps the Real World:

- The Freezer Bouncer: Automatically checks digital ledger balances and locks in sizes, preventing the business from accidentally double-booking specific weight brackets.
- The Kitchen Clock: Automatically calculates exact prep times (Tahi, Salang) backward from the customer's target delivery time, removing manual math from the roasting floor.
- The Manifest Generator: Automates the generation of daily schedule sheets, allowing the admin to easily plan routes, assign riders, and take clean screenshots for Messenger Group Chats.
- The Assistant Manager (Dashboard): Acts as a time-sensitive trigger engine, surfacing orders to the staff only when it is exactly the right day to follow up with a customer.
- The Master Ledger & Audit Trails: Replaces the old Google Sheets with searchable, structured directories for both Orders and Inventory, acting as the absolute source of truth for the business owner.
- The Black Box Tracker (Audit Logs): Automatically logs an intelligent, chronological timeline of every manual edit made to an order, permanently ending the "who changed what?" guessing game.
- The "Flexible Cart, Locked Cash" Guard: Allows unlimited edits to items, locations, and prices to fix human errors, but mathematically locks cash receipts to prevent accounting leaks.
- The End-of-Day Cash Settle: Tracks granular, customer-by-customer remittances across physical cash, direct GCash, and rider GCash transfers to prevent revenue leakage.

### 2. Order Intake & Unified Reservation Rules

Orders arrive via Facebook Messenger or walk-ins. A size/weight is requested along with a strict target delivery time. The POS Form captures full operational data including Delivery Method, Delivery Address, Remarks, Add-Ons, Discount, and the Total Amount.

- UI Safeguard (Store Pickup): If the dispatcher selects "Store Pickup" as the Delivery Method, the frontend automatically forces the Delivery Fee to ₱0 and locks the input field to prevent clerical errors.
- Add-Ons Exemption: Add-ons (sauces, drinks) are captured as lightweight line items. They are explicitly excluded from the inventory ledger and kitchen backward-scheduling engines.

The system uses a Unified Order Ingestion Form powered by an intelligent state machine that handles three distinct customer scenarios:

- Scenario A: The Normal Reservation (Waiting for GCash)

- Action: Admin enters a ₱0 Downpayment and leaves the "Trusted Customer" toggle OFF.
- Result: The backend saves the inventory as PendingPayment. It waits silently until 4 days before delivery, when it triggers a Dashboard alert for the staff to follow up and collect the cash.

- Scenario B: The Instant Payer (Walk-in or Fast GCash)

- Action: Admin enters a Downpayment > ₱0 (e.g., ₱3,000) and leaves the toggle OFF.
- Result: The backend automatically bypasses the pending phase and instantly locks the physical inventory as Committed.

- Scenario C: The VIP "Trusted Customer" Exception

- Action: Admin enters a ₱0 Downpayment but flips the "Trusted Customer" toggle ON.
- Result: The backend ignores the zero-dollar balance and instantly locks the inventory as Committed based on trust. VIPs receive heavy visual emphasis (👑 Badges) across the Master Directory, Kitchen Kanban, Daily Manifest, and Reconciliation screens.

- Same-day and next-day orders that need follow-up receive an urgent countdown in the dashboard radar.

#### 2.5 POS Terminal Ergonomics & Layout Architecture

To prevent cashier fatigue and eliminate layout shift during rapid phone or Messenger order entry, the POS terminal implements a widescreen, two-column zero-scroll layout.

- Spatial Grouping & Cognitive Sequence:

- Column 1 (Who & Where): Groups Customer Identity, Contact Numbers, Delivery Method toggles, Timing, Address, and Operational Notes.
- Column 2 (What & Money): Groups the Unified Order Cart (roasts and dynamic add-ons) and the Real-Time Settlement Ledger.

- Unified Cart Architecture:

- Roasts (Whole Pigs / Bellies) and Add-Ons (Sauces / Extras) are consolidated into a single unified cart sequence.
- Subtotal reflects the aggregate price of roasts and add-ons before transit fees or discounts are applied.
- Bouncer isolation remains intact: Carcass items commit freezer inventory and generate roasting schedules, while add-ons are strictly financial line items ignored by kitchen queues.

- Real-Time Balance Due Calculation:

- The register prominently displays the live calculated "Balance Due at Handover":

- Balance Due = Grand Total - Downpayment Received

- A dynamic status badge indicates payment health:

- [PAID IN FULL] when Downpayment equals or exceeds Grand Total.
- [VIP: UNPAID COMMITTED] when Downpayment is ₱0 and the Trusted Customer toggle is active.
- [PENDING PAYMENT] when Downpayment is ₱0 for non-trusted customers.

- Interactive Store Pickup Safeguards:

- Switching to "Walk-in Store Pickup" immediately locks the Delivery Fee and Distance inputs to ₱0 and dynamically sets the address placeholder to store handover.
- Switching to "Delivery Routing" restores distance-based fee calculations and mandatory address inputs.

- Downpayment Quick-Select Presets & Top Routing Distance Ergonomics:

- **Downpayment Quick-Select Pills (`[ ₱0 ]` | `[ ₱1,000 ]` | `[ Full Paid ]`):** Both the Web POS (`OrderForm.tsx`) and Mobile POS (`PosScreen.tsx`) provide 3 compact quick-select pills beside the `Downpayment Received (₱)` input:
  - `[ ₱0 ]`: Sets `downpayment = 0`.
  - `[ ₱1,000 ]`: Sets `downpayment = grandTotal > 0 && grandTotal < 1000 ? grandTotal : 1000` (standard Yumi's Lechon booking deposit, capped at `grandTotal` for small add-on orders).
  - `[ Full Paid ]`: Sets `downpayment = grandTotal`.
- **Top Routing Distance Placement:** In both Web and Mobile POS terminals, `Est. Distance (KM)` is placed directly inside the top **Customer & Fulfillment Routing** section next to `Delivery Address` and above `Target Delivery Time` / `Rider Departure Time`. Entering distance immediately computes both the `RiderDepartureTime` (via the 6-tier distance ladder) and the suggested `DeliveryFee` (`Math.round((distanceKm * ratePerKm) + baseFare)`) before the cashier scrolls down to the cart or financial ledger.

- **Payment Governance — “Pa-void po” Separation of Duties:** Cashiers may append new payment transactions but cannot edit, delete, or void an existing `PaymentLog`. Only an authenticated `Owner` may void an active payment, and a mandatory reason is required. The original row remains permanently visible with `IsVoided`, `VoidedAt`, `VoidedBy`, and `VoidReason`; active paid totals are recomputed from non-voided successful logs, the balance due is restored, and an immutable `Payment Voided` entry is appended to `OrderAuditLogs`.

The POS and Logistics engines enforce strict boundary rules across three distinct fulfillment modes while preserving customer location data across all channels:

1. Delivery Routing (Fulfillment = 1):

- Standard road freight managed by the store's outsourced freelance motorcycle fleet.
- Address is mandatory; distance calculation and editable delivery fee inputs are active.
- Generates cash remittance and delivery fee payout rows on the Daily Manifest.

3. Walk-in Store Pickup (Fulfillment = 0):

- Customer collects the roast directly from the store counter.
- Address Retention Rule: The Delivery Address field remains fully enabled and editable. Staff capture customer addresses during intake to populate customer dossiers and support last-minute conversions from pickup to delivery.
- Fee Safeguards: Distance (KM) and Delivery Fee are strictly forced to 0 and locked to ₱0 to prevent accidental freight overcharges on store pickup tickets.
- Excluded from road dispatch planning and driver manifest reconciliations.

5. Third-Party Courier / Lalamove (Fulfillment = 2):

- Delivery arranged via on-demand third-party delivery apps where freight costs are shouldered directly by the customer.
- Delivery address remains open and mandatory for dispatch coordination.
- Distance and Delivery Fee inputs are strictly forced to 0 and locked to ₱0 (preventing erroneous delivery fees from appearing on the store receipt).
- Excluded from freelance driver batch dispatch and manifest cash remittance workflows.

#### 2.7 Two-Tier Draft Lifecycle Architecture & Production Quarantine

- **Tier 1 — Date-Less Draft Inquiry:** `IsDraft = true` and `TargetDeliveryTime = null`. These tentative quotes live only in `[ 📝 Drafts ]`, ordered by `UpdatedAt ?? CreatedAt`, and may omit venue and item size. The purple Draft control requires at least `CustomerName` or `FacebookName`; no freezer reservation or kitchen clock is created.
- **Tier 2 — Dated Incomplete Order:** `IsDraft = true` and `TargetDeliveryTime != null`. These records are intentionally included chronologically in `[ 📅 Upcoming ]` and rendered with an amber left border plus `[ ⚠️ Incomplete Draft ]`. Missing-detail tags identify `⚠️ Time TBD`, `⚠️ Venue TBD`, and `⚠️ Size TBD` without extra dossier queries.
- **Time TBD contract:** All Web/Mobile create and edit forms keep the event date active beside `[ 🕒 Time TBD ]`. Enabling it forces `IsDraft = true`, persists `TargetDeliveryTime` at local `12:00:00` for the selected date, sets `IsTimeTbd = true`, clears `RiderDepartureTime`, and suppresses all backward schedule generation. A concrete time must be supplied before finalization.
- **Master Directory slicing & 3-Tier Alert Badges:** `filterTab=drafts` is strictly `!IsCancelled && IsDraft` and therefore contains every dated and dateless draft. `filterTab=upcoming` is `!IsCancelled && TargetDeliveryTime != null && TargetDeliveryTime.Year >= 2025 && TargetDeliveryTime >= PhilippineTime.Today`, intentionally including dated incomplete drafts while excluding sentinel/dateless drafts. All Time also includes drafts. Search by customer, phone, or order reference applies inside the active slice.
  - *Tier 1 (Schedule/Logistics Gap - Soft Amber):* `isTimeTbd === true || !targetDeliveryTime || !deliveryAddress` -> `⏳ TIME TBD`.
  - *Tier 2 (Advance Deposit Follow-up - Soft Orange):* `downpayment === 0 && !isTrustedCustomer && balanceDue > 0 && daysUntilDelivery > 2` -> `⚠️ NO DP • PENDING DEPOSIT`.
  - *Tier 3 (Critical Urgent Follow-up - Crimson Pulse):* `downpayment === 0 && !isTrustedCustomer && balanceDue > 0 && daysUntilDelivery <= 2` -> `🚨 URGENT: NO DP (CONFIRM OR CANCEL)`.
- **Complete 4-Pill Operational Sub-Filter for `💵 Balance Due`:** `filterTab=balance-due` returns all active unpaid orders and provides 4 dedicated operational sub-filters:
  1. `[ ⚡ Due Today / Overdue ({count}) ]` (DEFAULT): Orders scheduled on/before today (`TargetDeliveryTime <= PhilippineTime.Today`) with active balances not in staff drawer, capturing road cash and today's counter store pickups.
  2. `[ 🟡 In Staff Drawer ({count}) ]`: Physical cash held by counter staff awaiting owner Hop 2 reconciliation (`SettlementCustodyStatus == 'InStaffDrawer'`).
  3. `[ 📅 Future Receivables ({count}) ]`: Advance COD bookings (`TargetDeliveryTime > PhilippineTime.Today && BalanceDue > 0`) allowing owner audit of upcoming commitments.
  4. `[ 📋 All Unpaid ({count}) ]`: Master accounts receivable view across all active unpaid orders.
- Dated drafts with a concrete time generate planning schedules and appear in the main Dispatch Planner tables. Time TBD drafts and dated orders without complete schedules use the **Incomplete Drafts & Needs Attention** panel. Drafts stay out of Live Floor, the TV Board and freezer reservations.
- Turning Draft off validates the target time, item list and required delivery address. Finalization updates the kitchen clock, creates carcass reservations and records the transition in the order audit.

##### Non-Lechon / Extras-Only POS Mode

Web and Mobile create/edit forms provide `[ 🐷 Whole / Belly Lechon | 🍲 Non-Lechon / Extras Only ]`. Extras-only mode restricts selection to active categories where `MinimumWeightKg == 0` (including `Raw Innards (Lamang-Loob)` and side dishes), removes carcass lines when activated, and hides Event Type, Rider Departure, and Whole-Lechon Freebies. Customer, fulfillment, target date/time, address, distance/fee, discount, deposit channel, and remarks remain available. The API clears roast-only metadata and creates zero carcass reservations/schedules, so standalone innards and side-dish sales never enter roasting sheets.

#### 2.8 Dual-Contact Architecture (CP #1 & CP #2)
* **Real-World Operational Context:** In Philippine catering and lechon dispatch, the booking party on Facebook Messenger (e.g., mother/organizer) is frequently distinct from the on-site recipient (e.g., event coordinator, relative, or caretaker). Recording an alternate contact line (`CP #2`) prevents failed deliveries when the primary line is busy, out of coverage, or unattended during transit.
* **Database & Domain Entity:** `Order.ContactNumber` is configured with `[MaxLength(45)]` (`nvarchar(45)`) via migration `SetOrderContactNumberMaxLength45`. Contact numbers are persisted in a standard comma-delimited format: `"{PrimaryPhone},{SecondaryPhone}"` (e.g., `09171234567,09481234567`).
* **Intake Ergonomics:** Both Web POS (`OrderForm.tsx`, `EditOrderForm.tsx`) and Mobile POS (`PosScreen.tsx`, `EditOrderModal.tsx`) mount a `[+ Add CP #2]` toggle button beside the primary `Mobile Number (CP #1)` field. Clicking displays an optional `Secondary Mobile Number (CP #2)` input with a 1-click `✕` remove button.
* **Validation Guardrails:** Form schemas validate that the primary contact has at least 10 digits (`min 10 digits`), and if CP #2 is provided, validates that it also contains at least 10 digits.
* **Customer Intelligence & History Lookup:** `CustomerService.ExtractPrimaryContactNumber` isolates CP #1 for phone normalization and profile indexing, while historical order lookups utilize `.Contains()` so returning customers are recognized regardless of whether they call from their primary or secondary mobile line.
* **Floor Action & Dossier Telemetry:**
  - `OrdersScreen.tsx` renders `contactNumbersStack` displaying both contact numbers on order cards.
  - `OrderDossierModal.tsx` and `FloorActionView.tsx` display both phone numbers in the customer header.
  - Tapping `📞 Call Customer` when multiple numbers exist triggers an interactive Action Sheet / Alert modal offering `[ 📞 CP #1 ({phone1}) ]` and `[ 📞 CP #2 ({phone2}) ]`, eliminating manual copy-pasting.

#### 2.9 The 4-Phase Flexible Messenger Intake Parser
* **Dual-Engine Architecture:** Operates simultaneously via backend Gemini Vision (`AiIntakeParserService.cs`) and high-performance client-side heuristic regex parser (`messengerTextParser.ts` on Web and Mobile) to parse both raw customer booking forms and staff Messenger receipts.
* **Phase 1: Identity & Dual-Contact Isolation:**
  - Extracts customer recipient name (`customerName`) from form body, avoiding confusion with Messenger navigation bar profile names (`facebookName`).
  - Separates primary phone (`contactNumber` / CP #1) and secondary phone (`contactNumber2` / CP #2).
  - Isolates dedicated `landmark` and `eventType` fields, keeping operational notes out of remarks.
* **Phase 2: Schedule & Fulfillment Routing:**
  - Flexible date & time normalization: parses split lines (`Date & Time:` followed by multi-line time or next-line values), relative day markers (`bukas`, `tomorrow`, `today`, `ngayon`), ISO formats, Month Day formats, and numeric formats.
  - Meridiem and time phrase conversion: handles `am`, `pm`, `nn` (12:00 PM), `mn` (12:00 AM), `in the morning`, `in the afternoon`, `in the evening`, and 24-hour formats.
  - Fulfillment detection: sniffs `Store Pickup` / `Pick-up` (sets fulfillment = 0, delivery fee = ₱0), `Lalamove` (fulfillment = 2, delivery fee = ₱0), and `Delivery` (fulfillment = 1).
* **Phase 3: Menu Disambiguation & Freebie Intelligence:**
  - Whole Lechon size matching: converts bracket aliases (`Super Jumbo`, `XXL`, `XL`, `Jumbo`, `L`, `M`, `S`, `XS`, `XXS`) to active Whole Lechon menu categories (`MinimumWeightKg >= 13`).
  - Lechon Belly matching: maps `2kg` to `5kg` mentions directly to active Lechon Belly menu categories.
  - Add-ons matching: identifies mentioned extras (`Sarsa`, `Dinuguan`, `Pancit`, `Palabok`, `Spaghetti`, `Puto`, `Coke`) and matches to active add-on categories (`MinimumWeightKg <= 0`).
  - Freebies Opt-Out Sniffing: detects `less 2k`, `cash discount`, `walang freebie`, or `no freebies`, sets `FreebiesOptOut = true`, and computes the dynamic CMS discount (`noFreebiesDiscountPerPig * wholePigCount`).
  - Raw Innards Sniffing: detects `hilaw na laman loob`, `raw innards`, or `walang dinuguan`, sets `RawInnards = true`, and locks Dinuguan to 0.
* **Phase 4: Financial & Remarks Sanitization:**
  - Downpayment & Payment Method: parses downpayment deposit values and sniffs payment method (`GCash`, `Maya`, `Bank Transfer`, `Cash`).
  - Distance & Delivery Fee: extracts explicit distance and delivery charges.
  - Boilerplate Remarks Sanitizer: automatically purges marketing and booking template chatter (`to confirm your order`, `with 7 freebies`, `spaghetti, palabok... consumed`, `total balance:`, etc.), leaving remarks clean and reserved solely for genuine kitchen prep instructions.

### 3. Dashboard Triggers & Exception Handling

The "Zero-Inbox" Dashboard acts as a dynamic Command Center, programmed with a Time-Sensitive Trigger Engine to prevent screen clutter.

- Quick-Glance KPI Widgets: The top of the dashboard provides instant metrics:

- Tomorrow's Lechon Count: Strictly tallies only Committed/Locked pigs.
- Pending Remittance Tracker: Shows Rider Name, Amount to Remit, and Dispatch Date. If a rider holds unremitted cash from a previous day, their card glows RED. This widget dynamically syncs with the Cash Reconciliation module, decrementing live balances as orders are settled and vanishing once a rider's balance hits ₱0.

- Pending Downpayments (4-Day Window): If an order is unpaid, it remains invisible until exactly 4 days before delivery. The table includes Action Center Integration, allowing the admin to click an order, open the "Customer Dossier" modal, and log a GCash receipt instantly without leaving the dashboard.
- Final Follow-Up & Cancellation (1-Day Window): If the order remains unpaid 1 day before delivery, it becomes a critical follow-up.
- Unified Tomorrow's Operations Roster: A single, merged table combining Delivery Verifications and the Defrosting Roster. It groups customer delivery details alongside the exact pigs needed from the freezer tonight. Late additions to this list trigger a red [RUSH / LATE DEFROST] badge.
- 1-Click Nightly Defrost List Generator & The Defrost Roster Carcass Bouncer (`[ 📋 Copy Defrost List ]`): Both the Web Dashboard (`DashboardPage.tsx`) and Mobile Floor Action Hub (`FloorActionView.tsx`) mount a 1-click `[ 📋 Copy Defrost List ]` button in the Operations Roster header (`generateDefrostRosterMessage` in `messengerTemplates.ts`). The Defrost Roster Carcass Bouncer strictly enforces `MinimumWeightKg > 0` at the database level (`DashboardService.cs`) and filters out non-carcass add-on items (`NON_CARCASS_ADDON_PATTERN` matching sauces, dinuguan, pancit, palabok, spaghetti, puto, coke) on both Web and Mobile client displays and clipboard strings. Only genuine roasted carcasses (Whole Lechon and Lechon Belly) appear on the defrost roster. Clicking copies a clean Taglish freezer pull-list formatted for the kitchen Messenger group chat (`Ito po mga ilalabas para bukas, {MonthShort} {Day}`), automatically partitioning items into `Whole Lechon` (`{WeightRange} - {CustomerName}`, e.g. `28-30 - Vivian`) and `Belly` (`{SizeLabel} - {CustomerName}`, e.g. `3kg - Angelo`), expanding multi-quantity rows (`quantity > 1`) into individual carcass lines, and omitting empty group headers.
- Peak Season Renegotiation List (Dynamic): Only appears when base prices are hiked in the CMS. Displays affected advance bookings, allowing admins to manually mark them as [Customer Agreed], [Waive Hike], or [Customer Cancelled] after communicating with the client.

### 4. Kitchen Operations (The Backbone)

- Dynamic Backward Scheduling: Cooking duration depends purely on the size of the pig. The system mathematically subtracts Packaging, Salang, and Tahi durations backward from the Target Delivery Time based on dynamic rules configured in the CMS.
- Priority Calculation: The kitchen prioritizes pigs based on which one needs to hit the preparation table first. The system automatically generates a Priority Number (1, 2, 3...) sorted exclusively by the earliest calculated TahiStartTime.
- Kanban Board Visibility: Add-Ons are explicitly ignored by the kitchen clock. VIP orders are heavily badged so butchers know to allocate the largest pig in the weight bracket to that customer.

#### 4.1 Production Leveling & Manual Timeline Overrides

While the system provides automated backward-scheduling based on product profiles, physical pit capacities and labor constraints require human-in-the-loop production leveling.

- Operational Authority:

- The Daily Dispatch Planner provides an interactive planning mode allowing owners to manually fine-tune Tahi (prep), Salang (roasting), and Departure / Pickup times for individual order items; Packaging is intentionally not exposed in the sheet UI.

- Dynamic Priority Re-Ranking:

- Priority numbers are never manually typed. They are dynamically derived by sorting all scheduled items for the day chronologically by TahiStartTime. Any manual shift to a Tahi timestamp immediately re-indexes the entire roster (Priority 1, 2, 3...).

- Override Protection (IsManualOverride):

- When an admin manually alters kitchen timestamps on the planner, OrderItemSchedule.IsManualOverride is set to true. Background automated recalculators must respect this flag and refrain from overwriting leveled schedules unless explicitly requested during a delivery date change.

- Field Mutability Boundaries:

- Mutable on Planner: TahiStartTime, SalangStartTime, RiderDepartureTime, AssignedRider, OperationalRemarks.
- Immutable on Planner: TargetDeliveryTime, ItemCategory/Size, CustomerName, WeightBracket. These fields remain bound to the Master Order Ledger.

- Presentation Modes:

- Planner Mode: Exposes quick-edit controls and inline time pickers for operational leveling.
- Snapshot Mode: Strips away interactive buttons, borders, and tabs, rendering a wide, high-contrast white document optimized for messenger group-chat screenshots.

### 5. Logistics & Delivery Operations

The business relies on a trusted pool of experienced, outsourced freelance motorcycle riders managed via a Facebook Messenger Group Chat. 

#### 5.1 Web Logistics Command Streamlining
To eliminate interface fragmentation and workflow duplication, the Web Logistics experience is streamlined into two specialized surfaces:
- **Live Operations (Today) Command Center (`/logistics`):** Dedicated single-view monitor focused exclusively on today's active dispatches, emergency driver swaps (`[Edit Rider]`), and delivery completions (`[Mark Delivered]`). Eliminates duplicate tomorrow unassigned tables and batch dispatch modals from this view.
- **13-Column Daily Dispatch Planner (`/daily-sheets`):** Opened via the primary header launcher (`Open Daily Dispatch Planner ➔`), this print-optimized layout combines customer orders, distance-based delivery fees, rider assignments, and cash collection totals for Kitchen and Rider views.

#### 5.2 Operational Views
- **Live Operations (Today):** Real-time monitoring board for orders scheduled for delivery today. Displays assigned rider names, destination addresses, and delivery status. Action Controls: Provides a `[Mark Delivered]` trigger to close trips upon receiving photo proof in Messenger, and an `[Edit Rider]` button to reassign orders on the fly in case of vehicle breakdowns or rider emergencies.
- **Daily Dispatch Planner (`/daily-sheets`):**
  - **Tab 1: Kitchen View (13-Column Production Sheet — `KitchenViewTab.tsx`):** Sorted by Tahi Time / Priority. Hides money data. Enforces the strict 13-column layout:
    `NO.` | `TAHI` | `SALANG` | `PRIORITY` | `SIZE` | `WEIGHT` | `DEPARTURE / PICKUP` | `CUSTOMER` | `REMARKS` | `LOCATION` | `ADD-ONS` | `DELIVERY` | `RIDER`.
    - The retired `PACKAGING` display column is intentionally omitted; its width is reallocated to `REMARKS` and `LOCATION`. Packaging calculations may remain internal, but the inline planner exposes only Tahi, Salang, and Departure / Pickup time overrides.
    - `DEPARTURE / PICKUP` sits between `WEIGHT` and `CUSTOMER`, displaying `riderDepartureTime ?? targetDeliveryTime` so master roasters and choppers see the exact store handover deadline right next to the pig weight and customer name.
    - `DELIVERY` sits between `ADD-ONS` and `RIDER`, displaying `targetDeliveryTime` (customer venue arrival time) for dispatch context.
    - In `Edit & Plan Mode`, clicking `TAHI`, `SALANG`, `DEPARTURE / PICKUP`, `REMARKS`, or `RIDER` opens `InlineScheduleEditorModal.tsx`.
  - **Tab 2: Rider View & Rider Anti-Complacency Column Rule (`RiderViewTab.tsx`):** Sorted chronologically by departure time. Hides cooking data and shows exact cash splits.
    - **Rider Anti-Complacency Guard:** The time column is labeled `DEPARTURE / PICKUP` and renders **ONLY** `riderDepartureTime ?? targetDeliveryTime` in bold primary monospace text. The customer's venue arrival time (`targetDeliveryTime`) and any secondary arrival subtext are **strictly hidden/removed** from the Rider View so freelance riders cannot self-calculate buffer slack or delay their departure from the store.
  - **Roasts and extras:** Kitchen View shows each whole head and each dedicated belly line. Both views show each scheduled extras-only order once, including its complete add-ons list. Kitchen footer totals include whole heads and belly units, and the unique order count includes extras-only orders. Rider View keeps one collection per order.

#### 5.3 Freelance Rider Directory & Customer Communication Bridge

- Lightweight Rider Registry:

- To eliminate phone number typos and repetitive typing during dispatch planning, the system maintains a lightweight directory of approved freelance riders (Name, Phone Number, Active Status).
- The Dispatch Planner provides a searchable combobox allowing instant selection of regular riders (auto-hydrating their mobile number) while preserving an ad-hoc text entry fallback for emergency first-time riders.

- 1-Click Messenger Communication Bridge:

- Cashiers are provided 1-click clipboard triggers generating polite, standardized Taglish messages formatted for immediate pasting into Facebook Messenger chats:

- Booking Confirmation: Dispatched upon order creation, summarizing items, fulfillment method, downpayment received, and net balance due (omitting bank/GCash details).
- Delivery Verification: Dispatched 1-2 days prior to cooking, requesting customer confirmation ("para masalang po namin ng tama").
- Dispatch Notification: Dispatched upon departure, dynamically tailored to freelance rider details (including driver phone number), Lalamove handover, or store pickup availability.

### 6. Financial Math & Cash Split Rules

- Price Snapshotting: Orders permanently lock in the base price of the item at the exact moment of checkout, ensuring historical records are tamper-proof even if menu prices rise.
- The Grand Total Formula: (Sum of Lechon) + (Sum of Add-Ons) + Delivery Fee - Discount = Grand Total.
- The Smart Balance Formula: Remaining Balance = (Grand Total) - (Sum of All Logged Payments).
- Cash Drops (The Split): If the customer pays in physical cash, the rider immediately pockets their Delivery Fee. When the rider returns to the store, they hand the admin only the exact Lechon Fee amount.
- Overpayments & Refunds: If a customer downgrades their order size after paying in full, the Smart Balance mathematically turns negative. The UI highlights this in red as "Overpaid / Refund Due" so the dispatcher knows to hand the rider cash to return to the customer.
- Fully Paid in Advance Exception: If a customer pays 100% upfront (Meat + Delivery), the Manifest explicitly shows Amount to Collect: ₱0. However, the Delivery Fee column still displays the amount (e.g., ₱150) so the admin knows they owe the rider that cash directly out of the store's register at the end of the day.

#### 6.1 Server-Side Price Snapshotting on Ingestion

To eliminate "Zero-Price Ghosting" and erroneous renegotiation alarms, order item unit prices must be authoritatively resolved on the server.

- Ingestion Authority: Client POS payloads submit structural identifiers (ItemCategoryId, Quantity) and master totals, omitting individual item pricing.
- Atomic Snapshotting: During CreateOrderAsync execution, the backend synchronously resolves each ItemCategoryId against ItemCategories, stamping the active BasePrice directly onto OrderItem.Price and calculating OrderItem.TotalPrice = BasePrice \* Quantity.
- Radar Immunity: Newly ingested orders hold OrderItem.Price == ItemCategory.BasePrice at inception. The Peak Season Renegotiation scanner strictly ignores orders where OrderItem.Price >= ItemCategory.BasePrice, surfacing records only when an administrative price hike creates a positive gap (BasePrice > OrderItem.Price).

### 7. The Master Order Directory (Search & Edit)

To completely replace the legacy Google Sheet, the system features a global Master Order Directory.

- The Smart Grid & Quick Filters: Displays standard fields alongside a visually truncated Location column (displaying a [Store Pickup] badge if applicable). Utilizes segmented tabs (Upcoming, Past 30 Days, Cancelled, All Time) and a debounced search bar to prevent database crashes.
- Action Center: Includes a top-level "Cancel Order" button to quickly void faulty or rejected reservations and restore physical inventory instantly.
- The Deep-Fetch Customer Dossier: Clicking a row triggers a secondary API call to pull the heavy order record, opening a comprehensive, Read-Only "Dossier" slide-out.
- The Black Box Audit Log: Inside the Dossier, an "Activity History" tab acts as an immutable flight recorder.

- Smart Diffing: The backend strictly compares old vs. new data and translates database IDs into human-readable text (e.g., "Upgraded size to Medium").
- Spam Protection: Ghost edits (clicking save without changing anything) are ignored.
- Accountability: Captures an "Admin Name" placeholder to log exactly who made the modification.

- Safe Editing ("Flexible Cart, Locked Cash"):

- The Flexible Cart: Admins can dynamically edit Contact Numbers, Delivery Addresses, Pig Sizes, Add-Ons, Discounts, or Delivery Fees to fix typos. The system mathematically recalculates the Total on the fly.
- The Locked Cash: The Downpayment and payment logs are strictly Read-Only to prevent accounting leaks. If the customer pays more, the admin clicks a separate "Add Payment" button.

#### 7.1 Reactive Multi-Tab Slicing Architecture

To prevent cognitive overload and maintain sub-second directory responsiveness, the Master Order Directory implements a six-tier tab filtering suite powered by server-side LINQ projections:

1. Upcoming (Default View):

- Query Filter: TargetDeliveryTime >= DateTime.Today && Status != OrderStatus.Cancelled
- Operational Purpose: Houses active forward fulfillment queues, hiding past deliveries and voided noise.

3. Recently Modified (Audit Radar):

- Query Filter: Orders with an OrderAuditLog recorded within the last 48 hours OR UpdatedAt >= DateTime.UtcNow.AddHours(-48).
- Operational Purpose: Alerts owners and morning shift staff to last-minute customer edits, schedule adjustments, or discount changes made by cashiers.

5. Balance Due (Accounts Receivable):

- Query Filter: (GrandTotal - Downpayment) > 0 && Status != OrderStatus.Cancelled
- Operational Purpose: Surfaces all customer accounts with outstanding debt across all dates (past, present, future), preventing unpaid VIP credit or corporate invoice balances from being forgotten after road remittance settlement.

7. Past 30 Days (Recent History):

- Query Filter: TargetDeliveryTime < DateTime.Today && TargetDeliveryTime >= DateTime.Today.AddDays(-30) && Status != OrderStatus.Cancelled
- Operational Purpose: Fast customer service lookup for recent complaints, re-orders, or feedback.

9. Cancelled (Void Ledger):

- Query Filter: Status == OrderStatus.Cancelled
- Operational Purpose: Houses all voided reservations alongside their mandatory cancellation reason for auditing.

11. All Time:

- Query Filter: Unfiltered complete historical archive.

#### 7.2 Financial Ledger Typography & Dual Balance Cell

- Two-Tier Financial Metric:

- The "Total Amount" column is upgraded to "Total / Balance" with right-aligned monospace tabular numerals (tabular-nums font-mono text-right).
- Top Metric: Displays the immutable contract Grand Total (₱X,XXX).
- Bottom Status Subtext:

- Paid in Full: Rendered as a subtle emerald indicator (🟢 Paid in Full) when Balance Due <= ₱0.
- Outstanding Debt: Highlighted in high-contrast red/amber bold text (🔴 ₱X,XXX Due) when Balance Due > ₱0.

- Semantic Status Badging:

- Eliminates plain text status strings in favor of color-coded pills:

- Unassigned: Slate outline pill (bg-slate-50 border-slate-300 text-slate-700).
- Assigned: Blue pill with motorcycle icon (bg-blue-50 border-blue-200 text-blue-700).
- Delivered: Emerald green pill (bg-emerald-50 border-emerald-200 text-emerald-700).
- Cancelled: Rose red pill (bg-rose-50 border-rose-200 text-rose-700).

#### 7.3 Deep-Fetch Customer Dossier Telemetry & In-Dossier Lifecycle Cancellation

The read-only Customer Dossier acts as the single operational source of truth when interacting with customers over the phone or Facebook Messenger:

1. Logistics & Courier Attribution Telemetry:

- To eliminate navigating across multiple screens during inbound customer inquiries, the dossier's "Customer & Logistics" panel dynamically displays courier status based on fulfillment mode:

- Freelance Delivery (1): Renders assigned rider name, contact phone number, and dispatch status (e.g., 🛵 Kuya Jun (09171005281) • Out for Delivery vs. ⚪ Pending Dispatch).
- Lalamove Courier (2): Displays third-party courier dispatch status alongside pre-release payment clearance (🟢 Cleared for Release vs. 🛑 Hold: Unpaid Balance).
- Walk-in Store Pickup (0): Displays store counter collection status (🏪 Ready for Counter Pickup).

3. 1-Click Messenger Receipt Trigger:

- The dossier header includes an instant [📋 Share Details] clipboard action that generates the standardized Taglish booking receipt (items, address, downpayment acknowledged, balance due) for immediate pasting into active customer chats.

5. In-Dossier Lifecycle Cancellation Gate:

- Location & Visibility: Positioned inside the dossier header/footer as a protected destructive action. Hidden or disabled if the order is already marked Delivered or Cancelled.
- Mandatory Audit Reason: Triggers a confirmation AlertDialog requiring an operational cancellation reason (presets: Customer Change of Mind, Event Postponed, Weather / Flooded Access, or custom remarks).
- Atomic Reversal: Invoking cancellation immediately updates order status to Cancelled, restores reserved carcass inventory back to sellable available stock, and appends an immutable entry to OrderAuditLogs stamped with the active cashier's username.

#### 7.4 Safe Edit Form Tri-Modal Parity & Financial Hierarchy

To ensure consistency with the POS terminal and eliminate layout squishing in the edit drawer:

1. Tri-Modal Segmented Control:

- Replaces the clipped select dropdown with the full 3-way segmented switch: [ 🚗 Delivery Routing ] | [ 🏪 Walk-in Store Pickup ] | [ 📦 Lalamove ].
- Switching modes dynamically updates address placeholders and enforces fee bouncers: selecting Pickup or Lalamove immediately locks the Delivery Fee to ₱0.00 while keeping the Delivery Address field open and editable for customer profile records.

3. Financial Adjustments Visual Hierarchy:

- Delineates computed cart values from editable adjustments:

- Computed Summaries (Read-Only): Lechon Subtotal and Add-Ons Total are clearly styled as calculated badges derived from the active cart items.
- Operational Modifiers (Editable): Delivery Fee (enabled only for Delivery Routing) and Courtesy Discount remain distinct input fields.
- Live Handover Preview: Recalculates Remaining Balance dynamically against the immutable historical downpayment vault.

5. User Action Safeguards:

- Includes an explicit secondary [Discard / Cancel] button beside [Save Modifications] allowing staff to safely exit without committing accidental form changes.

#### 7.5 Granular Cash Custody Sub-Pill Filtering & Audit Badges for Balance Due Directory

In high-volume catering operations, an aggregate "Balance Due" figure creates operational ambiguity because it conflates two fundamentally different financial realities:
1. **Accounts Receivable (Advance Bookings):** Unpaid balances for scheduled future bookings (e.g. next weekend) where money has not yet exchanged hands and collection occurs upon fulfillment.
2. **Physical Floor Cash Custody (Immediate Settlement Liability):** Real physical banknotes collected from customers on today's routes or at the front counter that currently reside either inside freelance riders' pouches on the road (`Road Cash`) or inside staff cash drawers (`In Staff Drawer`), requiring reconciliation and remittance to the business owner via Manifest/Drawer settlement.

To eliminate this ambiguity, the Master Order Directory features granular secondary sub-pill filtering and contextual micro-badges across Web and Mobile:

1. **Sub-Filter State & Predicate Taxonomy:**
   When the `💵 Balance Due` tab is active, a secondary horizontal sub-pill row dynamically slices all orders with `BalanceDue > 0`:
   - `📋 All Unpaid ('all')`: The complete set of active bookings with outstanding balances.
   - `🛵 Road Cash ('rider')`: Delivery orders assigned to active trips or out for delivery (`Fulfillment === 1 && (RoutingStatus === "Assigned" || RoutingStatus === "OutForDelivery") && SettlementCustodyStatus !== "InStaffDrawer" && !IsRemittedToOwner`). Cash is physically in the rider's custody on the street.
   - `🟡 In Drawer ('drawer')`: Orders whose collected cash has been handed over by riders or counter pickup customers and logged into the store staff drawer (`SettlementCustodyStatus === "InStaffDrawer" && !IsRemittedToOwner`).
   - `📅 Advance ('future')`: Orders with a target delivery schedule strictly after today midnight (`TargetDeliveryTime > Today (00:00:00)`) with `SettlementCustodyStatus === "Uncollected"`. These represent future AR commitments rather than cash currently floating on the floor.

2. **Visual Micro-Badges on Balance Column:**
   Directly below or beside the red `🔴 ₱XX,XXX Due` figure on each row or card:
   - `🟡 In Drawer`: Highlighted in golden amber for cash received at the store drawer.
   - `🛵 Road Cash`: Highlighted in blue for cash held by freelance riders on the road.
   - `📅 Advance`: Neutral slate badge indicating scheduled forward bookings.
   - `🏪 Store Pickup`: Emerald badge indicating counter collection orders ready for payment upon customer arrival.

3. **In-Dossier Manifest Deep-Link & Active Custody Warnings:**
   When inspecting an individual order in the Customer Dossier (`<Sheet>` on Web or modal on Mobile):
   - If physical cash custody is active (`SettlementCustodyStatus === "InStaffDrawer"` with `HeldByStaffAmount > 0`), a prominent amber notice warns dispatchers and cashiers that physical cash custody is active. Routing assignment alone is never custody, and uncollected Lalamove/Store Pickup orders never show this warning.
   - On Web, an actionable `[View in Manifest ➔]` shortcut navigates directly to `/manifest` for immediate settlement and reconciliation.
   - On Mobile, cashiers are explicitly directed to settle via the dedicated `👑 Drawer` tab.

### 8. Inventory Ledger, Dual-Balance Forecasting & Procurement Engine

The inventory subsystem serves as the immutable "bank statement for pigs," separating physical chest freezer contents from operational forward commitments. All calculations operate on continuous weight brackets (categories) rather than individual ear tags.

#### 8.1 Dual-Balance Stock Formulas & Forecasting Horizon

Stock availability calculations are decoupled into physical presence and sellable buffers using a rolling 14-day operational horizon:

1. Physical Stock (On-Hand):  
   Physical Carcasses = Sum(StockIn + Positive Adjustments) - Sum(StockOut + Negative Adjustments)  
   Represents actual, thawed or frozen units physically sitting inside the chest freezers.
2. Locked Stock (14-Day Forward Commitment):  
   Locked Carcasses = Sum(Committed Reservations)  
   Calculated strictly for orders where:

- ReservationStatus == Committed (downpayment logged OR trusted VIP override).
- TargetDeliveryTime falls between Today (00:00) and Today + 14 Days (23:59).

4. Available Stock (Sellable Buffer):  
   Available Stock = Physical Stock (On-Hand) - Locked Stock (14-Day Horizon)  
   Represents the exact number of carcasses safe to promise to new inquiries without risking operational shortages during the active fulfillment cycle.

#### 8.2 Health Thresholds & Visual Status Badges

- Optimal (Green): Available Stock > MinimumSafetyStock.
- Low Stock (Yellow/Orange): 0 <= Available Stock <= MinimumSafetyStock.
- Deficit (Red / Destructive): Available Stock < 0 (Overbooked beyond physical inventory)

#### 8.3 Direct Freezer-Gate Stock Intake Governance

To eliminate unnecessary administrative overhead and match real-world voice/SMS supplier communication, freezer inventory replenishment operates strictly through direct intake at the "Freezer Gate."

- Single Unified Intake Pathway:

- Multi-stage PO status tracking (Draft -> Submitted -> Fulfilled) is retired from the physical receiving loop. The system does not require pre-existing digital PO records to accept stock into the freezers.
- The Procurement tab functions strictly as a low-stock calculator and Messenger order text generator, decoupled from physical stock ingestion.

- The Freezer-Gate Ingestion Terminal:

- Operators record stock arrivals directly via a streamlined single-view modal on the Inventory page upon physical delivery to the chest freezers.
- The interface allows immediate selection of active meat weight categories, increment/decrement steppers, Supplier DR/Invoice number tracking, and operational notes (e.g., butcher name, carcass grading).

- Audit Ledger & Real-Time Recalculation:

- Every intake writes batch immutable StockIn records to InventoryTransactions.
- Stamped Reason format: [Direct Freezer Intake] DR: {drNumber} | Notes: {notes}.
- Submitting immediately increments Physical Stock on-hand, recalculates Available Stock (Physical - 14d Locked), and clears low-stock procurement warning badges across the dashboard and inventory scoreboards.

### 9. Daily Manifest & Granular Cash Reconciliation

The Daily Manifest functions as the end-of-day financial reconciliation engine to ensure all floating road money is accounted for without cash leakage.

- Granular "Customer-by-Customer" Table Structure: To handle multi-drop routes cleanly, every individual delivery is rendered as a distinct row:

- Rider Name
- Customer Name & 👑 VIP Badge
- Delivery Address
- Total Collected (Gross door collection)
- Rider Delivery Fee (Rider payout)
- Net Remittance (Store revenue owed)
- Action: [Settle Payment]

- Three-Way Payment Categorization Modal: Clicking [Settle Payment] requires the cashier to explicitly record how the money was remitted:

- Physical Cash: Rider hands physical bills directly to the cashier.
- Direct Store GCash: Customer transferred funds directly to the store's primary GCash account.
- Rider GCash Remittance: Rider collected payment and transferred the remittance to the store's GCash account electronically.

- Real-Time Settlement Ripple: Settling a row creates a permanent PaymentLog, clears that delivery row from the Manifest table, and dynamically decrements the pending amount on the Dashboard's Pending Remittance Tracker.

#### 9.1 Tri-Tab Manifest & Daily Settlement Architecture

The Manifest is elevated from a driver-only cash sheet into the centralized "Daily Handover & Cash Reconciliation Center," organizing end-of-day store income across three distinct fulfillment streams:

1. Tab 1: Freelance Rider Remittance (Active Existing View)

- Scope: Outsourced freelance motorcycle delivery trips (Fulfillment = 1).
- Financial Math: Gross Door Collection minus Rider Delivery Fee = Net Store Remittance.
- Settlement Channels: Categorized into Physical Cash, Direct Store GCash, or Rider GCash Transfer.

3. Tab 2: Walk-in Store Pickup Handovers (Counter Settlement)

- Scope: Customers picking up orders directly from the store counter (Fulfillment = 0).
- Financial Math: 100% of the remaining balance goes directly into the store register or store GCash (Rider Delivery Fee = ₱0).
- Time-Blind Ledger Retention ("The Notebook Rule"): Unsettled store pickups remain permanently locked on this tab until the owner digitally reconciles them. If staff collect physical cash during the day and record it on a physical paper ledger/notebook, the order remains visible as "Pending Drawer Remittance" until the owner counts the envelope, compares it against the paper notes, and clicks [Settle Payment].
- Visual Badges: Clearly distinguishes between [🟢 PAID IN FULL — Handover Complete] and [⚠️ UNPAID BALANCE: ₱X,XXX — Collect at Counter].

5. Tab 3: Lalamove Pre-Release Gate (Anti-Loss Courier Verification)

- Scope: Orders fulfilled via customer-booked third-party courier apps (Fulfillment = 2).
- Pre-Release Protection: Third-party drivers transport goods but do not collect lechon payments. This tab acts as a physical security gate preventing kitchen staff from releasing an ₱8,000+ roast to an app courier without verified full payment.
- Status Guard: Highlights [🛑 HOLD: PENDING PAYMENT] versus [🟢 CLEAR TO RELEASE TO COURIER].
- Courier Handoff Action: Allows staff to log final online payment proof and click [Confirm Dispatch], officially closing the ticket without creating driver remittance obligations.

#### 9.2 Financial Audit & Zero-Leakage Governance

- Time-Blind State Retention: Orders with an unsettled balance ((\text{GrandTotal} - \text{Downpayment} > 0)) never expire, auto-archive, or vanish from settlement queues based on the clock. They persist indefinitely across days until a digital payment log is recorded.
- Overnight Overdue Radar: Any unremitted orders from past calendar dates automatically escalate on the Command Center Dashboard's Floating Remittance Radar in high-contrast amber/red, prompting the owner to reconcile physical drawer envelopes and staff notebooks immediately upon morning login.

#### 9.3 Two-Hop Cash Custody Chain & One-Time QR Digital Signature Governance
To eliminate physical signature logbooks and prevent custody disputes between freelance riders, counter staff, and the business owner, the Daily Manifest enforces a two-stage digital custody chain powered by one-time cryptographic QR handshakes:

1. Three-Stage Settlement Custody State Machine:
   - `Uncollected` (Stage 1): Order is out with the freelance rider or awaiting walk-in counter payment.
   - `InStaffDrawer` (Stage 2): Physical cash or rider transfer has been handed over to the counter cashier. The rider is officially cleared of liability, and financial accountability transfers strictly to the authenticated staff member (`StaffValidatedBy` via JWT claims).
   - `Settled` (Stage 3): The staff member remits the specific order's cash envelope to the Business Owner (order-by-order). Upon Owner verification, the system writes the final `PaymentLog`, stamps `OwnerApprovedBy`, and clears the record from the Manifest and Dashboard.

2. Hop 1: Rider-to-Staff Handshake (Tab 1: Freelance Riders):
   - Full 2-Hop QR Chain (`Cash` & `ManualGCash`):
     - When settling Physical Cash or Rider GCash Remittance, the PC generates a 10-minute cryptographic `OneTimeToken` and renders a dynamic QR code pointing to `${window.location.origin}/qr-settle/${token}`.
     - The rider scans the QR code using their personal smartphone (via mobile data or Wi-Fi), inputs their Name (`RiderSignedBy`) and Remitted Amount (`RiderRemittedAmount`), and submits their digital signature.
     - The PC modal polls the session every 2 seconds, displaying the rider's signed declaration in real time. The cashier counts the physical bills and clicks `[Validate & Receive into Drawer]`.
     - The rider's phone immediately transitions to an official green Digital Handover Receipt for screenshot proof, while the order moves to `InStaffDrawer`.
     - Includes a `[Manual Counter Override]` fallback on the PC modal if a rider's phone battery is dead or lacks a working camera.
   - 1-Hop Direct Bypass (`GCash` - Direct to Store):
     - If the customer paid directly to the Store's GCash QR, the rider holds ₱0 of store funds. The transaction bypasses the Rider-to-Staff QR signature and logs the GCash reference number directly for settlement.

3. Counter Collection & Hop 2: Staff-to-Owner Remittance (Order-by-Order):
   - Walk-in Store Pickups (Tab 2): Because no rider is involved, counter collection immediately stamps the logged-in cashier's JWT identity and places the cash into `InStaffDrawer`.
   - Order-by-Order Owner Verification: For any order sitting in `InStaffDrawer` (across Tab 1 or Tab 2), clicking `[👑 Remit to Owner]` generates a One-Time Owner Verification QR Code on the PC monitor.
   - The Owner scans the QR code on their phone to review the custody trail (Rider Name, Staff Holder, Exact Peso Amount) and taps `[👑 Owner Approve & Settle]`. If the Owner is actively logged into the PC terminal with an `Owner` role account, they may also execute a 1-click `[Owner Quick-Approve]` directly on screen.
   - Token Self-Destruction: Once approved, the `OneTimeToken` is permanently invalidated (`IsUsed = true`) to prevent replay attacks.

#### 9.4 Settlement Hardening, Active Session Resume & Custody Verification Guards

To safeguard against multi-device discrepancies, accidental handovers, envelope shortages, and rogue approvals, the settlement engine enforces four cryptographic and RBAC verification guards:

1. **Safeguard 1 — Discrepancy Rejection Protocol (`RejectRiderSignatureAsync`):**
   - When a freelance rider submits a digital remittance signature where `RiderRemittedAmount != ExpectedAmount`, the PC modal displays a prominent high-contrast amber/rose discrepancy alert (`⚠️ SHORT BY ₱X,XXX` or `⚠️ OVER BY ₱X,XXX`).
   - Counter cashiers are provided an immediate `[🔄 Ask Rider to Re-enter]` action calling `POST /api/logistics/settlements/qr-session/{token}/reject`.
   - The session resets from `SignedByRider` back to `PendingScan`, clearing `RiderSignedBy`, `RiderRemittedAmount`, and `RiderSignedAt`.
   - The rider's smartphone polls the transition and immediately surfaces a high-priority alert banner (`⚠️ The cashier requested you re-check and re-submit your remittance amount.`), requiring recount and resubmission.

2. **Safeguard 2 — Active Session Resume (`CreateQrSessionAsync`):**
   - To eliminate token bloat and prevent broken QR codes when a modal is reopened or re-rendered, `CreateQrSessionAsync` queries for an existing active session matching `OrderId`, `HopStage`, `!IsUsed`, `Status != "Expired"`, and `ExpiresAt > DateTime.UtcNow`.
   - If an active session exists, the backend updates its `PaymentMethod` (if changed), saves, and returns the existing token rather than minting a new GUID. The rider scanning the screen never suffers invalidation due to dispatcher UI actions.

3. **Safeguard 3 — Staff Custody Undo & Reversion Protocol (`RevertCustodyAsync`):**
   - If cash was mistakenly validated into staff drawer custody (or if an envelope recount reveals errors prior to owner turnover), the system supports an authorized custody rollback via `POST /api/logistics/settlements/orders/{orderId}/revert-custody`.
   - **RBAC Guard:** Strictly limited to the holding staff member (`User.Identity.Name == order.StaffValidatedBy`) or an authenticated `Owner`.
   - Reverts `SettlementCustodyStatus` to `Uncollected`, zeroes `StaffValidatedBy`, `StaffValidatedAt`, and `HeldByStaffMethod`, expires any active Hop 2 QR sessions, and commits a permanent diff record to `OrderAuditLogs`.

4. **Safeguard 4 — Owner Counted-Amount Verification Gate (`OwnerApproveQrSessionAsync`):**
   - Eliminates blind 1-click approvals across both mobile QR views and desktop PC shortcuts.
   - Requires explicit numerical entry of `CountedAmount` (`Physical Bills Counted in Envelope (₱)`).
   - Approval is strictly disabled and rejected with `400 BadRequest` if `CountedAmount != ExpectedAmount` (`Counted bills (₱X,XXX.XX) do not match expected remittance (₱X,XXX.XX). Recount envelope before closing.`).
   - Guarantees that physical envelope contents are audited against the system ledger before any `PaymentLog` is committed or order closed.

### 10. Content Management System (CMS), Pricing & Catalog Governance

The CMS serves as the centralized operational control board for catalog metadata, base pricing, inventory safety buffers, and kitchen cooking profiles.

#### 10.1 Category Metadata & Weight Boundary Governance

- Immutable Foreign Keys: Order items and inventory ledger rows bind strictly to ItemCategoryId. Kilogram weight ranges (MinimumWeightKg, MaximumWeightKg) serve as forward-facing operational guidelines for live farm intake and kitchen scheduling.
- Validation Safeguards: Weight boundary modifications enforce MinimumWeightKg < MaximumWeightKg. Non-meat add-ons are strictly constrained to 0.0 kg to preserve their shielding from kitchen roasting schedules and freezer ledgers.
- Category Lifecycle (Soft Deletes): Hard deletes are strictly prohibited across all categories. Categories retired from active sale are toggled via IsActive = false. Inactive items are hidden from POS intake while preserving historical sales reports, order dossiers, and inventory audit logs.

#### 10.2 Configurable Safety Stock & Procurement Thresholds

- Dynamic Reorder Triggers: Each meat category maintains an independently adjustable MinimumSafetyStock integer.
- Real-Time Inventory Ripple: Adjusting MinimumSafetyStock immediately shifts the health threshold evaluation in the Live Balances scoreboard (AvailableStock <= MinimumSafetyStock) and recalculates the reorder deficit (Deficit = SafetyStock - AvailableStock) displayed in the Procurement Tab and Messenger order generator.

#### 10.3 Price History & Audit Trails

- Price Historization: Every change to an ItemCategory.BasePrice is captured in an immutable, append-only PriceHistoryLogs table recording ItemCategoryId, OldPrice, NewPrice, ChangedBy, and DateChanged within an atomic SQL transaction.
- Historical Isolation (Price Snapshotting): Modifying a category base price never mutates historical orders or orders already marked as fulfilled. New prices only apply to new checkouts and unconfirmed advance reservations governed by the Peak Season Renegotiation engine.
- Visual Audit Drawer: The CMS UI provides a dedicated chronological audit drawer per category displaying timestamps, price deltas, and the user responsible for the update.

#### 10.4 Guarded Price Adjustment Workflow

- Two-Step Mutation: Direct inline table editing of base prices is prohibited to prevent accidental mutations. Price updates must be initiated via an explicit action modal displaying:

1. Current Base Price (read-only)
2. Proposed New Base Price
3. Calculated Delta (+₱X hike or -₱X reduction)
4. Peak-Season Renegotiation Warning: Explains that increasing roast prices will automatically surface affected advance bookings onto the Command Center Dashboard renegotiation queue.

### 11. Frontend UI Architecture & Global Navigation

#### 11.1 Framework & Client-State Management

- Framework: React + Vite + TypeScript.
- Styling & Components: Tailwind CSS paired with shadcn/ui for professional, accessible UI components.
- State Management: TanStack Query (React Query) acts as a smart caching layer, utilizing aggressive background invalidation to synchronize live operational boards (Logistics, Kanban, Dashboard, Cash Reconciliation) without full page reloads.

#### 11.2 Application Shell & Navigation Layout Governance

To ensure cognitive focus and operational ergonomics for store cashiers and owners, the global navigation shell implements role-oriented decluttering and responsive widescreen spacing.

- Navigation Visibility Rules:

- Active Core Links: Dashboard (/), Orders (/orders), Logistics (/logistics), Manifest (/manifest), Inventory (/inventory), and Settings/CMS (/cms).
- Dormant/Deferred Views: Kitchen Kanban (/kitchen) and Analytics (/analytics) are decoupled from primary navigation to reduce visual noise during Phase 1 operational rollout. Their underlying routes remain registered in React Router for future enablement.
- Direct CMS Access: Menu Settings (/cms) is elevated to a primary navigation item to provide frictionless access to catalog governance, base prices, weight brackets, and safety stock thresholds.

- Command Center Viewport Standards:

- Fluid Layout Hierarchy: The administrative shell adopts a widescreen-first container (max-w-7xl) centered on a warm alabaster/stone-cream canvas (`bg-[#FAF6F4]` / `bg-stone-50`), preventing artificial horizontal truncation on desktop terminals while eliminating cold blue-light eye strain during 12-hour store shifts.
- Dynamic Zero-Inbox Visibility: Action-required banners (Pending Downpayments, Peak Season Renegotiations) render strictly when actionable records exist. When queues are clear, banners collapse entirely to preserve screen space for live rosters.
- Global Action Triggers: The dashboard header houses direct entry triggers for [+ New Order] and [Generate Daily Sheets], eliminating unnecessary page hopping during order intake.

#### 11.3 Brand Identity & "Warm Culinary Enterprise" Visual Governance

To align the software platform with the official Yumi's Lechon brand identity (`/yumi-logo.png`, featuring Warm Dusty Terracotta Rose `#DDA196`, Yumi's Lechon Crimson Red `#C81E1E`, and Golden Yellow `#FACC15`) while preserving 12-hour shift ergonomics and unmistakable financial status clarity:

- **Official Brand Asset Placement (`/yumi-logo.png`):**
  - Mounted as the browser favicon (`index.html`), in the global navigation sidebar header (`Sidebar.tsx`) with a golden-amber ring, prominently above the shift authentication card (`LoginPage.tsx`), and on operational print/mobile headers (`DailySheetsPage.tsx` and `QrSignPage.tsx`).
- **Surface & Navigation Palette:**
  - **Main Application Canvas:** Warm Alabaster / Stone-Cream (`#FAF6F4` / `bg-stone-50`) across `RootLayout` and all administrative views, paired with crisp `bg-white` cards, `border-stone-200/90` borders, and `bg-stone-100/70` uppercase stone table headers.
  - **Global Sidebar Navigation (`Sidebar.tsx`):** Deep Roasted Espresso (`#181312` / `bg-stone-950`) with Golden Amber active route highlights (`bg-amber-500/15 text-amber-400 border-l-4 border-amber-400`) and a warm stone shift profile HUD distinguishing `👑 Owner` vs. `🧑‍💼 Cashier`.
  - **Primary Brand Action Triggers:** Yumi's Lechon Crimson (`bg-[#C81E1E] hover:bg-[#A81818] text-white`) is reserved for primary creation and submission actions (`[+ New Order]`, `[Sign In to Shift]`, `[Submit Order Ticket]`, `[+ Add New Item]`, and CMS save actions).
- **Strict Semantic Status Guardrails (Non-Negotiable):**
  - **Emerald Green (`bg-emerald-600` / `text-emerald-700`):** Strictly reserved for financial validation (`[✅ Validate & Receive into Drawer]`), `[PAID IN FULL]` badges, positive stock balances, `[Settle Payment]`, and the Official Rider Handover Receipt.
  - **Golden Amber (`bg-amber-500` / `text-amber-800`):** Strictly reserved for `👑 VIP` badges, `🟡 In Staff Drawer` custody indicators, and low-stock warnings.
  - **Rose / Destructive Red (`bg-rose-50` / `bg-rose-600`):** Strictly reserved for cash shortage warnings (`⚠️ SHORT BY ₱...`), overdue remittance alerts, and cancellation/reversion confirmation triggers.

12. AI-Assisted POS Intake Bridge (Screenshot Extraction)

To accelerate telephone and social media order intake, the POS Form supports automated field hydration via multimodal computer vision parsing of Facebook Messenger chat screenshots.

#### 12.1 Operational Parsing Rules (High-Precision Vision Parser)

- **Human-in-the-Loop Isolation:** Automated screenshot parsing is strictly an assistive form-filling tool. The parser NEVER directly mutates database records or commits inventory holds. All extracted data is loaded into the active POS form draft for manual verification and confirmation by the cashier prior to submission.
- **Header vs. Body Identity Separation:**
  - `FacebookName` (Header Extraction): Extracts the Messenger profile name shown in the top navigation bar/header (e.g., `"Macel Obina Mendoza"`).
  - `CustomerName` (Body Extraction): Extracts the recipient name labeled inside the booking slip body (e.g., `"Name : Macel Mendoza"` -> `"Macel Mendoza"`).
- **Dedicated Metadata Isolation & Strict Kitchen Sanitation:**
  - Primary phone (`CP # 1`) maps to `ContactNumber`.
  - `Landmark` (Dedicated Landmark): Any text labeled `"Landmark :"` or drop-off guide (e.g., `"Paseo de carmona"`) is extracted directly into `Landmark` and NEVER placed inside `Remarks`.
  - `EventType` (Dedicated Event Type): Any text labeled `"Type of Event :"` or `"Event :"` (e.g., `"Anniversary"`, `"Birthday"`, `"Fiesta"`, `"Wedding"`, `"Corporate"`) is extracted directly into `EventType` and NEVER placed inside `Remarks`.
  - `Remarks` (Strict Kitchen Sanitation): Strictly reserved for kitchen preparation, roasting, or packaging instructions (e.g., `"walang dinuguan"`, `"print shoutout banner"`, `"extra crispy skin"`, `"liver sauce only"`) plus any secondary phone number (`CP # 2`). If no kitchen-specific prep request or secondary phone number exists, `Remarks` MUST be an empty string `""`.
- **Fulfillment, Delivery Fee & Downpayment Extraction:**
  - If fulfillment is Store Pickup (`0`) or Lalamove (`2`), `DeliveryFee` is forced to `₱0` and locked.
  - If fulfillment is Delivery (`1`), explicitly stated delivery charges (e.g., `"Deliver Charge : 0"` -> `0`, `"Delivery Charge : 565"` -> `565`) populate `DeliveryFee`.
  - Downpayments marked as `"paid"` or `"fully paid"` populate `Downpayment`.

#### 12.2 Customer Profile Intelligence Engine (Preferences & Complaint Radar)

To prevent repeat service issues and surface recurring customer preferences during order intake, the platform maintains a reactive `CustomerProfile` intelligence registry:

1. **Automated Order Upsert & Lazy Historical Seeding:**
   - Indexed uniquely on normalized `ContactNumber` (`CustomerProfiles` table).
   - Every order created via `OrderService.CreateOrderAsync` automatically creates or updates the matching `CustomerProfile`, incrementing `TotalOrdersCount`, updating `FullName`, `FacebookName`, `DefaultAddress`, and `DefaultLandmark`, and preserving `IsVip`.
   - When looking up a phone number or Facebook name that predates `CustomerProfiles`, `CustomerService.LookupCustomerAsync` lazily aggregates historical non-cancelled orders from `Orders` so repeat customers are recognized immediately.
2. **Reactive POS Intake Radar (`GET /api/customers/lookup`):**
   - As the cashier types or scans a `ContactNumber` ($\ge 7$ digits) or `FacebookName` ($\ge 3$ chars) in either the Web or Mobile POS terminal (debounced 300ms), the UI queries `GET /api/customers/lookup`.
   - When a matching profile is found, the POS surfaces:
     - **Repeat Customer Pill:** `⭐ Repeat Customer • X past orders` (and `👑 Known VIP` if applicable).
     - **Complaint Alert Banner:** `⚠️ Previous Issue Logged: {ComplaintHistory}` in high-contrast rose/amber when `ComplaintHistory` is non-empty.
     - **Customer Preference Banner:** `💡 Customer Preference: {Preferences}` in blue when `Preferences` is non-empty.
3. **In-Dossier Feedback & Notes Management (`PUT /api/customers/{id}/notes` & `PUT /api/customers/by-phone/{phone}/notes`):**
   - Both the Web Customer Dossier Sheet (`OrdersPage.tsx`) and Mobile Customer Dossier Modal (`OrderDossierModal.tsx`) render a dedicated **Customer Intelligence & Feedback** card displaying Lifetime Orders Count, Known Preferences, and Logged Complaints, with an `[✏️ Update Customer Notes]` editor for Cashiers and Owners.

- Human-in-the-Loop Isolation: Automated screenshot parsing is strictly an assistive form-filling tool. The parser NEVER directly mutates database records or commits inventory holds. All extracted data is loaded into the active React Hook Form draft for manual verification and confirmation by the cashier prior to submission.
- Sizing Tier Resolution:

- Word-based sizes (e.g., "Small", "Medium", "Large", "XXL", "Jumbo") map strictly to Whole Lechon categories.
- Kilogram designations (e.g., "Belly 2kg", "Belly 3kg", "Belly 4kg", "Belly 5kg") map strictly to discrete Lechon Belly categories.

- Communication & Note Bundling:

- The first valid Philippine phone number (CP # 1) maps to ContactNumber.
- Secondary numbers (CP # 2), landmark instructions, event descriptions (e.g., "Baptismal"), and culinary preferences (e.g., "Liver Sauce Only") are automatically concatenated into the Remarks field.

- Fulfillment & Fee Enforcement:

- If fulfillment is extracted as Store Pickup, the Delivery Fee is forced to ₱0 and locked.
- If fulfillment is extracted as Delivery, the delivery fee input unlocks, and any explicitly noted delivery fee from the chat is populated.

- Financial Extraction:

- Downpayments marked as "paid" or "fully paid" populate the Downpayment input. The system's standard financial state machine evaluates whether the order immediately transitions to Committed or requires follow-up.

### 13. Authentication, Shift Login & Role-Based Access Control (RBAC)

#### 13.1 Authentication & Role-Based Access Control (RBAC) Architecture

Staff sign in with a JWT issued for a 12-hour shift. The API checks that the user's account is active and that its current role matches the signed session. The module access matrix at the top of this document governs route and endpoint access.

Operations staff can book and edit orders, record payments, and reconcile individual deliveries. Dispatch and Inventory access begins with Manager. Settings and staff management begin with Admin, and Owner accounts and approval actions require an Owner. Accountant access is limited to the Web Expense Ledger.

#### 13.2 Automated User Attribution & "Black Box" Audit Stamping

- Identity-Linked Order Creation:

- The master Orders entity includes an explicit CreatedBy (string) column.
- Upon order creation via the POS terminal, the backend extracts the authenticated username directly from the JWT claims (User.Identity.Name) and stamps it onto the database record, replacing legacy unauthenticated or generic placeholders.

- Real-Name Audit Footprints:

- All modifications recorded in OrderAuditLogs, PriceHistoryLogs, and PaymentLogs dynamically resolve ChangedBy or ReceivedBy from the calling user's JWT identity.
- Staff actions (such as applying a ₱300 courtesy discount, modifying a delivery time, or voiding a booking) are permanently linked to the specific staff account on shift.

#### 13.3 Pre-Seeded Shift Accounts

For immediate out-of-the-box system bootstrapping, the database seeds two production-ready accounts (hashed with BCrypt):

- 👑 Owner Account: Username owner | Password OwnerPassword123! | Role Owner | Full Name Business Owner
- 🧑‍💼 Cashier Account: Username cashier | Password CashierPassword123! | Role Cashier | Full Name Store Cashier

#### 13.4 Owner-Controlled Staff Account Management & Self-Preservation Guard

To eliminate static credentials and protect shift integrity, the business owner retains exclusive authority over staff and terminal accounts:

1. **Account Provisioning:**
   - Owners can provision new counter staff logins directly via the Web CMS under the **`👥 Staff & Terminal Accounts`** tab.
   - Required fields: `FullName` (e.g., "Maria Santos"), `Username` (unique, lowercase alphanumeric, minimum 3 characters), `Initial Password` (minimum 6 characters), and `Role` (`Cashier` default, or `Owner`).
   - Passwords are encrypted server-side using BCrypt hashing before database persistence.

2. **Shift Password Resets:**
   - Owners can override forgotten or compromised shift passwords through the `ResetPasswordModal` without requiring access to prior passwords.
   - Updated credentials take effect immediately on subsequent sign-ins.

3. **Instant Terminal Access Revocation (`IsActive` Bouncer):**
   - Owners can deactivate any staff account with 1-click status toggling (`IsActive = false`).
   - The login pipeline (`AuthService.LoginAsync`) enforces a deactivated account bouncer: if credentials are valid but `!user.IsActive`, authentication is rejected immediately with `401 Unauthorized` and an explicit error: `"This account has been deactivated. Please contact the business owner."`.

4. **The Owner Self-Preservation Guard:**
   - To prevent catastrophic lockout, the backend (`UserService.ToggleUserStatusAsync`) and frontend UI strictly forbid an Owner from deactivating their own currently logged-in account (`string.Equals(user.Username, currentUsername, StringComparison.OrdinalIgnoreCase)`).
   - In the frontend roster, the Owner's row displays an active `(You)` badge and the deactivation trigger is permanently disabled with the tooltip `"Cannot deactivate your own active Owner account"`.

#### 13.5 Production Environment-Gated Authentication Security

To protect live customer data while preserving developer speed during local testing:

1. **Dual Environment Architecture (`'cloud'` vs `'local'`):**
   - The Web SPA and Mobile App maintain synchronized persistence of the active backend environment (`'cloud'` targeting live production endpoints vs `'local'` targeting `localhost:5199` or Android emulator `10.0.2.2:5199`).
   - Synced in local storage under `lechon_api_env` (with legacy fallback to `lechon_api_environment`), defaulting to `'local'` on localhost development hosts and `'cloud'` in production builds or when accessing remote domains.

2. **Environment-Aware Quick-Fill Bouncer:**
   - **On Live Cloud (`apiEnv === 'cloud'`):** The `1-TAP QUICK-FILL TEST PRESETS` container (`[ 👑 Fill Owner ]` and `[ 🧑‍🍳 Fill Cashier ]`) is **strictly hidden and completely unmounted** from the DOM/React Native tree. Switching to `'cloud'` immediately clears username, password, and error banners to prevent accidental exposure or submission of default test credentials against live production databases.
   - **On Local Dev (`apiEnv === 'local'`):** The quick-fill buttons are rendered to enable rapid 1-tap test credential population for shift testing.

\*\*


---

## 14. 🧭 Order Intake Ergonomics, Dynamic Departure Routing & Cross-Platform POS Parity

### 14.1. Daily Sequential Order Reference (`MMDDYY-XXX`) & Receipt Privacy
* **Internal Format:** Every created order is stamped with an automatic daily reference `MMDDYY-XXX` (e.g., `102126-001` for the first order created on October 21, 2026) based on the daily sequence count.
* **Internal Searchability:** Dispatchers can search by `OrderReference` or `FacebookName` alongside `CustomerName`, `ContactNumber`, and `Id` in both Web and Mobile directories.
* **Customer Receipt Privacy Shield:** Customer-facing Messenger templates (`generateBookingConfirmation`, `generateVerificationReminder`, `generateDispatchNotification`) **strictly omit** `OrderReference` and internal database `Id` values so competitors cannot infer daily sales volume.

### 14.2. Enriched Order Metadata (`FacebookName`, `Source`, `EventType`, `Landmark`)
* **`FacebookName`:** Captures the customer's exact Facebook/Messenger profile name for instant chat lookup when it differs from the recipient's legal/delivery name.
* **`Source`:** Standardized quick-select pills (`Walk-in`, `Business FB Page`, `Personal FB Account`, `Other`).
* **`EventType`:** Standardized quick-select pills (`Birthday`, `Fiesta`, `Wedding`, `Corporate`, `Other`).
* **`Landmark`:** Dedicated physical navigation cue (e.g., `"Tapat ng Shell, Dilaw na gate"`) rendered prominently on Rider Manifests, Order Dossiers, and Messenger templates, keeping `Remarks` strictly focused on **Kitchen & Prep Instructions**.

### 14.3. CMS Delivery Pricing Engine (`SystemSetting`)
* **Configurable Formula:** Stored in `SystemSettings` (`DeliveryFeeBaseFare` default `₱100.00`, `DeliveryFeeRatePerKm` default `₱15.00`) and managed via the CMS **Delivery Pricing Configuration** card (`GET /api/cms/delivery-pricing`, `PUT /api/cms/delivery-pricing`).
* **Auto-Calculation with Override:** When `Fulfillment == InHouseDelivery` (`1`) and `DistanceKm > 0`, both Web and Mobile POS forms auto-compute:
  $$\text{Suggested Delivery Fee} = \text{Round}((\text{DistanceKm} \times \text{RatePerKm}) + \text{BaseFare})$$
  Dispatchers may still manually override the `DeliveryFee` input. For `Pickup` (`0`) and `CustomerArrangedLalamove` (`2`), `DistanceKm` and `DeliveryFee` lock to `0`.

### 14.4. Distance Departure Ladder & Kitchen Anchor (`RiderDepartureTime`)
* **6-Tier Distance Departure Ladder:** When `Fulfillment != Pickup`, `RiderDepartureTime` is automatically calculated backward from `TargetDeliveryTime` based on `DistanceKm`:
  - `0.0 – 2.9 km`: `-15 minutes`
  - `3.0 – 9.9 km`: `-30 minutes`
  - `10.0 – 15.0 km`: `-60 minutes` (`1 hr`)
  - `16.0 – 20.0 km`: `-75 minutes` (`1 hr 15m`)
  - `20.1 – 35.0 km`: `-90 minutes` (`1.5 hrs`)
  - `> 35.0 km`: `-120 minutes` (`2 hrs`)
  - For `Pickup` (`0`), `RiderDepartureTime` is locked equal to `TargetDeliveryTime` (`0 min` offset).
* **Interactive Nudge Pills:** Dispatchers can adjust `RiderDepartureTime` on the fly using quick-offset pills (`-30m`, `-45m`, `-1h`, `-1h 30m`, `-2h`) or manual datetime input for holiday traffic or custom routing.
* **Kitchen Backward-Scheduling Anchor:** `SchedulingService` uses `anchorTime = order.RiderDepartureTime ?? order.TargetDeliveryTime` as the zero-hour baseline so every pig finishes packaging right as the rider departs the commissary.

### 14.5. Owner-Only Payment Voiding (“Pa-void po” Rule)
* **Cashier Boundary:** Cashiers can record additional funds but cannot alter, delete, or void a posted payment. Web and Mobile dossiers hide or disable the destructive action for non-owners.
* **Owner Authorization:** `POST /api/orders/{orderId}/payments/{paymentLogId}/void` requires the authenticated `Owner` role and a non-empty reason; cashier attempts return `403 Forbidden` with `Only store owners are authorized to void payments`.
* **Non-Destructive Reversal:** A void stamps the original `PaymentLog` instead of deleting it. `Order.Downpayment` becomes the sum of successful non-voided logs, `BalanceDue = Max(0, GrandTotal - Downpayment)`, voided rows remain struck through in payment history, and channel/daily-sales aggregates exclude them.
* **Black Box Evidence:** Every reversal appends `ActionType = "Payment Voided"`, the amount, channel, original timestamp, mandatory reason, and authenticated owner attribution to `OrderAuditLogs`.


---

## 15. 📱 Mobile Floor Action Hub & Cross-Platform Downpayment Radar

### 15.1. The Mobile Floor Action Hub (`OrdersScreen.tsx` + `FloorActionView.tsx`)
Preserving the ergonomic 3-tab mobile shell (`[📋 Orders] | [➕ New POS] | [👑 Drawer]`), the `Orders` screen features a dedicated two-segment toggle switcher:
* **`[📋 Orders Directory]`:** Master order directory with debounced search, 6 filter pills (`Upcoming`, `Today Only`, `Tomorrow`, `Balance Due`, `Recent Edits`, `Past 30d`, `Cancelled`, `All Time`), and 4-way balance custody sub-pills (`All Unpaid`, `Road Cash`, `In Drawer`, `Advance`).
* **`[⚡ Floor Action ({floorActionCount})]`:** Floor action command center aggregating urgent cashier and kitchen tasks into two high-priority operational sections with pull-to-refresh.

### 15.2. Section A: Action Required — Follow-Ups & Pending DPs

The Dashboard and Floor Action share a radar covering Philippine today through day 7, inclusive. The API includes active, dated orders that need a downpayment, a confirmed time, a completed draft, or a Delivery/Lalamove address. The No DP reason requires a positive total and balance, no positive deposit, and a non-VIP customer.
* **Countdown Urgency Tags:**
  - `[🚨 Due Tomorrow / Today]` (High-contrast red) when `daysUntil <= 1`.
  - `[⚠️ Due in {daysUntil} days]` (Warm amber) when `daysUntil > 1`.
* **Telemetry Display:** Displays customer name, Facebook/Messenger profile (`💬 {facebookName}`), target delivery datetime, pig and add-on items summary, and total balance due.
* **1-Tap Floor Action Buttons:**
  1. `[ 💬 Copy Reminder ]`: Copies a reminder for that order's outstanding details or deposit.
  2. `[ 📞 Call ]`: Launches native phone dialer for customer outreach.
  3. `[ 💵 Log Payment / Edit ]` opens the dossier's payment and edit actions. `[ ✏️ Edit / Complete ]` opens the editor for follow-ups without a deposit request.
  4. `[ Cancel ]` opens the cancellation confirmation.

### 15.3. Section B: Tonight's Defrost & Kitchen Prep Roster
Renders all pig carcasses scheduled for tomorrow's roasting batches sorted strictly by **Earliest `TahiStartTime` (Preparation Priority)**:
* **Header Summary & The Carcass Bouncer:** Dynamic count of total carcasses scheduled (e.g., `Tonight's Defrost & Prep Roster (8 Heads)`). Enforces the Defrost Roster Carcass Bouncer: add-ons (sauces, dinuguan, pancit, drinks, etc. with `MinimumWeightKg <= 0` or non-carcass category keywords) are strictly eliminated so roasters only defrost authentic pig carcasses.
* **Weight & Quantity Badges:** Displays bracket (e.g., `1x Medium Whole (22.0–24.0 kg)`).
* **Rush Defrost Detector (`IsRushDefrost`):** High-contrast red badge (`[🚨 RUSH / LATE DEFROST]`) flagged when orders are booked late (after 12:00 PM cutoff on the day prior to roasting), alerting roasters to initiate immediate rapid thawing protocols.
* **Customer & VIP Telemetry:** Highlights `👑 VIP` status for trusted accounts and indicates fulfillment destination (`🏪 Store Pickup` vs. `📍 Delivery Address`).
* **Prep / Tahi Monospace Deadline:** Formatted in bold tabular monospace (e.g., `🔪 Prep / Tahi Deadline: 07:30 AM`) so staff inspecting chest freezers can align pig thawing with the kitchen clock.
* **Direct Dossier Access:** Tapping any roster card opens `OrderDossierModal` for the underlying order.

---

## 16. Whole Lechon Freebies, Owner Verification, Duplicate Safety & Operational Alerts

### 16.1 Whole Lechon 7-Freebies Engine
* **Eligibility:** Only quantities whose category has `MinimumWeightKg >= 13` count as Whole Lechon heads. Lechon Belly (`0 < MinimumWeightKg < 13`) and add-ons never create freebie quota.
* **Standard Quota:** Each eligible head starts with one each of `Sarsa`, `1.5L Coke`, `Pancit`, `Palabok`, `Spaghetti`, `Dinuguan`, and `Puto` (`7 × wholePigCount`). Web and Mobile persist `FreebiesConfigJson` and the staff-facing `FreebiesSummary`.
* **Dynamic CMS No-Freebies Option:** Opting out zeros every count and applies `NoFreebiesDiscountPerPig × wholePigCount` to `Discount` (default ₱2,000 per whole lechon head). This discount rate is dynamically governed by the business owner in the CMS (`CmsPage.tsx` under Delivery & Pricing Configuration), persisted in `SystemSettings` (`NoFreebiesDiscountPerPig`), and surfaced via `DeliveryPricingDto`. Returning to Standard removes only the engine-applied discount without disrupting manual order discounts.
* **Raw Innards:** Enabling Raw Innards locks `Dinuguan = 0`; the cooked-dish allowance becomes `6 × wholePigCount`, and the omitted Dinuguan cannot be replaced.
* **Operations Visibility:** Kitchen and Rider Remarks cells show rose (`🚫 No Freebies`), emerald (unchanged standard), or amber (custom swap / Raw Innards) badges above ordinary staff remarks. Dossiers and Owner queues show the same summary.

### 16.2 Owner Order Confirmation Gate
* Every non-draft order immediately reserves freezer inventory and receives its backward production schedule regardless of encoder role.
* Owner-created orders and drafts are confirmed at creation. Active Cashier-created orders remain `IsOwnerConfirmed = false` until an Owner invokes `POST /api/orders/{id}/confirm-owner`.
* Confirmation stamps `OwnerConfirmedAt`, `OwnerConfirmedBy`, and `Order verified and confirmed by Owner ({username})`. Web Dashboard, Web/Mobile directories, Floor Action, and dossiers expose the pending state and Owner-only action.

### 16.3 Proactive Multi-Factor Composite Duplicate Order Radar
* **Mandatory Exact Same Calendar Day Gate:** Web and Mobile normalize both target dates strictly to `YYYY-MM-DD`. The high-visibility red duplicate alert can be evaluated only when the new order and candidate share the exact calendar date. The retired $\pm 1$ day proximity rule must never be reintroduced: Nov 8 versus Nov 9 is a legitimate consecutive-day booking and can never produce a red alert.
* **Placeholder Phone Immunity (`isPlaceholderPhone`):** Dummy/placeholder numbers (`09000000000`, `00000000000`, `09111111111`, `09999999999`, length < 10, or $\le 2$ unique digits) receive no phone match. A real name/FB-name match can still identify a repeat customer, but the placeholder itself can never contribute to a duplicate trigger.
* **Self-Match Immunity:** In Edit Mode (`EditOrderForm.tsx` on Web, `EditOrderModal.tsx` on Mobile), the active order under edit (`orderId` / `orderReference`) is excluded from duplicate evaluation.
* **Red Alert Formula:** `isDuplicate = exactSameCalendarDay && (validPhoneMatch || nameOrFacebookSimilarity || deliveryAddressOverlap)`. Phone matching supports comma-delimited CP #1/CP #2, name matching uses exact/token/Levenshtein $\ge 0.75$, and address overlap excludes Store Pickup.
* **UI Action Triggers & Submission Speedbump:**
  - **Exact date + one additional factor:** Displays `🚨 POSSIBLE DUPLICATE ORDER DETECTED!` with matching criteria, Order #, customer, date, items, and encoder, then requires an explicit submission override.
  - **Different date + valid phone or similar name:** Categorized strictly as `isRepeatCustomerOnly = true` and displays only `⭐ Repeat Customer • Active booking on [Formatted Date]`; it contributes zero date points and never produces a red alert.
  - **Different date + address alone or placeholder alone:** Produces neither a duplicate nor repeat-customer alert.

### 16.4 BIR Four-Channel Payment Mapping
* Every successful initial downpayment and later settlement writes a canonical `PaymentLog.PaymentMethod`: `Cash`, `GCash`, `Maya`, or `Bank Transfer`.
* A positive downpayment without a selected channel defaults to `GCash`; a zero downpayment persists `None`. Forms, dossiers, and settlement modals expose all four choices.
* Directory/detail projections include per-channel summaries. Web Orders aggregates the active slice into a BIR breakdown strip while dossiers retain individual payment rows and channel badges.

### 16.5 Scheduled Mobile Operational Notifications
* `expo-notifications` configures Android channel `default` at high importance after authenticated permission is granted.
* Daily local reminders run at **9:00 AM** for the 7-day follow-up radar and **4:00 PM** for the nightly defrost pull-list.
* Owner devices receive an immediate alert when the pending Owner queue increases; authenticated devices receive one when a new Rush Defrost item appears. Floor Action displays alert status and a `[ 🔔 Test Alert ]` action.

---

## 17. 2026-10-30 Mobile Operations and Settlement Parity Rollup

### 17.1 Official Messenger Form Intake

* Web and Mobile expose `utils/chatParser.ts` as the stable parser entry point, backed by their synchronized `messengerTextParser.ts` implementations.
* The parser recognizes the official `DP & Mode`, `CP #1`, `CP #2`, `Del Add`, `Pickup or Deliver`, `Delivery Charge`, `Date & Time`, multiline `Type of Event`, and `Special Request` fields. DP methods normalize to `GCash`, `Maya`, `Bank Transfer`, or `Cash`, and both order forms hydrate the corresponding selector automatically.
* Special-request freebie swaps switch to custom mode, apply explicit quantities or zeroes, and persist a customization note. Roasting/prep instructions remain in `Remarks`; unchanged examples and administrative footer boilerplate are discarded.

### 17.2 Freelance Rider Fee Settlement

* A Delivery order whose store net (`GrandTotal - DeliveryFee`) has been fully remitted is operationally paid in full when custody is `Settled`, or while custody is `InStaffDrawer` and the recorded rider remittance covers the outstanding store net. `BalanceDue` is derived rather than stored, so corrected directory/detail projections immediately self-heal legacy settled rows without a destructive data rewrite.
* Hop 2 Owner approval and direct settlement mark qualifying Delivery orders and their `DeliveryTrip` as `Delivered`. The dossier split reports `Downpayment / Store Paid`, `Rider Fee (Collected by Rider)`, and zero balance separately.
* Custody warnings are visible only for a positive balance in `InStaffDrawer` or `Uncollected`; they never appear for `Settled` or paid-in-full orders.

### 17.3 Philippine-Date Directory and No-DP Safety

* `Upcoming` uses the `Asia/Manila` calendar boundary and contains every non-cancelled order with a valid year-2025-or-later target dated today or later, including incomplete drafts. Dateless/sentinel drafts remain in Drafts and All Time only; the Drafts slice still contains both dated and dateless drafts.
* Active zero-DP, non-trusted bookings remain visible in Upcoming/Today/Tomorrow and carry `⚠️ NO DP • FOR CONFIRMATION`. Daily Kitchen and Rider sheets include the same orders with `[⚠️ NO DP - CONFIRM FIRST]` instead of hiding them behind Owner confirmation.
* Lalamove Gate cards expose `View / Cancel Order`, opening the same dossier and audited cancellation workflow used by the master directory.

### 17.4 Remittance and Rider Assignment

* Hop 1 accepts Cash, Rider GCash, Direct GCash, and Bank Transfer. Mobile renders a native 180px `react-native-qrcode-svg` handover QR for `/qr-settle/{token}` and shows target date/time on every Hop 1, Hop 2, Pickup, and Lalamove card; earlier Philippine dates receive a `Past Shift` warning.
* Web/Mobile dossiers and edit forms can assign or replace a registered rider, with a custom-name fallback, through `POST /api/logistics/assign-rider`. Successful assignment invalidates directory, dossier, schedule, manifest, and logistics caches.
* Order-update audit comparisons normalize Add-Ons, Remarks, Delivery Address, and Landmark to trimmed empty strings, preventing null-versus-empty phantom diffs.
* The Development QA data seeder is opt-in through `EnableQaDataSeeder=true`; routine API restarts never invoke its order replacement path.

### 17.5 3-Tier Urgency Alert Matrix and Operational Balance Due Sub-Pills

* **Upcoming 3-Tier Urgency Matrix:** Active non-cancelled bookings dated today or in the future (`TargetDeliveryTime >= PhilippineTime.Today`) are classified into 3 operational urgency tiers across Web and Mobile:
  - **Tier 1 — Schedule / Logistics Gap (Soft Amber):** Triggered when `isTimeTbd === true || !targetDeliveryTime || !deliveryAddress`. Displays `⏳ TIME TBD` badge (`bg-amber-100 text-amber-900 border border-amber-300 font-semibold px-2 py-0.5 rounded text-xs`) and subtle amber border accent (`border-l-4 border-l-amber-400 bg-amber-50/30`).
  - **Tier 2 — Normal Advance Deposit Follow-Up (Soft Orange / Coral):** Triggered when `downpayment === 0 && !isTrustedCustomer && balanceDue > 0 && daysUntilDelivery > 2`. Displays `⚠️ NO DP • PENDING DEPOSIT` badge (`bg-orange-100 text-orange-900 border border-orange-300 font-medium px-2 py-0.5 rounded text-xs`) and soft orange accent (`border-l-4 border-l-orange-400 bg-orange-50/30`).
  - **Tier 3 — Critical Urgent Follow-Up (Crimson Red):** Triggered when `downpayment === 0 && !isTrustedCustomer && balanceDue > 0 && daysUntilDelivery <= 2`. Displays `🚨 URGENT: NO DP (CONFIRM OR CANCEL)` badge (`bg-rose-100 text-rose-900 border border-rose-500 font-bold px-2 py-0.5 rounded text-xs animate-pulse`) and pulsing rose tint (`bg-rose-50/60 border-l-4 border-l-rose-500`). When an order satisfies both Time TBD and No DP conditions, badges stack side-by-side with row accent reflecting highest severity (Rose > Orange > Amber).
* **4-Pill Operational Sub-Filter for `💵 Balance Due`:** Returns all active unpaid orders and provides 4 dedicated operational sub-filters:
  1. `[ ⚡ Due Today / Overdue ({count}) ]` (DEFAULT): Orders scheduled on/before today (`TargetDeliveryTime <= PhilippineTime.Today`) with active balances not in staff drawer, capturing road cash and today's counter store pickups.
  2. `[ 🟡 In Staff Drawer ({count}) ]`: Physical cash held by counter staff awaiting owner Hop 2 reconciliation (`SettlementCustodyStatus == 'InStaffDrawer'`).
  3. `[ 📅 Future Receivables ({count}) ]`: Advance COD bookings (`TargetDeliveryTime > PhilippineTime.Today && BalanceDue > 0`) allowing owner audit of upcoming commitments.
  4. `[ 📋 All Unpaid ({count}) ]`: Master accounts receivable view across all active unpaid orders.
* **Kitchen Roasting Sheet Time TBD Guard:** Kitchen roasting sheets (`KitchenViewTab.tsx` and `RiderViewTab.tsx`) detect `isTimeTbd: true` or missing departure times, suppressing backward time math / midnight calculations and rendering high-visibility `[ ⏳ TIME TBD ]` badges. Confirmed scheduled orders sort chronologically at top (Priority 1, 2, 3...); Time TBD orders group at the bottom under visual divider: `⚠️ AWAITING CUSTOMER SERVING TIME — DO NOT ROAST UNTIL CONFIRMED`.

### 17.6 Philippine Time Date Normalization, Past-Year Typo Guard & Dynamic Roasting Rescheduling

* **Strict Philippine Time (`UTC+8`) Calendar Boundaries:** All backend queries and business services evaluate "Today", "Tomorrow", and date comparisons using `PhilippineTime.Today` (`UTC+8`) rather than server-local `DateTime.Today` or `DateTime.UtcNow.Date`. Frontend dates use `getPhilippineDateString(date)` (`Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' })`), eliminating `.toISOString().slice(0, 10)` UTC rollback bugs that cause local morning orders to disappear on cloud hosting (SmarterASP).
* **Past-Year Typo Guard & Startup Self-Heal:** Any date input from intake forms, edit payloads, or chat parsers where `year < 2025` is automatically normalized to `PhilippineTime.Today.Year` (`2026`). On startup and within `GetOrderDirectoryAsync`, SQL Server executes a self-healing repair (`DATEADD(year, 2026 - YEAR(TargetDeliveryTime), TargetDeliveryTime)`) to recover any active orders saved with an accidental past-year typo (e.g., `#102926-004 Jenah M. Chavez` with year `2016`).
* **Local-Wall-Clock Schedule Integrity:** Target, departure, packaging, Salang, and Tahi timestamps are treated as Philippine `DateTimeKind.Unspecified`; no UTC conversion or +8-hour addition is permitted. A missing or later-than-target Delivery departure is repaired to target minus one hour. Store Pickup may default departure to target, while Lalamove preserves an explicitly earlier courier pickup independently from customer serving time. Manual Tahi/Salang overrides survive order edits and changing Departure in `InlineScheduleEditorModal`; recalculation occurs only through `[ 🔄 Auto-Compute Tahi & Salang from Departure ]` or a freezer-stock size substitution. Startup non-destructively repairs future telltale +8-hour rows and records an audit entry.

### 17.7 3-Row Financials Card Layout (`EditOrderModal.tsx` & `EditOrderForm.tsx`)

* **Clean 3-Row Structure:** Replaces asymmetric 2-column layouts and eliminates empty white space:
  - **Row 1 (Transit Pricing — 2 columns, shown when Delivery):** Left: `Est. Distance (KM)`, Right: `Delivery Fee (₱)`, Subtitle: `Rate: ₱{baseFare} base + ₱{ratePerKm}/km`.
  - **Row 2 (Courtesy Discount — Full width):** Clean numeric input `Courtesy Discount (₱)`.
  - **Row 3 (Locked Downpayment Banner — Full width read-only):** Sleek read-only container (`bg-stone-100 border border-stone-200 rounded-xl p-3.5 flex items-center justify-between`): Left: `🔒 Downpayment / Total Paid (Locked)` + `Log or void payments via Order Dossier`; Right: `₱{lockedDownpayment.toLocaleString()}` + read-only Payment Channel badge (pill, NOT 4 toggle buttons).
* **Cash Lock Enforcement:** Eliminates interactive payment channel pills from edit order workflows, reinforcing the locked-cash rule that payments can only be appended or voided with audit logs.

---

## 18. 2026-11-05 Direct Digital Remittance and POS Math Safety

### 18.1 Direct Digital Two-Hop Verification

* Full `BankTransfer`, `DirectGCash`, `GCash`, or `Maya` customer payments go directly to the Owner account. Hop 1 records `DigitalTransferMethod`, `DigitalTransferAmount`, and the required `DigitalReferenceNote`, then moves the order to `AwaitingOwnerDigitalVerification`; it never adds that amount to `HeldByStaffAmount` or the physical Staff Drawer KPI.
* Full digital Hop 1 hides the rider QR/envelope workflow, keeps the assigned delivery rider read-only, and records the full customer transfer (or the applicable net remittance). Hop 2 is explicitly an Owner Digital Deposit Verification and closes the order only after the credited account amount matches the expected amount.
* Split payments retain strict separation: `HeldByStaffAmount` is only the cash portion, while the digital portion and its reference are shown alongside it. Owner approval writes the portions to their correct payment channels. Revert custody remains available for both full digital and split handovers.
* `RiderRegistrationHelper` rejects common bank/wallet names as riders. Startup non-destructively deactivates an existing active rider named `Bdo`; it never deletes the record.

### 18.2 Owner-to-Rider GCash Fee Payout

* When a Delivery order with `DeliveryFee > 0` is paid in full directly to the Owner, the rider collected no road cash and could not retain the fee. Hop 1, Hop 2, and order dossiers must prominently remind the Owner to send that delivery fee to the assigned rider via GCash.
* This reminder is operational guidance only: the digital customer payment remains outside the physical drawer, and Owner verification still confirms the full credited amount.

### 18.3 Bidirectional Messenger Math Validation

* Every new Messenger paste resets cart items, discount, delivery fee, downpayment state, and prior mismatch state before hydration. A blank `Total Balance :` remains `parsedTotalBalance = null`, produces no alert, and lets live cart math determine the balance.
* Parsers never infer a discount from a difference between chat balance and cart math. Discount is populated only from an explicit `Discount` line or the explicit `Less 2k` / `Less 2,000` / `No Freebies` promotion.
* When a positive parsed chat balance differs from `(items subtotal - explicit discount + delivery fee) - downpayment`, Web and Mobile show a high-visibility two-way warning. A lower chat value can be explicitly accepted as an added discount; a higher chat value can be explicitly added to delivery fee. Dismissing either case preserves the accurate cart total.

---

## 19. 2026-11-06 Directory, Scheduling, Ledger, Belly, and Rider Governance

### 19.1 Upcoming Drafts and Responsive Directory

* `hasValidTargetDate` requires a non-null target with year `>= 2025`. Upcoming includes valid future/today targets regardless of draft status; Drafts includes every draft. Web renders the seven-column table from `md` upward and a full-width mobile card below `md`, preserving address wrapping, item pills, status/NO-DP flags, schedule, total, and balance.

### 19.2 Dossier Payment Ledger Contract

* Dossiers call `POST /api/orders/{id}/payments`, which appends a successful `PaymentLog`, stamps `RecordedBy`, increments `Order.Downpayment`, derives remaining balance as `max(0, GrandTotal - Downpayment)`, and writes `[Payment Recorded]` with amount, method, user, total paid, and remaining balance. It never creates `InStaffDrawer` custody; only the custody workflow may do that.
* Startup reconciliation is strictly additive/non-destructive: when active successful non-voided payment logs exceed the cached downpayment, it raises the cached value to the ledger sum and appends a reconciliation audit entry. Future partial orders with zero held cash that were falsely marked `InStaffDrawer` return to `Uncollected`. Payment rows, orders, and customer records are never deleted.
* Web/Mobile dossiers list every transaction with timestamp and recorder, invalidate order/directory/audit caches immediately, and show the physical-custody warning only for actual `InStaffDrawer` state.

### 19.3 Lechon Belly Freebies and Parser Intake

* Belly defaults are independent of the Whole Lechon seven-item engine: 2kg/3kg = Sarsa + Dinuguan; 4kg = Sarsa + Puto; 5kg = Sarsa + Pancit (Palabok is an allowed swap). Web and Mobile create/edit forms expose Belly steppers for Sarsa, Coke, Pancit, Palabok, Spaghetti, Dinuguan, and Puto plus a custom swap note. Custom swaps remain ₱0 and persist in `FreebiesConfigJson` and `FreebiesSummary`, which feeds kitchen remarks, dossiers, and receipts.
* The synchronized parsers accept `Lechon/Letchon belly`, `nov 7, / 12pm` with 2026 default year, address/resort text and following lines under `Pickup or Deliver`, and emoji-heavy `FREEBIES` lines such as `4PCS 1.5COKE AND LIVER SAUCE`. `Delivery Charge: lalamove rate` selects Lalamove.

### 19.4 Owner Rider Registry Management

* Owner CMS exposes Delivery Riders with add and confirmed delete actions. `DELETE /api/riders/{id}` is Owner-only and removes only the dropdown registry row; `DeliveryTrip.RiderName` remains immutable historical text, so no delivery/order history is removed or orphaned. Rider query caches invalidate immediately.

---

## 20. 2026-11-10 Daily Operations: Freebies & Sides Prep Sheet, Store Paluto & Kitchen Requests

### 20.1 3rd Daily Sheet Tab: "🎁 Freebies & Prep Sheet"
* **Navigation & Tab Integration:** In `DailySheetsPage.tsx`, the daily dispatch operations workspace exposes three dedicated tabs: `Kitchen Sheet` (production, roasting, and spit kanban), `Rider Sheet` (logistics, address, anti-complacency collection checklist), and `🎁 Freebies & Prep Sheet` (sides, freebie bilao preparation, sauces, and extra kitchen paluto).
* **High-Resolution 4K Export:** When the Freebies tab is active, clicking `[ 📸 Save as Image ]` renders the hidden clean view (`FreebiesPrepViewTab.tsx` in clean mode) and exports a razor-sharp 4K PNG file named `Yumi-Lechon-Freebies-Prep-${dateStr}-4K.png` via direct blob URL download. Native `navigator.share` is bypassed to maintain manual selection of HD image upload in Messenger group chats.
* **Store Paluto Modal Launcher:** A prominent toolbar CTA `[ 🍲 + Add Store Paluto / Extra Prep ]` opens `StorePalutoModal.tsx`, allowing staff and owners to add extra kitchen prep requests without opening a mock POS order.

### 20.2 Morning Aggregate Prep Board (8 High-Contrast Summary Cards)
Section 1 computes grand preparation totals across all active orders and store requests for the selected dispatch date, summing:
$$\text{Total} = \text{Customer Whole Freebies} + \text{Customer Belly Freebies} + \text{Customer Paid Add-Ons} + \text{Store Paluto Requests}$$
The 8 high-contrast cards display:
1. **Sarsa (Liver Sauce):** Total bottles/tubs. Guarantees 1x Liver Sauce per whole lechon head even when the customer selects the "No Freebies / Less ₱2k" discount option (`noFreebiesSarsaGuaranteed`).
2. **Pancit:** Total bilaos, displaying breakdown subtitles of Freebies + Paid Add-Ons + Store Paluto.
3. **Palabok:** Total bilaos, with detailed multi-source breakdown.
4. **Spaghetti:** Total bilaos/tubs, with multi-source breakdown.
5. **Dinuguan (Cooked):** Total tubs. Automatically suppresses cooked dinuguan for whole lechon orders marked with `rawInnards: true` ("Walang Dinuguan"), displaying an explicit exclusion tag (`excludedRawInnardsOrders`).
6. **Puto:** Total packs, summing Whole Lechon freebies, 4kg Belly defaults, paid add-ons, and paluto requests.
7. **1.5L Coke:** Total bottles, summing standard Whole Lechon bottles, paid add-ons, paluto requests, and specifically **4x 1.5L Coke bottles per 5kg Belly Bilao Swap** (`bellySwaps`).
8. **🥩 Raw Innards (Hilaw):** Total bags of fresh uncooked lamang-loob reserved for whole lechon customers who explicitly requested `Walang Dinuguan / Hilaw` (1 bag per whole pig), plus raw innards paid add-on items.

### 20.3 Chronological Kitchen Packing & Prep Roster Table
Section 2 provides a chronological kitchen checklist merging customer orders and store paluto requests, sorted ascending by `TimeNeeded` (`RiderDepartureTime ?? TargetDeliveryTime` for customer orders, and `TargetTime` for store paluto requests):
* **Columns:** `TIME NEEDED` (e.g. `08:30 AM`, `10:30 AM`), `ORDER / RECIPIENT` (order reference + customer name, or recipient label), `TYPE / ITEM` (`1x XL`, `1x Belly 5kg`, or category badge), `FULFILLMENT / ROUTE` (`🛵 Rider Name`, `🏪 Store Pickup`, `📦 Lalamove`, `🏠 Internal Kitchen`), `FREEBIES & SIDES TO PACK (CHECKLIST)` (distinct color-coded pills), and `REMARKS / SPECIAL REQUESTS` (sanitized against mojibake artifacts).
* **Checklist Pill Visual Rules:**
  - `🚫 NO FREEBIES (Less ₱2k) • 1x Sarsa Only`: Prominent rose/amber pill ensuring the kitchen packs the guaranteed liver sauce while omitting the other 6 dishes.
  - `🥩 1x Raw Innards (Hilaw - Do NOT Cook Dinuguan)`: Distinctive purple badge preventing kitchen cooks from accidentally stewing the customer's reserved raw innards.
  - `4x 1.5L Coke (Bilao Swapped)`: Crimson pill highlighting 5kg belly bilao swaps.
  - `+ {Qty}x {Item} (Paid Add-On)`: Emerald green badge distinguishing paid customer add-ons from complimentary items.
  - `{Qty}x {Item} (Paluto)`: Indigo badge for internal store preparation items.
* **Time TBD Guard:** Orders with `IsTimeTbd: true` or missing target times sort to the bottom under a high-visibility cautionary divider: `⚠️ AWAITING CUSTOMER SERVING TIME — DO NOT PACK UNTIL CONFIRMED`.

### 20.4 Store Paluto / Extra Kitchen Prep Model & API Contracts
* **Purpose & Financial Safety:** Extra kitchen cooking for staff meals, owner lunch, VIP gifts, or counter buffer runs through `KitchenPrepRequest` rather than pseudo-orders. This guarantees zero ghost receivables in the cash drawer, zero fake revenue on owner analytics, and zero distortion of daily sales reconciliation.
* **Database Entity (`KitchenPrepRequest`):**
  - `Id` (INT, IDENTITY PK)
  - `TargetDate` (DATETIME2, dispatch date)
  - `TargetTime` (DATETIME2, needed time)
  - `Category` (NVARCHAR(64), "Staff Meryenda", "Owner / Family", "VIP Gift", "Store Buffer")
  - `RecipientOrLabel` (NVARCHAR(150), e.g. "Kitchen & Riders Meryenda")
  - `ItemsJson` (NVARCHAR(MAX), JSON dictionary e.g. `{"Pancit": 2, "Puto": 3, "1.5L Coke": 2}`)
  - `Remarks` (NVARCHAR(500), optional kitchen notes)
  - `CreatedBy` (NVARCHAR(100), full user attribution)
  - `CreatedAt` (DATETIME2, UTC default)
* **API Endpoints (`SchedulesController`):**
  - `GET /api/schedules/freebies-prep?date=YYYY-MM-DD`: Returns consolidated `FreebiesPrepResponseDto` with 8-card summary, chronological roster, and store paluto list.
  - `POST /api/schedules/prep-requests`: Validates category and item dictionary, serializes JSON, stamps `FullName (@username)`, and returns 201 Created.
  - `DELETE /api/schedules/prep-requests/{id}`: Deletes the prep request and returns 204 NoContent.

---

## 21. 2026-11-13 Daily Operations: Store Pickup Digital Verification, Date Warning & 1-Tap Fix, Shared Phone Radar & DP Remittance Tracker

### 21.1 Store Pickup Digital Transfers & Owner Hop 2 Digital Verification
* **The Non-Cash Counter Handover Problem:** Store pickup customers frequently settle outstanding balances upon arrival via direct mobile e-wallet (GCash, Maya) or online bank transfer rather than physical bills (e.g. `#111326-901 Robin Evangelio` with ₱10,500 balance via Direct GCash). Previously, these orders were trapped in `Uncollected` status or required cashiers to enter a paper cash envelope amount, misstating cash-in-drawer counts.
* **Database Schema & DTO Contracts:**
  - `Orders.DigitalTransferAmount` (DECIMAL(18,2) NULL)
  - `Orders.DigitalTransferMethod` (NVARCHAR(64) NULL)
  - `Orders.DigitalReferenceNote` (NVARCHAR(255) NULL)
  - `PendingPickupSettlementDto` and `PendingSettlementDropDto` expose computed properties:
    `PendingDigitalAmount => Math.Max(0m, DigitalTransferAmount ?? 0m)`
    `PendingDigitalMethod => DigitalTransferMethod`
* **Web & Mobile Manifest UI Integration:**
  - When `pendingDigitalAmount > 0`, the custody status displays `🏦 Awaiting Digital Check (₱{amount} • {method})`.
  - The column explicitly renders the pending digital amount instead of ₱0.
  - For `role === 'Owner'`, the action button displays `[ 👑 Verify Digital Deposit ]`. Clicking opens a confirmation dialog showing order number, customer name, channel, and amount.
  - Confirming calls `POST /api/logistics/settlements/orders/{orderId}/verify-digital` via `useVerifyDigitalSettlementMutation`, invalidating `['manifest']`, `['order']`, `['orders']`, `['dashboard']`, and `['downpayments']`.
  - For non-owner staff, it displays an informational badge: `Awaiting Owner verification`.
* **KPI Card 2 Interactive Toggle & Tab Visibility Guard:**
  - The top blue KPI card (`🏦 Pending Owner Digital Check`) is clickable on Web and Mobile. Clicking toggles a filter that unmasks pending digital orders even when physical cash held is ₱0, clears any active custodian filter (`selectedCustodian = null`), switches to the pickups/handover view, and renders an active border and dismissible filter banner.
  - In mobile `DrawerScreen.tsx`, `isDrawerHandoverVisible` enforces:
    `isOwner || inStaffDrawerCount + pendingDigitalCount > 0 || activeTab === 'hop2'`
    ensuring the handover tab is never hidden while digital verifications remain pending.
* **Backend Verification Service (`LogisticsService.VerifyDigitalSettlementAsync`):**
  - Validates order fulfillment is Pickup or Delivery, and custody is `AwaitingOwnerDigitalVerification` or `InStaffDrawer`.
  - Validates `DigitalTransferAmount > 0`.
  - Writes a success payment entry to `PaymentLogs` with unique reference ID.
  - Credits the digital amount to cached `order.Downpayment`.
  - If cash is also held (`HeldByStaffAmount > 0`), custody remains `InStaffDrawer` for the physical leg; if no cash is held, custody transitions to `Settled` and clears digital transfer fields.
  - Stamps an immutable `OrderAuditLog` with `ownerUsername`.

### 21.2 Past-Date / Wrong-Year Warning Banner & 1-Tap Year Fix
* **The Disappearing Order Bug:** Rush-hour order intake often leads to date typos (e.g. typing `2025` instead of `2026`, or selecting yesterday's date). Such orders vanish from `Upcoming` and `Tomorrow` filters, causing missed roasting and unfulfilled orders.
* **Timezone-Aware Detection (`Asia/Manila`, UTC+8):**
  - Evaluates target delivery dates against `PhilippineTime.Today` using `deliveryDateWarnings.ts` (Mobile) and `dateNormalizer.ts` (Web).
  - Identifies past dates when `!isDateTbd && normalizedDate < getPhilippineTodayDate()`.
  - Identifies past years when `selectedYear < currentPhilippineYear`.
* **High-Visibility Banner & 1-Tap Quick Fix:**
  - Directly below the Target Delivery Date input in `OrderForm.tsx`, `EditOrderForm.tsx`, `PosScreen.tsx`, and `EditOrderModal.tsx`, an amber/rose banner renders:
    `⚠️ PAST DATE DETECTED: Selected date ({date}) is in the past! It will not appear in Upcoming or Tomorrow tabs.`
  - If `selectedYear < currentPhilippineYear`, renders `[ 📅 Fix Year to {currentYear} ]` which updates the first 4 characters of the ISO date string to `2026` while strictly preserving the month, day, and time components, and automatically synchronizing associated departure schedules.
  - Accompanied by `[ 📅 Set to Today ]`, resetting the date to current Philippine date while preserving the chosen time.
* **Pre-Submit Confirmation Guard:**
  - Web: `window.confirm` modal halts submission if the date is in the past until explicitly confirmed by the user.
  - Mobile: `Alert.alert` intercepts save actions with Cancel and "Proceed Anyway" options.

### 21.3 POS Duplicate Order Radar Shared-Phone Clarification
* **The Shared Contact Number Conflict:** Family members, event coordinators, and catering organizers frequently place separate orders for the same date using a shared mobile or landline number. The previous duplicate radar flagged all same-date phone matches as red duplicate risks (`🚨 POSSIBLE DUPLICATE ORDER DETECTED!`), creating false alarms and operational friction.
* **Composite Similarity Categorization (`similarityHelper.ts`):**
  - Calculates `isSharedPhoneDifferentName`:
    `phoneMatches && !nameMatches && !addressMatches && currentCustomerName && existingCustomerName && currentCustomerName !== existingCustomerName`
  - Segregates matches into:
    1. `blockingDuplicateOrders`: Customer name matches, or both name and contact match.
    2. `sharedPhoneMatches`: Phone number matches, but customer name is non-empty and distinctly different.
* **Differentiated UI Presentation:**
  - Red Alert Banner (`🚨 POSSIBLE DUPLICATE ORDER DETECTED!`): Renders ONLY when `blockingDuplicateOrders.length > 0`. Triggers pre-submit confirmation prompt before allowing duplicate creation.
  - Amber Informational Notice (`ℹ️ SHARED PHONE NUMBER ON THIS DATE`): Renders when `sharedPhoneMatches.length > 0`.
    - Header: `ℹ️ SHARED PHONE NUMBER ON THIS DATE`
    - Body: `Phone number {matchedPhone} is already used on Order #{orderReference} under a different customer name ("{existingCustomerName}" • {itemsSummary}) for {date}.`
    - Subtext: `If this is a separate order using the same contact number, you may safely proceed.`
    - Frictionless workflow: Submissions with shared-phone notices proceed without blocking confirmation dialogs.

### 21.4 Downpayment & Walk-In Remittance Tracker
* **The Advance Deposit Black Hole:** Advance bookings taken days or weeks in advance (especially in-person Walk-In orders, e.g. `#111326-903 Johnmark Salipande` with ₱4,000 cash DP) placed cash in the staff drawer. Because daily manifest streams enforce the Notebook Rule (`TargetDeliveryTime <= PhilippineTime.Today`), advance deposits were invisible on daily sheets until delivery day, creating accountability gaps between cashiers and owners.
* **Database Schema:**
  - `Orders.IsDpRemittedToOwner` (BIT NOT NULL DEFAULT 0)
  - `Orders.DpRemittedAt` (DATETIME2 NULL)
  - `Orders.DpRemittedBy` (NVARCHAR(100) NULL)
  - Installed idempotently via `COL_LENGTH` startup checks in `Program.cs`.
* **API Contracts (`LogisticsController`):**
  - `GET /api/logistics/downpayments`: Returns all orders with `Downpayment > 0` as `DownpaymentTrackerItemDto[]`, including `OrderId`, `OrderReference`, `CustomerName`, `PhoneNumber`, `BookingSource`, `DownpaymentAmount`, `DownpaymentMethod`, `TargetDeliveryTime`, `CreatedAt`, `EncodedBy`, `IsDpRemittedToOwner`, `DpRemittedAt`, `DpRemittedBy`.
  - `POST /api/logistics/downpayments/{orderId}/verify`: Protected by `[Authorize(Roles = "Owner")]`. Toggles `IsDpRemittedToOwner`, stamping current owner username and UTC timestamp, or clearing verification on undo.
* **Manifest 4th Stream Tab (`ManifestPage.tsx` & `DownpaymentTrackerTab.tsx`):**
  - Navigation: 4th tab `💵 DP & Walk-In Tracker (${unremittedCount})`.
  - 3-Box Summary Strip:
    1. `⏳ Unremitted Cash DP (Held by Staff): ₱X,XXX` (urgent amber box)
    2. `⏳ Unverified Digital DP: ₱X,XXX` (sky blue box)
    3. `✅ Verified / Remitted DPs: ₱X,XXX` (emerald box)
  - 6 Filter Pills: `[ All DPs ]`, `[ 💵 Cash DP Only ]`, `[ 📱 Digital DP (GCash/Maya/Bank) ]`, `[ 🚶 Walk-In Only ]`, `[ ⏳ Unremitted (${count}) ]`, `[ ✅ Remitted to Owner ]`.
  - Master Table Columns: `CUSTOMER & MODE` (Order reference, customer name, contact number, `🚶 Walk-in` badge via canonical `isWalkInOrder`, `Encoded by @staff`), `DP AMOUNT & CHANNEL` (amount, channel badge), `EVENT DATE` (formatted target date), `STATUS & OWNER REMITTANCE` (unremitted state with `[ ✓ Mark Remitted ]` for Owner, or remitted badge with verifier, timestamp, and `[ ↺ Undo ]`).
* **Mobile Parity (`DrawerScreen.tsx`):**
  - Renders identical 4th stream tab, 3-box summary strip, 6 filter pills, card list with urgent cash styling, and Owner remittance verification.

### 21.5 Non-Destructive QA Test Seeding & Database Invariants
* **Idempotent Upsert Script (`SeedQaData_20261113.sql`):**
  - Transaction-safe (`SET XACT_ABORT ON; BEGIN TRANSACTION; ... COMMIT TRANSACTION;`).
  - Scopes deletions strictly to test references (`111326-901`, `111326-902`, `111326-903`) across `OrderItemSchedules`, `SettlementQrSessions`, `InventoryReservations`, `PaymentLogs`, `OrderAuditLogs`, `OrderItems`, and `Orders`.
  - 100% preservation of 111 baseline customer orders (total 114 orders in `LechonSystemDb`).
* **Target QA Scenarios:**
  1. `#111326-901` (Robin Evangelio): Store Pickup, 1x M Lechon, GrandTotal ₱12,700, DP ₱2,200 GCash, BalanceDue ₱10,500, `PendingDigitalAmount = 10500`, `PendingDigitalMethod = "Direct GCash"`, `SettlementCustodyStatus = "InStaffDrawer"`, `HeldByStaffAmount = 0.00`. Validates Store Pickup Digital Transfers & Owner Hop 2 Digital Verification.
  2. `#111326-902` (Bunso - Tirador): Store Pickup, phone `09174427367`, 1x Belly 2kg, GrandTotal ₱1,700, DP ₱0, BalanceDue ₱1,700. Validates Shared-Phone POS Duplicate Radar.
  3. `#111326-903` (Johnmark Salipande): Walk-in booking (`Source = "Walk-in"`), Store Pickup, phone `09175551234`, 1x L Lechon, GrandTotal ₱13,500, DP ₱4,000 Cash, BalanceDue ₱9,500, `IsDpRemittedToOwner = 0`. Validates Downpayment & Walk-In Remittance Tracker.
* **API Startup Reconciliation Invariant (`Program.cs`):**
  - Startup repair query resetting empty cash drawer custody to `'Uncollected'` must enforce:
    `AND ISNULL(o.DigitalTransferAmount, 0) = 0`
    preventing valid digital settlements (like `#111326-901`) from being incorrectly reset upon server boot.

## 22. 2026-11-13 Expense, Net Profit & Accountant Isolation

### 22.1 Dedicated Accountant Security Boundary

* `Accountant` is a dedicated expense-encoding and audit role. The idempotent local startup seed guarantees `accountant` / `accountant123` with display name `Store Accountant` without modifying an existing account or deleting any user.
* Expense CRUD, monthly/YTD summaries, and reclassification are the only finance operations shared by `Owner` and `Accountant`. Orders, schedules, logistics, operational dashboards, CMS, and every revenue report remain unavailable to `Accountant` at both API and web-route layers.
* API redaction is mandatory, not cosmetic. An Accountant response from `GET /api/expenses/summary` must return `null` for `GrossRevenue`, `NetFoodRevenue`, `DeliveryFeeRevenue`, `DiscountTotal`, `GrossProfit`, `OperatingNetProfit`, and `NetCashFlowAfterOwnerOutflows`. The client must never receive hidden sales or profit values.
* The Accountant application shell permits only `/expenses`, `📒 Expenses Ledger`, the signed-in profile, and Logout. Direct navigation to `/`, `/orders`, `/daily-sheets`, `/manifest`, `/reports`, or `/cms` redirects to `/expenses`. Owners retain the complete application and an Expenses navigation entry.
* Owner and Admin can create or edit Accountant accounts. Each canonical role has a distinct badge in staff lists and selectors.

### 22.2 Canonical Expense Ledger & Cost-Type Mapping

* `ExpenseRecord` persists `Id`, `ExpenseDate` (Philippine wall-clock date with `DateTimeKind.Unspecified`), `Category`, derived `CostType`, `ItemDescription`, nullable `Quantity`, nullable `Unit`, nullable `UnitCost`, positive `TotalCost`, `PaymentMethod`, nullable `Remarks`, `EncodedBy`, and `CreatedAt`.
* The 13 categories are fixed and mapped exactly as follows:
  - `COGS`: `Meat / Main Products`, `Ingredients & Freebies`.
  - `OPEX`: `Fuel`, `Packaging`, `Utilities`, `Labor`, `Rent`, `Equipment & Supplies`, `Taxes and Government Fees`, `Marketing`, `Staff Meal`, `Others`.
  - `NON_OP`: `Owner / Non-Operating Outflow`.
* `CostType` is always derived on the server from `Category`; client input cannot relabel it. `NON_OP` contributes to total cash outflow but is excluded from COGS, OPEX, Gross Profit, and Operating Net Profit.
* Accepted payment methods are `Cash`, `GCash`, `Maya`, and `Bank Transfer`. When quantity and total are available but unit cost is blank, the UI may display `TotalCost / Quantity` without forcing a stored manual value.
* Schema installation is additive and idempotent through `OBJECT_ID` / `COL_LENGTH` guards in `Program.cs`. Expense work must never purge, drop, truncate, reset, or overwrite existing operational records.

### 22.3 Classifier, Reclassification & Live-Pig Fast Entry

* `ExpenseCategorizer` is shared in behavior across the frontend live-entry helper and backend fallback. Packaging keywords are evaluated before meat keywords so `Lechon Belly Box` resolves to `Packaging`, while `Live Pigs`, `Buong Baboy`, and ordinary `Belly` resolve to `Meat / Main Products`.
* Live typing selects an inferred category until the encoder manually overrides the category for that row. Quick-entry presets cover Live Pigs (`heads`), Packaging (`pcs`), Market / Freebies, and Owner / Non-Operating Outflow.
* `POST /api/expenses/auto-reclassify?year=YYYY&month=MM` applies the canonical keyword rules only inside the selected month and updates both category and derived cost type. It must correctly repair belly boxes/bilao/paper/tape, Coke/palabok/bihon/cantos, gasoline, and owner-draw examples.
* Regression coverage in `expenseCategorizer.test.ts` locks classification for `Lechon Belly Box`, `10 pcs Platic Bilao 12"`, `Manila Paper`, `Live Pigs`, `Fluid - Coke 1.5`, `Toto gasoline`, `Resort DP`, and `Paluwagan`.

### 22.4 Dashboard, Ledger & Profit Math

* `/expenses` defaults to `2026-11` and supports month, category, cost type, payment method, and keyword filters. The spreadsheet-style ledger provides preset buttons, keyboard-submit inline entry, edit/delete actions, and a live `GRAND TOTAL` row.
* Both roles see annual total outflow, monthly COGS, monthly OPEX, combined operating expense, NON_OP outflow, the 13-row category breakdown, and the category distribution chart. `Total Expenses YTD` is a true January-through-December sum across operating and non-operating expense records.
* Owners additionally see `Net Food Revenue`, `Gross Profit`, `Operating Net Profit`, margin badges, and `Net Cash Flow (After Owner Outflows)` on `/expenses` and in Report 2 of `/reports`.
* Canonical formulas are: `Gross Profit = Net Food Revenue - COGS`; `Operating Net Profit = Net Food Revenue - COGS - OPEX`; `Net Cash Flow After Owner Outflows = Operating Net Profit - NON_OP`.

### 22.5 Superseded November QA Ledger Baseline

* The former 17-row November 2026 `System QA Seed` expense fixture is retired. Startup removes only rows whose November date and `EncodedBy == "System QA Seed"` identify that temporary fixture; it never removes user-encoded expenses.
* November is intentionally unseeded and therefore contains only real staff-entered records. An empty November view offers a one-click switch to the populated October 2026 ledger.
* Release verification requires `dotnet build LechonSystem.Api`, `npm --prefix lechon-system-web run build`, `npx tsc --noEmit` in `lechon-system-mobile`, `npm --prefix lechon-system-mobile run lint`, and the focused `expenseCategorizer.test.ts` Node test to pass without errors.

---

## 23. 2026-11-15 Daily Operations Integrity, October Expenses & QA Fixtures

### 23.1 DP Remittance Ordering and Zero-Value Exclusion

* `GET /api/logistics/downpayments`, Web `DownpaymentTrackerTab`, the Manifest badge count, and Mobile `DrawerScreen` use successful, non-voided advance-payment installments. Confirmed legacy orders with a positive cached downpayment can still use the order-level fallback. Drafts require a positive advance-payment installment.
* Scheduled rows sort by event time. Draft and date-TBD rows appear below scheduled events and retain their actual payment channels and remittance state.

### 23.2 Shift-Split Prep Board and Tablet-Safe Time Columns

* All eight `FreebiesPrepSummaryDto` categories expose `TotalCount`, `MorningCount`, and `AfternoonCount`. Contributions from customer orders and Store Paluto are assigned to AM when effective `TimeNeeded < 12:31:00`; all later or unscheduled contributions are assigned to PM, preserving `MorningCount + AfternoonCount == TotalCount`.
* Each prep card renders the high-contrast `☀️ AM (≤12:30 PM)` and `🌤️ PM (12:31 PM+)` pills in normal and clean/4K export modes.
* Kitchen, Rider, and Freebies tables use horizontally scrollable containers plus non-wrapping, padded, minimum-width time cells so Tahi, Salang, Departure/Pickup, and Delivery clocks cannot collide on tablet viewports.

### 23.3 Completed-Order StockOut and Schedule Date Self-Heal

* `InventoryService.DeductOrderStockIfCompletedAsync` aggregates each order's effective carcass category (`FulfilledItemCategoryId ?? ItemCategoryId`) and posts at most one `StockOut` per order/category. Serializable idempotency, `ReferenceId = Order.Id`, and the `Order #reference` reason prevent double deductions.
* Delivered, Settled, completed handover/release, and strictly past-date paid-in-full orders qualify. Physical stock displays never fall below zero. `Locked (14D)` excludes cancelled, delivered, settled, and already-posted orders.
* Startup reconciles qualifying non-cancelled orders since `2026-10-27`. Completion paths for rider QR, counter pickup, Lalamove release, and Owner verification invoke the same idempotent service.
* Order create/update and startup repair align the schedule target with the event date and preserve manual clock values. Cooking that crosses midnight and explicitly preceding-day Lalamove departures retain their calendar offsets.

### 23.4 POS Submission Reset and Exact-Duplicate Language

* Successful Web and Mobile submissions preserve the created order-reference toast, then clear Messenger paste text and reset the full form/cart to a blank order.
* When customer name, phone, event date, and normalized item summary all match an existing order, the warning title is `⚠️ ORDER ALREADY SAVED IN SYSTEM (#reference)` and explicitly says to submit again only for an additional separate booking.

### 23.5 Compiled October Ledger and Development QA Data

* `October2026ExpenseSeed` embeds spreadsheet rows 6-346 from `October Expense log.xlsx`, so Development and Production do not depend on the workbook at runtime. Occurrence-aware matching preserves legitimate duplicate rows while remaining restart-safe.
* The locked October 2026 totals are 341 rows, COGS `₱245,677.00`, OPEX `₱395,543.00`, and grand outflow `₱641,220.00`. The Paper Plate text quantity becomes `Quantity = 15`, `Unit = "by 24 pcs"`; the blank Dalandan Juice Tang channel becomes `Cash`.
* Development only seeds `#111526-901` (10:00 AM delivered/settled M StockOut), `#111526-902` (2:00 PM departure Belly 5kg plus paid Sarsa), and the 3:30 PM Staff Meryenda Store Paluto. Production receives none of these QA fixtures.

## 24. November 25, 2026 Kitchen Capacity and Paid Drafts

### Dispatch and booking

* Each whole lechon head has an `OrderItemSchedule` with a unique `(OrderItemId, UnitIndex)`. Kitchen rows show `Head 1/2`, `Head 2/2`, individual clocks, and separate roast and order totals in the screen and 4K PNG. A belly line retains its booked quantity on one row. The Rider Sheet groups by order and counts the balance and delivery fee once.
* The default Carmona kitchen has 14 pits. Silang starts inactive. The December 1 Capacity V2 contract below defines current pit usage, scheduling, and the calendar board.
* The Web Dispatch Planner shows current usage by date and branch. The Web and Mobile POS and edit forms evaluate the cart, show alternate openings when available, and allow one-tap holiday batch selection. Saving over the standard limit requires an explicit Owner approval, recorded as an order audit entry. Approval can either fit four bellies per pit or force-book the excess load.

### Payments, promos and development checks

* Web and Mobile show paid tentative drafts with a purple `📝 Tentative Draft` badge. Their successful advance installments remain actionable in the Owner remittance flow. Drafts consume zero capacity. Both order dossiers show the saved seasonal promo allocation or resolve it by package code. Fried Chicken, Shanghai, and Bopis appear when included in that allocation.
* `November25QaDataSeed` inserts only the reserved Development references. `#112626-901` has two Jumbo heads and a single ₱30,430 balance. `#112626-902` has an unremitted ₱1,000 Cash draft installment. `#122426-910` and `#122426-911` contribute 13 pits to December 24 Batch 2. Existing orders also count against the batch. The earlier December promo QA order `#122426-901` brings a database with both sets of fixtures to 14 pits.

## 25. November 26, 2026 Web Sign-In and Split Moto Deliveries

* Web validates the stored shift token and expiry synchronously. Missing, expired, or malformed sessions go directly to `/login` on a protected URL. Authenticated pages load on demand and protected dashboard, inventory, capacity, and Manifest queries wait for sign-in. Public rider QR links retain their token-based flow.
* Kitchen and Rider Sheets wrap Departure / Pickup onto two lines. Kitchen head labels through `Head 12/12` and the assigned rider fit within their table cells in the live view and 4K export.
* A delivery with two or more whole lechons can have a Lead Rider and one Backup Moto Rider. The order retains one customer bill and one collection. The lead collects the full balance and remits the balance less the usual delivery fee. The backup collects ₱0. Individual kitchen heads show the rider carrying them.
* Hop 1 offers a checked option to post the store-shouldered backup fee to the Expenses Ledger under Labor. The expense follows the order's expense link across custody reversals and re-settlement. The posting creates its own audit entry and leaves the lead's collection, fee, and net remittance intact.
* Development fixture `#112626-903` assigns the first two M heads to Adrianne and the third to Randy. The customer balance is ₱33,600, the lead delivery fee is ₱500, and net remittance is ₱33,100. The backup fee is a separate ₱500 store expense when posted.

## 26. December 1, 2026 Kitchen Capacity and Dispatch V2

* The Dispatch Planner shows a branch header, a fire-load strip from 3 AM to 8 PM with `1h` and `30m` views, and booking cards. The default departure anchors are 7 AM, 10 AM, 2 PM, and 5 PM, with an 8 PM anchor on December 24 and 31. December 25 retains the half-day cooking notice. Open a pill to see clearances, checkpoints, bookable departures, and active roasts. Open an anchor to see direct orders, shared bellies, and heavyweight spillover.
* Jumbo and S. Jumbo use burnt-orange and deep crimson badges in the Kitchen and Rider Sheets and their 4K PNG exports. The Kitchen Sheet stacks head pills inside the Size cell. The board counts heavyweight heads by size, and both Master Order Directories provide a Jumbo / S. Jumbo filter.
* Each whole lechon uses one pit. With belly sharing enabled, each XXS, XS, S, or M can share its pit with one belly of any size. Calculate safe and squeeze capacity on the remaining bellies using the branch's limits. L and larger use a dedicated pit.
* Salang begins at rider departure minus the CMS cooking time and 30 minutes for packaging. Pit occupancy ends at CookFinish. The default Salang floor is 3:00 AM every day, using the departure after delivery travel is accounted for. The Owner can change the floor and belly sharing under Kitchen Pits & Batches in Settings. Staff receive a booking conflict for early Salang. Owners can explicitly approve it and the approval enters the order audit log.
* When a roast starts before an earlier batch's departure anchor, the POS shows the overlap, projected load, and smaller sizes whose cooking windows fit. This warning supports the booking decision. The Salang floor and ordinary capacity limits continue to apply.
* The Development seeder reserves `#120326-920` for two M plus two Belly 3kg in Slot 2 and `#123126-920` for an S. Jumbo in Batch 2 with a 4:30 AM Salang. The local smoke test verifies the 2-pit load, the Batch 1 spillover, Staff and Owner outcomes with a 7:00 AM Jumbo departure, and the December Option 2 Shanghai count.

## 27. December 1, 2026 Rider Shortages and High-Volume Lists

* In Hop 1, the cashier sees the expected net remittance and enters the actual cash received in a separate field. The expected amount is the customer's balance less the lead rider fee, with a floor of ₱0. The order stores actual custody and the signed difference from the expectation. A shortage accepts an optional note and an overage displays its amount.
* In the Perla Pasaraba example, the customer paid ₱14,000 and the ₱790 rider fee left ₱13,210 expected. Cristel received ₱12,420, which is the amount added to Physical Cash in Drawer and handed over in Hop 2. The customer balance is ₱0 and the rider owes ₱790 until collection.
* Manifest and Mobile Drawer list each open shortage with the remitting rider, customer, order reference, and amount. Owners and Cashiers record the recovery with a payment channel and optional note. Collection closes the shortage and appends an order audit entry. Custody reversal clears variance and collection fields and retains the audit trail.
* The web directory starts with 30 matching orders and supports Show 30 More and Show All. Changing the search, status tab, or Jumbo / S. Jumbo filter starts a fresh page. Mobile Orders starts with 20 in a windowed list. Mobile Drawer starts with 25 per stream. Both mobile search fields wait 200 ms after typing. Bottom tabs keep visited screens mounted. Orders reuses data fetched in the last 30 seconds, and Drawer uses a 25-second freshness window.

## 28. December 2, 2026 Dispatch, Sales Attribution, and Cash Downpayments

* XXS, XS, S, and M whole lechons keep their saved Salang and departure times. With belly sharing enabled, each eligible head can host one belly within the same slot. Matching favors coverage of the belly's saved window and allows up to 30 minutes outside the host window at either edge with overlap. Kitchen View and its 4K export display the teal advisory with the host's priority, size, and Salang. The slot breakdown lists each pair.
* Web and Mobile POS and Edit Order show assisting-admin chips under Event Type. Owner and Cashier can tag an order directly in its details. Settings CMS lets the Owner add, rename, and deactivate sales admins. Changes to order attribution are audited.
* Report 3 and CSV use canonical roster names for known aliases. Blank attribution appears as `Unassigned / Direct`. Historical attributions stay reportable when a roster entry is deactivated.
* All active Cash downpayments count toward counter custody, including Facebook bookings. `Cash DP (Store Counter)` filters by custody and `Walk-In Bookings` filters by booking source. Cash DP cards keep the original source beside `🏪 Cash @ Store`. POS and Log Payment show the custody note for non-walk-in Cash payments.
* The December 2 development mirror uses `C:\temp\yumi_live_dec02.bak` and the strictly local connection in `LechonSystem.Api/appsettings.Development.json`. Keep `SeedQaFixtures` false for live-mirror work. The snapshot contains 527 orders and 763 payment logs.

## 29. December 3, 2026 Order Editing, Follow-Ups, and Smart Capacity

* Opening Web or Mobile Edit Order hydrates the saved discount, delivery fee, departure, promo, freebies, assisting admin, and draft flags. Explicit promo or whole-quantity changes can recalculate the default cash discount. Distance edits or a switch to Pickup/Lalamove can recalculate the delivery charge. Schedule edits and quick adjustments update departure when requested. An unchanged edit preserves the saved snapshot and creates no order-update audit entry.
* The dated dispatch attention panel is expanded by default when there are orders to review. The panel stays outside the 4K PNG capture and print/PDF layouts. Completing an order refreshes the dispatch and capacity queries.
* The board evaluates each size over its full roast window at every anchor. A pit becomes available at the previous roast's CookFinish. Weekends and December 24/31 also show cart-aware POS recommendations, sizes that fit a blocked time, and the earliest feasible departure with delivery travel time preserved. Other weekdays show the ordinary booking check and 3 AM floor.
* On the November 8 mirror, 7 AM reaches 15/14 and 10 AM reaches 6/14. The 10 AM booking anchor is full because earlier cooking hours are congested. 2 PM is limited by S. Jumbo, whose Salang would overlap a 14-pit load at 8:30 AM. 5 PM is open.

## 30. December 3, 2026 Interactive Steel-Pole Belly Piggyback Pairing

* **Locked Steel-Pole Physics:** A single `tuhugan` steel pole holds one eligible `XXS`, `XS`, `S`, or `M` Whole Lechon Host at the gear end and at most one Lechon Belly (`2kg`–`5kg`) at the tip. Both items `Tahi` and `Salang` identically (`SyncedSalang = min(HostBaseSalang, BellyBaseSalang)`, preserving exact `Tahi`→`Salang` offset) and never start late (`|BellyBaseSalang - HostBaseSalang| <= 30m`, with `< 03:00 AM` Earliest Salang Guard unless Host already holds early approval).
  * `HostExact` (`0 <= diff <= 30m`): Host stays at `0m` shift; Belly starts `0–30m` early.
  * `HostEarly` (`-30m <= diff < 0`): Belly stays at `0m` shift; Host is pulled `1–30m` early and displays the `MOD` badge.
  * `BellyPullOffTime = SyncedSalang + BellyCookMinutes` (`120m` for `2–4kg`, `135m` for `5kg`).
* **Multi-Belly Kitchen Splitting & 1-Row Rider View:** Multi-quantity Bellies (e.g., `2x Belly 3kg`) split into individual `Belly 1/2`, `Belly 2/2` roast rows in Kitchen View so each unit can pair onto an independent pole (`POLE A`, `POLE B`, ...) or remain standalone, while Rider View (Cash Splits) remains strictly one consolidated financial row per order.
* **Two-Way Pole Controls & Resilience:** Kitchen View renders 1-click Smart Pole Picker popovers (`💡 Pair Pole`, `Host Exact` first then `Host -X m`, plus `⬜ Keep Standalone Belly Pole`), adjacent Host+Belly chronological sorting with dynamic per-branch `P1..PN` priority renumbering, and two-way `POLE A..` badges (clean badges kept in 4K PNG export, interactive picker controls hidden). Order cancellations or edits shifting Salang past `±30m` or upgrading Host above `M` automatically unlink stale poles and restore original timestamps cleanly.
* **Locked whole-and-belly poles** `KitchenCapacityService` counts one shared pit across `[SyncedSalang, HostCookFinish)`. The fire-load strip shows that window, and `lockedPoleItems` details the linked orders. Belly-only groups and unlinked bellies follow the precedence in the December 6 dispatch section.
* **Cross-Day Isolation & Stale-Interval Guard:** `KitchenCapacityService` scopes day projections (`GetDayAsync`, `EvaluateAsync`) strictly to orders whose effective `KitchenDate` falls within `[from, through]` (preventing next-day early-AM orders such as `04:00 AM` Store Pickup `#113026-001` from bleeding onto the prior day's hourly fire-load strip). `ResolveStart` rejects negative or implausibly long (`> min(480m, cookMinutes + 120m)`) stale `SalangStartTime` spans and falls back to deterministic `Departure - 30m - cookMinutes`, while `SynchronizeItemSchedulesAsync` and `AnchorClockToTargetDate` prevent manual-override clock drift across AM/PM edits. Kitchen View renders locked pairs inside a continuous framed 2-row colored block with a vertical `┌─` / `└─▶` arrow connector in `Priority` and stacked non-overflowing `POLE` pills (`🔗 POLE A` / `SAME POLE ↓` and `↳ POLE A` / `PULL {Time}`).


