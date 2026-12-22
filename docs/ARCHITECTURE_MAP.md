# Codebase Architecture Map

### December 22 Isolated Shift & Tahi Planner

- **Backend (`Models/ShiftPlannerModels.cs`, `Data/ShiftPlannerSchema.cs`, `DTOs/ShiftPlannerDtos.cs`, `Services/ShiftPlannerService.cs`, `Controllers/ShiftPlannerController.cs`, `LechonDbContext.cs`, `Program.cs`):** Idempotent startup DDL (`ShiftPlannerSchema.InitializeAsync` under `!SkipDatabaseStartup`) creates `DispatchCrewMembers`, `DailyShiftSettings`, `DailyShiftBlocks`, and `DailyShiftAssignments`. `ShiftPlannerController` (`[Authorize(Roles = AppRoles.Dispatch)]`) exposes `GET /api/shift-planner/day`, `PUT /api/shift-planner/day/settings`, `POST /api/shift-planner/day/preset`, `POST /api/shift-planner/day/copy-from`, shift/assignment CRUD, and case-insensitive deduplicated crew CRUD. `ShiftPlannerService` combines `ISchedulingService.GetDailySheetsAsync`, `KitchenCapacityService.GetDayAsync`, and `ISchedulingService.GetFreebiesPrepSheetAsync` to compute signed-offset hourly Tahi bottlenecks, wave Tahi rollups, *Saluhan* overlaps, and per-shift workloads with zero financial fields.
- **Web (`hooks/useShiftPlanner.ts`, `utils/shiftPlannerHelpers.ts`, `components/schedules/ShiftTahiPlannerTab.tsx`, `TahiBottleneckVisualizer.tsx`, `ShiftRosterCard.tsx`, `ShiftBlockFormModal.tsx`, `pages/DailySheetsPage.tsx`):** Mounts the `👥 Shift & Tahi` tab inside `DailySheetsPage.tsx` strictly for `roleAccess.dispatch` (`Owner`, `Admin`, `Manager`), integrating Clean View, Print/PDF, 4K PNG export, native `<dialog>` shift/copy modals, inline crew assignment/creation, and zero-peso `formatMessengerShiftSchedule` clipboard export.

### December 21 Shift sign-in and schedule checks

- Web `services/authSession.ts` stores the local sign-in timestamp and token lifetime in the active session record. The first auth read removes expired credentials with a 30-second buffer. Cashier permission refreshes retain the original lifetime.
- Both clients use `utils/scheduleGuardHelper.ts` for the same wall-clock cutoffs, previous-day comparison and AM/PM flip. POS and Edit use the effective departure schedule for their banner and pre-save confirmation.

### December 21 Draft-aware planning and rider assignment

- `OrderService` and `SchedulingService` synchronize timed draft roast units. `OrderScheduleStartupRepair` backfills missing units under the kitchen lock during database startup. `KitchenCapacityService` includes timed drafts in wave and hourly workloads. The legacy kitchen roster and `LiveFloorService` use the confirmed-only scheduling projection, including confirmed-only Peak Oven and pole allocation.
- `DashboardService` adds `isDraft` and `hasNoDownpayment` to the defrost roster. Its calendar totals include dated drafts, with `draftCount` and `timeTbdCount` alongside the size breakdowns. Slots expose `usedPits`, `totalPits`, `remainingPits` and the configured Peak Oven counters.
- `SlotsPage` reuses the Web Order Calendar and consumes `GET /api/kitchen-capacity/day?availabilityOnly=true`. The opt-in response contains aggregate wave, oven, zero-pit belly and hourly metrics. The default response continues to serve the planner and POS. Mobile consumes the shared calendar and day capacity metrics.
- `Users.CanAssignRiders` defaults to false. `StaffAuthorization` resolves effective access from the role and the persisted Cashier flag on JWT validation. `PATCH /api/users/{id}/permissions` uses staff-account management authorization and Owner protection. The rider assignment policy gates Daily Sheets and Live Operations dispatch. Schedule edits, Live Floor endpoints and Owner approvals use their existing role guards.

### December 18 Paid-in-Full Upgrade Re-Open, PH Audit Timestamps & Live Floor / TV Polish

- **Backend (`OrderService.cs`, `Program.cs`, `LogisticsService.cs`, `InventoryService.cs`, `LiveFloorDtos.cs`, `LiveFloorService.cs`):** `CalculateOperationalBalanceDue` distinguishes genuine Hop 2 Rider COD settlements (`IsHop2SettlementReference` / `HasRiderDoorFeeSettlementEvidence`) from upgraded advance-paid orders; `UpdateOrderAsync` and idempotent `ReopenStaleSettledOrdersAsync` (run on startup in `Program.cs`) transition stuck `"Settled"` orders with positive unpaid remainder to `"Uncollected"` without mutating `PaymentLogs` or DP remittance flags. All audit/payment/remittance DTOs stamp `DateTime.UtcNow` and `DateTime.SpecifyKind(..., DateTimeKind.Utc)`. `UpdateFloorStageRequest.SalangActualStartedAtUtc` validates within ±18h of now/schedule date, applies across whole poles, and returns UTC `EstimatedPullTime`.
- **Web & Mobile (`philippineTimestamp.ts`, `orderBalance.ts`, `freebiesHelper.ts`, `OrderDetailsModal.tsx`, `OrdersPage.tsx`, `OrderDossierModal.tsx`, `DownpaymentTrackerTab.tsx`, `DrawerScreen.tsx`, `LiveFloorControllerTab.tsx`, `LiveTvBoardView.tsx`, `DailySheetsPage.tsx`):** Deterministic Hermes-safe PH `UTC+8` formatter (`formatPhilippineTimestamp`), defensive `resolveDisplayedBalanceDue`, and `resolveDossierPromoPills` deduplication across Web & Mobile. Web Pit Picker adds `Actual Salang Start Time (PH)` chips/input + preview; TV Board adds `READY TO PULL OFF FIRE` strip, per-pit/oven `COOKED — PULL NOW` banners, and Web Audio 3-note alarm (`Alarm: ON/OFF`, 30s repeat); `DailySheetsPage` header logo links to `/`.

### December 17 Kitchen Live View & Read-Only TV Board

- **Backend:** `LiveFloorSchema.cs` (idempotent `COL_LENGTH`/`OBJECT_ID` startup migration in `Program.cs`) adds 13 floor-tracking columns to `OrderItemSchedules` and creates `DailyFloorTagLocks`. `LiveFloorController.cs` (`GET /api/live-floor/day`, `POST /api/live-floor/lock-tags`, `POST /api/live-floor/unlock-tags`, `PATCH /api/live-floor/items/{scheduleId}/stage`) and `LiveFloorService.cs` enforce `AppRoles.Dispatch` (`Owner,Admin,Manager`), zero financial DTO properties, Kitchen View `P1..PN` priority parity, locked `P#` + lazy `R1..` rush tagging, fixed pit conflict checks (`409`), whole-pole loading, and multi-unit sibling summaries. `LogisticsService.cs` auto-advances floor schedules to `'Out'` whenever `RoutingStatus` transitions to `Delivered`.
- **Web:** `useLiveFloor.ts` polls `/api/live-floor/day` every 10s with `keepPreviousData`. `DailySheetsPage.tsx` adds the `Live View` mode (`LiveFloorControllerTab.tsx` with native `<dialog>` Pit Picker & Lock confirmation) and `📺 TV Board` launcher without modifying `Edit Mode`/`Clean View`/exports. `App.tsx` mounts `/daily-sheets/tv` (`LiveTvBoardPage.tsx` → `LiveTvBoardView.tsx`) outside `RootLayout` with Screen Wake Lock and 1s countdown ticks.

### December 17 Mobile Slots tab

- `lechon-system-mobile/src/components/MainShell.tsx` renders 4 bottom tabs (`Orders`, `Slots`, `New POS`, `Drawer`) for `AppRoles.Operations` (`Owner`, `Admin`, `Manager`, `Cashier`) and manages optional `prefillSlot` (`{ date, time?, key }`) handoffs from `SlotsScreen` to `PosScreen` without resetting unrelated POS drafts.
- Mobile Slots consumes the Operations-only `GET /api/kitchen-capacity/day` and `GET /api/dashboard/order-calendar` endpoints. `SlotsScreen` and `slotsHelper` use the capacity and calendar contracts for exact remaining counts, size-fit checks, Peak Oven, zero-pit belly openings and the hourly fire load.

### December 16 finance operations

- `POST /api/logistics/downpayments/bulk-remit/preview` and `POST /api/logistics/downpayments/bulk-remit` share the Tracker advance-payment filter and convert the inclusive Manila date into an exclusive UTC bound. The Owner-only write updates installment and parent remittance flags and writes per-order audits in a serializable transaction. Web and Mobile invalidate the Manifest and Dashboard caches, including the digital DP alert.
- The 15-second digital DP status poll keeps the full unverified tally and adds staff-only payment IDs for notification and session baselining. Booking, edit, and manual payment writers snapshot the authenticated recorder's role. Web and Mobile advance a shared per-session watermark before sending a staff notification, including across bulk remittance and repeated query responses.
- `POST /api/expenses/batch` validates up to 200 rows through `ExpenseService` and `ExpenseCategorizer` before one transaction. `BulkExpensePasteModal` uses `bulkExpenseParser` for both paste formats and compares the edited sum with the receipt total. Expense summary revenue and profit fields are null for Accountant.
- `ReportService` classifies successful ledger entries using settlement references and includes eligible cached legacy DPs and physical cash in staff custody. The additive Report 4 fields expose store collections, rider-retained fees, overpayments and the channel sum. `ReportsPage` shows the same reconciliation in the report and CSV.

### December 15 POS, pricing and split motorcycle deliveries

- The POS success dialog in OrderForm wraps variable text, keeps peso amounts visible and confirms a successful clipboard write. CmsPage preserves the legacy discount field in delivery-pricing writes while exposing only delivery rates in the accordion.
- SplitRiderService shares the two-whole-head minimum across order and schedule assignment. A first backup selected on a head sets one backup head and defaults its fee to the delivery fee. The order-level editor accepts a separate fee. Owner, Admin and Manager can use both assignment routes, and Hop 1 links one Labor expense across custody reversals.

### December 14 Pass 2 role authorization

- `Common/AppRoles.cs` defines the API role groups. Controller authorization separates Operations reads, Dispatch, Settings, and Expenses. Sensitive settlement and approval actions use the Owner role. Authenticated requests recheck the active staff role against the signed session.
- `UserService` checks the acting role and the existing and requested target roles before writing staff records. The user role participates in optimistic concurrency so a stale edit cannot change an account promoted to Owner.
- Each client's `utils/roles.ts` defines route, role badge, and financial total visibility rules. Manifest and Drawer derive permitted totals from per-order or installment responses. There is no store-wide peso summary response on those endpoints. The digital DP alert status endpoint is Owner-only and returns a count and latest log ID.
- Owner QR approval requires a signed-in Owner. Public rider QR signing remains available. Frontends keep individual custody controls and show verification actions according to role.

### December 14 Pass 1 operations

- `SchedulingService.GetFreebiesPrepSheetAsync` assigns side-dish quantities to six PH departure-time buckets. `FreebiePrepTimingDto` exposes `batches` alongside the legacy AM and PM totals. `FreebiesPrepViewTab` uses the same six rows in live, clean, print, and PNG views.
- `DashboardService.GetOrderCalendarAsync` combines delivery-date demand totals with branch-scoped capacity. `KitchenCapacityService.GetMonthlySlotsAsync` loads orders, schedules, presets, profiles, and pole records in monthly batches. Each date uses the same availability calculation as the daily capacity endpoint.
- `pending-owner-confirmations` adds contact, departure, fulfillment, balance, promo, and admin attribution to the approval response. The Owner-only `GET /api/logistics/downpayments/unverified-digital-status` provides a count and latest payment-log ID for the 15-second Web and Mobile polls.
- `DailySheetsPage` mounts export tables on demand. Kitchen and Oven rows memoize stable inputs. Pole actions close before starting the request. Schedule and capacity queries cancel stale reads and share one post-mutation refresh. The API batches pole order and opt-out reads and persists resequencing with the mutation and audit entries.

### Unified Date-Driven Promo Campaigns & Multi-Pig Split Promos

- **Backend CMS & Resolution:** `PromoPackage.cs`, `LechonDbContext.cs`, and `Program.cs` (idempotent `COL_LENGTH` DDL for `StartDate`/`EndDate` `date` columns, CORS `X-Promo-*` exposed headers, and `MIXED_SPLIT` self-heal exemption) support `SeasonScope = "DateRange"`. `PromoDateRules.cs` implements 4-tier `ResolveForDate` (`DecemberPeak` > covering `DateRange` > `DecemberRegular` > `Regular`) and full-catalog `ValidateSelection`. `PromosController.cs` and `PromoDtos.cs` expose `GET /api/promos/for-date[?includeMeta=true]`, `GET /api/promos/resolve`, and Owner-only `POST /api/promos/clone-campaign` (`ClonePromoCampaignRequest`/`ClonePromoCampaignResponse`, `PromoResolutionResponse`).
- **Backend Split Persistence & Prep Aggregation:** `FreebiesHelper.cs` adds `PromoSplitRow`, `ParsePromoSplits`, `ExtractPromoSplitCodes`, `NormalizePromoSplits` (per-row `rawInnards` Dinuguan suppression, `discountAmount > 0` `Sarsa Only` labeling, and 10-dish root aggregation), and `NormalizeOrderFreebies` overload with `promosByCode`. `OrderService.cs` validates every split row against `PromoDateRules.ValidateSelection`, truncates `PromoPackageCode` (`100`) / `PromoPackageLabel` (`200`), and guards unchanged edits against ghost audits. `FreebiesPrepDtos.cs` (`FreebiePrepRosterRowDto.FreebiesConfigJson`) and `SchedulingService.cs` (`GetFreebiesPrepSheetAsync`, `GetDailySheetsAsync`) load split codes and aggregate all 10 dishes + independent `RawInnardsHilaw` + `WholeFreebies`/`NoFreebiesSarsaGuaranteed` Sarsa across all calendar dates.
- **Web CMS, POS, Dossiers & Dispatch:** `usePromos.ts` adds `"DateRange"`, `startDate`/`endDate`, and `useClonePromoCampaign`; `PromoPackagesCms.tsx` adds `Custom Date Range`, `Scheduled Date-Range Campaigns` date pills, **`📋 Copy Campaign`**, and **`Duplicate`**. `PromoPackageSelector.tsx` unifies all dates in `OrderForm.tsx` and `EditOrderForm.tsx` (with `FreebiesSelector` `hideWholeLechon={true}`), adds `Same Promo for All` / `Split Promo Per Pig`, per-row `Customize / Swap` (`computeRawInnardsCookedQuota`), and legacy/out-of-scope hydration. `freebiesHelper.ts`, `useFreebiesPrep.ts`, `FreebiesPrepViewTab.tsx`, `KitchenViewTab.tsx`, `OrderDetailsModal.tsx`, and `OrdersPage.tsx` render split badges/pills and combined totals; `messengerTextParser.ts` + `orderSchema.ts` emit `promoSplitHints` (`ParsedPromoSplitHint`).
- **Mobile POS, Edit, Dossier & Parser:** `usePromos.ts`, `PromoPackageSelector.tsx`, `PosScreen.tsx`, `EditOrderModal.tsx`, `OrderDossierModal.tsx`, `editOrderDiscount.ts` (`switchSplit`, `changeSplitRows`, split `changeWholeQuantity`), `freebiesHelper.ts`, and `messengerTextParser.ts` mirror Web's unified all-date promo selector, `Split Promo Per Pig` allocation/quota rules, manual discount preservation on unchanged edits, split dossier pills, and `promoSplitHints` intake hydration from the delivery-date query cache.

### Peak Oven and departure editing

- `KitchenCapacitySchema.InitializeAsync` adds `KitchenBranches.PeakOvenEnabled`, `KitchenBranches.PeakOvenBellyCapacity` and `OrderItemSchedules.CookingStationOverride` with `COL_LENGTH` guards. The Owner-only branch PUT accepts the optional settings and preserves saved values when omitted.
- `KitchenCapacityService` resolves station allocation with the same `KitchenPiggybackMatcher` waves for day capacity, POS projections and the dispatch roster. The capacity DTOs add Oven meters, schedule IDs and fit fields. Daily Sheets retains the unified `items` response and adds `ovenItems` by cooking date, including genuine prior-day departures.
- `POST /api/schedules/items/{scheduleId}/cooking-station` shares the kitchen transaction lock with booking and settings. Oven moves restore and unlink charcoal poles and write an order audit entry. Owner-only `POST /api/schedules/oven/sync-salang` aligns rows to the earliest Oven Salang. `OvenViewTab.tsx` uses the dispatch export renderer and the schedule editor. The editor sends explicit confirmation for any same-day departure before Salang.

### Peak waves and created-date directory

- On Dec 24, 25 and 31, `KitchenPiggybackMatcher` provides the shared PH departure/pickup ranges for `KitchenCapacityService` and `SchedulingService`. The waves cover before 10 AM, 10 AM to before 2 PM, 2 PM to before 5 PM, 5 PM to before 8 PM, and 8 PM onward. On Dec 25, the 5 PM wave continues through the end of the day. Auto belly poles stay within their wave. Existing manual poles spanning a boundary retain one pole identity and consume one pit in the host's or lead belly's wave. The day response includes `isPeakWaveMode`, `departureRangeLabel` and `zeroPitBellySlots` per wave. Evaluation returns the resolved wave and range alongside `sizeCapBlocked`, `maxAllowedPeakSize`, and `blockedHeavyweightSizes`. The fire strip still sweeps real `[Salang, CookFinish)` intervals for charcoal planning.
- `OrderService` maps saved item IDs before applying edits, inserts each new ID-zero line separately, validates category changes, and reconciles per-unit schedules and freezer holds in the order transaction. Order details expose `requiresRoastItemReview` for inconsistent legacy orders. Peak size approvals record an Owner audit entry.
- `GET /api/orders/directory?filterTab=created-date&createdDate=YYYY-MM-DD` converts the Philippine calendar day to a half-open UTC `CreatedAt` window. It includes drafts and active orders newest first. Both clients format the UTC timestamp in Manila and tally quantities and `AssistedByAdmin` for the selected day.

