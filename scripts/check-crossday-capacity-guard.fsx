#r "../LechonSystem.Api/bin/Debug/net10.0/LechonSystem.Api.dll"

open System
open System.Collections.Generic
open LechonSystem.Api.Models
open LechonSystem.Api.Services

let failIf cond msg =
    if cond then failwith msg

let branch =
    KitchenBranch(
        Id = 1,
        Code = "CARMONA",
        Name = "Carmona",
        TotalPits = 14,
        SafeBelliesPerPit = 3,
        MaxSqueezeBelliesPerPit = 4,
        PostDepartureBufferMinutes = 0,
        AllowBellyPiggybackOnSmallMedium = true,
        EarliestSalangTime = "03:00",
        IsActive = true,
        IsDefault = true
    )

let sjCat = ItemCategory(Id = 9, Name = "S. Jumbo", MinimumWeightKg = 28m, MaximumWeightKg = 32m, BasePrice = 15000m, IsActive = true)
let sjProfile = ProductCookingProfile(ItemCategoryId = 9, Name = "S. Jumbo", TahiDurationMinutes = 90, SalangDurationMinutes = 300, PackagingDurationMinutes = 30)

let presets =
    [ KitchenBatchPreset(Id = 1, BranchCode = "CARMONA", ScheduleType = "Weekend", BatchCode = "WKND_B1", Label = "7 AM", StartTime = TimeSpan(0, 0, 0), EndTime = TimeSpan(9, 59, 0), AnchorTime = TimeSpan(7, 0, 0), MaxPits = 14, IsActive = true, SortOrder = 1)
      KitchenBatchPreset(Id = 2, BranchCode = "CARMONA", ScheduleType = "Weekend", BatchCode = "WKND_B2", Label = "10 AM", StartTime = TimeSpan(10, 0, 0), EndTime = TimeSpan(12, 59, 0), AnchorTime = TimeSpan(10, 0, 0), MaxPits = 14, IsActive = true, SortOrder = 2)
      KitchenBatchPreset(Id = 3, BranchCode = "CARMONA", ScheduleType = "Weekend", BatchCode = "WKND_B3", Label = "2 PM", StartTime = TimeSpan(13, 0, 0), EndTime = TimeSpan(15, 59, 0), AnchorTime = TimeSpan(14, 0, 0), MaxPits = 14, IsActive = true, SortOrder = 3)
      KitchenBatchPreset(Id = 4, BranchCode = "CARMONA", ScheduleType = "Weekend", BatchCode = "WKND_B4", Label = "5 PM", StartTime = TimeSpan(16, 0, 0), EndTime = TimeSpan(23, 59, 0), AnchorTime = TimeSpan(17, 0, 0), MaxPits = 14, IsActive = true, SortOrder = 4) ]

let mkOrder (id: int) (refNum: string) (target: DateTime) (dep: DateTime) (savedSalang: DateTime) =
    let sched =
        OrderItemSchedule(
            Id = id * 10,
            OrderItemId = id * 10,
            UnitIndex = 1,
            UnitTotal = 1,
            TahiStartTime = savedSalang.AddMinutes(-90.0),
            SalangStartTime = savedSalang,
            PackagingStartTime = dep.AddMinutes(-30.0),
            TargetDeliveryTime = target,
            IsManualOverride = true
        )
    let oi =
        OrderItem(
            Id = id * 10,
            OrderId = id,
            ItemCategoryId = 9,
            ItemCategory = sjCat,
            Quantity = 1
        )
    oi.OrderItemSchedules.Add(sched)
    let o =
        Order(
            Id = id,
            OrderReference = refNum,
            CustomerName = "Jellah Nocos (Pa-Lechon)",
            KitchenBranch = "CARMONA",
            Fulfillment = FulfillmentType.Pickup,
            TargetDeliveryTime = Nullable target,
            RiderDepartureTime = Nullable dep,
            IsDraft = false,
            IsTimeTbd = false,
            IsCancelled = false
        )
    o.OrderItems.Add(oi)
    o

// 1. Reproduce exact #113026-001: Nov 30 04:00 AM S. Jumbo with corrupted Salang = Nov 30 11:00 AM
let nextDayOrder = mkOrder 1496 "113026-001" (DateTime(2026, 11, 30, 4, 0, 0)) (DateTime(2026, 11, 30, 4, 0, 0)) (DateTime(2026, 11, 30, 11, 0, 0))