### 1. Directory Tree

#### Backend (.NET 10 Web API):

- `LechonSystem.Api/Models/BellyPoleGroup.cs` & `LechonSystem.Api/Data/PiggybackSchema.cs`: Additive Multi-Belly Steel-Pole tables (`BellyPoleGroups`, `BellyPoleGroupMembers`, `BellyAutoGroupOptOuts`) plus unified chronological `POLE A..Z` sequencing across `PiggybackPoleLinks` and `BellyPoleGroups`.

- `LechonSystem.Api/Services/KitchenPiggybackMatcher.cs`, `KitchenCapacityService.cs`, `KitchenCapacityDtos.cs`, `SchedulingService.cs`, and `SchedulesController.cs` handle multi-belly pole precedence, the three-belly safe limit, Owner-only four-belly squeeze, atomic switches to a `≤M` host, and Zero-Pit Belly Slot Maximizer openings/suggestions/confirmation (`zeroPitBellyOpenings`, `totalZeroPitBellySlots`, full-day un-capped `zeroPitBellySuggestions`, `isZeroPitBellyFit` safe-window confirmation, false cross-batch collision suppression on 0-extra-pit fits, and `5kg` CookFinish extension overcap guard). Grouped fire loads run from synced Salang to the latest member CookFinish.

- `lechon-system-web/src/components/daily-sheets/PolePairingControls.tsx`, `KitchenViewTab.tsx`, `KitchenCapacityMonitor.tsx`, `dispatchRoster.ts`, `lechon-system-web/src/components/ui/orders/KitchenCapacityGuard.tsx`, `lechon-system-web/src/utils/kitchenCapacity.ts`, `lechon-system-mobile/src/components/orders/KitchenCapacityField.tsx`, & `lechon-system-mobile/src/utils/kitchenCapacity.ts`: Multi-row Kitchen border frames (`┌─ / ├─▶ / └─▶`), `BellyPoleBadgeControl` (`AUTO` Edit-only tag, zero `PULL` badge), 2-section `Pair Steel Pole` picker, Slot Breakdown & Hourly Fire-Load grouped pills, Zero-Pit Belly Slots header pill/popover + full-hour hint (excluded from Clean View/PNG), Web & Mobile POS emerald `Fits at 0 Extra Pits` confirmation banner + grouped count-aware 6-closest/`Show all` expandable chips, and `data-export-group-key="belly-pole-{groupKey}"` atomic multi-page PNG page-break protection.

- LechonSystem.Api/Services/OrderAttention.cs: Centralizes order attention & address placeholder sanitization (`IsStorePickupAddressPlaceholder`, `SanitizeAddressForFulfillment`, `IsMissingLocation`, `NeedsDownpayment`) so stale `"Store Pickup"` literals are stripped on Delivery/Lalamove saves and daily-sheet projections.

- lechon-system-web/src/utils/fulfillmentAddress.ts & lechon-system-mobile/src/utils/fulfillmentAddress.ts: Parity helpers for clearing Store Pickup placeholders on Pickup→Delivery/Lalamove switches and formatting dispatch locations (`No address` instead of `"Store Pickup"` for Delivery orders).

- lechon-system-web/src/utils/dispatchExportPagination.ts & lechon-system-web/src/components/daily-sheets/ExportSheetsModal.tsx: Height-based 4:3 multi-page PNG pagination engine (`paginateExportRows`, `resolveCleanPrepGridCols`, `EXPORT_MAX_PAGE_HEIGHT = 1440`, `EXPORT_DOWNLOAD_STAGGER_MS = 450`) with atomic Steel-Pole pair protection, Freebies Page-1 dedicated Totals Board splitting, and native `<dialog>` multi-page export modal.

- LechonSystem.Api/Controllers/AnalyticsController.cs: Exposes read-optimized aggregations for business intelligence (sales velocity, delivery SLAs, material wastage) using .AsNoTracking().
    
- LechonSystem.Api/Controllers/AuthController.cs: Exposes POST /api/auth/login for 12-hour shift issuance and GET /api/auth/me for user profile retrieval.
    
- LechonSystem.Api/Controllers/CmsController.cs: Exposes endpoints for mutating global menu pricing, category cooking profiles, creating/soft-deleting item categories, fetching chronological price history logs, and reading/updating CMS Delivery Pricing rates and the No-Freebies Opt-Out discount (`GET /api/cms/delivery-pricing`, `PUT /api/cms/delivery-pricing`).
    
- LechonSystem.Api/Controllers/CustomersController.cs: Exposes endpoints for reactive customer profile lookups by primary phone or Facebook name (`GET /api/customers/lookup`) and updating/upserting customer preferences and complaint history notes (`PUT /api/customers/{id}/notes`, `PUT /api/customers/by-phone/{phone}/notes`), supporting dual-contact comma-separated phone matching.
    
- LechonSystem.Api/Controllers/DashboardController.cs & LechonSystem.Api/Services/DashboardService.cs: Exposes read-only queries for operational widgets (pending confirmations <= 4 days, verifications <= 2 days, carcass-only defrost roster via the Defrost Carcass Bouncer, peak-season price renegotiation targets, and `GET /api/dashboard/order-calendar` with per-day `wholeSizeBreakdown` & `bellySizeBreakdown` using fulfilled categories).
    
- LechonSystem.Api/Controllers/InventoryController.cs: Exposes endpoints to retrieve item categories, dual-stock live balances (physical on-hand vs. 14-day forward commitments), direct freezer receiving, and an auditable chronological history of physical stock ledger movements.
    
- LechonSystem.Api/Models/PaymentLog.cs: Added `IsRemittedToOwner` (bool, default false), `RemittedAt` (DateTime?), and `RemittedBy` (string?) enabling per-installment remittance tracking from the cash drawer to owner custody.

- LechonSystem.Api/DTOs/DownpaymentTrackerDtos.cs: Dual-aliased contract (`Amount`/`DownpaymentAmount`, `PaymentMethod`/`DownpaymentMethod`, `EventDate`/`TargetDeliveryTime`, `IsRemittedToOwner`/`IsDpRemittedToOwner`, `RemittedAt`/`DpRemittedAt`, `RemittedBy`/`DpRemittedBy`) and installment fields (`PaymentLogId`, `PaidAt`, `ReferenceNumber`, `InstallmentIndex`, `InstallmentCount`) preserving backwards compatibility across Web and Mobile.

- LechonSystem.Api/Data/November23QaDataSeed.cs: Development-only, insert-only fixture writer for November 23 QA orders (`#112326-901` with 3 installments totaling ₱6,500 split cash/GCash; `#112326-902` with ₱11,700 uncollected freelance net remittance).

- lechon-system-mobile/src/utils/paymentChannelHelper.ts: Pure TypeScript helper for channel badge formatting (`getPaymentChannelBadgeText`) guaranteeing multi-channel `🔀 Split (GCash + Cash)` badge rendering across dossier modals and unit test environments.

- LechonSystem.Api/Controllers/LogisticsController.cs: Handles HTTP requests for retrieving unassigned ReadyForDelivery items, committing batch rider dispatches, tri-modal counter settlements, Lalamove pre-release verification, and per-installment remittance toggling (`POST /api/logistics/downpayments/logs/{paymentLogId}/toggle-remittance`).
    
- LechonSystem.Api/Controllers/OrdersController.cs: Provides endpoints for order ingestion with user attribution (CreatedBy), daily OrderReference generation (`MMDDYY-XXX`), dual-contact numbers (`ContactNumber` max length 45 for primary CP #1 and secondary CP #2), manual lifecycle state transitions, cancellation workflows, Master Ledger directory retrieval, safe order modifications, Owner-only payment voiding, and immutable change audit logs.

- `LechonSystem.Api/Controllers/PromosController.cs` provides authenticated promo-catalog reads (`GET /api/promos`, `GET /api/promos/for-date`, `GET /api/promos/resolve`) and Owner-only management (`POST`, `PUT`, `DELETE`, `POST /api/promos/clone-campaign`). `PromoDateRules` resolves `DecemberPeak`, covering `DateRange`, `DecemberRegular`, and `Regular` fallback dates and honors `AllDates` and `AllowOnPeakDates`.

- LechonSystem.Api/Models/PromoPackage.cs: CMS entity for stable promo codes, grouping/display metadata, season scope (including `DateRange` with nullable `StartDate`/`EndDate`), per-Whole-Lechon discount, included kitchen items JSON, peak-date allowance, active status, and sort order.

- `FreebiesConfigJson` promo override extension: `promoCustomized: true` plus a complete `promoCounts` map records deliberate cooked-item swaps for a single package without changing the selected promo code or base label. `SchedulingService` gives this map precedence over `PromoPackage.IncludedItemsJson` and projects the effective custom checklist/badge to daily-sheet clients.

- Unicode startup hardening (`Program.cs` / `LechonDbContext.cs`): idempotently enforces `NVARCHAR` for promo labels/descriptions and `Orders.PromoPackageLabel`, then repairs only known `?2,000` corruption to canonical peso/en-dash text.

- LechonSystem.Api/Data/December2026PromoQaSeed.cs: Development-only, insert-only fixture writer for five reserved December 2026 QA orders and their Whole Lechon item/schedule rows.
    
- LechonSystem.Api/Common/UserIdentityHelper.cs: Centralized user resolution utility extracting FullName and Username from ClaimsPrincipal or database lookup into `{FullName} (@{Username})` for audit logs, order creation, and drawer validation.
    
- LechonSystem.Api/Models/SettlementQrSession.cs: Entity tracking one-time cryptographic QR tokens, hop stage (RiderToStaff vs. StaffToOwner), rider digital signature fields, staff validation stamps, owner approval stamps, and token expiration.
    
- LechonSystem.Api/Models/SystemSetting.cs: Key-value configuration entity storing dynamic store settings (`DeliveryFeeBaseFare`, `DeliveryFeeRatePerKm`, `NoFreebiesDiscountPerPig`) with `UpdatedBy` and `UpdatedAt` audit attribution.
    
- LechonSystem.Api/DTOs/DeliveryPricingDto.cs: Data contract carrying `BaseFare` (default `100.00m`), `RatePerKm` (default `15.00m`), and `NoFreebiesDiscountPerPig` (default `2000.00m`) for CMS delivery rate and whole lechon freebie discount governance.
    
- LechonSystem.Api/DTOs/QrSettlementDtos.cs: Request/response contracts for generating QR sessions, polling session state, submitting rider mobile signatures, validating staff drawer custody, and executing owner final sign-off.
    
- LechonSystem.Api/DTOs/OrderDetailsDto.cs: Heavy dossier projection enriched with order/rider/customer telemetry plus complete `PaymentLogDto` history (`ReferenceNumber`, `IsVoided`, `VoidedAt`, `VoidedBy`, `VoidReason`); paid totals and channel summaries include only active logs.

- LechonSystem.Api/DTOs/VoidPaymentRequest.cs: Owner reversal request contract carrying mandatory `Reason` and owner attribution `VoidedBy`.
    
- LechonSystem.Api/Controllers/PaymentWebhookController.cs: Handles asynchronous callbacks from payment gateways and manual drawer/counter cash payments via /api/internal/payments/manual.
    
- LechonSystem.Api/Controllers/ProcurementController.cs: Exposes real-time low-stock safety threshold flags and automated draft shopping lists for Messenger communication.
    
- LechonSystem.Api/Controllers/RidersController.cs: Thin endpoints for fetching active freelance riders and quick-registering ad-hoc drivers into the registry.
    
- LechonSystem.Api/Controllers/UsersController.cs: Owner-gated endpoints for staff account management (`GET /api/users`, `POST /api/users`, `PUT /api/users/{id}/password`, `PATCH /api/users/{id}/status`).
    
- LechonSystem.Api/Controllers/RoastingController.cs: Processes HTTP PATCH requests to transition sequential cooking states (Raw, Cooking, Cooked, ReadyForDelivery) for specific order items.
    
- LechonSystem.Api/Controllers/SchedulesController.cs: Exposes the active timeline-driven kitchen roster and daily dispatch sheets for operational tracking.
    
- LechonSystem.Api/Services/AiIntakeParserService.cs: Service handling image payload ingestion and structured JSON schema querying against Gemini multimodal API, with robust 4-phase Messenger booking intake support, extracting dual contacts (`contactNumber`, `contactNumber2`), `freebiesOptOut`, `rawInnards`, distance, downpayment methods, and boilerplate remarks sanitization.
    
- LechonSystem.Api/Services/AnalyticsService.cs: Computes business metrics, wastage statistics, delivery SLA adherences, and revenue totals.
    
- LechonSystem.Api/Services/AuthService.cs: Handles BCrypt password hashing, verification, user authentication, and 12-hour JWT token generation.
    
- LechonSystem.Api/Services/CmsService.cs: Manages category lifecycles, mutates base prices, updates roasting profile parameters, manages `SystemSettings` pricing config including delivery rates and `NoFreebiesDiscountPerPig` (`GetDeliveryPricingAsync`, `UpdateDeliveryPricingAsync`), and writes immutable PriceHistoryLog audit records.
    
- LechonSystem.Api/Services/CustomerService.cs: Normalizes customer phone numbers, extracts primary phone from comma-delimited strings (`ExtractPrimaryContactNumber`), performs reactive customer intelligence lookups (`LookupCustomerAsync`) with lazy historical order seeding and dual-phone `.Contains()` matching, and manages preferences/complaint history updates (`UpdateCustomerNotesAsync`, `UpsertCustomerNotesByPhoneAsync`).
    
- LechonSystem.Api/Services/ICustomerService.cs: Service contract for customer profile lookups and note updates.
    
- LechonSystem.Api/Services/DashboardService.cs: Aggregates urgent staff action items across confirmation windows, verification schedules, roasting queues, and pricing renegotiation queues, strictly enforcing the Defrost Roster Carcass Bouncer (`MinimumWeightKg > 0`) to ban add-ons from defrosting lists.
    
- LechonSystem.Api/Services/InventoryService.cs: Manages physical stock ledgers, executes rolling 14-day committed reservation hold calculations (Available = Physical - Locked), processes atomic freezer stock intake, and idempotently posts completed-order `StockOut` rows per order/effective bracket while removing completed or already-posted orders from Locked stock.
    
- LechonSystem.Api/Services/LogisticsService.cs: Manages freelance driver dispatches, tri-modal settlement queries (Riders, Store Pickups, Lalamove), courier release validation gates, COD reconciliations, completion-triggered inventory deductions, and the positive-value DP tracker sorted by event time with TBD rows last.
    
- LechonSystem.Api/Services/OrderService.cs: Core transaction processor; handles order creation with server-side price snapshotting, daily `OrderReference` sequence generation (`MMDDYY-XXX`), user identity stamping (`CreatedBy`), dual-contact comma separation (`ContactNumber` max length 45), the two-tier `IsDraft` lifecycle, `IsTimeTbd` noon-date normalization, date-filtered directory projections, non-lechon schedule/reservation isolation, Owner past-time edit override, Cashier-only new-past-time rejection, event-date schedule realignment with an explicit prior-day Lalamove exception, safe editing/finalization, cancellations, and `OrderAuditLog` entries.
    
- LechonSystem.Api/Services/PaymentService.cs: Manages asynchronous payment reconciliations, verification logs, counter settlements, and automated reservation conversions.
    
- LechonSystem.Api/Services/ProcurementService.cs: Evaluates stock availability against minimum safety thresholds and formats supplier shopping lists.
    
- LechonSystem.Api/Services/RoastingService.cs: Controls roasting queue progress and cooking status transitions for scheduled order items.
    
- LechonSystem.Api/Services/SchedulingService.cs: Calculates backward-production schedules anchored on `RiderDepartureTime ?? TargetDeliveryTime`, realigns stranded schedule dates, builds daily driver dispatch manifests, and aggregates all eight Freebies/Prep categories into AM (`< 12:31`) and PM shift counts. `DailySheetItemDto` projects `Source`, net `LechonPrice`, numeric `AddOnsTotal`, `DeliveryFee`, `Downpayment`, and corrected `TotalToCollect`/balance due while retaining extras-only orders.
    
- LechonSystem.Api/Services/SmsNotificationService.cs: Implementation of INotificationSender dispatching transactional SMS alerts for order milestones.
    
- LechonSystem.Api/Services/IUserService.cs: Interface defining staff and terminal account management operations.
    
- LechonSystem.Api/Services/UserService.cs: Core business logic for provisioning counter cashier/owner accounts with BCrypt password hashing, updating shift passwords, and toggling active status with the Owner self-preservation guard.
    
- LechonSystem.Api/Data/LechonDbContext.cs: Entity Framework Core database context configuring entity schemas, relationships, soft-delete query filters, seed data (Riders, Users, Categories, SystemSettings), and decimal precisions.

- LechonSystem.Api/Data/October2026ExpenseSeed.cs: Compiled deployment-safe copy of all 341 real October expense rows with occurrence-aware idempotency and locked COGS/OPEX/grand-total integrity checks.

- LechonSystem.Api/Data/November15QaDataSeed.cs: Development-only idempotent fixtures for the Nov 15 morning/afternoon prep split, completed M StockOut, Belly add-on, and Store Paluto scenarios.
    
- LechonSystem.Api/Models/BaseEntity.cs: Abstract foundation entity providing primary keys and created timestamps.
    
- LechonSystem.Api/Models/CustomerProfile.cs: Customer intelligence entity indexed uniquely on `ContactNumber`, storing `FullName`, `FacebookName`, `DefaultAddress`, `DefaultLandmark`, `Preferences`, `ComplaintHistory`, `IsVip`, and `TotalOrdersCount`.
    
- LechonSystem.Api/Models/FulfillmentType.cs: Dedicated enum specifying Pickup = 0, Delivery = 1, and Lalamove = 2.
    
- LechonSystem.Api/Models/ItemCategory.cs: Sellable category entity with weight boundaries, base pricing, and safety stock limits.
    
- LechonSystem.Api/Models/Order.cs: Master order header capturing `OrderReference` (`MMDDYY-XXX`), customer identity, `FacebookName`, dual contacts, `Source`, `EventType`, `Landmark`, `IsDraft`, `IsTimeTbd`, nullable schedule/address fields, financial snapshots, `CreatedBy`, and fulfillment mode. `IsTimeTbd` stores the selected date at local noon and prevents rider/kitchen clock generation until resolved.
    
- LechonSystem.Api/Models/OrderItem.cs: Line item entity representing roasted carcass size tiers and dynamic add-ons.
    
- LechonSystem.Api/Models/OrderItemSchedule.cs: Kitchen timing entity tracking Tahi, Salang, Packaging timestamps, manual overrides, and assigned riders.
    
- LechonSystem.Api/Models/InventoryReservation.cs: Forward stock hold entity locking carcasses against 14-day operational windows.
    
- LechonSystem.Api/Models/InventoryTransaction.cs: Immutable stock movement ledger (StockIn, StockOut, Adjustments) with mandatory audit reasons.
    
- LechonSystem.Api/Models/DeliveryTrip.cs: Logistics grouping entity tracking driver dispatches and trip completion.
    
- LechonSystem.Api/Models/Rider.cs: Entity storing freelance rider profiles (Id, FullName, PhoneNumber, IsActive).
    
- LechonSystem.Api/Models/User.cs: Entity representing store users (Id, Username, PasswordHash, FullName, Role, IsActive, CreatedAt).
    
- LechonSystem.Api/Models/OrderAuditLog.cs: Flight recorder entity capturing field-level changes, old/new diffs, timestamps, and ChangedBy user signatures.
    
- LechonSystem.Api/Models/PriceHistoryLog.cs: Immutable audit record of base price adjustments with deltas and author attribution.
    
- LechonSystem.Api/Models/PaymentLog.cs: Financial ledger tracking downpayments and later collections. Owner reversals are non-destructive and stamp `IsVoided`, `VoidedAt`, `VoidedBy`, and `VoidReason`.
    
- LechonSystem.Api/DTOs/AuthDtos.cs: Request and response carriers (LoginRequest, AuthResponseDto, UserDto).
    
- LechonSystem.Api/DTOs/CategoryMetadataDto.cs: Payload contract for updating category name, weight boundaries, and minimum safety stock.
    
- LechonSystem.Api/DTOs/CreateCategoryRequest.cs: Request contract for creating a new sellable item category.
    
- LechonSystem.Api/DTOs/CreateOrderRequest.cs: Nested order intake contract carrying `IsDraft`, `IsTimeTbd`, customer/routing fields, nullable schedule/address values, financial snapshots, trusted flags, and item arrays (empty items permitted for drafts).
    
- LechonSystem.Api/DTOs/CustomerProfileDto.cs: Data contracts (`CustomerProfileDto`, `UpdateCustomerNotesRequest`, `ActiveCustomerOrderSummaryDto` carrying `CustomerName`, `FacebookName`, `ContactNumber`, and `DeliveryAddress` for multi-factor duplicate radar evaluation) for customer intelligence lookups and preference/complaint radar updates.
    
- LechonSystem.Api/DTOs/DailySheetDtos.cs: Read-optimized DTO (`DailySheetItemDto`) projecting scheduled carcass items with rider/target times, weight metadata, customer/contact details, kitchen timestamps, and cash splits for the 13-column Kitchen and Rider daily sheets.
    
- LechonSystem.Api/DTOs/InventoryBalanceDto.cs: Read-optimized DTO projecting aggregated physical on-hand stock, 14-day locked commitments, sellable available balances, safety levels, and health status badges per category.
    
- LechonSystem.Api/DTOs/InventoryTransactionDto.cs: Flattened DTO serializing ledger transaction records with enum-to-string mappings and mandatory reason audit strings.
    
- LechonSystem.Api/DTOs/OrderDirectoryDto.cs: Read-optimized Master Directory projection including `IsDraft`, `IsTimeTbd`, `ItemsCount`, and `HasRoastItems` for Tier-2 missing-detail tags, plus schedule, financial, routing, and cash-custody fields.
    
- LechonSystem.Api/DTOs/OverrideScheduleRequest.cs: Request payload for manual adjustments to Tahi, Salang, Packaging, and RiderDepartureTime timestamps, remarks, or rider assignments on the daily sheet.
    
- LechonSystem.Api/DTOs/ParsedOrderDraftDto.cs: Data transfer object projecting extracted customer identity, dual contacts (`ContactNumber`, `ContactNumber2`), delivery, financial (`DistanceKm`, `DeliveryFee`, `Discount`, `Downpayment`, `DownpaymentMethod`), freebie options (`FreebiesOptOut`, `RawInnards`), and item data from an intake image or pasted Messenger text.
    
- LechonSystem.Api/DTOs/PendingPickupSettlementDto.cs: Projection DTO for walk-in store pickup orders pending drawer cash settlement (BalanceDue, IsPaidInFull, IsTrustedCustomer, Address, Remarks).
    
- LechonSystem.Api/DTOs/PendingLalamoveSettlementDto.cs: Projection DTO for Lalamove courier orders (BalanceDue, IsClearedForRelease, IsReleased, DeliveryAddress, Remarks).
    
- LechonSystem.Api/DTOs/PriceHistoryLogDto.cs: Projection DTO returning chronological price changes, deltas, and admin timestamps.
    
- LechonSystem.Api/DTOs/ReceiveStockRequest.cs: Request payload capturing optional SupplierDrNumber, general intake remarks, and an array of received category items with quantities.
    
- LechonSystem.Api/DTOs/RenegotiationTaskDto.cs: Projection of advance orders booked with prices below current base rates for peak season renegotiation.
    
- LechonSystem.Api/DTOs/RiderDto.cs: Data contracts for RiderDto and CreateRiderRequest.
    
- LechonSystem.Api/DTOs/UpdateCookingProfileRequest.cs: Payload contract for updating category-level roasting duration and weight multiplier formulas.
    
- LechonSystem.Api/DTOs/UpdateOrderDto.cs: Strict contract for non-destructive order edits (`CustomerName`, `FacebookName`, `Source`, `EventType`, `Landmark`, `TargetDeliveryTime`, `RiderDepartureTime`, `DeliveryAddress`, `Remarks`, `Items`).
    
- LechonSystem.Api/DTOs/UpdatePriceRequest.cs: Payload contract for category base price changes and admin signatures.
    
- LechonSystem.Api/DTOs/UserDtos.cs: Data contracts (`UserListItemDto`, `CreateUserRequest`, `UpdateUserPasswordRequest`, `UpdateUserStatusRequest`) for staff account provisioning and status governance.

#### Frontend (React SPA / Vite / TypeScript)

- Core Application, Auth & Utilities:

- lechon-system-web/src/App.tsx: Sets up React Router DOM routing tree, authentication gate wrappers (ProtectedRoute), layout wrappers, and root toast/query providers.  
- lechon-system-web/src/context/AuthContext.tsx: Global authentication state provider managing user profile, active JWT token, 12-hour shift persistence, and login/logout handlers.  
- lechon-system-web/src/services/apiClient.ts: Axios client pre-configured with base URL, JWT bearer request interceptors, and 401 response interceptors.  
- lechon-system-web/src/utils/messengerTemplates.ts: Formatter utilities generating privacy-shielded Taglish Messenger clipboard strings (omitting internal `#OrderReference` IDs and displaying `Landmark`), `generateDefrostRosterMessage` 1-click nightly freezer pull-list generator (hardened with the Defrost Roster Carcass Bouncer to strictly ban non-carcass add-ons and negative/zero weight items), plus shared `calculateRiderDepartureTime` 6-tier distance ladder and quick-select pill constants.
- lechon-system-web/src/utils/messengerTextParser.ts: Client-side 4-phase Messenger parser with specificity-ordered whole-lechon aliases (`S. Jumbo` → `Jumbo` → `XXL` → `XL` → `XXS` → `XS` → `L` → `M` → `S`), preventing `X-Large` from falling through to `Large`; supports compact phone labels, Deliver/Delivery address labels, combined date/time ranges, `(paid)` DP text, and 7-freebies signals.
- lechon-system-web/src/utils/dateNormalizer.ts: Shared `YYYY-M-D` → `YYYY-MM-DD` normalization and edit-time rider date synchronization helpers.
- lechon-system-web/src/utils/walkIn.ts and src/components/WalkInBadge.tsx: Reusable Source/`(WI)` detection and screen/print Walk-In badge rendering.
- Web and Mobile share the `isPersonalFbOrder` rule and render `PersonalFbBadge` with an explicit booking source. Freebies & Prep rows, Daily Sheets attention drafts, and rider shortages expose additive `source` fields.
- lechon-system-web/src/utils/similarityHelper.ts: Multi-factor composite duplicate matching engine (`isPlaceholderPhone` bouncer for `09000000000`/`00000000000`/length < 10/$\le 2$ unique digits, `cleanPhoneDigits`, `computeLevenshteinRatio`, `checkNameSimilarity`, `checkDateProximity`, `checkAddressOverlap`, and `evaluateDuplicateOrders` requiring Score $\ge 2$ to trigger Red Alert).
- lechon-system-web/src/components/manifest/QrSettlementModal.tsx: Interactive PC modal with overflow-locked widescreen/mobile-safe container (`overflow-x-hidden max-w-lg w-full p-6 rounded-xl`), rendering dynamic one-time QR codes (qrcode.react), 2-second live signature polling, symmetrical 2-column Hop 1 discrepancy action grid (`h-11` aligned `[✅ Validate & Receive into Drawer]` and `[🔄 Ask Rider to Re-enter]` buttons), Hop 2 Owner counted-amount physical envelope speed bump, and authenticated `[↩️ Revert Custody to Uncollected]` undo trigger.
- lechon-system-web/src/pages/QrSignPage.tsx: Standalone mobile-first public web view (/qr-settle/:token) branded with `/yumi-logo.png` and Deep Roasted Espresso header, allowing riders to digitally sign remittances (with reactive rejection notification alert when cashier requests re-entry) and owners to verify counted envelope cash bills and approve staff cash handovers from their smartphones, culminating in a screenshot-ready Digital Receipt.  

- Pages (Views):

- lechon-system-web/src/pages/LoginPage.tsx: Warm Culinary Enterprise shift login screen featuring prominent `/yumi-logo.png` emblem, warm espresso-to-terracotta gradient backdrop, Yumi's Lechon Crimson (`#C81E1E`) sign-in trigger, and 1-click demo credential hydration.  
- lechon-system-web/src/pages/DashboardPage.tsx: Widescreen operational command center with balanced 3-card KPI grid, `#OrderReference` badges, collapsible zero-inbox alert feeds, `[ 📋 Copy Defrost List ]` 1-click Messenger clipboard generator on the Operations Roster header, Defrost Roster Carcass Bouncer (`carcassOnlyDefrost` using `minimumWeightKg > 0` and non-carcass regex filters), and direct POS quick-launch triggers.  
- lechon-system-web/src/pages/OrdersPage.tsx: Master Order Directory with search-adjacent previous/next/native date controls, Today/Tomorrow/Clear shortcuts, date-scoped BIR payment-channel totals, Tier-1 dateless drafts in `[ 📝 Drafts ]`, and amber Tier-2 dated incomplete rows in `[ 📅 Upcoming ]` with Time/Venue/Size TBD micro-tags. The slide-out dossier retains cancellation, payment, rider telemetry, and Messenger-sharing workflows.
- lechon-system-web/src/pages/DailySheetsPage.tsx: Print-friendly operational sheet with an off-screen Clean View renderer. `html-to-image` exports the active Kitchen/Rider sheet at UHD density to a white PNG, then always performs a blob-backed direct file download so staff can manually upload with Messenger HD enabled.
- lechon-system-web/src/pages/LogisticsPage.tsx: Dedicated single-view Live Operations (Today) command center for monitoring active dispatches, executing emergency rider swaps, and confirming deliveries, with direct primary launcher for the 13-column Daily Dispatch Planner (`/daily-sheets`).
- lechon-system-web/src/pages/ManifestPage.tsx: 3-tab Daily Settlement Center hosting Freelance Riders, Store Pickups, and Lalamove Couriers; every table carries the Walk-In badge and a two-line `DATE / SCHEDULE` column after Customer.
- lechon-system-web/src/pages/InventoryPage.tsx: Multi-tab page containing Dual-Balance Forecasting Scoreboard (Physical, Locked 14d, Available, Safety Level, Status), Ledger Audit Trail, and Low-Stock Procurement boards.  
- lechon-system-web/src/pages/CmsPage.tsx: Menu and settings page for Owner and Admin with a foldable **Delivery Configuration** card, the Menu Categories & Price Matrix, cooking profiles, and price history. Saving delivery rates preserves the legacy no-freebies discount.
- lechon-system-web/src/pages/KitchenPage.tsx: Kanban roasting queue interface with milestone stage advancement buttons (Dormant).  
- lechon-system-web/src/pages/AnalyticsPage.tsx: Dashboard displaying sales metrics, wastage reports, and SLA delivery tracking charts (Dormant).  

- Components & Modals:

- lechon-system-web/src/components/auth/ProtectedRoute.tsx: Route wrapper enforcing authentication status and role-based permissions (Owner vs. Cashier).  
- lechon-system-web/src/components/ui/Sidebar.tsx: Persistent Deep Roasted Espresso (`#181312`) navigation sidebar mounting `/yumi-logo.png`, Golden Amber active route indicators, role-aware CMS visibility, and active user shift profile/logout HUD with distinct Golden Crown (`Owner`) vs. warm stone (`Cashier`) badges.  
- lechon-system-web/src/components/ui/orders/OrderForm.tsx: Widescreen POS terminal with Draft and `[ 🐷 Whole / Belly Lechon | 🍲 Non-Lechon / Extras Only ]` modes, a date-preserving `[ 🕒 Time TBD ]` control, zero-weight-only cart filtering in non-lechon mode, conditional event/rider/freebie sections, dual contacts, Messenger intake, tri-modal fulfillment, CMS delivery/discount calculations, and payment presets.
- lechon-system-web/src/components/ui/orders/EditOrderForm.tsx: Edit-sheet parity for Draft/Time-TBD lifecycle and Lechon vs. Non-Lechon mode, including automatic carcass removal, conditional event/rider/freebie fields, noon normalization for dated Time-TBD drafts, 3-row Financial Adjustments layout (Row 1: Transit Pricing with Est. Distance & Delivery Fee, Row 2: Courtesy Discount, Row 3: Read-only locked downpayment banner with payment channel pill), and automatic dynamic roasting schedule recalculation.
- lechon-system-web/src/components/ui/orders/OrderScreenshotUploader.tsx: Dropzone and clipboard paste area (Ctrl + V) for Messenger intake screenshots.  
- lechon-system-web/src/components/daily-sheets/KitchenViewTab.tsx: 13-column print/screenshot Kitchen Production Sheet (`NO.` | `TAHI` | `SALANG` | `PRIORITY` | `SIZE` | `WEIGHT` | `DEPARTURE / PICKUP` | `CUSTOMER` | `REMARKS` | `LOCATION` | `ADD-ONS` | `DELIVERY` | `RIDER`). The retired `PACKAGING` column gives more width to remarks/location; `MinimumWeightKg > 0` remains a defensive row gate.
- lechon-system-web/src/components/daily-sheets/RiderViewTab.tsx: Rider Dispatch & Cash Manifest with `PRICE | ADD-ONS | DEL FEE | DOWN PAYMENT | TO COLLECT`; it consumes server-projected numeric totals, deducts discount/downpayment, totals corrected `TotalToCollect`, and displays screen/clean Walk-In markers with edit-mode row highlighting.
- lechon-system-web/src/components/daily-sheets/InlineScheduleEditorModal.tsx: Schedule editor for Tahi, Salang, and Departure / Pickup overrides plus searchable rider assignment and remarks; Packaging is no longer exposed in this planner UI.
- lechon-system-web/src/components/manifest/PickupSettlementTab.tsx: Counter handover grid displaying walk-in pickups, outstanding balances, and direct cash/GCash settlement triggers.  
- lechon-system-web/src/components/manifest/LalamoveSettlementTab.tsx: Anti-loss courier gate table showing destination, balance due, visual status badges, and release clearance triggers.  
- lechon-system-web/src/components/manifest/SettlePickupModal.tsx: Reusable settlement dialog displaying pickup details, ₱0.00 delivery fee, payment method (Cash vs. Store GCash), and reference inputs.  
- lechon-system-web/src/components/ui/inventory/ReceiveStockModal.tsx: Streamlined single-view carcass intake modal with direct category steppers, paper DR tracking, live on-hand impact table, and atomic ledger commit.  
- lechon-system-web/src/components/ui/inventory/AdjustLedgerModal.tsx: Modal dialog for manual stock movements using dynamic category dropdowns and mandatory reason inputs.  
- lechon-system-web/src/components/cms/ChangePriceModal.tsx: Guarded modal replacing inline price inputs with diff calculations and peak-season warnings.  
- lechon-system-web/src/components/cms/EditCategoryModal.tsx: Modal dialog for updating category names, weight bounds, and safety stock.  
- lechon-system-web/src/components/cms/PriceHistorySheet.tsx: Slide-out drawer displaying chronological price change audit history.  
- lechon-system-web/src/components/cms/CreateUserModal.tsx: Modal dialog for provisioning counter cashier and owner logins with full name, username, initial password, and role selection.  
- lechon-system-web/src/components/cms/ResetPasswordModal.tsx: Modal dialog allowing business owners to override shift passwords for staff accounts.  

- Validation Schemas (Zod):

- lechon-system-web/src/schemas/orderSchema.ts: Zod schema validating POS order entries (`facebookName`, `source`, `eventType`, `landmark`, `riderDepartureTime`), dual mobile numbers (`customerPhone` and optional `customerPhone2` with min 10 digits validation), tri-modal delivery rules, and trusted customer downpayment rules, featuring `.superRefine` conditional intake rules enforcing relaxed identifiers for tentative drafts (`isDraft === true`) while strictly re-arming date, venue, phone, and cart requirements for production orders (`isDraft === false`).  
- lechon-system-web/src/schemas/inventorySchema.ts: Zod schema validating manual inventory adjustments with category selection and mandatory reason inputs (>= 5 chars).  

- Data Hooks (TanStack React Query):

- lechon-system-web/src/hooks/useAnalytics.ts: Hooks fetching sales velocity, delivery performance, and wastage metrics.  
- lechon-system-web/src/hooks/useCms.ts: Hooks and mutations managing category prices, cooking profiles, category lifecycles, and CMS pricing configuration (`useDeliveryPricing`, `useUpdateDeliveryPricing` carrying `baseFare`, `ratePerKm`, and `noFreebiesDiscountPerPig`).  
- lechon-system-web/src/hooks/useCustomers.ts: Debounced `useCustomerLookup` query and `useUpdateCustomerNotesMutation` hook for reactive Customer Intelligence & Complaint Radar.  
- lechon-system-web/src/hooks/useDashboard.ts: Hooks for dashboard operational lists and cancellation mutations.  
- lechon-system-web/src/hooks/useDebounce.ts: Utility hook to debounce high-frequency state updates (300ms) for directory search inputs.  
- lechon-system-web/src/hooks/useEditOrder.ts: Mutation hook for PUT /api/orders/{id} safe edits.  
- lechon-system-web/src/hooks/useInventory.ts: Hooks and mutations for dual stock balances, ledger audit history, and direct stock intake.  
- lechon-system-web/src/hooks/useKitchen.ts: Hooks and mutations for roasting roster queries and item cooking state progression.  
- lechon-system-web/src/hooks/useLogistics.ts: Hooks for unassigned order queues, today's operations, and driver assignment mutations.  
- lechon-system-web/src/hooks/useManifest.ts: Hooks and mutations for pending settlements across Riders, Store Pickups, and Lalamove couriers, including useRejectRiderSignatureMutation, useRevertCustodyMutation, and counted-amount enforced useOwnerApproveQrMutation.  
- lechon-system-web/src/hooks/useOrdersDirectory.ts: Hook managing polling, filtering, and retrieval of the Master Order Directory and audit logs.  
- lechon-system-web/src/hooks/useVoidPayment.ts: Owner-only dossier mutation for the payment void endpoint; invalidates order directory/detail, dashboard, manifest, and audit caches.
- lechon-system-web/src/hooks/useRiders.ts: Hook and mutation for fetching active riders and registering new freelance drivers.  
- lechon-system-web/src/hooks/useUsers.ts: TanStack Query hooks and mutations (`useUsersQuery`, `useCreateUserMutation`, `useUpdateUserPasswordMutation`, `useToggleUserStatusMutation`) for staff account governance.  
- lechon-system-web/src/hooks/useSchedules.ts: Hook fetching print-optimized daily sheets.

#### Mobile Companion App (`lechon-system-mobile` — Expo SDK 58 / React Native 0.88 / TypeScript):

- lechon-system-mobile/App.tsx: Root application entry point wrapping `SafeAreaProvider`, `QueryClientProvider`, `AuthProvider`, and `AuthGate`.
- lechon-system-mobile/src/services/apiClient.ts: Axios client with persistent `expo-secure-store` JWT Bearer interceptor, 401 unauthorized listener, and live toggle between Cloud API (`https://ronnvel-001-site1.ktempurl.com/api`) and Local Android Emulator API (`http://10.0.2.2:5199/api`).
- lechon-system-mobile/src/context/AuthContext.tsx: 12-hour shift session provider managing user identity, `isOwner` flag, and API environment state.
- lechon-system-mobile/src/components/MainShell.tsx: Authenticated 4-tab mobile shell (`📋 Orders`, `📅 Slots`, `➕ New POS`, `👑 Drawer`) with compact top shift HUD and optional `prefillSlot` handoff to POS.
- lechon-system-mobile/src/screens/SlotsScreen.tsx, src/hooks/useOrderCalendar.ts, and src/utils/slotsHelper.ts: Strictly read-only, zero-peso Day Slots checker (Peak/Standard waves, size-fit filtering with Peak Oven & Zero-Pit Belly support, collapsible 3 AM–8 PM hourly fire load) and Month Order Calendar parity view with `+ Book` handoff into `PosScreen`.
- lechon-system-mobile/src/components/orders/OrderDossierModal.tsx: Slide-up customer dossier with customer/rider telemetry, Messenger receipt copier, editing/manual-payment/cancellation controls, full active-and-voided payment history, and an Owner-only mandatory-reason payment void confirmation overlay.
- lechon-system-mobile/src/components/orders/EditOrderModal.tsx: Mobile editor with two-tier Draft/Time-TBD semantics, Lechon vs. zero-weight extras-only mode, 12-hour `hh:mm` + AM/PM target/rider controls with 9:00 AM, 10:30 AM, 11:30 AM, 12:00 PM, and 3:00 PM presets, and restructured 3-row Financials card (Row 1: Transit Pricing, Row 2: Courtesy Discount, Row 3: Read-only locked downpayment banner with payment channel pill).
- lechon-system-mobile/src/components/orders/FloorActionView.tsx: Mobile Floor Action Hub displaying Section A (Action Required: Downpayment Radar with countdown badges, 1-tap Messenger reminder copier, multi-contact dialing selection alert for CP #1 / CP #2, and direct deposit logger) and Section B (Tonight's Defrost & Kitchen Prep Roster with Defrost Roster Carcass Bouncer strictly filtering out non-carcass add-ons and negative/zero weights, `[ 📋 Copy Defrost List ]` 1-tap clipboard generator, rush badges, carcass quantities, and bold monospace Tahi prep deadlines).
- lechon-system-mobile/src/screens/LoginScreen.tsx: Mobile shift login screen with API environment switcher pill and 1-tap Owner/Cashier demo credential buttons.
- lechon-system-mobile/src/screens/OrdersScreen.tsx: Master Order Hub with debounced search, compact previous/next/Today/Tomorrow/Clear date bar, server-side date queries, Tier-1 dateless draft isolation, and amber Tier-2 dated incomplete cards with Time/Venue/Size TBD tags, alongside existing balance-custody filters and Floor Action workflows.
- lechon-system-mobile/src/screens/PosScreen.tsx: Single-column touch POS with Draft and Time-TBD controls, Lechon vs. Non-Lechon extras-only intake modes, and 12-hour `hh:mm` + AM/PM selectors for target and rider departure times. Five one-tap presets update both time and meridiem; non-lechon mode restricts the catalog to `MinimumWeightKg === 0` and hides event/rider/freebie controls while retaining routing and payment fields.
- lechon-system-mobile/src/screens/DrawerScreen.tsx: 2-Hop Cash Custody & Tri-Modal Settlement Center supporting Hop 2 Owner Envelope Verification ("The Speed Bump"), Hop 1 Rider Settlement (2s QR polling + Safeguard 1 discrepancy rejection + Manual Override + Direct Store GCash), Walk-in Pickup Counter Collection, Safeguard 3 Custody Reversion ("Undo"), and Lalamove Pre-Release Gate.
- lechon-system-mobile/src/hooks/useOrders.ts: Hooks and mutations for mobile order directory, customer dossier, audit logs, manual payment logging, Owner-only payment voiding, and order cancellation.
- lechon-system-mobile/src/hooks/useFloorAction.ts: TanStack Query hooks fetching tomorrow's defrost roster (`GET /dashboard/roster`) and dated seven-day follow-ups (`GET /dashboard/pending-confirmations`).
- lechon-system-mobile/src/hooks/usePos.ts: Hooks and mutations for catalog categories, inventory balances, CMS pricing (`useDeliveryPricingQuery` carrying `baseFare`, `ratePerKm`, and `noFreebiesDiscountPerPig`), multipart screenshot parsing, POS order creation, and order editing (`useUpdateOrderMutation`).
- lechon-system-mobile/src/hooks/useManifest.ts: Hooks and mutations for Rider, Pickup, and Lalamove settlements and 2-hop QR custody handshakes.
- lechon-system-mobile/src/utils/messengerTemplates.ts: Mobile Taglish Messenger confirmation receipt builder, downpayment reminder template `generateDownpaymentReminder` (privacy-shielded from internal IDs), `generateDefrostRosterMessage` 1-tap nightly freezer pull-list generator (hardened with the Defrost Roster Carcass Bouncer filtering non-carcass items), plus `calculateRiderDepartureTime` 6-tier distance helper.
- lechon-system-mobile/src/utils/messengerTextParser.ts: Mobile parser parity for specificity-ordered X-Large/XXL/XS aliases and real Messenger address, compact phone, date-range, paid-DP, and 7-freebies formats.
- lechon-system-mobile/src/utils/dateNormalizer.ts and src/components/orders/WalkInBadge.tsx: Flexible single-digit date normalization plus the reusable mobile `🚶 WALK-IN (WI)` marker used by order cards, dossiers, Floor Action owner review, and Drawer remittance streams.
- lechon-system-mobile/src/utils/similarityHelper.ts: Behaviorally identical mobile implementation of the multi-factor composite duplicate matching engine (`isPlaceholderPhone`, `cleanPhoneDigits`, `checkNameSimilarity`, `checkDateProximity`, `checkAddressOverlap`, `evaluateDuplicateOrders`) powering POS/Edit red duplicate warning cards and confirmation speedbump alerts.

### 2. API Contract Map

#### Orders & Ledger Domain (OrdersController.cs)

- POST /api/orders | Payload: CreateOrderRequest { CustomerName: string, ContactNumber: string, FacebookName?: string, Source: string, EventType?: string, Landmark?: string, TargetDeliveryTime: string (ISO8601), RiderDepartureTime?: string (ISO8601), Fulfillment: int, DeliveryAddress?: string, Remarks?: string, DeliveryFee?: decimal, Downpayment: decimal, IsTrustedCustomer: boolean, Items: [{ ItemCategoryId: int, Quantity: int }] } | Generates daily `OrderReference` (`MMDDYY-XXX`) and stamps `CreatedBy` from JWT claims.
- POST /api/orders/parse-screenshot | Payload: multipart/form-data (image: File) | Returns: ParsedOrderDraftDto  
- GET /api/orders/directory | Query: { searchTerm?: string, filterTab?: string, startDate?: string, endDate?: string } | Returns: OrderDirectoryDto[] (Searches across `CustomerName`, `FacebookName`, `ContactNumber`, `OrderReference`, and `Id`; executes server-side tab filtering for Upcoming, RecentlyModified, BalanceDue, Past30Days, Cancelled, and AllTime).
- PUT /api/orders/{id} | Payload: UpdateOrderDto { CustomerName?: string, ContactNumber?: string, FacebookName?: string, Source?: string, EventType?: string, Landmark?: string, TargetDeliveryTime: string (ISO8601), RiderDepartureTime?: string (ISO8601), DeliveryAddress: string, Remarks: string, Items: [{ ItemCategoryId: int, Quantity: int }] }. Owners may override past schedules; Cashiers may correct non-time fields but cannot set a changed target to the past.
- PATCH /api/orders/{id}/confirm-payment | Payload: None  
- PATCH /api/orders/{id}/confirm-delivery | Payload: None  
- PATCH /api/orders/{id}/cancel | Payload: { Reason: string } | Returns: 200 OK (Releases inventory, cancels order, logs audit trail with User.Identity.Name)  
- GET /api/orders/{id}/audit-logs | Payload: None | Returns: OrderAuditLog[]
- GET /api/orders/{id} | Returns: OrderDetailsDto (Enriched with `OrderReference`, `FacebookName`, `Source`, `EventType`, `Landmark`, `RiderDepartureTime`, `CustomerProfileId`, `CustomerTotalOrdersCount`, `CustomerPreferences`, `CustomerComplaintHistory`, assigned rider full name, rider phone, and routing status)  
- POST /api/orders/{orderId}/payments/{paymentLogId}/void | Headers: Authorization Bearer (`Owner` required; Cashier receives 403) | Payload: `VoidPaymentRequest { Reason: string, VoidedBy?: string }` | Returns: updated `OrderDetailsDto`; stamps void metadata, recomputes `Downpayment`/`BalanceDue` from non-voided successful logs, and appends `Payment Voided` to `OrderAuditLogs`.

#### Customer Intelligence Domain (CustomersController.cs)

- GET /api/customers/lookup?phone={phone}&fbName={fbName} | [Authorize(Roles = AppRoles.Operations)] | Returns: CustomerProfileDto (or null if not found)
- PUT /api/customers/{id}/notes | [Authorize(Roles = AppRoles.Operations)] | Payload: UpdateCustomerNotesRequest { Preferences?: string, ComplaintHistory?: string, IsVip?: bool } | Returns: CustomerProfileDto
- PUT /api/customers/by-phone/{phone}/notes | [Authorize(Roles = AppRoles.Operations)] | Payload: UpdateCustomerNotesRequest | Upserts customer notes by phone number and returns CustomerProfileDto

#### CMS & Menu Pricing Domain (CmsController.cs)

- GET /api/cms/delivery-pricing | [Authorize(Roles = AppRoles.Operations)] | Returns: DeliveryPricingDto { BaseFare: decimal, RatePerKm: decimal, NoFreebiesDiscountPerPig: decimal }
- PUT /api/cms/delivery-pricing | [Authorize(Roles = "Owner")] | Payload: DeliveryPricingDto { BaseFare: decimal, RatePerKm: decimal, NoFreebiesDiscountPerPig: decimal } | Returns: DeliveryPricingDto
- GET /api/cms/categories | [Authorize(Roles = "Owner")] | Returns: ItemCategory[]  
- GET /api/cms/categories/{id}/price-history | [Authorize(Roles = "Owner")] | Returns: PriceHistoryLogDto[]  
- PUT /api/cms/categories/{id}/price | [Authorize(Roles = "Owner")] | Payload: UpdatePriceRequest { NewPrice: decimal, AdminName: string }  
- PUT /api/cms/categories/{id}/details | [Authorize(Roles = "Owner")] | Payload: CategoryMetadataDto { Name: string, MinimumWeightKg: decimal, MaximumWeightKg: decimal, MinimumSafetyStock: int }  
- PATCH /api/cms/categories/{id}/status | [Authorize(Roles = "Owner")] | Payload: None (Toggles IsActive flag)  
- PUT /api/cms/categories/{categoryId}/cooking-profile | [Authorize(Roles = "Owner")] | Payload: UpdateCookingProfileRequest { BaseDurationMinutes: int, MultiplierPerKg: decimal }  
- POST /api/cms/categories | [Authorize(Roles = "Owner")] | Payload: CreateCategoryRequest { Name: string, BasePrice: decimal, CategoryType: string }  
- DELETE /api/cms/categories/{categoryId} | [Authorize(Roles = "Owner")] | Payload: None  

#### Dashboard Domain (DashboardController.cs)

- GET /api/dashboard/pending-confirmations (alias: /api/dashboard/tasks/pending-confirmations) | Headers: Authorization: Bearer (AppRoles.Operations) | Returns: PendingConfirmationDto[] (Active non-cancelled orders with Downpayment == 0 and TargetDeliveryTime <= Today + 4 days, including ItemsSummary and contact info)
- GET /api/dashboard/tasks/delivery-verifications | Payload: None | Returns: DeliveryVerificationDto[]  
- GET /api/dashboard/roster (alias: /api/dashboard/tasks/defrost-roster) | Headers: Authorization: Bearer (AppRoles.Operations) | Returns: DefrostRosterDto[] (Tomorrow's roasting carcasses by Tahi priority with ItemCategoryId, IsRushDefrost, and prep metadata)
- GET /api/dashboard/tasks/renegotiations | Payload: None | Returns: RenegotiationTaskDto[]  
- POST /api/dashboard/renegotiations/{id}/agree | Payload: None | [Authorize(Roles = "Owner")]  
- POST /api/dashboard/renegotiations/{id}/waive | Payload: None | [Authorize(Roles = "Owner")]  

#### Logistics, Riders & Settlement Domain (LogisticsController.cs & PaymentWebhookController.cs)

- GET /api/logistics/unassigned | Payload: None | Returns: Order[]  
- POST /api/logistics/assign-rider | Payload: { RiderName: string, VehicleType: string, OrderIds: int[] }  
- GET /api/logistics/active-trips | Payload: None | Returns: DeliveryTrip[]  
- POST /api/logistics/trips/{tripId}/settle | Payload: { RemittedAmount: decimal }  
- GET /api/riders | Payload: None | Returns: RiderDto[] (List of active freelance riders with phone numbers)  
- POST /api/riders | Payload: { FullName: string, PhoneNumber: string } | Returns: RiderDto  
- GET /api/logistics/settlements/pickups | Payload: None | Returns: PendingPickupSettlementDto[]  
- GET /api/logistics/settlements/lalamove | Payload: None | Returns: PendingLalamoveSettlementDto[]  
- POST /api/logistics/settlements/lalamove/{orderId}/release | Payload: None | Returns: 200 OK (rejects unpaid orders with 400 BadRequest)  
- POST /api/internal/payments/manual | Payload: ManualPaymentDto { OrderId: int, Amount: decimal, PaymentMethod: string ("Physical Cash" | "Store GCash"), ReferenceNumber?: string, Notes?: string } | Returns: PaymentLog
- POST /api/logistics/settlements/qr-session | Headers: Authorization: Bearer | Payload: CreateQrSessionRequest { OrderId: int, HopStage: string, PaymentMethod: string, ExpectedAmount: decimal, ReferenceNumber?: string } | Returns: QrSessionDto { Token: string, ExpiresAt: DateTime, ... }
- GET /api/logistics/settlements/qr-session/{token} | Public (Token-Guarded) | Returns: QrSessionStatusDto (Polled every 2s by PC modal and used to hydrate mobile QR page)
- POST /api/logistics/settlements/qr-session/{token}/rider-sign | Public (Token-Guarded) | Payload: RiderSignRequest { RiderName: string, RemittedAmount: decimal } | Returns: QrSessionStatusDto
- POST /api/logistics/settlements/qr-session/{token}/reject | Headers: Authorization: Bearer (AppRoles.Operations) | Resets session status from SignedByRider to PendingScan, clears rider remittance fields, and notifies mobile client of discrepancy rejection.
- POST /api/logistics/settlements/qr-session/{token}/staff-validate | Headers: Authorization: Bearer | Payload: { ManualOverrideRiderName?: string, ManualOverrideAmount?: decimal } | Returns: 200 OK (Transitions order custody to InStaffDrawer and stamps StaffValidatedBy from JWT)
- POST /api/logistics/settlements/orders/{orderId}/revert-custody | Headers: Authorization: Bearer (AppRoles.Operations) | Reverts order custody from InStaffDrawer back to Uncollected, expires active Hop 2 QR sessions, and records immutable OrderAuditLog (authorized only to staff custodian or Owner).
- POST /api/logistics/settlements/qr-session/{token}/owner-approve requires an Owner session. For cash, the counted amount must match the expected amount. Approval settles the order, writes the payment log, and consumes the token.
- POST /api/logistics/settlements/orders/{orderId}/verify-digital | Headers: Authorization: Bearer (Roles = "Owner") | Payload: None | Returns: { success: boolean, message: string }. Verifies and settles Store Pickup and freelance Delivery orders with pending digital transfers (GCash/Maya/Bank Transfer); validates custody, credits payment ledger in PaymentLogs, updates cached Downpayment, transitions custody to Settled (or remaining cash custody), and clears pending digital fields.
- GET /api/logistics/downpayments | Headers: Authorization: Bearer | Payload: None | Returns: DownpaymentTrackerItemDto[]. Returns only active orders with `Downpayment > 0`, ordered by event time ascending then order ID with TBD dates last, including booking source, staff attribution, and owner remittance status.
- POST /api/logistics/downpayments/{orderId}/verify | Headers: Authorization: Bearer (Roles = "Owner") | Payload: None | Returns: DownpaymentTrackerItemDto. Toggles IsDpRemittedToOwner status for an order, stamping DpRemittedAt and DpRemittedBy or clearing them on undo.

#### Roasting & Scheduling Domain (RoastingController.cs & SchedulesController.cs)

- GET /api/schedules/roster | Payload: None | Returns: OrderItemSchedule[] (Anchored on `RiderDepartureTime ?? TargetDeliveryTime`)
- GET /api/schedules/daily-sheets | Payload: None | Returns: { KitchenSheet: [...], RiderSheet: [...] }  
- PATCH /api/roasting/items/{id}/status | Payload: { Status: string }  
- PUT /api/schedules/items/{orderItemId}/override | Payload: OverrideScheduleRequest { TahiStartTime?: DateTime, SalangStartTime?: DateTime, PackagingStartTime?: DateTime, RiderName?: string, Remarks?: string } | Returns: OrderItemSchedule  

#### Inventory & Procurement Domain (InventoryController.cs & ProcurementController.cs)

- GET /api/inventory/categories | Payload: None | Returns: ItemCategory[]  
- GET /api/inventory/balances | Payload: None | Returns: InventoryBalanceDto[] (PhysicalStock, LockedStock, AvailableStock, MinimumSafetyStock, HealthStatus)  
- GET /api/inventory/transactions | Payload: None | Returns: InventoryTransactionDto[]  
- POST /api/inventory/transactions | Payload: { ItemCategoryId: int, Quantity: int, TransactionType: string, Reason: string, ReferenceId?: string }  
- GET /api/procurement/alerts | Payload: None | Returns: LowStockAlert[]  
- POST /api/procurement/generate-po | Payload: { ItemCategoryIds: int[] } | Returns: PurchaseOrder  
- POST /api/inventory/receive | Payload: ReceiveStockRequest { SupplierDrNumber?: string, Notes?: string, Items: [{ ItemCategoryId: int, Quantity: int }] } | Returns: { Success: boolean, Message: string, TotalCarcassesReceived: int }  

#### Authentication & Identity Domain (AuthController.cs)

- `POST /api/auth/login` and `GET /api/auth/me` expose the effective `canAssignRiders` flag. The issued JWT carries the `can_assign_riders` claim.

#### Staff Account Governance Domain (UsersController.cs)

- Owner and Admin can list, create and manage staff with `/api/users`. Admin is restricted from modifying Owner accounts.
- `POST /api/users` accepts an optional `canAssignRiders` flag for Cashier accounts. `PATCH /api/users/{id}/permissions` accepts a required boolean `canAssignRiders` and returns the updated staff record.
- `PUT /api/users/{id}/password` updates the password. `PATCH /api/users/{id}/status` changes active status and applies the Owner self-preservation guard.

#### Finance & Analytics Domain (PaymentWebhookController.cs & AnalyticsController.cs)

- POST /api/webhooks/payments/{provider} | Payload: { GatewayReferenceId: string, Amount: decimal, Status: string, OrderId: int }  
- GET /api/analytics/sales | Payload: None | Returns: { TotalRevenue: decimal, OrderCount: int, ... }  
- GET /api/analytics/delivery-performance | Payload: None | Returns: { OnTimeRate: decimal, DelayedCount: int, ... }  
- GET /api/analytics/wastage | Payload: None | Returns: { TotalWastageCost: decimal, WasteEvents: int, ... }  

### 3. State & Caching Map (TanStack React Query)

#### Global Services & Interceptors:

- Axios Request Interceptor: Injects Authorization: Bearer ${token} on all outgoing requests when authenticated.  
- Axios Response Interceptor: Catches 401 Unauthorized, purges stored credentials, and routes to /login.  

#### Dashboard Scope (useDashboard.ts):

- usePendingConfirmations -> Query Key: ['dashboard', 'pending-confirmations']  
- useDeliveryVerifications -> Query Key: ['dashboard', 'delivery-verifications']  
- useDefrostRoster -> Query Key: ['dashboard', 'defrost-roster']  
- useRenegotiationTasks -> Query Key: ['dashboard', 'renegotiations']  
- useCancelOrderMutation -> Success Invalidates: ['dashboard', 'pending-confirmations'], ['inventory', 'balances'], ['orders', 'directory']

#### Master Directory & Order Edit Scope (useOrdersDirectory.ts & useEditOrder.ts):

- useOrdersDirectory(searchTerm, filterTab) -> Query Key: ['orders', 'directory', { searchTerm, filterTab }]  
- useOrderAuditLogs -> Query Key: ['orders', 'audit-logs', orderId]  
- useEditOrder -> Success Invalidates: ['orders'], ['order'], ['roster'], ['dashboard'], ['schedules'], ['inventory', 'balances']  
- useVoidPaymentMutation -> Success Invalidates: `['orders']`, `['order', orderId]`, `['dashboard']`, `['manifest']`, and the selected order audit-log key. Web owns the dedicated `useVoidPayment.ts`; Mobile exposes the parity mutation from `useOrders.ts`.

#### Kitchen Scope (useKitchen.ts):

- useRosterQuery -> Query Key: ['roster']  
- useUpdateStatusMutation -> Success Invalidates: ['roster'], ['orders', 'directory'], ['logistics', 'unassigned-orders']  

#### Logistics & Riders Scope (useLogistics.ts & useRiders.ts):

- useUnassignedOrders -> Query Key: ['logistics', 'unassigned-orders'] (staleTime: 30s)  
- useTodayOperations -> Query Key: ['schedules', 'daily-sheets'] (staleTime: 30s)  
- useAssignRider -> Success Invalidates: ['logistics', 'unassigned-orders'], ['schedules', 'daily-sheets'], ['orders', 'directory'], ['manifest', 'pending-settlement']  
- useRidersQuery -> Query Key: ['riders']  
- useSaveRiderMutation -> Success Invalidates: ['riders']  

#### Manifest & Settlement Scope (useManifest.ts):

- usePendingSettlementsQuery -> Query Key: ['manifest', 'pending-settlement']  
- usePendingPickupsQuery -> Query Key: ['manifest', 'pickups']  
- usePendingLalamoveQuery -> Query Key: ['manifest', 'lalamove']  
- useSettleTripMutation -> Success Invalidates: ['manifest', 'pending-settlement'], ['orders', 'directory'], ['dashboard']  
- useSettlePickupPaymentMutation -> Success Invalidates: ['manifest', 'pickups'], ['manifest', 'lalamove'], ['manifest', 'pending-settlement'], ['dashboard'], ['orders']  
- useReleaseLalamoveMutation -> Success Invalidates: ['manifest', 'lalamove'], ['dashboard'], ['orders']  
- useCreateQrSessionMutation -> Generates 1-time cryptographic settlement token for Hop 1 (Rider) or Hop 2 (Owner).  
- useQrSessionStatusQuery(token) -> Query Key: ['manifest', 'qr-session', token] (Configured with refetchInterval: 2000 while modal or mobile slip is open).  
- useRiderSignQrMutation -> Submits rider name and remitted peso amount from mobile browser.  
- useStaffValidateQrMutation -> Success Invalidates: ['manifest', 'qr-session', token], ['manifest', 'pending-settlement'], ['manifest', 'pickups'], ['dashboard'], ['orders']  
- useOwnerApproveQrMutation -> Success Invalidates: ['manifest', 'qr-session', token], ['manifest', 'pending-settlement'], ['manifest', 'pickups'], ['dashboard'], ['orders']
- `useDownpaymentsQuery`: `['downpayments']` -> `GET /api/logistics/downpayments`.
- `useToggleDownpaymentRemittanceMutation`: calls `POST /api/logistics/downpayments/{orderId}/verify`, invalidates `['downpayments']`, `['manifest']`, `['dashboard']`.
- `useVerifyDigitalSettlementMutation`: calls `POST /api/logistics/settlements/orders/{orderId}/verify-digital`, invalidates `['manifest']`, `['order']`, `['orders']`, `['dashboard']`, `['downpayments']`.

#### Inventory & Procurement Scope (useInventory.ts):

- useInventoryBalances -> Query Key: ['inventory', 'balances']  
- useInventoryTransactions -> Query Key: ['inventory', 'transactions']  
- useInventoryCategories -> Query Key: ['inventory', 'categories']  
- useProcurementAlerts -> Query Key: ['procurement', 'alerts']  
- useLogTransactionMutation -> Success Invalidates: ['inventory', 'balances'], ['inventory', 'transactions'], ['procurement', 'alerts'], ['dashboard']  
- useReceiveStockMutation (POST /api/inventory/receive) -> Success Invalidates: ['inventory', 'balances'], ['inventory', 'transactions'], ['procurement', 'alerts'], ['dashboard']  

#### CMS & Menu Configuration Scope (useCms.ts):

- useDeliveryPricing -> Query Key: ['cms', 'delivery-pricing']
- useUpdateDeliveryPricing -> Success Invalidates: ['cms', 'delivery-pricing']
- usePriceHistoryQuery -> Query Key: ['cms', 'price-history', categoryId]  
- useUpdatePriceMutation -> Success Invalidates: ['inventory', 'categories'], ['cms', 'price-history'], ['dashboard', 'renegotiations']  
- useUpdateCategoryDetailsMutation -> Success Invalidates: ['inventory', 'categories'], ['inventory', 'balances'], ['procurement', 'alerts']  
- useToggleCategoryStatusMutation -> Success Invalidates: ['inventory', 'categories'], ['inventory', 'balances']  
- useUpdateCookingProfileMutation -> Success Invalidates: ['inventory', 'categories'], ['roster']  
- useCreateCategoryMutation -> Success Invalidates: ['inventory', 'categories'], ['inventory', 'balances']  

#### Staff & Terminal Accounts Scope (useUsers.ts):

- useUsersQuery -> Query Key: ['users']
- useCreateUserMutation -> Success Invalidates: ['users']
- useUpdateUserPasswordMutation -> Success Invalidates: ['users']
- useToggleUserStatusMutation -> Success Invalidates: ['users']  

#### Analytics Scope (useAnalytics.ts):

- useSalesQuery -> Query Key: ['analytics', 'sales']  
- useDeliveryPerformanceQuery -> Query Key: ['analytics', 'delivery']  
- useWastageQuery -> Query Key: ['analytics', 'wastage']  

#### Print Views Scope (useSchedules.ts):

- useDailySheetsQuery -> Query Key: ['schedules', 'daily-sheets']  
- useOverrideScheduleMutation -> Success Invalidates: ['schedules', 'daily-sheets'], ['roster'], ['logistics', 'unassigned-orders']  

#### Global POS Mutation:

- useCreateOrderMutation (POST /api/orders) -> Success Invalidates: ['dashboard', 'pending-confirmations'], ['roster'], ['schedules', 'daily-sheets'], ['orders', 'directory'], ['inventory', 'balances']  
- useParseScreenshotMutation (POST /api/orders/parse-screenshot) -> Returns structured draft; does not invalidate database cache keys since it only hydrates client form state.  

### 4. Component Routing (React Router)

#### Public / Auth Flow:

- GET /login -> renders (Public 12-hour shift authentication card)
- GET /qr-settle/:token -> Renders <QrSignPage /> (Standalone mobile-optimized digital signature slip and handover receipt; bypasses global sidebar and login wall via cryptographic token guard)

#### Administrative Flow (Wrapped with and maintains global navigation sidebar):

- GET / -> renders (Command center: KPI cards, collapsible alert feeds, defrost & dispatch roster)  
- GET /orders -> renders (Master Order Directory with search, filters, state tabs, and dossier drawer; Financial Splits lists active/voided transactions and exposes mandatory-reason `[🗑️ Void]` only to Owners)
- GET /logistics -> renders <LogisticsPage /> (Dedicated single-view Live Operations command center with primary launcher for the 13-column Daily Dispatch Planner)  
- GET /manifest -> renders (Tri-tab daily settlement center: Freelance Riders, Store Pickups, Lalamove Gate)  
- GET /inventory -> renders (Dual-stock live ledger, chronological audit log, direct intake trigger)  
- GET /cms -> renders (Delivery Pricing Configuration, Menu item prices, category details, safety stock buffers, cooking profiles, and price history audit log). Gated strictly to [Owner] role.  

#### Dormant / Deep-Link Only:

- GET /kitchen -> renders (Kanban roasting workflow interface; hidden from sidebar)  
- GET /analytics -> renders (Business intelligence charts; hidden from sidebar)  

#### Print-Optimized Flow (Suppresses global sidebar and header):

- GET /daily-sheets -> renders (Hosts KitchenViewTab and RiderViewTab)

### 5. Whole Lechon Freebies & Confirmation Extension

#### Backend Contracts and Endpoints

- `LechonSystem.Api/Models/Order.cs` persists `FreebiesSummary`, `FreebiesConfigJson`, `DownpaymentMethod`, `IsOwnerConfirmed`, `OwnerConfirmedAt`, and `OwnerConfirmedBy`.
- `LechonSystem.Api/Models/PaymentLog.cs` persists canonical BIR `PaymentMethod` values: `Cash`, `GCash`, `Maya`, or `Bank Transfer`.
- `POST /api/orders/{id}/confirm-owner` is Owner-only and stamps confirmation metadata plus an immutable audit entry.
- `GET /api/dashboard/pending-owner-confirmations` is available to Operations clients and returns active orders awaiting Owner review.
- `GET /api/customers/lookup` includes `ActiveUpcomingOrders` and returns a wrapper even when no `CustomerProfile` row exists but a matching active order does.
- Order directory/details expose channel aggregates and payment-log methods; daily sheets project `FreebiesSummary` for staff badges.

#### Web Files

- `lechon-system-web/src/utils/freebiesHelper.ts`: Canonical seven-item defaults, Raw Innards quota, opt-out state, JSON hydration, and compact summary formatting.
- `lechon-system-web/src/components/ui/orders/FreebiesSelector.tsx`: Collapsed smart-pill selector shared by POS and edit forms.
- `lechon-system-web/src/components/ui/orders/PaymentChannelPills.tsx`: Cash, GCash, Maya, and Bank Transfer selector.
- `DashboardPage.tsx`, `OrdersPage.tsx`, and Manifest settlement modals expose Owner review and BIR channel visibility/actions.

#### Mobile Files

- `lechon-system-mobile/src/utils/freebiesHelper.ts`: Behaviorally synchronized copy of the web freebies engine.
- `lechon-system-mobile/src/hooks/useNotifications.ts`: Authenticated permission/channel setup, 9:00 AM deposit reminder, 4:00 PM defrost reminder, Owner-queue increase alerts, Rush Defrost alerts, and test alerts.
- `PosScreen.tsx` and `EditOrderModal.tsx` implement duplicate speed bumps, freebies, and four-channel selection; `FloorActionView.tsx` and `OrderDossierModal.tsx` implement Owner actions and operational visibility.

## 6. 2026-10-30 Operational Parity Additions

### Backend

- `LechonSystem.Api/Services/OrderService.cs`: Philippine-date Upcoming/Past slicing, strict date-less Drafts separation, operational Balance Due queue providing all active unpaid records for 4-pill client filtering, zero-DP inclusion with 3-Tier Alert Badges Matrix, custody-aware operational balance, rider-fee-at-door detail projection, and null-safe audit text comparison.
- `LechonSystem.Api/Services/LogisticsService.cs`: Hop 1/2 and direct-settlement completion semantics; fully remitted Delivery orders and trips transition to `Delivered`. Rider assignments, changes, and unassignments record immutable `OrderAuditLog` records (`ActionType = "Rider Updated"`).
- `LechonSystem.Api/Services/SchedulingService.cs`: Active non-draft orders remain on daily sheets even before Owner confirmation, with `IsTrustedCustomer` projected for no-DP warning logic, and `DailySheetItemDto.IsTimeTbd` stamped to guard against clock crashes. Schedule rider overrides record immutable `OrderAuditLog` records.
- `LechonSystem.Api/DTOs/OrderDetailsDto.cs`: exposes `SettlementCustodyStatus` and `RiderFeeSettledAtDoor`; `BalanceDue` remains a derived read-model value.
- `LechonSystem.Api/Program.cs`: QA scenario seeding is disabled by default and requires the explicit `EnableQaDataSeeder` configuration flag.

### Web

- `src/utils/chatParser.ts` and `messengerTextParser.ts`: official Messenger form compatibility, payment-method extraction, dual phone parsing, multiline events, freebie customization, and footer suppression.
- `src/pages/OrdersPage.tsx`: Philippine-date directory boundary, 3-Tier Alert Badges (`⏳ TIME TBD`, `⚠️ NO DP • PENDING DEPOSIT`, `🚨 URGENT: NO DP`), 4-pill operational Balance Due filtering (`Due Today / Overdue`, `In Staff Drawer`, `Future Receivables`, `All Unpaid`), dossier rider assignment, and deep-linked dossier opening from Manifest.
- `src/components/manifest/LalamoveSettlementTab.tsx`: direct `View / Cancel Order` dossier action. `QrSettlementModal.tsx` exposes Bank Transfer.
- `src/components/ui/orders/EditOrderForm.tsx`: registered/custom rider assignment during edit.
- `src/components/daily-sheets/{KitchenViewTab,RiderViewTab}.tsx`: Time-TBD backward clock crash guards displaying `[ ⏳ TIME TBD ]`, bottom table grouping under visual divider, and explicit no-DP confirmation warnings.

### Mobile

- `src/screens/PosScreen.tsx` uses the synchronized `chatParser.ts` contract and hydrates DP method plus freebie overrides.
- `src/screens/OrdersScreen.tsx`: Philippine-date Today/Tomorrow/Upcoming slicing, 3-Tier Alert Badges, and 4-pill operational Balance Due sub-filter matching Web.
- `src/screens/DrawerScreen.tsx`: Bank Transfer, native handover QR, schedule/Past Shift badges, and Lalamove dossier access.
- `src/components/orders/{OrderDossierModal,EditOrderModal}.tsx` plus `src/hooks/useRiders.ts`: registered/custom rider assignment and post-mutation cache refresh.
- Native QR dependencies are `react-native-qrcode-svg` and Expo-compatible `react-native-svg`.

## 7. 2026-10-31 Daily Operations Enhancements

### Intake and pricing

- Web and Mobile Messenger parsers share the same implicit Belly token rules, quantity aggregation, third-party courier override, additive quoted-price parsing, quoted-balance extraction, and floating culinary-note capture.
- `OrderForm` and `PosScreen` compare the quoted item total with catalog item prices and materialize the difference as a Courtesy Discount, with quoted balance as the fallback reconciliation source.

### Payment and custody ledger

- Manual split payment requests create two `PaymentLog` rows atomically through `PaymentService.ProcessSplitPaymentAsync`, so payment history and channel summaries remain ledger-based.
- `LogisticsService` settles the digital leg of a Hop 1 split immediately. The cash leg alone enters `InStaffDrawer` and is persisted in `Orders.HeldByStaffAmount`; Hop 2 remits that stored amount.
- `OrderService.VoidPaymentAsync` recomputes the active ledger and restores unpaid, non-held orders to `Uncollected`. Web and Mobile invalidate order, manifest, logistics, and drawer caches after a void.

### Production authorization and overrides

- Daily Sheet edit affordances receive an Owner-only `canEdit` capability. The API separately rejects schedule overrides unless the authenticated principal is in the Owner role.
- `OrderItemSchedules.CustomWeightDisplay` is projected alongside `StandardWeightRange`. Scheduling preserves it during time regeneration; Kitchen Sheets and nightly defrost text consume it without changing inventory categories or prices.

### Complimentary stock substitution

- `OrderItems.FulfilledItemCategoryId` defines the effective freezer and cooking category. Reservation reassignment moves committed demand between categories and emits inventory/audit history while retaining the booked `OrderItem.Price`.
- Scheduling resolves cooking profiles, size, and weight from the fulfilled category. Internal dossier and non-clean planner views disclose the booked category, while receipt generators continue to use only the booked category.

### Additive schema policy

- `Program.cs` owns idempotent `COL_LENGTH` guards for `Orders.HeldByStaffAmount`, `OrderItemSchedules.CustomWeightDisplay`, and `OrderItems.FulfilledItemCategoryId`. No destructive migration or seed reset is part of this capability.

## 8. 2026-11-04 Owner Reports, Intake Attribution & Custody Safety

### Backend

- `LechonSystem.Api/Services/RiderRegistrationHelper.cs`: Reusable auto-save helper `EnsureRiderRegisteredAsync` ensuring typed freelance riders are persisted in the master `Riders` table or reactivated. Reserved system keywords (`Unassigned`, `Store Pickup`, `Pickup`, `Lalamove`, `Lalamove Courier`, `Walk-in`, `None`, `TBD`, `-`) are blocked.
- `LechonSystem.Api/Controllers/InventoryController.cs` & `Services/InventoryService.cs`: `GET /api/inventory/butcher-plan` endpoint and service logic computing the Papakatay procurement plan across 9 ascending Whole Lechon categories, factoring in physical stock, upcoming order counts, and custom weight displays.
- `LechonSystem.Api/DTOs/ButcherPlanDtos.cs`: `ButcherPlanItemDto` and `ButcherPlanResponseDto` data contracts.
- `LechonSystem.Api/Controllers/ReportsController.cs`: Owner-only `GET /api/reports/analytics` boundary accepting `startDate`, `endDate`, and `preset` query filters.
- `LechonSystem.Api/Services/ReportService.cs`: Read-optimized aggregation layer for Reports 1–3: order/size revenue summary, `COALESCE(AssistedByAdmin, CreatedBy)` admin tally, and payment/collection channel reconciliation.
- `LechonSystem.Api/DTOs/ReportDtos.cs`: Typed analytics response contract shared by the three report tabs.
- `LechonSystem.Api/Models/Order.cs` + `Program.cs`: Nullable `AssistedByAdmin` model field and idempotent `COL_LENGTH` startup installation guard.
- `LechonSystem.Api/Services/LogisticsService.cs`: Freelance settlement projection includes unassigned Delivery orders with a due balance or drawer custody, independent of `DeliveryTripId`. Integrates rider auto-registration on assignment and Hop 1 drawer drop validation.

### Web

- `lechon-system-web/src/components/ui/orders/OrderDetailsModal.tsx`: Slide-out Order Details Dossier modal mounted directly on `/manifest`, enabling comprehensive order inspection, item line items with upgrades (`🔄 Upgraded: M → L`), financial splits, in-modal single/split payment logging, audit trails, and void dialogs without leaving `/manifest` or losing state.
- `lechon-system-web/src/pages/ManifestPage.tsx`, `PickupSettlementTab.tsx`, `LalamoveSettlementTab.tsx`: Added real-time multi-field search (`customerName`, `#orderId`, `riderName` / `No Rider`, `deliveryAddress` / landmark / remarks), live header counter indicators (`Showing {filtered} of {total} drops`), friendly empty search state with clear CTA, clickable `#OrderNumber` and customer name triggers opening the in-modal dossier, and standardized 152px/240px action column button bounding boxes.
- `lechon-system-web/src/components/ui/inventory/PapakatayPlannerModal.tsx`: Interactive Papakatay Planner modal with quick date presets, interactive planning table with net shortage and editable quantity steppers, custom weight rows, and 1-click clipboard generator strictly outputting weight brackets by default.
- `lechon-system-web/src/pages/InventoryPage.tsx`: Prominent `[ 🔪 Papakatay Planner (Butcher List) ]` hero button and planner modal mount.
- `lechon-system-web/src/components/daily-sheets/KitchenViewTab.tsx`: Displays `🏪 Store Pickup` and `📦 Lalamove` badges in the RIDER column with `Store Counter` fallback for empty locations, in both standard and clean screenshot views.
- `lechon-system-web/src/pages/DailySheetsPage.tsx`: Exports the hidden clean sheet using a 1920-pixel layout at 2× pixel density. The 3840-pixel PNG has a minimum height of 2160 pixels and grows to fit longer rosters.
- `lechon-system-web/src/hooks/useInventory.ts`, `useSchedules.ts`, `useEditOrder.ts`, `useLogistics.ts`, `useManifest.ts`: Integrated `useButcherPlan` query hook and added `['riders']` query cache invalidations on all rider mutation callbacks.
- `lechon-system-web/src/pages/ReportsPage.tsx`: Owner-only `/reports` workspace with month/custom date filters, three report tabs, KPI cards, tables, and active-tab CSV export.
- `lechon-system-web/src/components/ui/Sidebar.tsx` + `src/App.tsx`: Owner-only Reports navigation and protected route.
- `lechon-system-web/src/utils/messengerTextParser.ts`: Parenthetical-colon-safe field splitting, new template financial/admin fields, container-unit cleanup, and `S. Jumbo` aliases. `chatParser.ts` remains the stable re-export entry point.

### Mobile

- `lechon-system-mobile/src/hooks/usePos.ts` & `useManifest.ts`: Added `['riders']` query cache invalidations to `useUpdateOrderMutation` and `invalidateAllSettlementCaches`.
- `lechon-system-mobile/src/screens/PosScreen.tsx`: Blank schedule defaults and collapsed assisted-admin attribution field with parser-driven expansion.
- `lechon-system-mobile/src/screens/DrawerScreen.tsx`: Unassigned-rider Hop 1 entry safeguard and payment-channel-aware digital Hop 2 verification.

### Direct Digital Settlement State Flow (2026-11-05)

```text
Customer -> Owner Bank/Wallet
  -> Hop 1 Staff Log (required Bank/Reference Note)
  -> SettlementCustodyStatus = AwaitingOwnerDigitalVerification
     HeldByStaffAmount = 0
     DigitalTransferAmount = credited amount reported
  -> Hop 2 Owner verifies account credit
  -> PaymentLog + Downpayment update -> Settled
```

* `LogisticsService` owns the cash/digital split, custody transitions, revert guard, and final payment-log creation. `Program.cs` creates the three digital columns only through idempotent `IF COL_LENGTH(...) IS NULL ALTER TABLE ...` checks.
* Manifest/Drawer metrics expose physical cash and pending digital checks separately. `ManifestPage.tsx` + `QrSettlementModal.tsx` and `DrawerScreen.tsx` + `OrderDossierModal.tsx` are the Web/Mobile presentation pairs.
* A full Owner-directed digital Delivery payment with a positive delivery fee raises the Owner-to-Rider GCash payout reminder in both hops and the dossier.

### Messenger Paste Math Flow (2026-11-05)

```text
Paste -> reset financial/cart state -> parse explicit fields
      -> hydrate explicit promo discount only
      -> compare parsedTotalBalance with live cart balance
      -> match: no warning
      -> lower: keep cart / explicitly apply difference as discount
      -> higher: keep cart / explicitly add difference to delivery fee
```

The Web and Mobile `messengerTextParser.ts` files remain behaviorally synchronized and preserve a blank Total Balance as `null`.

### 2026-11-06 Operational Integrity Additions

```text
Directory slice
  Drafts   = all IsDraft rows
  Upcoming = non-cancelled + valid target year >= 2025 + target >= PH today
             (dated drafts intentionally included)

Dossier payment
  POST /api/orders/{id}/payments
    -> append PaymentLog (RecordedBy)
    -> increment Order.Downpayment
    -> derive remaining balance
    -> append OrderAuditLog
    -> invalidate order/directory/audit/dashboard caches

Belly item(s)
  -> derive weight defaults
  -> FreebiesSelector custom zero-cost swaps
  -> FreebiesConfigJson + FreebiesSummary
  -> Kitchen / Dossier / Receipt
```

* `SchedulingService` treats operational timestamps as Philippine wall-clock `DateTimeKind.Unspecified`. `OverrideScheduleItemAsync` anchors every submitted `HH:mm` to `Order.TargetDeliveryTime.Date`; previous-day anchoring is reserved for genuine 01:00–05:00 departures. `OrderService` preserves `IsManualOverride` rows, and the web editor recalculates only on the explicit Auto-Compute action or stock substitution.
* `Program.cs` owns idempotent `PaymentLogs.RecordedBy` creation plus non-destructive payment/schedule repair. Repairs update cached fields and append audit evidence; they never purge rows.
* `FreebiesSelector.tsx` and `freebiesHelper.ts` remain paired across Web/Mobile. Belly defaults are 2/3kg Sarsa+Dinuguan, 4kg Sarsa+Puto, and 5kg Sarsa+Pancit/Palabok; selections persist through the existing order freebie fields.
* `DELETE /api/riders/{id}` is Owner-only. `DeliveryTrip` has no rider-registry FK and retains its historical `RiderName`, so registry cleanup is isolated from order/trip history. `useDeleteRiderMutation` invalidates `['riders']`.

## 9. 2026-11-10 Daily Operations Reliability

### Backend

- `LechonSystem.Api/Models/KitchenPrepRequest.cs`: POCO domain entity capturing extra kitchen prep requests (`Id`, `TargetDate`, `TargetTime`, `Category`, `RecipientOrLabel`, `ItemsJson`, `Remarks`, `CreatedBy`, `CreatedAt`).
- `LechonSystem.Api/Data/LechonDbContext.cs`: Registered `DbSet<KitchenPrepRequest> KitchenPrepRequests`.
- `LechonSystem.Api/Program.cs`: Startup idempotent SQL check creating `KitchenPrepRequests` table if not present, alongside column-guarded mojibake repairs. No purge, drop, truncate, reset, or row deletion.
- `LechonSystem.Api/DTOs/FreebiesPrepDtos.cs`: Type contracts for Section 1 (8 high-contrast cards: `SarsaSummaryDto`, `FreebieItemSummaryDto`, `DinuguanSummaryDto`, `CokeSummaryDto`, `RawInnardsSummaryDto`), Section 2 (`FreebiePrepRosterRowDto`, `PackItemPillDto`), and CRUD operations (`KitchenPrepRequestDto`, `CreateKitchenPrepRequestDto`).
- `LechonSystem.Api/Controllers/SchedulesController.cs` & `Services/SchedulingService.cs`:
  - `GET /api/schedules/freebies-prep?date=YYYY-MM-DD`: Multi-source aggregation across Whole Lechon freebies (including guaranteed 1x Sarsa for Less ₱2k orders), Belly freebies, paid Add-Ons, and Store Paluto requests, returning grand totals and a chronological packing roster sorted by `TimeNeeded`.
  - `POST /api/schedules/prep-requests`: Creates a new `KitchenPrepRequest` with user attribution and JSON item dictionary serialization.
  - `DELETE /api/schedules/prep-requests/{id}`: Deletes a `KitchenPrepRequest` by ID.
  - Roasting backward calculation anchors on `RiderDepartureTime ?? TargetDeliveryTime` as its production zero-hour.
- `LechonSystem.Api/Services/OrderService.cs`: Preserves independent customer target and Lalamove pickup timestamps.
- `LechonSystem.Api/Services/LogisticsService.cs`: Settlement/manifest streams order by target delivery ascending (earliest first), then order ID ascending.

### Web

- `DailySheetsPage.tsx`: Integrated 3rd tab (`🎁 Freebies & Prep Sheet`) in TabsList and clean switcher; direct 4K UHD PNG export with filename `Yumi-Lechon-Freebies-Prep-${selectedDate}-4K.png` via direct blob URL download.
- `FreebiesPrepViewTab.tsx`:
  - Section 1: Morning Aggregate Prep Board with 8 high-contrast summary cards (Sarsa, Pancit, Palabok, Spaghetti, Dinuguan, Puto, 1.5L Coke, 🥩 Raw Innards Hilaw) displaying grand totals and breakdown subtitles.
  - Section 2: Chronological Kitchen Packing & Prep Roster Table with columns (Time Needed, Order/Recipient, Type/Item, Route, Checklist Pills, Remarks) and delete actions.
- `StorePalutoModal.tsx`: Dialog for creating extra prep requests (Category pills, Recipient label, Time Needed picker with quick presets, 7 item steppers, remarks).
- `useFreebiesPrep.ts`: TanStack Query hooks `useFreebiesPrep`, `useCreatePrepRequestMutation`, `useDeletePrepRequestMutation` with cache invalidations.
- `OrderForm.tsx` and `messengerTextParser.ts`: Live balance mismatch reconciliation plus Richard Hernandez template variants; parser regression tests lock the behavior.
- `ManifestPage.tsx`: Earliest-first chronological ordering across all manifest streams.
- `sanitizeDisplayText.ts`, Kitchen/Rider sheets, and `OrderDetailsModal.tsx`: Repair known mojibake at the final display boundary.

### Mobile

- `PosScreen.tsx` and `messengerTextParser.ts`: Match Web live-balance and template parsing behavior.
- `DrawerScreen.tsx`: Cross-field active-stream search with clear/count feedback and target-date/order descending sorting.
- `EditOrderModal.tsx` and `OrderDossierModal.tsx`: Preserve Lalamove pickup separately and require actual held physical cash before rendering rider-custody warnings.
- `sanitizeDisplayText.ts`: Final display repair for dossier remarks/freebies.

## 10. 2026-11-13 Daily Operations Enhancements

### Backend

- `LechonSystem.Api/Models/Order.cs`: Nullable columns for digital transfer custody and downpayment remittance: `DigitalTransferMethod` (nvarchar(64)), `DigitalTransferAmount` (decimal(18,2)), `DigitalReferenceNote` (nvarchar(255)), `IsDpRemittedToOwner` (bit), `DpRemittedAt` (datetime2), `DpRemittedBy` (nvarchar(100)).
- `LechonSystem.Api/Program.cs`: Idempotent startup checks creating the 6 new columns via `IF COL_LENGTH('Orders', ...) IS NULL ALTER TABLE Orders ADD ...`. Startup reconciliation query guards `InStaffDrawer` orders having `DigitalTransferAmount > 0` (`AND ISNULL(o.DigitalTransferAmount, 0) = 0`).
- `LechonSystem.Api/DTOs/PendingPickupSettlementDto.cs` & `PendingSettlementDropDto.cs`: Added `PendingDigitalAmount => Math.Max(0m, DigitalTransferAmount ?? 0m)` and `PendingDigitalMethod => DigitalTransferMethod`. In `PendingPickupSettlementDto`, `BalanceDue` is 0 when `CustodyStatus == "Settled"`.
- `LechonSystem.Api/DTOs/DownpaymentTrackerDtos.cs`: POCO DTO `DownpaymentTrackerItemDto` for advance DP & Walk-In tracking.
- `LechonSystem.Api/Controllers/LogisticsController.cs` & `Services/LogisticsService.cs`:
  - `POST /api/logistics/settlements/orders/{orderId}/verify-digital`: Owner Hop 2 verification crediting digital payment to ledger, transitioning custody to `Settled`, and setting `BalanceDue = 0` WITHOUT mutating or inflating advance booking `Order.Downpayment`.
  - `RemitToOwnerAsync`: Final Hop 2 physical and digital handover collections recorded in `PaymentLogs` and custody set to `Settled` WITHOUT inflating `Order.Downpayment`.
  - `GET /api/logistics/downpayments`: Chronological query of active downpayments with cashier encoding attribution and owner remittance status.
  - `POST /api/logistics/downpayments/{orderId}/verify`: Owner endpoint toggling `IsDpRemittedToOwner`.
- `LechonSystem.Api/Data/SeedQaData_20261113.sql`: Idempotent seed script for `#111326-901`, `#111326-902`, and `#111326-903`, preserving 100% of baseline customer orders.
- `LechonSystem.Api/Program.cs`: Startup reconciliation query protects advance downpayment totals without inflating from final Hop 2 settlement logs (`GatewayReferenceId NOT LIKE 'OWNER_%' AND NOT LIKE 'QR_SETTLE_%'`), plus idempotent repair restoring `#111326-901` downpayment to ₱2,200.

### Web

- `lechon-system-web/src/pages/ManifestPage.tsx`:
  - Integrated 4th manifest stream tab `💵 DP & Walk-In Tracker (${unremittedCount})`.
  - Search input bar remains visible across all 4 manifest tabs, updating placeholder to `"Search customer, #order, phone, payment mode, encoder..."` on the DP Tracker tab and passing `searchQuery` into child tabs.
  - KPI Card 2 (`🏦 Pending Owner Digital Check`) made interactive toggle filter with custodian filter unmasking and tab auto-switching.
  - Replaced native `window.confirm` with styled `VerifyDigitalDepositModal`.
- `lechon-system-web/src/components/manifest/VerifyDigitalDepositModal.tsx`:
  - Reusable styled modal card showing `#orderReference • customerName`, fulfillment type (`🏪 Store Pickup` or `🛵 Rider`), payment channel badge, reference/bank note, and large bold `₱Amount` with `[ Cancel ]` and `[ 👑 Confirm & Settle ]` buttons.
- `lechon-system-web/src/components/manifest/PickupSettlementTab.tsx`:
  - Renders `🏦 Awaiting Digital Check` badge and pending amount for orders with `pendingDigitalAmount > 0`.
  - Direct `[ 👑 Verify Digital Deposit ]` button for Owners opening `VerifyDigitalDepositModal` (no native `window.confirm`).
- `lechon-system-web/src/components/manifest/DownpaymentTrackerTab.tsx`:
  - 3-box summary strip (`Unremitted Cash`, `Unverified Digital`, `Verified / Remitted`).
  - 6 filter pills defaulting to `[ ⏳ Unremitted (${count}) ]`.
  - Multi-field real-time search across `customerName`, `orderReference`, `orderId`, `phoneNumber`, `downpaymentMethod`, `bookingSource`, and `encodedBy`.
  - Remittance toggle transitions items out of `[ ⏳ Unremitted ]` into `[ ✅ Remitted to Owner ]`.
  - Clicking customer or order reference opens `<OrderDetailsModal>`.

### Mobile

- `lechon-system-mobile/src/screens/DrawerScreen.tsx`:
  - 4th stream tab `💵 DP & Walk-In Tracker ({unremittedCashCount})` defaulting to `[ ⏳ Unremitted ]` filter pill.
  - Replaced native `Alert.alert("Verify Digital Deposit?", ...)` with styled React Native `<Modal transparent animationType="fade">` card detailing Customer, Order #, Channel, Reference Note, and Amount with `[ Cancel ]` and `[ 👑 Verify & Settle ]` buttons.
  - Direct `[ 👑 Verify Digital Deposit ]` in Tab 3 (Pickups) and Tab 1 (Hop 2 Handover Queue) for Owners.
  - KPI Card 2 toggles `hop2SubFilter` (`all` vs `digital`), with active border styling and dismissible filter banner.
  - Drawer Handover tab visibility invariant: visible if `inStaffDrawerCount + pendingDigitalCount > 0 || isOwner || activeTab === 'hop2'`.
- `lechon-system-web/src/components/ui/orders/OrderForm.tsx` & `EditOrderForm.tsx`:
  - Past-date warning banner `⚠️ PAST DATE DETECTED...` with `[ 📅 Fix Year to 2026 ]` and `[ 📅 Set to Today ]` buttons.
  - Pre-submit `window.confirm` guard for past dates.
  - Shared-phone duplicate radar notice (`ℹ️ SHARED PHONE NUMBER ON THIS DATE`) suppressing red duplicate alert when customer name differs.
- `lechon-system-web/src/utils/similarityHelper.ts`: `isSharedPhoneDifferentName` condition.
- `lechon-system-web/src/utils/dateNormalizer.ts`: Timezone-aware date helpers (`getCurrentPhilippineYear`, `isPastDeliveryDate`, `replaceDeliveryDateYear`, `setDeliveryDateToPhilippineToday`).

### Mobile

- `lechon-system-mobile/src/screens/DrawerScreen.tsx`:
  - 4th stream tab `💵 DP & Walk-In Tracker ({unremittedCashCount})`.
  - Direct `[ 👑 Verify Digital Deposit ]` in Tab 3 (Pickups) and Tab 1 (Hop 2 Handover Queue) for Owners.
  - KPI Card 2 toggles `hop2SubFilter` (`all` vs `digital`), with active border styling and dismissible filter banner.
  - Drawer Handover tab visibility invariant: visible if `inStaffDrawerCount + pendingDigitalCount > 0 || isOwner || activeTab === 'hop2'`.
- `lechon-system-mobile/src/screens/PosScreen.tsx` & `EditOrderModal.tsx`:
  - Past-date warning banner with `[ 📅 Fix Year to 2026 ]` and `[ 📅 Set to Today ]` buttons.
  - Pre-submit `Alert.alert` confirmation guard.
  - Shared-phone duplicate notice (`ℹ️ SHARED PHONE NUMBER ON THIS DATE`) in `EditOrderModal.tsx` and `PosScreen.tsx`.
- `lechon-system-mobile/src/utils/deliveryDateWarnings.ts`: Date utilities for `Asia/Manila`.
- `lechon-system-mobile/src/hooks/useManifest.ts`: Exported `useVerifyDigitalSettlementMutation` and `useToggleDownpaymentRemittanceMutation`.

## 11. 2026-11-13 Expense Ledger & Accountant RBAC

### Backend

- `LechonSystem.Api/Models/ExpenseRecord.cs`: Additive expense entity containing the spreadsheet ledger fields and the canonical `COGS` / `OPEX` / `NON_OP` classification.
- `LechonSystem.Api/DTOs/ExpenseDtos.cs`: Flat create/update/list, monthly/YTD summary, category-breakdown, and reclassification contracts. Revenue/profit members are nullable to support server-side Accountant redaction.
- `LechonSystem.Api/Services/ExpenseCategorizer.cs`: Ordered keyword engine and authoritative category-to-cost-type mapping. Packaging precedence prevents `Lechon Belly Box` from being classified as meat.
- `LechonSystem.Api/Controllers/ExpensesController.cs`: `[Authorize(Roles = "Owner,Accountant")]` CRUD, `GET /api/expenses/summary`, and `POST /api/expenses/auto-reclassify?year=&month=` surface. The controller/service removes every revenue and profit value when the role claim is `Accountant`.
- `LechonSystem.Api/Data/LechonDbContext.cs`: `DbSet<ExpenseRecord>` plus decimal precision, text limits, and date/index configuration.
- `LechonSystem.Api/Program.cs`: Registers expense services; creates or extends the expense table through idempotent `OBJECT_ID` / `COL_LENGTH` SQL; creates the Accountant account only when missing; seeds the compiled 341-row October ledger in every environment; and removes only retired November rows attributed to `System QA Seed`.
- `LechonSystem.Api/Services/UserService.cs` and `Controllers/UsersController.cs`: Owner-only account governance recognizes `Accountant` for staff create/edit operations.
- Existing `OrdersController`, `SchedulesController`, `LogisticsController`, operational dashboards, analytics, and general reports use Operations, Dispatch, or Owner authorization and reject Accountant tokens.

### Web

- `lechon-system-web/src/pages/ExpensesPage.tsx`: Owner/Accountant monthly dashboard, YTD cards, category table/chart, filters, quick presets, fast inline entry, editable ledger, delete action, reclassification action, and top-of-table grand total.
- `lechon-system-web/src/utils/expenseCategorizer.ts`: Live classifier mirroring backend precedence and canonical mappings; a per-row manual-override flag prevents subsequent typing from replacing an explicit category choice.
- `lechon-system-web/src/utils/__tests__/expenseCategorizer.test.ts`: Node regression suite for packaging, live pigs, ingredients, fuel, and owner-outflow keywords.
- `lechon-system-web/src/App.tsx`, `components/auth/ProtectedRoute.tsx`, and `components/ui/Sidebar.tsx`: `/expenses` route plus strict Accountant redirect and navigation isolation. Accountant receives only the ledger/profile/logout shell; Owner retains all navigation plus Expenses.
- `lechon-system-web/src/pages/ReportsPage.tsx`: Owner-only Expense & Net Profit report reuses the expense summary contract without relaxing the Owner guard on revenue reports.
- `lechon-system-web/src/components/cms/CreateUserModal.tsx`, CMS staff table, and `hooks/useUsers.ts`: Accountant role selection, editing contract, and role-specific badge.

### Data and Request Flow

```text
Expense form / preset
  -> live expenseCategorizer (manual override respected)
  -> POST/PUT /api/expenses
  -> backend ExpenseCategorizer validates category and derives CostType
  -> ExpenseRecord
  -> GET /api/expenses/summary?year=&month=
       -> Accountant: expense/YTD/category fields + revenue/profit = null
       -> Owner: expense fields + order revenue, profit, margins, cash flow
```

`NON_OP` flows into Grand Total Outflow and Net Cash Flow only. It never enters COGS, OPEX, Gross Profit, or Operating Net Profit.

### QA and Verification

- October 2026 seed invariant: 341 rows; COGS `₱245,677.00`; OPEX `₱395,543.00`; grand outflow `₱641,220.00`. November has no system-seeded expense rows.
- Focused categorizer tests run with `node --experimental-strip-types --test src/utils/__tests__/expenseCategorizer.test.ts` from `lechon-system-web` on the repository's Node 22 toolchain.
- Full gates: `dotnet build LechonSystem.Api`; `npm --prefix lechon-system-web run build`; mobile `npx tsc --noEmit`; and `npm --prefix lechon-system-mobile run lint`.

## 12. 2026-11-15 Daily Operations Improvements

### Backend and Startup Repair

- `FreebiesPrepDtos.cs` and `SchedulingService.cs`: Every one of the eight summary cards carries total/AM/PM counts. Customer and Store Paluto contributions use the effective needed time and the exact 12:31 PM boundary.
- `InventoryService.cs`, `LogisticsService.cs`, and `Program.cs`: Completed orders post idempotent per-bracket StockOut ledger rows. Startup repairs missing rows from Oct 27 onward; 14-day locked reservations omit delivered, settled, cancelled, or already-posted orders.
- `OrderService.cs`, `SchedulingService.cs`, and `Program.cs` keep the schedule target aligned with the event date. Cooking clocks keep their overnight offsets and explicitly preceding-day Lalamove departures retain their dates.
- `October2026ExpenseSeed.cs` and `November15QaDataSeed.cs`: Production-safe compiled October expenses are separate from Development-only operational QA fixtures (`111526-901`, `111526-902`, and afternoon Store Paluto).

### Web and Mobile

- `DownpaymentTrackerTab.tsx`, `ManifestPage.tsx`, and Mobile `DrawerScreen.tsx`: Positive downpayments only; chronological event ordering; TBD rows last; matching unremitted badge counts.
- `FreebiesPrepViewTab.tsx`: Eight AM/PM shift strips survive both responsive display and the clean 4K PNG export.
- `KitchenViewTab.tsx`, `RiderViewTab.tsx`, and `FreebiesPrepViewTab.tsx`: Horizontal overflow and minimum-width non-wrapping time columns prevent tablet clock collisions.
- Web `OrderForm.tsx` and Mobile `PosScreen.tsx`: A successful save clears pasted Messenger text and resets the order; exact name/phone/date/items matches use the explicit `ORDER ALREADY SAVED IN SYSTEM` warning.
- `ExpensesPage.tsx`: An empty selected month offers a one-click route to October 2026.

## 13. 2026-11-20 Seasonal Promo CMS, Kitchen Prep Sheets & Belly Auto-Swap

### Backend (.NET 10 Web API)

- `LechonSystem.Api/Models/PromoPackage.cs`: CMS entity for seasonal promo packages (`Code`, `GroupName`, `Name`, `Description`, `SeasonScope`, `DiscountAmount`, `IncludedItemsJson`, `AllowOnPeakDates`, `IsActive`, `SortOrder`).
- `LechonSystem.Api/Models/Order.cs`: Additive nullable columns `PromoPackageCode` and `PromoPackageLabel` snapshotting promo package selection.
- `LechonSystem.Api/Controllers/PromosController.cs` exposes `GET /api/promos` for the CMS catalog and `GET /api/promos/for-date?date=YYYY-MM-DD` for active packages. December 24, 25, and 31 include peak packages and eligible CMS opt-ins. Owner-only endpoints manage the packages.
- `LechonSystem.Api/DTOs/FreebiesPrepDtos.cs` & `Services/SchedulingService.cs`: Extended prep summary with 3 new kitchen dish channels: `FriedChicken` (12" Bilao), `Shanghai` (30–40 pcs), and `Bopis` (750ml), each with `TotalCount`, `MorningCount` (<= 12:30:59 PM), and `AfternoonCount` (>= 12:31:00 PM). Automatically resolves promo packages using `IncludedItemsJson` scaled by Whole Lechon quantity, while maintaining legacy 7-freebie / Less-2k / Belly logic when `PromoPackageCode` is null.
- `LechonSystem.Api/Data/PromoPackageSeed.cs`: Production-safe idempotent seeding of default promo packages (2 Regular, 9 December Regular Options 1–3, and 2 December Peak).
- `LechonSystem.Api/Data/December2026PromoQaSeed.cs`: Development-only fixture seeding 5 test orders for 2026-12-05 and 2026-12-24 to verify exact AM/PM prep counts.
- `LechonSystem.Api/Program.cs`: Idempotent DDL startup migrations for `PromoPackages` table, unique index on `Code`, and additive order columns.

### Web (React 19 + TypeScript + Vite)

- `lechon-system-web/src/pages/CmsPage.tsx` and `src/components/cms/PromoPackagesCms.tsx` provide the Owner and Admin CMS tab for Regular, December Options 1–3, and Peak Freebies. Option 3 includes the `Allow on Dec 24, 25 & 31 Peak Dates` switch.
- `lechon-system-web/src/hooks/usePromos.ts`: React Query hooks for promo catalog and date-filtered packages.
- `lechon-system-web/src/components/ui/orders/PromoPackageSelector.tsx`: Date-aware Whole Lechon promo package selector integrated into `OrderForm.tsx` and `EditOrderForm.tsx`.
- `lechon-system-web/src/components/daily-sheets/FreebiesPrepViewTab.tsx`: Morning/Afternoon aggregate board displaying the core 8 cards plus 3 new December dish cards (`🍗 Fried Chicken`, `🥟 Shanghai`, `🍲 Bopis`) when in December or count > 0; chronological packing roster table with promo badges.
- `lechon-system-web/src/components/daily-sheets/StorePalutoModal.tsx`: Added quantity steppers for Fried Chicken, Shanghai, and Bopis for staff and store buffer requests.
- `lechon-system-web/src/components/daily-sheets/KitchenViewTab.tsx`: Distinct visual promo badges rendered in remarks.
- `lechon-system-web/src/utils/messengerTextParser.ts`: Auto-parsing of December promo options and Belly "Liver Sauce Only" / swap auto-detection allocating `2 * bellyQty` Sarsa slots.

### Mobile (React Native + Expo)

- `lechon-system-mobile/src/components/orders/PromoPackageSelector.tsx`: Date-aware promo selector for mobile POS.
- `lechon-system-mobile/src/screens/PosScreen.tsx` & `src/components/orders/EditOrderModal.tsx`: Promo package integration and Belly "Liver Sauce Only" swap auto-detection badge notice.
- `lechon-system-mobile/src/utils/messengerTextParser.ts`: Synchronized mobile parser behavior matching Web.

### QA and Verification

- Live API endpoints verified: `GET /api/promos/for-date?date=2026-12-05` (9 options: Option 1 (4), Option 2 (4), Option 3 (1)), `GET /api/promos/for-date?date=2026-12-24` (2 Peak options: `DEC_PEAK_DINUGUAN`, `DEC_PEAK_BOPIS`), and `GET /api/schedules/freebies-prep` for 2026-12-05 and 2026-12-24 with 100% AM/PM count accuracy.

## 14. November 25, 2026 Kitchen Capacity, Dispatch and Deposits

| Area | Implementation |
| --- | --- |
| Per-head projection | `OrderItem.OrderItemSchedules` and `SchedulingService.SynchronizeItemSchedulesAsync` maintain one whole-head row per unit on create, edit and draft finalization. `OrderScheduleStartupRepair` appends missing heads in all environments and carries forward the existing planned times. |
| Dispatch contract | `GET /api/schedules/daily` and `GET /api/schedules/daily-sheets` return `unitIndex`, `unitTotal`, `isBelly` and `kitchenBranch`. `PUT /api/schedules/items/{orderItemId}/override` accepts `unitIndex` to edit a specific head. Web `dispatchRoster.ts` groups Rider Sheet rows by order and de-duplicates scheduled units by line item. |
| Capacity contract | `GET /api/kitchen-capacity/day?date=YYYY-MM-DD&branch=CARMONA` returns the mode, branch config, active branches and batch or continuous load. `POST /api/kitchen-capacity/evaluate` accepts timing, branch, batch, category quantities and optional `excludeOrderId` and returns projected usage, squeeze fit and a suggested slot. |
| Configuration | `KitchenCapacitySchema` adds `KitchenBranches`, `KitchenBatchPresets` and the order booking fields idempotently. `KitchenCapacityController` protects `/config`, `PUT /branches/{id}` and `POST`, `PUT` and `DELETE` batch routes with the Owner role. |
| Capacity enforcement | `KitchenCapacityService` aggregates slot-based orders and sweeps overlapping continuous intervals. `OrderService` evaluates new or expanded bookings inside its transaction, returns a structured `KitchenCapacityExceeded` conflict when approval is required, and records Owner approval in `OrderAuditLog`. |
| Clients | Web `KitchenCapacityMonitor`, `KitchenCapacityCms` and `KitchenCapacityGuard` and Mobile `KitchenCapacityField` consume the same API projections. The branch selector appears when multiple kitchens are active. |
| Paid drafts and promos | `LogisticsService` projects the `IsDraft` flag from eligible advance installments. Web `DownpaymentTrackerTab` and Mobile `DrawerScreen` render the tentative status and sort undated work last. Both dossiers resolve seasonal freebies from saved counts or the catalog package. |

The insert-only `November25QaDataSeed` runs in Development. Run `dotnet build LechonSystem.Api`, the Web build and unit tests, then Mobile typecheck, lint and unit tests. Exercise the December peak and half-day modes, a weekend, continuous turnaround, the paid draft, the two-head dispatch, and Cashier-versus-Owner write authorization against the local API on port 5199.

## 15. November 26, 2026 Auth Bootstrap and Split Moto Riders

| Area | Implementation |
| --- | --- |
| Web sign-in | `authSession.ts` reads and validates the stored JWT and profile before the first render. `AuthContext` exposes the result to the route guards and authenticated query hooks. `App.tsx` lazy-loads protected pages behind the route guard. `apiClient.ts` checks session freshness before sending protected requests. Vitest exercises the real route tree for an empty or stale browser session. |
| Assignment | `PUT /api/orders/{id}/riders` saves the lead and optional backup rider, fee, and head count. `PATCH /api/schedules/{scheduleId}` saves an individual head's rider and can create the first backup on eligible deliveries. `SplitRiderService` validates the two-whole-head minimum and records assignment changes. |
| Schema and projections | Startup adds `SupportRiderName`, `SupportRiderFee`, `SupportRiderHeads`, and `SupportRiderExpenseId` to `Orders`, and `AssignedRiderName` to `OrderItemSchedules`. The daily sheet, order detail, and pending settlement responses expose the split for dispatch and custody. |
| Hop 1 accounting | The freelance handover accepts `logSupportRiderExpense`, enabled by default. `LogisticsService` posts the Labor expense with the custody change, stores its ID on the order, and records an audit entry. Custody reversal preserves the expense link for retries and re-settlement. |
| Clients | Web dispatch shows the per-head rider in Kitchen and one cash row in Rider. Both Web and Mobile provide editable split assignments, the pending backup fee, and the Hop 1 expense option. |

`November25QaDataSeed` adds `112626-903` in Development. It provides three dispatch heads, one customer balance, and a single lead remittance with the backup fee displayed separately.

## 16. December 1, 2026 Kitchen Capacity and Dispatch V2

| Area | Implementation |
| --- | --- |
| Branch settings | `KitchenCapacitySchema` adds `AllowBellyPiggybackOnSmallMedium` and `EarliestSalangTime` to `KitchenBranches` with guarded `COL_LENGTH` statements. `KitchenCapacityController` saves both through the Owner branch settings endpoint, used by Web `KitchenCapacityCms`. |
| Day response | `GET /api/kitchen-capacity/day` returns `PeakHoliday`, `Weekend`, or `Standard` with hourly fire load and booking verdicts for the departure anchors. Batch data includes direct orders, shared and overflow bellies, and heavyweight spillover items and pits. |
| Evaluation | `POST /api/kitchen-capacity/evaluate` returns current and projected load, piggyback and overflow totals, Salang floor timestamps, and `crossBatchCollisions`. `KitchenCapacityService` uses the effective cooking profile and sweeps `[Salang, CookFinish)` with immediate pit reuse. |
| Booking | `OrderService` validates capacity inside the order transaction. A 409 carries the evaluation when Staff attempt an early start or the Owner must approve a capacity exception. The API records explicit `CapacityOverrideApproved` approval and any supplied `CapacityOverrideReason` in `OrderAuditLog`. Cross-batch advice alone allows the booking. |
| Clients | `KitchenCapacityMonitor` renders the common dispatch header and slot breakdowns. Kitchen and Rider size badges render in the live view and the 4K export tree. Web and Mobile orders expose the heavyweight filter, and their POS capacity guards display collision advice and the VIP approval control. |
| Development QA | `December01CapacityV2QaSeed` adds the two reserved orders inside a capacity transaction. `node scripts/check-december01-capacity-v2.mjs` checks the local Development API on port 5199 using `CAPACITY_QA_CASHIER_PASSWORD` and `CAPACITY_QA_OWNER_PASSWORD`. It verifies the Staff hard block, the Owner override audit, and the saved Option 2 Shanghai summary. |

## 17. December 1, 2026 Rider Custody and List Performance

| Area | Implementation |
| --- | --- |
| Schema | `Program.cs` adds `RemittanceVariance`, `RemittanceVarianceNote`, `RiderShortageCollected`, `RiderShortageCollectedAt`, and `RiderShortageCollectedBy` before the first EF order read. Each column has an idempotent `COL_LENGTH` guard. |
| Settlement | `POST /api/logistics/settlements/qr-session/{token}/staff-validate` accepts `actualAmountReceived` and `varianceNote`. The per-order transaction serializes custody, approval, reversal, and collection. Pending drops expose expected net and actual held amounts. Owner handover uses stored custody, and `GET /api/orders/{id}` includes the signed rider, remitted amount, and variance. |
| Collection | `GET /api/logistics/rider-shortages` lists active negative variances with outstanding collection. Owner and Cashier use `POST /api/logistics/rider-shortages/{orderId}/collect` with `paymentMethod` and optional `note`. Collection updates the order and appends its audit entry in one transaction. |
| Directory and tracker | `GET /api/orders` and `/api/orders/directory` share the no-tracking projection with item summaries and grouped payment channels. Full promo configuration, payment logs, and audit history are available on per-order routes. The downpayment tracker projects installments and legacy advance amounts. ASP.NET Core negotiates Gzip or Brotli for JSON. |
| Web and mobile | `ManifestPage`, `QrSettlementModal`, and `OrderDetailsModal` expose rider variance and recovery. Mobile `DrawerScreen` and `OrderDossierModal` carry the same workflow. Web `OrdersPage` grows by 30. Mobile Orders grows by 20 and Drawer grows by 25 using windowed `FlatList` instances and memoized cards. `MainShell` retains visited tabs, and Orders and Drawer reuse fresh query results. |

## 18. December 2, 2026 Dispatch, Sales Attribution, and Cash Downpayments

| Area | Implementation |
| --- | --- |
| Local fixtures | `Program.cs` runs fixed-date synthetic seeders only in Development with `SeedQaFixtures: true`. The legacy scenario seeder additionally requires `EnableQaDataSeeder`. The development setting defaults to false. |
| Dispatch | `KitchenCapacityService` and `SchedulingService` share the saved-clock matcher. `/api/kitchen-capacity/day` returns individual belly-to-host mappings in `batches[].piggybackedItems`. The daily sheet exposes `suggestedPiggybackHost` and the full host list when a grouped belly row has multiple hosts. `KitchenViewTab` renders the same advisory in live and clean/4K layouts. |
| Sales roster | `SalesAdminSchema` creates and seeds `dbo.SalesAdmins` and repairs the specified historical case and typo variants. Authenticated clients read `GET /api/cms/sales-admins`. Owner-only POST, PUT, and DELETE manage the roster. DELETE deactivates the entry, and renames retain the former name as an alias. |
| Attribution | `OrderService` canonicalizes explicit attribution and records changes in `OrderAuditLog`. Order PUT preserves attribution when the property is omitted and clears it on explicit null. Owner and Cashier can use `PATCH /api/orders/{id}/assisted-admin` with `{ assistedByAdmin }`. Report 3 is available through analytics and `GET /api/reports/admin-performance`, with `isUnassigned` identifying the blank-attribution row. |
| Cash custody | `LogisticsService` retains `bookingSource` while `DownpaymentTrackerItemDto.receivedAtStore` identifies normalized Cash rows. Web Manifest and Mobile Drawer use that flag for the store-counter filter and held cash total. |

## 19. December 3, 2026 Order Editing, Follow-Ups, and Smart Capacity

| Area | Implementation |
| --- | --- |
| Order editing | Order details include `editSnapshot` for exact persisted draft flags, timing, and promo/freebie fields. Both edit forms recalculate defaults from user actions. `OrderService` preserves saved values and omits audit entries for unchanged saves. |
| Dispatch | `SchedulingService` returns one extras-only row per scheduled order and a `needsAttentionDrafts` collection for the selected date. `DispatchAttentionPanel` renders outside the PNG capture and `PrintLayout`; successful edits invalidate daily sheets and capacity. |
| Follow-up radar | `DashboardService` uses the Philippine calendar interval `[today, today + 8 days)`. `OrderAttention` provides the deposit predicate shared by radar, directory, order detail, and dispatch. Radar DTOs carry `attentionFlags` and `daysUntil`. |
| Capacity | `KitchenCapacityService` tests cart and single-size projections against `[Salang, CookFinish)`. `KitchenCapacitySchema` upgrades the original preset anchors and preserves edited CMS presets. The day endpoint adds half-hour checkpoints, exact clearances, and slot fit summaries. |
| Recommendations | Weekend and peak-holiday evaluation payloads include the full cart's anchor recommendations and size alternatives. The earliest-feasible search considers 15-minute increments and exact pit-clearance boundaries, then returns both departure and delivery times with the original travel interval. `KitchenCapacityGuard` and `KitchenCapacityField` apply those times together. |
| QA | `node scripts/check-smart-kitchen-capacity.mjs` runs read-only simulation checks against the local mirror. Use an isolated database for order-write smoke tests. |

## 20. December 3, 2026 Interactive Steel-Pole Belly Piggyback Pairing

| Area | Implementation |
| --- | --- |
| Schema & entities | `PiggybackSchema` idempotently creates `PiggybackPoleLinks` (`BranchId`, `ScheduleDate`, Host/Belly IDs & UnitIndexes, `PoleLabel`, `MatchType`, `SyncedTahiTime`, `SyncedSalangTime`, shift minutes, `BellyPullOffTime`, and `Original*` timestamps + `Original*IsManualOverride` state for clean restore) and `PiggybackStandaloneBellies`, with unique per-date Host and Belly indexes. |
| Physics & pairing API | `KitchenPiggybackMatcher` serves as Single Source of Truth (`EvaluateSteelPoleSync`, `Match`, `OrderWithLockedPoles`, `±30m` & Earliest Salang guards). `SchedulesController` exposes `POST /api/schedules/piggyback-links` (`201 Created` / `400 Bad Request`), `DELETE /api/schedules/piggyback-links/{linkId}` (restoring original clocks & `MOD` flag and re-sequencing labels), and `POST /api/schedules/piggyback-standalone` (`409 Conflict` if locked). |
| Splitting & resilience | `SynchronizeItemSchedulesAsync` and `OrderScheduleStartupRepair` split multi-quantity Bellies into individual `OrderItemSchedules` (`UnitIndex 1..N`). `OrderService` invokes `PrepareOrderSchedulesForRescheduleAsync` and `ReconcileOrderPiggybackLinksAsync` on edits and transactional unlinking on `CancelOrderAsync`. Startup schedule self-heal exempts active locked `HostScheduleId`/`BellyScheduleId` rows. |
| Capacity engine | `KitchenCapacityService` builds individual `RoastUnit`s scoped strictly by `KitchenDate`, guards against corrupted/stale `SalangStartTime` intervals via `ResolveStart` (`> min(480m, cookMinutes + 120m)` falls back to deterministic `Departure - 30m - cookMinutes`), assigns Locked Poles first (`SyncedSalang` in hourly strip, `lockedPoleItems` breakdown), honors `PiggybackStandaloneBellies` (`standaloneBellies`), enforces strict `±30m` unlinked auto-matching (`piggybackedItems`), and excludes `HostEarly` auto-`MOD` flags from `LoadPreviousOrderAsync`. |
| Web & mobile UI | `dispatchRoster.ts` counts split bellies while consolidating Rider View (`headTotal: 1`), orders locked Belly rows immediately below Host rows chronologically per branch, and computes dynamic two-way `P1..PN` priorities. `PolePairingControls.tsx`, `DispatchSizeBadge.tsx`, `KitchenViewTab.tsx`, and `KitchenCapacityMonitor.tsx` render framed 2-row colored pole blocks (`6px` left rail, dashed inner seam, `┌─` / `└─▶` vertical `Priority` SVG connector), stacked `POLE A..D` pills, Smart Pole Picker popovers, 4K clean export filtering, and grouped capacity breakdowns. Mobile capacity hooks sync `piggybackedBellies` (`±30m pole`) and `overflowBellies` messaging. |

## 21. December 9, 2026 Continuous Pit Release and Order Calendar

| Area | Implementation |
| --- | --- |
| Capacity API | `GET /api/kitchen-capacity/day` supplies `hourlyLoads`, `halfHourLoads`, CookFinish timestamps, open windows, and `batches[].nextOpenWave`. Both the day and evaluate paths resolve grouped pole intervals before sweeping the timeline. `SchedulingService` preserves the 30-minute packaging window. |
| Capacity UI | `KitchenCapacityMonitor` switches between `1h` and `30m`, shows mid-hour drops, and puts departure guidance above the fire roster. The existing POS controls consume the shared evaluation on Web and Mobile. |
| Promo dates | `PromoDateRules` supplies one availability predicate for catalog reads and validation of new promo selections. Both clients share a promo-date helper within their app. The December 25 kitchen half-day and standard anchors continue to use the capacity rules. |
| Order calendar | Operations roles can call `GET /api/dashboard/order-calendar?year=&month=`. `DashboardService` includes dated drafts in Philippine delivery-date totals and returns exact remaining capacity. Web can open the selected day in Daily Sheets or Slots according to rider assignment access. |

## 22. Dispatch Capacity Popover Polish

| Area | Implementation |
| --- | --- |
| Navigation and priorities | `dispatchRoster.ts` shares branch filtering, priority ordering, and row keys between the live monitor and Kitchen View. It resolves timed order rows and pole members. `DailySheetsPage` switches tabs and scopes scrolling and the 2.8-second spotlight to the live roster. |
| Micro-spikes | `kitchenCapacity.ts` uses API checkpoints and clearance counts with the Salang start events. Belly-only poles contribute one pit and piggybacked bellies share the host's pit. The callout appears when the hourly peak exceeds both checkpoints and its time can be determined. |
| Layout | `KitchenCapacityMonitor` uses compact one-line hourly pills on desktop and touch-sized pills on smaller screens. The live-only navigation attributes and screen-only spotlight stay outside the export and print markup. |

## 23. Web Overcap Leveling Advisor

| Area | Implementation |
| --- | --- |
| Fire timeline | `capacityLevelingTimeline.ts` reconstructs one `[Salang, CookFinish)` interval per physical pit from the day response and maps it to Kitchen roster rows. It checks the reconstructed loads and clearances against the API and derives true 30-minute peaks from interval boundaries. |
| Simulation | `capacityLevelingAdvisor.ts` checks available `≤M` hosts, Owner-only fourth-belly squeezes, and 15- or 30-minute early pulls of individual roasts or intact poles. It requires a lower peak in the selected window and checks the day for newly overloaded moments and increases in other overloaded peaks. |
| Live dispatch | `DailySheetsPage.tsx` supplies the Owner role and existing jump handler. `KitchenCapacityMonitor.tsx` renders the read-only suggestions in overcapacity fire-load popovers and passes the row or pole to the live spotlight. |

## 24. Same-Pole Schedule Editing & Dispatch Safety Net

| Area | Implementation |
| --- | --- |
| Unified pole sync | `KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync` assigns one unified `SyncedTahiTime` (`SyncedSalang - anchorTahiOffset`) across all `BellyPoleMemberSync` entries, `SchedulingService.GetDailySheetsAsync` projects `SyncedTahiTime`/`SyncedSalangTime` onto Priority 1–3 pole rows, and `KitchenViewTab.tsx` displays pole-synced times. `KitchenCapacityService.SchedulePriorities` aligns tie-breaking using synced `Tahi` and `Salang`. |
| Atomic pole shift & reset API | `OverrideScheduleRequest` adds `ShiftEntirePole`, `PoleScheduleIds`, `IsManualOverride`, and `RestoreSnapshots`; `SchedulingService` shifts all pole members atomically (`TryApplyWholePoleShiftAsync`) with `EarliestSalangTime` (`03:00 AM`) and departure guards while scoping `Remarks`/`Rider`/`Departure` to the clicked row. `SchedulesController` exposes Owner-only `POST /api/schedules/items/reset-auto` (`ResetSchedulesToAutoAsync`) to clear `IsManualOverride`, recompute `Departure - 30m - CookTime`, reconcile locked poles, and log `OrderAuditLog`. |
| Web modal & Undo toolbar | `InlineScheduleEditorModal.tsx` auto-follows `Tahi` on `Salang` edits until `Tahi` is manually edited, defaults `Shift entire {POLE X} together` checked for active poles, and shows `↺ Reset to Auto Clock` whenever overridden or shifted. `DailySheetsPage.tsx` (`ScheduleUndoButton`) maintains a date-scoped, Edit-Mode-only 15-step `↩ Undo` stack restoring exact prior row/pole snapshots via `restoreSnapshots` while staying absent from Clean View, Print/PDF, and PNG exports. |