// 2. Also add same-day corrupted 17-hour gap: Nov 29 04:00 AM S. Jumbo with corrupted Salang = Nov 28 11:00 AM
let sameDayCorrupted = mkOrder 1999 "112926-999" (DateTime(2026, 11, 29, 4, 0, 0)) (DateTime(2026, 11, 29, 4, 0, 0)) (DateTime(2026, 11, 28, 11, 0, 0))

// 1. Assert nextDayOrder (#113026-001, Nov 30 04:00 AM) NEVER leaks onto ANY hour of 2026-11-29
let nov29NextDayOnly =
    KitchenCapacityService.ProjectDayFromMemory(
        DateOnly(2026, 11, 29),
        branch,
        [ nextDayOrder ],
        [ sjCat ],
        [ sjProfile ],
        presets
    )

for load in nov29NextDayOnly.HourlyLoads do
    failIf (load.PeakPitsUsed <> 0L) $"Expected 0 pits at {load.Label} on 2026-11-29 when only Nov 30 order exists, got {load.PeakPitsUsed}"
    failIf (load.ActiveRoasts |> Seq.exists (fun r -> r.OrderReference = "113026-001")) $"#113026-001 leaked into {load.Label} on 2026-11-29"

for slot in nov29NextDayOnly.Batches do
    failIf (slot.DirectOrders |> Seq.exists (fun o -> o.OrderReference = "113026-001")) $"#113026-001 leaked into batch {slot.Label} on 2026-11-29"

// 2. Also verify a same-day 4:00 AM order with corrupted 17h Salang falls back to 22:30 -> 04:00 (only 3 AM active, 0 at 4 AM..8 PM)
// and a daytime 2:00 PM order with corrupted 17h Salang (-17h) falls back to 5.5h (08:30 -> 14:00)
let nov29 =
    KitchenCapacityService.ProjectDayFromMemory(
        DateOnly(2026, 11, 29),
        branch,
        [ nextDayOrder; sameDayCorrupted ],
        [ sjCat ],
        [ sjProfile ],
        presets
    )

for load in nov29.HourlyLoads do
    let expected = if load.Hour = 3 then 1L else 0L
    failIf (load.PeakPitsUsed <> expected) $"Expected {expected} pits at {load.Label} on 2026-11-29, got {load.PeakPitsUsed}"
    failIf (load.ActiveRoasts |> Seq.exists (fun r -> r.OrderReference = "113026-001")) $"#113026-001 leaked into {load.Label} on 2026-11-29"

let nov29CorruptedFallback =
    KitchenCapacityService.ResolveStart(
        Nullable(DateTime(2026, 11, 28, 21, 0, 0)), // 17 hours before Nov 29 14:00
        DateTime(2026, 11, 29, 14, 0, 0),
        DateTime(2026, 11, 29, 8, 30, 0),
        300
    )
failIf (nov29CorruptedFallback <> DateTime(2026, 11, 29, 8, 30, 0)) "Expected corrupted 17h same-day Salang to fall back to computed 8:30 AM"

let nov30 =
    KitchenCapacityService.ProjectDayFromMemory(
        DateOnly(2026, 11, 30),
        branch,
        [ nextDayOrder ],
        [ sjCat ],
        [ sjProfile ],
        presets
    )

let nov30Roster =
    nov30.Batches
    |> Seq.collect (fun b -> b.DirectOrders)
    |> Seq.tryFind (fun o -> o.OrderReference = "113026-001")

match nov30Roster with
| None -> failwith "Expected #113026-001 in 2026-11-30 batches"
| Some item ->
    let spanHours = (item.RiderDepartureTime - item.SalangTime).TotalHours
    failIf (Math.Abs(spanHours - 5.5) > 0.01) $"Expected 5.5h valid window for #113026-001 on 2026-11-30, got {spanHours}h"

// Verify ResolveStart preserves plausible manual override (-60m early on S. Jumbo = 390m <= 420m)
let dep = DateTime(2026, 11, 30, 14, 0, 0)
let plausibleManual = DateTime(2026, 11, 30, 7, 30, 0) // 6.5h = 390m
let fallback = DateTime(2026, 11, 30, 8, 30, 0)
failIf (KitchenCapacityService.ResolveStart(Nullable plausibleManual, dep, fallback, 300) <> plausibleManual) "Expected valid manual start to be preserved"

printfn "Cross-day & stale-interval capacity guard unit checks passed."
