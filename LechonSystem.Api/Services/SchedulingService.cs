using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using LechonSystem.Api.Common;

namespace LechonSystem.Api.Services
{
    public class SchedulingService : ISchedulingService
    {
        private readonly LechonDbContext _context;
        private readonly IHttpContextAccessor _httpContextAccessor;
        private readonly IInventoryService _inventoryService;
        private readonly SplitRiderService _splitRiders;
        private readonly KitchenCapacityService _kitchenCapacity;
        private static readonly string[] PromoKitchenItemNames =
        [
            "Sarsa", "Pancit", "Palabok", "Spaghetti", "Dinuguan",
            "Bopis", "Fried Chicken", "Shanghai", "Puto", "1.5L Coke"
        ];

        public SchedulingService(LechonDbContext context, IHttpContextAccessor httpContextAccessor,
            IInventoryService inventoryService, SplitRiderService splitRiders, KitchenCapacityService kitchenCapacity)
        {
            _context = context;
            _httpContextAccessor = httpContextAccessor;
            _inventoryService = inventoryService;
            _splitRiders = splitRiders;
            _kitchenCapacity = kitchenCapacity;
        }

        private string CurrentUser => UserIdentityHelper.ResolveDisplayName(_httpContextAccessor?.HttpContext?.User, "Owner");

        public async Task<OrderItemSchedule> CalculateScheduleAsync(
            int orderItemId,
            DateTime targetDeliveryTime,
            int itemCategoryId,
            DateTime? riderDepartureTime = null)
        {
            FulfillmentType? fulfillment = null;
            if (orderItemId > 0)
            {
                var orderContext = await _context.OrderItems
                    .AsNoTracking()
                    .Where(item => item.Id == orderItemId)
                    .Select(item => new
                    {
                        EffectiveCategoryId = item.FulfilledItemCategoryId ?? item.ItemCategoryId,
                        DepartureTime = item.Order != null ? item.Order.RiderDepartureTime : null,
                        Fulfillment = item.Order != null ? (FulfillmentType?)item.Order.Fulfillment : null
                    })
                    .FirstOrDefaultAsync();
                if (orderContext != null)
                {
                    if (orderContext.EffectiveCategoryId > 0)
                    {
                        itemCategoryId = orderContext.EffectiveCategoryId;
                    }
                    riderDepartureTime ??= orderContext.DepartureTime;
                    fulfillment = orderContext.Fulfillment;
                }
            }

            var profile = _context.ProductCookingProfiles.Local.FirstOrDefault(p => p.ItemCategoryId == itemCategoryId)
                ?? await _context.ProductCookingProfiles
                .FirstOrDefaultAsync(p => p.ItemCategoryId == itemCategoryId);

            int tahiDuration = profile?.TahiDurationMinutes ?? 60;
            int salangDuration = profile?.SalangDurationMinutes ?? 180;

            var target = NormalizeToLocalStoreTime(targetDeliveryTime);
            DateTime anchorTime;
            if (riderDepartureTime.HasValue)
            {
                // RiderDepartureTime is the kitchen zero-hour whenever it is present.
                // TargetDeliveryTime remains the independent customer serving time.
                var requestedDeparture = NormalizeToLocalStoreTime(riderDepartureTime.Value);
                var priorDayDeparture = fulfillment.HasValue &&
                    OrderService.IsPriorDayDeparture(target, requestedDeparture, fulfillment.Value);
                anchorTime = priorDayDeparture
                    ? requestedDeparture
                    : target.Date.Add(requestedDeparture.TimeOfDay);
            }
            else if (fulfillment == FulfillmentType.Pickup || fulfillment == FulfillmentType.Lalamove)
            {
                anchorTime = target;
            }
            else
            {
                anchorTime = target.AddHours(-1);
            }

            anchorTime = NormalizeToLocalStoreTime(anchorTime);

            DateTime packagingStart = anchorTime.AddMinutes(-KitchenCapacityService.PackagingMinutes);
            DateTime salangStart = packagingStart.AddMinutes(-salangDuration);
            DateTime tahiStart = salangStart.AddMinutes(-tahiDuration);

            var schedule = new OrderItemSchedule
            {
                OrderItemId = orderItemId,
                TargetDeliveryTime = target,
                PackagingStartTime = packagingStart,
                SalangStartTime = salangStart,
                TahiStartTime = tahiStart
            };

            return schedule;
        }

        internal static bool IsBellyCategory(string name) => name.Contains("Belly", StringComparison.OrdinalIgnoreCase);

        public async Task SynchronizeItemSchedulesAsync(OrderItem item, Order order, ItemCategory category)
        {
            var unitTotal = category.MinimumWeightKg <= 0 || item.Quantity <= 0 || order.IsTimeTbd ||
                order.IsCancelled || !order.TargetDeliveryTime.HasValue
                ? 0
                : item.Quantity;
            var schedules = item.OrderItemSchedules.ToDictionary(schedule => schedule.UnitIndex);
            _context.OrderItemSchedules.RemoveRange(schedules.Values.Where(schedule => schedule.UnitIndex > unitTotal));
            if (unitTotal == 0 || !order.TargetDeliveryTime.HasValue)
            {
                return;
            }

            var target = NormalizeToLocalStoreTime(order.TargetDeliveryTime.Value);
            var automatic = await CalculateScheduleAsync(item.Id, target, category.Id, order.RiderDepartureTime);
            var automaticAnchor = automatic.PackagingStartTime.AddMinutes(KitchenCapacityService.PackagingMinutes);
            var salangMinutes = Math.Max(60, (int)Math.Round((automatic.PackagingStartTime - automatic.SalangStartTime).TotalMinutes));
            var maxPlausibleSpanMinutes = Math.Min(480, salangMinutes + 120);
            for (var index = 1; index <= unitTotal; index++)
            {
                if (!schedules.TryGetValue(index, out var schedule))
                {
                    schedule = new OrderItemSchedule { OrderItem = item, UnitIndex = index };
                    _context.OrderItemSchedules.Add(schedule);
                }

                schedule.UnitTotal = unitTotal;
                if (IsBellyCategory(category.Name))
                    schedule.AssignedRiderName = null;
                if (schedule.IsManualOverride)
                {
                    var previousAnchor = schedule.PackagingStartTime != default
                        ? schedule.PackagingStartTime.AddMinutes(KitchenCapacityService.PackagingMinutes)
                        : schedule.TargetDeliveryTime;
                    var clockDelta = previousAnchor != default
                        ? automaticAnchor - previousAnchor
                        : target.Date - schedule.TargetDeliveryTime.Date;
                    var candidatePackaging = schedule.PackagingStartTime + clockDelta;
                    var candidateSalang = schedule.SalangStartTime + clockDelta;
                    var candidateTahi = schedule.TahiStartTime + clockDelta;
                    var spanMinutes = (automaticAnchor - candidateSalang).TotalMinutes;
                    var isValidManualSchedule =
                        spanMinutes > 0 &&
                        spanMinutes <= maxPlausibleSpanMinutes &&
                        candidateTahi <= candidateSalang &&
                        candidateSalang <= candidatePackaging;

                    if (isValidManualSchedule)
                    {
                        schedule.TargetDeliveryTime = target;
                        schedule.TahiStartTime = candidateTahi;
                        schedule.SalangStartTime = candidateSalang;
                        schedule.PackagingStartTime = candidatePackaging;
                        continue;
                    }

                    // Stale or corrupted manual schedule (e.g., AM/PM edit leaving Salang > departure): reset cleanly.
                    schedule.IsManualOverride = false;
                }

                schedule.TargetDeliveryTime = automatic.TargetDeliveryTime;
                schedule.TahiStartTime = automatic.TahiStartTime;
                schedule.SalangStartTime = automatic.SalangStartTime;
                schedule.PackagingStartTime = automatic.PackagingStartTime;
            }
        }

        public async Task<bool> RealignOrderScheduleDatesAsync(int orderId)
        {
            var order = await _context.Orders
                .AsSplitQuery()
                .Include(o => o.OrderItems)
                    .ThenInclude(item => item.OrderItemSchedules)
                .FirstOrDefaultAsync(o => o.Id == orderId);

            if (order == null || order.IsCancelled || order.IsTimeTbd || !order.TargetDeliveryTime.HasValue)
            {
                return false;
            }

            var target = NormalizeToLocalStoreTime(order.TargetDeliveryTime.Value);
            var changed = false;
            if (order.RiderDepartureTime.HasValue && order.RiderDepartureTime.Value.Date != target.Date &&
                !OrderService.IsPriorDayDeparture(target, order.RiderDepartureTime.Value, order.Fulfillment))
            {
                order.RiderDepartureTime = target.Date.Add(order.RiderDepartureTime.Value.TimeOfDay);
                changed = true;
            }

            foreach (var schedule in order.OrderItems.SelectMany(item => item.OrderItemSchedules))
            {
                if (schedule.TargetDeliveryTime.Date == target.Date) continue;
                var shift = target.Date - schedule.TargetDeliveryTime.Date;
                schedule.TargetDeliveryTime += shift;
                schedule.PackagingStartTime += shift;
                schedule.SalangStartTime += shift;
                schedule.TahiStartTime += shift;
                changed = true;
            }

            if (changed)
            {
                await _context.SaveChangesAsync();
            }

            return changed;
        }

        public async Task<object> GetDailyRosterAsync(DateTime targetDate)
        {
            var dailySheets = await GetDailySheetsAsync(targetDate, includeDrafts: false);
            return dailySheets.Items;
        }

        public async Task<DailySheetsResponseDto> GetDailySheetsAsync(DateTime? date = null, bool includeDrafts = true)
        {
            var targetDate = (date ?? PhilippineTime.Today).Date;
            var includeNextDayOvenDepartures = KitchenPiggybackMatcher.IsPeakWaveDay(targetDate);
            var nextDate = targetDate.AddDays(1);
            var roastItems = await _context.OrderItemSchedules
                .AsNoTracking()
                .Include(s => s.OrderItem)
                    .ThenInclude(oi => oi!.Order)
                        .ThenInclude(o => o!.DeliveryTrip)
                .Include(s => s.OrderItem)
                    .ThenInclude(oi => oi!.ItemCategory)
                .Include(s => s.OrderItem)
                    .ThenInclude(oi => oi!.FulfilledItemCategory)
                .Where(s => s.OrderItem != null
                         && s.OrderItem.ItemCategory != null
                         && (s.OrderItem.FulfilledItemCategory != null
                             ? s.OrderItem.FulfilledItemCategory.MinimumWeightKg : s.OrderItem.ItemCategory.MinimumWeightKg) > 0
                         && s.OrderItem.Order != null
                         && (includeDrafts || !s.OrderItem.Order.IsDraft)
                         && !s.OrderItem.Order.IsTimeTbd
                         && !s.OrderItem.Order.IsCancelled
                         && s.TahiStartTime > DateTime.MinValue
                         && s.SalangStartTime > DateTime.MinValue
                         && s.PackagingStartTime > DateTime.MinValue
                         && s.OrderItem.Order.TargetDeliveryTime.HasValue
                         && (s.OrderItem.Order.TargetDeliveryTime.Value.Date == targetDate ||
                             (includeNextDayOvenDepartures && s.OrderItem.Order.TargetDeliveryTime.Value.Date == nextDate &&
                              s.OrderItem.Order.RiderDepartureTime.HasValue &&
                              s.OrderItem.Order.RiderDepartureTime.Value.Date == targetDate &&
                              (s.OrderItem.Order.Fulfillment == FulfillmentType.Delivery ||
                               s.OrderItem.Order.Fulfillment == FulfillmentType.Lalamove))))
                .OrderBy(s => s.OrderItemId).ThenBy(s => s.UnitIndex)
                .Select(s => new
                {
                    id = s.Id,
                    orderItemId = s.OrderItemId,
                    orderId = s.OrderItem!.OrderId,
                    isDraft = s.OrderItem.Order!.IsDraft,
                    kitchenBranch = s.OrderItem.Order!.KitchenBranch,
                    unitIndex = s.UnitIndex,
                    unitTotal = s.UnitTotal,
                    orderReference = s.OrderItem!.Order!.OrderReference,
                    customerName = s.OrderItem!.Order!.CustomerName,
                    facebookName = s.OrderItem!.Order!.FacebookName,
                    contactNumber = s.OrderItem!.Order!.ContactNumber,
                    source = s.OrderItem!.Order!.Source,
                    eventType = s.OrderItem!.Order!.EventType,
                    landmark = s.OrderItem!.Order!.Landmark,
                    size = s.OrderItem!.FulfilledItemCategory != null
                        ? s.OrderItem.FulfilledItemCategory.Name
                        : s.OrderItem.ItemCategory!.Name,
                    categoryName = s.OrderItem!.FulfilledItemCategory != null
                        ? s.OrderItem.FulfilledItemCategory.Name
                        : s.OrderItem.ItemCategory!.Name,
                    bookedSizeName = s.OrderItem.FulfilledItemCategoryId.HasValue &&
                                     s.OrderItem.FulfilledItemCategoryId != s.OrderItem.ItemCategoryId
                        ? s.OrderItem.ItemCategory!.Name
                        : null,
                    bookedItemCategoryId = s.OrderItem.ItemCategoryId,
                    fulfilledItemCategoryId = s.OrderItem.FulfilledItemCategoryId,
                    minWeight = s.OrderItem.FulfilledItemCategory != null
                        ? s.OrderItem.FulfilledItemCategory.MinimumWeightKg
                        : s.OrderItem.ItemCategory!.MinimumWeightKg,
                    maxWeight = s.OrderItem.FulfilledItemCategory != null
                        ? s.OrderItem.FulfilledItemCategory.MaximumWeightKg
                        : s.OrderItem.ItemCategory!.MaximumWeightKg,
                    customWeightDisplay = s.CustomWeightDisplay,
                    assignedRiderName = s.AssignedRiderName,
                    supportRiderName = s.OrderItem!.Order!.SupportRiderName,
                    supportRiderFee = s.OrderItem.Order.SupportRiderFee,
                    supportRiderHeads = s.OrderItem.Order.SupportRiderHeads,
                    supportRiderExpenseLogged = s.OrderItem.Order.SupportRiderExpenseId.HasValue,

                    // TIMINGS
                    targetDeliveryTime = (DateTime?)s.TargetDeliveryTime,
                    riderDepartureTime = s.OrderItem!.Order!.RiderDepartureTime,
                    tahiStartTime = (DateTime?)s.TahiStartTime,
                    salangStartTime = (DateTime?)s.SalangStartTime,
                    packagingStartTime = (DateTime?)s.PackagingStartTime,

                    // LOGISTICS & NOTES
                    location = s.OrderItem!.Order!.DeliveryAddress ?? string.Empty,
                    remarks = s.OrderItem!.Order!.Remarks ?? string.Empty,
                    freebiesSummary = s.OrderItem!.Order!.FreebiesSummary,
                    freebiesConfigJson = s.OrderItem!.Order!.FreebiesConfigJson,
                    promoPackageCode = s.OrderItem!.Order!.PromoPackageCode,
                    promoPackageLabel = s.OrderItem!.Order!.PromoPackageLabel,
                    addOns = s.OrderItem!.Order!.AddOns ?? "-",

                    // Financials & Fulfillment for Rider View
                    price = s.OrderItem.Order.Price,
                    discount = s.OrderItem.Order.Discount,
                    addOnsTotal = s.OrderItem.Order.OrderItems
                        .Where(item => item.ItemCategory != null && item.ItemCategory.MinimumWeightKg <= 0)
                        .Sum(item => item.TotalPrice),
                    deliveryFee = s.OrderItem.Order.DeliveryFee,
                    downpayment = s.OrderItem.Order.Downpayment,
                    downpaymentMethod = s.OrderItem.Order.DownpaymentMethod,
                    grandTotal = s.OrderItem.Order.GrandTotal,
                    isTrustedCustomer = s.OrderItem.Order.IsTrustedCustomer,
                    isOwnerConfirmed = s.OrderItem.Order.IsOwnerConfirmed,
                    ownerConfirmedAt = s.OrderItem.Order.OwnerConfirmedAt,
                    ownerConfirmedBy = s.OrderItem.Order.OwnerConfirmedBy,
                    fulfillment = (int)s.OrderItem.Order.Fulfillment,
                    quantity = s.OrderItem.Quantity,

                    // Safely map Rider Name
                    riderName = s.OrderItem.Order.DeliveryTrip != null
                        ? s.OrderItem.Order.DeliveryTrip.RiderName
                        : "Unassigned",

                    status = s.CurrentStatus.ToString(),
                    isManualOverride = s.IsManualOverride,
                    cookingStationOverride = s.CookingStationOverride,
                    capacityOverrideApproved = s.OrderItem.Order.CapacityOverrideApproved
                })
                .ToListAsync();

            var earlyApprovalByScheduleId = roastItems.ToDictionary(
                s => s.id,
                s => s.capacityOverrideApproved || s.isManualOverride);

            var nextDayOvenOnlyIds = roastItems.Where(row => row.targetDeliveryTime?.Date == nextDate).Select(row => row.id).ToHashSet();
            var result = roastItems.Select(s =>
            {
                var standardWeightRange = (s.minWeight > 0 || s.maxWeight > 0)
                    ? (s.minWeight == s.maxWeight
                        ? $"{s.minWeight:0.##}"
                        : $"{s.minWeight:0.##}-{s.maxWeight:0.##}")
                    : "-";
                var formattedWeight = string.IsNullOrWhiteSpace(s.customWeightDisplay)
                    ? standardWeightRange
                    : s.customWeightDisplay.Trim();

                return new DailySheetItemDto
                {
                    Id = s.id,
                    OrderItemId = s.orderItemId,
                    OrderId = s.orderId,
                    KitchenBranch = s.kitchenBranch,
                    UnitIndex = s.unitIndex,
                    UnitTotal = s.unitTotal,
                    IsBelly = IsBellyCategory(s.categoryName),
                    OrderReference = s.orderReference,
                    CustomerName = s.customerName,
                    FacebookName = s.facebookName,
                    ContactNumber = s.contactNumber,
                    Source = s.source,
                    EventType = s.eventType,
                    Landmark = s.landmark,
                    Size = s.size,
                    CategoryName = s.categoryName,
                    BookedSizeName = s.bookedSizeName,
                    BookedItemCategoryId = s.bookedItemCategoryId,
                    FulfilledItemCategoryId = s.fulfilledItemCategoryId,
                    Weight = formattedWeight,
                    WeightRange = formattedWeight,
                    StandardWeightRange = standardWeightRange,
                    CustomWeightDisplay = string.IsNullOrWhiteSpace(s.customWeightDisplay) ? null : s.customWeightDisplay.Trim(),
                    MinWeight = s.minWeight,
                    MaxWeight = s.maxWeight,
                    MinimumWeightKg = s.minWeight,
                    MaximumWeightKg = s.maxWeight,
                    TargetDeliveryTime = s.targetDeliveryTime,
                    RiderDepartureTime = s.riderDepartureTime,
                    TahiStartTime = s.tahiStartTime,
                    SalangStartTime = s.salangStartTime,
                    PackagingStartTime = s.packagingStartTime,
                    Location = OrderAttention.SanitizeAddressForFulfillment(s.location, (FulfillmentType)s.fulfillment) ?? string.Empty,
                    Remarks = s.remarks,
                    FreebiesSummary = s.freebiesSummary,
                    FreebiesConfigJson = s.freebiesConfigJson,
                    PromoPackageCode = s.promoPackageCode,
                    PromoPackageLabel = s.promoPackageLabel,
                    AddOns = s.addOns,
                    Price = s.price,
                    LechonPrice = Math.Max(0, s.price - s.discount),
                    AddOnsTotal = s.addOnsTotal,
                    DeliveryFee = s.deliveryFee,
                    Downpayment = s.downpayment,
                    DownpaymentMethod = s.downpaymentMethod,
                    GrandTotal = s.grandTotal,
                    IsTrustedCustomer = s.isTrustedCustomer,
                    IsOwnerConfirmed = s.isOwnerConfirmed,
                    OwnerConfirmedAt = s.ownerConfirmedAt,
                    OwnerConfirmedBy = s.ownerConfirmedBy,
                    Fulfillment = s.fulfillment,
                    Quantity = s.quantity,
                    RiderName = s.riderName,
                    AssignedRiderName = s.assignedRiderName,
                    SupportRiderName = s.supportRiderName,
                    SupportRiderFee = s.supportRiderFee,
                    SupportRiderHeads = s.supportRiderHeads,
                    SupportRiderExpenseLogged = s.supportRiderExpenseLogged,
                    Status = s.status,
                    IsManualOverride = s.isManualOverride,
                    IsDraft = s.isDraft,
                    CookingStationOverride = s.cookingStationOverride,
                    IsTimeTbd = false
                };
            }).ToList();

            var scheduleDate = DateOnly.FromDateTime(targetDate);
            var activeLinks = await _context.PiggybackPoleLinks
                .AsNoTracking()
                .Where(link => link.ScheduleDate == scheduleDate)
                .OrderBy(link => link.SyncedSalangTime)
                .ThenBy(link => link.HostOrderId)
                .ThenBy(link => link.HostHeadIndex)
                .ThenBy(link => link.Id)
                .ToListAsync();
            var standaloneRows = await _context.PiggybackStandaloneBellies
                .AsNoTracking()
                .Where(row => row.ScheduleDate == scheduleDate)
                .ToListAsync();
            var activeBellyGroups = await _context.BellyPoleGroups
                .AsNoTracking()
                .Include(group => group.Members)
                .Where(group => group.ScheduleDate == scheduleDate)
                .OrderBy(group => group.SyncedSalangTime)
                .ThenBy(group => group.Id)
                .ToListAsync();
            var bellyOptOuts = await _context.BellyAutoGroupOptOuts
                .AsNoTracking()
                .Where(row => row.ScheduleDate == scheduleDate)
                .ToListAsync();
            var branchesByCode = await _context.KitchenBranches
                .AsNoTracking()
                .ToDictionaryAsync(branch => branch.Code, StringComparer.OrdinalIgnoreCase);
            var profilesByCatId = await _context.ProductCookingProfiles
                .AsNoTracking()
                .ToDictionaryAsync(profile => profile.ItemCategoryId);

            foreach (var orderGroup in result.GroupBy(row => (row.OrderId, Branch: row.KitchenBranch ?? "CARMONA")))
            {
                var wholeIndex = 0;
                var bellyIndex = 0;
                foreach (var row in orderGroup.OrderBy(r => r.OrderItemId).ThenBy(r => r.UnitIndex))
                {
                    if (row.IsBelly)
                        row.OrderUnitIndex = ++bellyIndex;
                    else
                        row.OrderUnitIndex = ++wholeIndex;
                }
            }

            var orderedRoasts = new List<DailySheetItemDto>(result.Count);
            var sheets = result.GroupBy(row => row.KitchenBranch ?? "CARMONA", StringComparer.OrdinalIgnoreCase)
                .SelectMany(branchRows => branchRows.GroupBy(row => PeakWave(row)?.Day)
                    .OrderBy(day => day.Key)
                    .Select(day => (Branch: branchRows.Key, Rows: day)));
            var peakRosters = new Dictionary<string, KitchenCapacityService.PeakKitchenRoster>(StringComparer.OrdinalIgnoreCase);
            foreach (var branchSheets in sheets.Where(sheet => sheet.Rows.Key.HasValue).GroupBy(sheet => sheet.Branch))
            {
                if (branchesByCode.TryGetValue(branchSheets.Key, out var peakBranch))
                {
                    var from = branchSheets.Min(sheet => sheet.Rows.Key!.Value);
                    peakRosters.Add(branchSheets.Key, await _kitchenCapacity.GetPeakKitchenRosterAsync(peakBranch,
                        from < targetDate ? from : targetDate, targetDate,
                        _httpContextAccessor.HttpContext?.RequestAborted ?? CancellationToken.None, includeDrafts));
                }
            }

            var branchPriorities = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            foreach (var sheet in sheets)
            {
                var sheetRows = sheet.Rows.ToList();
                var peakRoster = sheet.Rows.Key.HasValue ? peakRosters.GetValueOrDefault(sheet.Branch) : null;
                branchesByCode.TryGetValue(sheet.Branch, out var branch);
                var ovenRows = new List<DailySheetItemDto>();
                if (peakRoster != null && branch?.PeakOvenEnabled == true)
                {
                    foreach (var row in sheetRows)
                    {
                        row.EffectiveCookingStation = "Charcoal";
                        var wave = PeakWave(row)!.Value;
                        row.PeakOvenWaveCode = KitchenPiggybackMatcher.PeakDepartureWaves(wave.Day.Day == 25)[wave.Index].Code;
                        if (peakRoster.OvenBySchedule.TryGetValue(row.Id, out var oven))
                        {
                            row.EffectiveCookingStation = "Oven";
                            row.PeakOvenWaveCode = oven.WaveCode;
                            row.TahiStartTime = oven.Tahi;
                            row.SalangStartTime = oven.Salang;
                            row.CookFinishTime = oven.CookFinish;
                            row.CookingDepartureTime = oven.Departure;
                            row.PackagingStartTime = oven.Departure.AddMinutes(-KitchenCapacityService.PackagingMinutes);
                            ovenRows.Add(row);
                        }
                    }
                    sheetRows.RemoveAll(row => row.EffectiveCookingStation == "Oven");
                }
                var branchId = branch?.Id ?? 1;
                var branchLinks = activeLinks.Where(link => link.BranchId == branchId).ToList();
                var branchStandalones = standaloneRows.Where(row => row.BranchId == branchId).ToList();
                var branchBellyGroups = activeBellyGroups.Where(group => group.BranchId == branchId).ToList();
                var branchOptOuts = bellyOptOuts.Where(row => row.BranchId == branchId).ToList();
                var allowPiggyback = branch?.AllowBellyPiggybackOnSmallMedium ?? true;
                var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch?.EarliestSalangTime);
                var safeBellyCap = Math.Clamp(branch?.SafeBelliesPerPit ?? 3, 2, 4);
                var squeezeBellyCap = Math.Max(safeBellyCap, Math.Clamp(branch?.MaxSqueezeBelliesPerPit ?? 4, 2, 4));

                // Save true baseline Tahi/Salang and MOD state before auto-grouping display shifts
                var baseTahiById = sheetRows.ToDictionary(r => r.Id, r => r.TahiStartTime);
                var baseSalangById = sheetRows.ToDictionary(r => r.Id, r => r.SalangStartTime);
                var baseModById = sheetRows.ToDictionary(r => r.Id, r => r.IsManualOverride);

                // Priority 1: Locked <=M Whole + 1 Belly
                var resolvedLinks = new List<(DailySheetItemDto Host, DailySheetItemDto Belly, PiggybackPoleLink Link)>();
                var usedHostIds = new HashSet<int>();
                var usedBellyIds = new HashSet<int>();
                foreach (var link in branchLinks)
                {
                    var hostRow = sheetRows.FirstOrDefault(r =>
                        !r.IsBelly && !usedHostIds.Contains(r.Id) &&
                        ((link.HostScheduleId.HasValue && r.Id == link.HostScheduleId.Value) ||
                         (r.OrderId == link.HostOrderId && r.OrderUnitIndex == link.HostHeadIndex)));
                    var bellyRow = sheetRows.FirstOrDefault(r =>
                        r.IsBelly && !usedBellyIds.Contains(r.Id) &&
                        ((link.BellyScheduleId.HasValue && r.Id == link.BellyScheduleId.Value) ||
                         (r.OrderId == link.BellyOrderId && r.OrderUnitIndex == link.BellyUnitIndex)));
                    if (hostRow == null || bellyRow == null || (peakRoster != null &&
                        !peakRoster.PolesBySchedule.ContainsKey(hostRow.Id)))
                        continue;

                    usedHostIds.Add(hostRow.Id);
                    usedBellyIds.Add(bellyRow.Id);
                    hostRow.TahiStartTime = link.SyncedTahiTime;
                    hostRow.SalangStartTime = link.SyncedSalangTime;
                    bellyRow.TahiStartTime = link.SyncedTahiTime;
                    bellyRow.SalangStartTime = link.SyncedSalangTime;
                    resolvedLinks.Add((hostRow, bellyRow, link));
                }

                // Priority 2: Locked Belly-Only Poles (2-4 Bellies)
                var resolvedLockedBellyGroups = new List<(
                    BellyPoleGroup Group,
                    List<(DailySheetItemDto Row, BellyPoleGroupMember Member)> Members)>();
                foreach (var group in branchBellyGroups)
                {
                    var matchedMembers = new List<(DailySheetItemDto Row, BellyPoleGroupMember Member)>();
                    foreach (var member in group.Members.OrderBy(m => m.OriginalBellySalangTime ?? group.SyncedSalangTime).ThenBy(m => m.BellyOrderId).ThenBy(m => m.BellyUnitIndex))
                    {
                        var bellyRow = sheetRows.FirstOrDefault(r =>
                            r.IsBelly && !usedBellyIds.Contains(r.Id) &&
                            ((member.BellyScheduleId.HasValue && r.Id == member.BellyScheduleId.Value) ||
                             (r.OrderId == member.BellyOrderId && r.OrderUnitIndex == member.BellyUnitIndex)));
                        if (bellyRow != null)
                        {
                            matchedMembers.Add((bellyRow, member));
                        }
                    }

                    if (matchedMembers.Count < 2 || (peakRoster != null &&
                        !peakRoster.PolesBySchedule.ContainsKey(matchedMembers[0].Row.Id)))
                        continue;

                    foreach (var (row, member) in matchedMembers)
                    {
                        usedBellyIds.Add(row.Id);
                        baseTahiById[row.Id] = member.OriginalBellyTahiTime ?? row.TahiStartTime;
                        baseSalangById[row.Id] = member.OriginalBellySalangTime ?? row.SalangStartTime;
                        baseModById[row.Id] = member.OriginalBellyIsManualOverride;
                        row.TahiStartTime = group.SyncedTahiTime;
                        row.SalangStartTime = group.SyncedSalangTime;
                    }
                    resolvedLockedBellyGroups.Add((group, matchedMembers));
                }

                // Mark standalone / opted-out bellies before Priority 3
                foreach (var row in sheetRows)
                {
                    if (!row.IsBelly || usedBellyIds.Contains(row.Id))
                        continue;

                    row.IsStandaloneBelly = branchStandalones.Any(standalone =>
                        (standalone.BellyScheduleId.HasValue && standalone.BellyScheduleId.Value == row.Id) ||
                        (standalone.BellyOrderId == row.OrderId && standalone.BellyUnitIndex == row.OrderUnitIndex));
                    row.IsBellyAutoGroupOptedOut = row.IsStandaloneBelly || branchOptOuts.Any(optOut =>
                        (optOut.BellyScheduleId.HasValue && optOut.BellyScheduleId.Value == row.Id) ||
                        (optOut.BellyOrderId == row.OrderId && optOut.BellyUnitIndex == row.OrderUnitIndex));
                }

                // Priority 3: Automatic Belly-Only Poles (2-3 Bellies, non-destructive display sync)
                var autoBellyRows = sheetRows
                    .Where(r => r.IsBelly
                                && !usedBellyIds.Contains(r.Id)
                                && !r.IsBellyAutoGroupOptedOut
                                && r.SalangStartTime.HasValue
                                && r.TahiStartTime.HasValue)
                    .OrderBy(r => r.SalangStartTime)
                    .ThenBy(r => r.TahiStartTime)
                    .ThenBy(r => r.OrderItemId)
                    .ThenBy(r => r.UnitIndex)
                    .ToList();

                var resolvedAutoBellyGroups = new List<(
                    string GroupKey,
                    string PoleLabel,
                    DateTime SyncedTahi,
                    DateTime SyncedSalang,
                    List<DailySheetItemDto> Members)>();

                if (peakRoster != null)
                {
                    var bySchedule = autoBellyRows.ToDictionary(row => row.Id);
                    foreach (var pole in autoBellyRows.Select(row => peakRoster.PolesBySchedule.GetValueOrDefault(row.Id))
                                 .OfType<KitchenPiggybackMatcher.PeakPole>().DistinctBy(pole => pole.GroupKey))
                    {
                        var members = pole.ScheduleIds.Where(bySchedule.ContainsKey).Select(id => bySchedule[id]).ToList();
                        if (members.Count >= 2)
                            AddAutoGroup(pole.GroupKey, pole.Label, pole.Tahi, pole.Salang, members);
                    }
                }
                else if (autoBellyRows.Count >= 2)
                {
                    var autoWindows = autoBellyRows
                        .Select((r, idx) => new KitchenPiggybackMatcher.BellyPoleWindow(
                            r.TahiStartTime!.Value,
                            r.SalangStartTime!.Value,
                            r.RiderDepartureTime ?? r.TargetDeliveryTime ?? r.SalangStartTime.Value,
                            idx,
                            earlyApprovalByScheduleId.GetValueOrDefault(r.Id)))
                        .ToList();
                    var clusters = KitchenPiggybackMatcher.AutoClusterBellies(autoWindows, earliestTime, safeBellyCap);
                    var lockedPoleCount = resolvedLinks.Count + resolvedLockedBellyGroups.Count;

                    for (var c = 0; c < clusters.Count; c++)
                    {
                        var cluster = clusters[c];
                        var poleLabel = KitchenPiggybackMatcher.FormatPoleLabel(lockedPoleCount + c);
                        var groupKey = $"auto-{branchId}-{scheduleDate:yyyyMMdd}-{c + 1}";
                        AddAutoGroup(groupKey, poleLabel, cluster.Sync.SyncedTahiTime, cluster.Sync.SyncedSalangTime,
                            cluster.MemberIndices.Select(index => autoBellyRows[index]).ToList());
                    }
                }

                void AddAutoGroup(string key, string label, DateTime tahi, DateTime salang, List<DailySheetItemDto> members)
                {
                    foreach (var row in members)
                    {
                        row.TahiStartTime = tahi;
                        row.SalangStartTime = salang;
                        usedBellyIds.Add(row.Id);
                    }
                    resolvedAutoBellyGroups.Add((key, label, tahi, salang, members));
                }

                // Order all poles adjacently (Priority 1 + Priority 2 + Priority 3)
                var poleOrderGroups = new List<IReadOnlyList<int>>();
                foreach (var pair in resolvedLinks)
                    poleOrderGroups.Add([pair.Host.Id, pair.Belly.Id]);
                foreach (var lockedGroup in resolvedLockedBellyGroups)
                    poleOrderGroups.Add(lockedGroup.Members.Select(m => m.Row.Id).ToList());
                foreach (var autoGroup in resolvedAutoBellyGroups)
                    poleOrderGroups.Add(autoGroup.Members.Select(m => m.Id).ToList());

                var orderedBranch = KitchenPiggybackMatcher.OrderWithPoles(
                    sheetRows,
                    poleOrderGroups,
                    row => row.Id,
                    row => (
                        row.SalangStartTime ?? row.TahiStartTime ?? DateTime.MaxValue,
                        row.TahiStartTime ?? DateTime.MaxValue,
                        row.OrderItemId,
                        row.UnitIndex));

                for (var idx = 0; idx < orderedBranch.Count; idx++)
                {
                    var row = orderedBranch[idx];
                    row.Priority = peakRoster?.Priorities.GetValueOrDefault(row.Id) ??
                        (branchPriorities.GetValueOrDefault(sheet.Branch) + idx + 1);
                }

                foreach (var (hostRow, bellyRow, link) in resolvedLinks)
                {
                    var pole = peakRoster?.PolesBySchedule.GetValueOrDefault(hostRow.Id);
                    var linkDto = new PiggybackPoleLinkDto(
                        link.Id,
                        link.ScheduleDate,
                        link.BranchId,
                        pole?.Label ?? link.PoleLabel,
                        link.MatchType,
                        link.HostOrderId,
                        link.HostHeadIndex,
                        hostRow.Id,
                        hostRow.OrderReference,
                        hostRow.CustomerName,
                        hostRow.Size,
                        hostRow.Priority,
                        link.BellyOrderId,
                        link.BellyUnitIndex,
                        bellyRow.Id,
                        bellyRow.OrderReference,
                        bellyRow.CustomerName,
                        bellyRow.Size,
                        bellyRow.Priority,
                        link.SyncedTahiTime,
                        link.SyncedSalangTime,
                        link.HostShiftMinutes,
                        link.BellyShiftMinutes,
                        link.BellyPullOffTime,
                        link.OriginalHostTahiTime,
                        link.OriginalHostSalangTime,
                        link.OriginalBellyTahiTime,
                        link.OriginalBellySalangTime,
                        link.OriginalHostIsManualOverride,
                        link.OriginalBellyIsManualOverride,
                        pole?.GroupKey);
                    hostRow.PiggybackLink = linkDto;
                    bellyRow.PiggybackLink = linkDto;
                }

                // Build BellyPoleGroupDto for Locked and Auto Belly-Only Poles
                var allBellyPoleDtos = new List<BellyPoleGroupDto>();
                foreach (var (group, members) in resolvedLockedBellyGroups)
                {
                    var memberDtos = members.Select(entry => new BellyPoleMemberDto(
                        entry.Row.OrderId,
                        entry.Row.OrderUnitIndex,
                        entry.Row.Id,
                        entry.Row.OrderReference,
                        entry.Row.CustomerName,
                        entry.Row.Size,
                        entry.Row.Priority,
                        entry.Member.OriginalBellyTahiTime ?? entry.Row.TahiStartTime ?? group.SyncedTahiTime,
                        entry.Member.OriginalBellySalangTime ?? entry.Row.SalangStartTime ?? group.SyncedSalangTime,
                        entry.Row.RiderDepartureTime ?? entry.Row.TargetDeliveryTime ?? group.SyncedSalangTime,
                        entry.Member.BellyShiftMinutes,
                        entry.Member.OriginalBellyIsManualOverride)).ToList();

                    var pole = peakRoster?.PolesBySchedule.GetValueOrDefault(members[0].Row.Id);
                    var dto = new BellyPoleGroupDto(
                        GroupKey: pole?.GroupKey ?? $"locked-{group.Id}",
                        GroupId: group.Id,
                        ScheduleDate: group.ScheduleDate,
                        BranchId: group.BranchId,
                        PoleLabel: pole?.Label ?? group.PoleLabel,
                        IsLocked: true,
                        IsSqueeze: group.IsSqueeze || memberDtos.Count > safeBellyCap,
                        MemberCount: memberDtos.Count,
                        SafeCapacity: safeBellyCap,
                        MaxSqueezeCapacity: squeezeBellyCap,
                        SyncedTahiTime: group.SyncedTahiTime,
                        SyncedSalangTime: group.SyncedSalangTime,
                        Members: memberDtos);

                    allBellyPoleDtos.Add(dto);
                    foreach (var (row, _) in members)
                        row.BellyPoleGroup = dto;
                }

                foreach (var autoGroup in resolvedAutoBellyGroups)
                {
                    var memberDtos = autoGroup.Members.Select(row =>
                    {
                        var baseTahi = baseTahiById[row.Id] ?? row.TahiStartTime ?? autoGroup.SyncedTahi;
                        var baseSalang = baseSalangById[row.Id] ?? row.SalangStartTime ?? autoGroup.SyncedSalang;
                        var shiftMin = (int)Math.Round((autoGroup.SyncedSalang - baseSalang).TotalMinutes);
                        return new BellyPoleMemberDto(
                            row.OrderId,
                            row.OrderUnitIndex,
                            row.Id,
                            row.OrderReference,
                            row.CustomerName,
                            row.Size,
                            row.Priority,
                            baseTahi,
                            baseSalang,
                            row.RiderDepartureTime ?? row.TargetDeliveryTime ?? autoGroup.SyncedSalang,
                            shiftMin,
                            baseModById.GetValueOrDefault(row.Id));
                    }).ToList();

                    var dto = new BellyPoleGroupDto(
                        GroupKey: autoGroup.GroupKey,
                        GroupId: null,
                        ScheduleDate: scheduleDate,
                        BranchId: branchId,
                        PoleLabel: autoGroup.PoleLabel,
                        IsLocked: false,
                        IsSqueeze: memberDtos.Count > safeBellyCap,
                        MemberCount: memberDtos.Count,
                        SafeCapacity: safeBellyCap,
                        MaxSqueezeCapacity: squeezeBellyCap,
                        SyncedTahiTime: autoGroup.SyncedTahi,
                        SyncedSalangTime: autoGroup.SyncedSalang,
                        Members: memberDtos);

                    allBellyPoleDtos.Add(dto);
                    foreach (var row in autoGroup.Members)
                        row.BellyPoleGroup = dto;
                }

                var unusedHosts = allowPiggyback
                    ? orderedBranch
                        .Where(r => !r.IsDraft && !r.IsBelly && r.PiggybackLink == null && r.SalangStartTime.HasValue && r.TahiStartTime.HasValue
                            && KitchenPiggybackMatcher.IsEligibleHostSize(r.Size))
                        .ToList()
                    : new List<DailySheetItemDto>();

                var singleUngroupedBellies = orderedBranch
                    .Where(r => !r.IsDraft && r.IsBelly && r.PiggybackLink == null && r.BellyPoleGroup == null
                                && baseSalangById.GetValueOrDefault(r.Id).HasValue
                                && baseTahiById.GetValueOrDefault(r.Id).HasValue)
                    .ToList();
                var draftOrderIds = orderedBranch.Where(row => row.IsDraft).Select(row => row.OrderId).ToHashSet();

                BellyPoleMemberDto ToBaselineMemberDto(DailySheetItemDto r) => new(
                    r.OrderId,
                    r.OrderUnitIndex,
                    r.Id,
                    r.OrderReference,
                    r.CustomerName,
                    r.Size,
                    r.Priority,
                    baseTahiById[r.Id]!.Value,
                    baseSalangById[r.Id]!.Value,
                    r.RiderDepartureTime ?? r.TargetDeliveryTime ?? baseSalangById[r.Id]!.Value,
                    0);

                KitchenPiggybackMatcher.BellyPoleWindow ToBellyWindow(BellyPoleMemberDto m, int idx) => new(
                    m.BaseTahiTime,
                    m.BaseSalangTime,
                    m.RiderDepartureTime,
                    idx,
                    m.ScheduleId.HasValue && earlyApprovalByScheduleId.GetValueOrDefault(m.ScheduleId.Value));

                foreach (var row in orderedBranch)
                {
                    if (row.IsDraft || !row.IsBelly || row.PiggybackLink != null)
                        continue;

                    var rowBaseSalang = baseSalangById.GetValueOrDefault(row.Id);
                    var rowBaseTahi = baseTahiById.GetValueOrDefault(row.Id);

                    // 1. <=M Whole Host candidates (works even from inside an Auto or Locked Belly Pole, including cross-wave on peak dates!)
                    if (allowPiggyback && rowBaseSalang.HasValue && unusedHosts.Count > 0)
                    {
                        var effectiveBellyCatId = row.FulfilledItemCategoryId ?? row.BookedItemCategoryId;
                        var bellyCookMinutes = profilesByCatId.TryGetValue(effectiveBellyCatId, out var bellyProfile)
                            ? bellyProfile.SalangDurationMinutes
                            : (row.MinimumWeightKg >= 5m ? 135 : 120);

                        var candidates = unusedHosts
                            .Select(host => new
                            {
                                Host = host,
                                Sync = KitchenPiggybackMatcher.EvaluateSteelPoleSync(
                                    host.TahiStartTime!.Value,
                                    host.SalangStartTime!.Value,
                                    rowBaseSalang.Value,
                                    bellyCookMinutes,
                                    earliestTime)
                            })
                            .Where(entry => entry.Sync.IsValid)
                            .OrderBy(entry => entry.Sync.MatchType == PiggybackMatchType.HostExact ? 0 : 1)
                            .ThenBy(entry => Math.Abs(entry.Sync.DiffMinutes))
                            .ThenBy(entry => entry.Host.Priority ?? int.MaxValue)
                            .Select(entry => new PiggybackCandidateDto(
                                entry.Host.OrderId,
                                entry.Host.OrderUnitIndex,
                                entry.Host.Id,
                                entry.Host.OrderReference,
                                entry.Host.CustomerName,
                                entry.Host.Size,
                                entry.Host.Priority ?? 0,
                                entry.Host.TahiStartTime!.Value,
                                entry.Host.SalangStartTime!.Value,
                                entry.Sync.MatchType == PiggybackMatchType.HostExact ? "HostExact" : "HostEarly",
                                entry.Sync.DiffMinutes,
                                entry.Sync.HostShiftMinutes,
                                entry.Sync.BellyShiftMinutes,
                                entry.Sync.SyncedTahiTime,
                                entry.Sync.SyncedSalangTime,
                                entry.Sync.BellyPullOffTime))
                            .ToList();

                        if (candidates.Count > 0)
                            row.PiggybackCandidates = candidates;
                    }

                    // 2. Belly-Only Pole candidates
                    if (!rowBaseSalang.HasValue || !rowBaseTahi.HasValue)
                        continue;

                    var bellyCandidates = new List<BellyPoleCandidateDto>();
                    if (row.BellyPoleGroup != null)
                    {
                        // Inside an existing Belly-Only Pole: suggest nearby ungrouped bellies to add (up to 4/4 squeeze)
                        if (row.BellyPoleGroup.MemberCount < squeezeBellyCap &&
                            row.BellyPoleGroup.Members.All(member => !draftOrderIds.Contains(member.OrderId)))
                        {
                            foreach (var other in singleUngroupedBellies)
                            {
                                var combinedMembers = row.BellyPoleGroup.Members
                                    .Concat([ToBaselineMemberDto(other)])
                                    .OrderBy(m => m.BaseSalangTime)
                                    .ThenBy(m => m.Priority ?? int.MaxValue)
                                    .ToList();
                                var sync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(
                                    combinedMembers.Select(ToBellyWindow).ToList(),
                                    earliestTime,
                                    squeezeBellyCap);
                                if (!sync.IsValid) continue;

                                var previewMembers = combinedMembers.Select((m, idx) => m with
                                {
                                    ShiftMinutes = sync.Members[idx].ShiftMinutes
                                }).ToList();
                                bellyCandidates.Add(new BellyPoleCandidateDto(
                                    Kind: "JoinGroup",
                                    TargetGroupId: row.BellyPoleGroup.GroupId,
                                    TargetPoleLabel: row.BellyPoleGroup.PoleLabel,
                                    TargetIsAuto: !row.BellyPoleGroup.IsLocked,
                                    CurrentMemberCount: row.BellyPoleGroup.MemberCount,
                                    ResultingMemberCount: previewMembers.Count,
                                    RequiresOwnerSqueeze: previewMembers.Count > safeBellyCap,
                                    SyncedTahiTime: sync.SyncedTahiTime,
                                    SyncedSalangTime: sync.SyncedSalangTime,
                                    SpreadMinutes: sync.SpreadMinutes,
                                    PreviewMembers: previewMembers));
                            }
                        }
                    }
                    else
                    {
                        // Ungrouped / opted-out belly: suggest nearby Belly-Only Poles with room OR combining with another single belly
                        var selfMember = ToBaselineMemberDto(row);
                        foreach (var pole in allBellyPoleDtos.Where(p => p.MemberCount < squeezeBellyCap &&
                            p.Members.All(member => !draftOrderIds.Contains(member.OrderId))))
                        {
                            var combinedMembers = pole.Members
                                .Concat([selfMember])
                                .OrderBy(m => m.BaseSalangTime)
                                .ThenBy(m => m.Priority ?? int.MaxValue)
                                .ToList();
                            var sync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(
                                combinedMembers.Select(ToBellyWindow).ToList(),
                                earliestTime,
                                squeezeBellyCap);
                            if (!sync.IsValid) continue;

                            var previewMembers = combinedMembers.Select((m, idx) => m with
                            {
                                ShiftMinutes = sync.Members[idx].ShiftMinutes
                            }).ToList();
                            bellyCandidates.Add(new BellyPoleCandidateDto(
                                Kind: "JoinGroup",
                                TargetGroupId: pole.GroupId,
                                TargetPoleLabel: pole.PoleLabel,
                                TargetIsAuto: !pole.IsLocked,
                                CurrentMemberCount: pole.MemberCount,
                                ResultingMemberCount: previewMembers.Count,
                                RequiresOwnerSqueeze: previewMembers.Count > safeBellyCap,
                                SyncedTahiTime: sync.SyncedTahiTime,
                                SyncedSalangTime: sync.SyncedSalangTime,
                                SpreadMinutes: sync.SpreadMinutes,
                                PreviewMembers: previewMembers));
                        }

                        foreach (var other in singleUngroupedBellies.Where(o => o.Id != row.Id))
                        {
                            var combinedMembers = new[] { selfMember, ToBaselineMemberDto(other) }
                                .OrderBy(m => m.BaseSalangTime)
                                .ThenBy(m => m.Priority ?? int.MaxValue)
                                .ToList();
                            var sync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(
                                combinedMembers.Select(ToBellyWindow).ToList(),
                                earliestTime,
                                squeezeBellyCap);
                            if (!sync.IsValid) continue;

                            var previewMembers = combinedMembers.Select((m, idx) => m with
                            {
                                ShiftMinutes = sync.Members[idx].ShiftMinutes
                            }).ToList();
                            bellyCandidates.Add(new BellyPoleCandidateDto(
                                Kind: "CombineWithBelly",
                                TargetGroupId: null,
                                TargetPoleLabel: null,
                                TargetIsAuto: false,
                                CurrentMemberCount: 1,
                                ResultingMemberCount: 2,
                                RequiresOwnerSqueeze: false,
                                SyncedTahiTime: sync.SyncedTahiTime,
                                SyncedSalangTime: sync.SyncedSalangTime,
                                SpreadMinutes: sync.SpreadMinutes,
                                PreviewMembers: previewMembers));
                        }
                    }

                    if (bellyCandidates.Count > 0)
                        row.BellyPoleCandidates = bellyCandidates;
                }

                branchPriorities[sheet.Branch] = branchPriorities.GetValueOrDefault(sheet.Branch) + orderedBranch.Count;
                orderedRoasts.AddRange(orderedBranch);
                orderedRoasts.AddRange(ovenRows);
            }

            result = orderedRoasts.GroupBy(row => row.KitchenBranch ?? "CARMONA", StringComparer.OrdinalIgnoreCase)
                .SelectMany(rows => peakRosters.ContainsKey(rows.Key) ? rows.OrderBy(row => row.Priority) : rows.AsEnumerable()).ToList();

            var priorDayOvenDepartures = result.Where(row => nextDayOvenOnlyIds.Contains(row.Id) &&
                row.EffectiveCookingStation == "Oven" && row.CookingDepartureTime?.Date == targetDate).ToList();
            result.RemoveAll(row => nextDayOvenOnlyIds.Contains(row.Id));

            var datedOrders = await _context.Orders
                .AsNoTracking()
                .AsSplitQuery()
                .Include(o => o.DeliveryTrip)
                .Include(o => o.OrderItems).ThenInclude(item => item.ItemCategory)
                .Include(o => o.OrderItems).ThenInclude(item => item.FulfilledItemCategory)
                .Where(o => !o.IsCancelled
                         && (includeDrafts || !o.IsDraft)
                         && o.TargetDeliveryTime.HasValue
                         && o.TargetDeliveryTime.Value.Date == targetDate)
                .ToListAsync();

            const string nonLechonSize = "Non-Lechon / Extras";
            var financials = datedOrders.ToDictionary(order => order.Id, order =>
                OrderService.CalculateOperationalBalanceDue(order, order.Downpayment));
            foreach (var order in datedOrders.Where(order => !order.IsDraft && !order.IsTimeTbd
                         && !OrderAttention.IsMissingLocation(order)
                         && !order.OrderItems.Any(item => item.ItemCategory?.MinimumWeightKg > 0)))
            {
                var addOnsTotal = order.OrderItems.Sum(item => item.TotalPrice);
                var extras = SummarizeItems(order.OrderItems);
                result.Add(new DailySheetItemDto
                {
                    Id = order.Id,
                    OrderId = order.Id,
                    KitchenBranch = order.KitchenBranch,
                    IsNonLechon = true,
                    OrderReference = order.OrderReference,
                    CustomerName = order.CustomerName,
                    FacebookName = order.FacebookName,
                    ContactNumber = order.ContactNumber,
                    Source = order.Source,
                    EventType = order.EventType,
                    Landmark = order.Landmark,
                    Size = nonLechonSize,
                    CategoryName = nonLechonSize,
                    Weight = "-",
                    WeightRange = "-",
                    StandardWeightRange = "-",
                    TargetDeliveryTime = order.TargetDeliveryTime,
                    RiderDepartureTime = order.RiderDepartureTime ?? order.TargetDeliveryTime,
                    Location = OrderAttention.SanitizeAddressForFulfillment(order.DeliveryAddress, order.Fulfillment) ?? string.Empty,
                    Remarks = order.Remarks ?? string.Empty,
                    FreebiesSummary = order.FreebiesSummary,
                    FreebiesConfigJson = order.FreebiesConfigJson,
                    PromoPackageCode = order.PromoPackageCode,
                    PromoPackageLabel = order.PromoPackageLabel,
                    AddOns = extras.Count > 0 ? FormatItems(extras) : order.AddOns ?? "-",
                    Price = order.Price,
                    AddOnsTotal = addOnsTotal > 0 ? addOnsTotal : order.Price,
                    DeliveryFee = order.DeliveryFee,
                    Downpayment = order.Downpayment,
                    DownpaymentMethod = order.DownpaymentMethod,
                    GrandTotal = order.GrandTotal,
                    IsTrustedCustomer = order.IsTrustedCustomer,
                    IsOwnerConfirmed = order.IsOwnerConfirmed,
                    OwnerConfirmedAt = order.OwnerConfirmedAt,
                    OwnerConfirmedBy = order.OwnerConfirmedBy,
                    Fulfillment = (int)order.Fulfillment,
                    Quantity = 1,
                    RiderName = order.DeliveryTrip?.RiderName ?? "Unassigned",
                    SupportRiderName = order.SupportRiderName,
                    SupportRiderFee = order.SupportRiderFee,
                    SupportRiderHeads = order.SupportRiderHeads,
                    SupportRiderExpenseLogged = order.SupportRiderExpenseId.HasValue,
                    Status = "Confirmed"
                });
            }

            foreach (var row in result)
            {
                row.TotalToCollect = financials.GetValueOrDefault(row.OrderId);
                row.NeedsDownpayment = OrderAttention.NeedsDownpayment(
                    row.GrandTotal, row.TotalToCollect, row.Downpayment, row.IsTrustedCustomer);
            }

            var scheduledOrderIds = result.Select(item => item.OrderId).ToHashSet();
            var needsAttentionDrafts = datedOrders
                .Where(order => !scheduledOrderIds.Contains(order.Id)
                    && (order.IsDraft || order.IsTimeTbd || OrderAttention.IsMissingLocation(order) ||
                        order.OrderItems.Any(item => (item.FulfilledItemCategory ?? item.ItemCategory)?.MinimumWeightKg > 0)))
                .Select(order => CreateAttentionDraft(order, financials[order.Id]))
                .OrderByDescending(order => order.HasJumboOrSJumbo)
                .ThenBy(order => order.OrderReference)
                .ToList();

            var sheetOrders = datedOrders.Where(order => scheduledOrderIds.Contains(order.Id)).ToList();
            if (sheetOrders.Count > 0)
            {
                var promoCodes = sheetOrders
                    .SelectMany(o =>
                    {
                        var codes = FreebiesHelper.ExtractPromoSplitCodes(o.FreebiesConfigJson);
                        if (!string.IsNullOrWhiteSpace(o.PromoPackageCode) &&
                            !string.Equals(o.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                        {
                            codes.Add(o.PromoPackageCode.Trim());
                        }
                        return codes;
                    })
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList();
                var upperPromoCodes = promoCodes.Select(c => c.ToUpperInvariant()).ToList();

                var promosByCode = await _context.PromoPackages
                    .AsNoTracking()
                    .Where(p => upperPromoCodes.Contains(p.Code.ToUpper()) || p.Code == "REGULAR_LESS_2K")
                    .ToDictionaryAsync(p => p.Code, StringComparer.OrdinalIgnoreCase);

                decimal noFreebiesDiscount = promosByCode.TryGetValue("REGULAR_LESS_2K", out var regLess2k) &&
                                             regLess2k.DiscountAmount > 0m
                    ? regLess2k.DiscountAmount
                    : 2000m;

                var normalizedByOrderId = new Dictionary<int, (string? Summary, string? ConfigJson)>(sheetOrders.Count);
                foreach (var order in sheetOrders)
                {
                    PromoPackage? promo = null;
                    if (!string.IsNullOrWhiteSpace(order.PromoPackageCode) &&
                        !string.Equals(order.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                    {
                        promosByCode.TryGetValue(order.PromoPackageCode.Trim(), out promo);
                    }

                    var (wholePigCount, bellyItems) = FreebiesHelper.ExtractOrderCategoryCounts(order.OrderItems);
                    var (resolvedSummary, resolvedConfigJson) = FreebiesHelper.NormalizeOrderFreebies(
                        order.FreebiesConfigJson,
                        order.FreebiesSummary,
                        order.PromoPackageCode,
                        order.PromoPackageLabel ?? promo?.Name,
                        promo,
                        wholePigCount,
                        bellyItems,
                        noFreebiesDiscount,
                        includeConfig: true,
                        promosByCode: promosByCode);

                    normalizedByOrderId[order.Id] = (
                        resolvedSummary ?? order.FreebiesSummary,
                        resolvedConfigJson ?? order.FreebiesConfigJson);
                }

                foreach (var item in result)
                {
                    if (normalizedByOrderId.TryGetValue(item.OrderId, out var normalized))
                    {
                        item.FreebiesSummary = normalized.Summary;
                        item.FreebiesConfigJson = normalized.ConfigJson;
                    }
                }
            }

            await _kitchenCapacity.AddPiggybackSuggestionsAsync(targetDate, result,
                _httpContextAccessor.HttpContext?.RequestAborted ?? CancellationToken.None);

            return new DailySheetsResponseDto
            {
                TargetDate = targetDate.ToString("yyyy-MM-dd"),
                FormattedDate = targetDate.ToString("dddd, MMMM dd, yyyy"),
                Items = result,
                OvenItems = result.Where(row => row.EffectiveCookingStation == "Oven" && PeakWave(row)?.Day == targetDate)
                    .Concat(priorDayOvenDepartures).ToList(),
                NeedsAttentionDrafts = needsAttentionDrafts
            };
        }

        private static List<DailySheetAttentionItemDto> SummarizeItems(IEnumerable<OrderItem> items)
            => items.Where(item => item.Quantity > 0)
                .OrderBy(item => item.Id)
                .GroupBy(item => (item.FulfilledItemCategory ?? item.ItemCategory)?.Name ?? "Extras",
                    StringComparer.OrdinalIgnoreCase)
                .Select(group => new DailySheetAttentionItemDto(group.Key, group.Sum(item => item.Quantity)))
                .ToList();

        private static string FormatItems(IEnumerable<DailySheetAttentionItemDto> items)
            => string.Join(", ", items.Select(item => $"{item.Quantity}x {item.Name}"));

        private static bool IsHeavyweight(string name)
            => name.Replace(".", "").Replace(" ", "").ToLowerInvariant() is "jumbo" or "sjumbo" or "superjumbo";

        private static DailySheetAttentionDraftDto CreateAttentionDraft(Order order, decimal balanceDue)
        {
            var items = SummarizeItems(order.OrderItems);
            var heavyweightItems = items.Where(item => IsHeavyweight(item.Name)).ToList();
            return new DailySheetAttentionDraftDto
            {
                OrderId = order.Id,
                OrderReference = order.OrderReference,
                CustomerName = order.CustomerName,
                FacebookName = order.FacebookName,
                ContactNumber = order.ContactNumber,
                Source = order.Source,
                Items = items,
                ItemsSummary = items.Count > 0 ? FormatItems(items) : order.AddOns ?? string.Empty,
                HasJumboOrSJumbo = heavyweightItems.Count > 0,
                HeavyweightSizeLabel = heavyweightItems.Count > 0 ? FormatItems(heavyweightItems) : null,
                DeliveryAddress = OrderAttention.SanitizeAddressForFulfillment(order.DeliveryAddress, order.Fulfillment),
                EstimatedTotal = order.GrandTotal,
                Downpayment = order.Downpayment,
                IsTentativeDraft = order.IsDraft,
                IsTimeTbd = order.IsTimeTbd,
                IsMissingLocation = OrderAttention.IsMissingLocation(order),
                NeedsDownpayment = OrderAttention.NeedsDownpayment(
                    order.GrandTotal, balanceDue, order.Downpayment, order.IsTrustedCustomer),
                MissingReasons = OrderAttention.GetFlags(order, balanceDue)
            };
        }

        private static DateTime NormalizeToLocalStoreTime(DateTime dt)
            => DateTime.SpecifyKind(dt, DateTimeKind.Unspecified);

        private static DateTime AnchorClockToTargetDate(
            DateTime value,
            DateTime targetDeliveryTime,
            DateTime? departureTime = null)
        {
            var target = NormalizeToLocalStoreTime(targetDeliveryTime);
            var anchored = NormalizeToLocalStoreTime(target.Date.Add(value.TimeOfDay));
            if (departureTime.HasValue &&
                departureTime.Value.Hour <= 6 &&
                anchored > departureTime.Value &&
                (departureTime.Value - anchored.AddDays(-1)).TotalHours <= 8)
            {
                anchored = anchored.AddDays(-1);
            }

            return anchored;
        }

        public async Task SetCookingStationAsync(int scheduleId, CookingStationRequest request)
        {
            if (request.Station is not (null or "Oven" or "Charcoal"))
                throw new ArgumentException("Choose Oven, Charcoal, or automatic assignment.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            var orderId = await _context.OrderItemSchedules.Where(schedule => schedule.Id == scheduleId)
                .Select(schedule => (int?)schedule.OrderItem!.OrderId).SingleOrDefaultAsync()
                ?? throw new KeyNotFoundException("Schedule item was not found.");
            var order = await LoadOrderWithRoastsAsync(orderId)
                ?? throw new KeyNotFoundException("Order was not found.");
            var belly = ExtractOrderedRoastUnits(order, isBelly: true).FirstOrDefault(unit => unit.Schedule.Id == scheduleId);
            if (belly == null || !KitchenCapacityService.IsPeakOvenBelly(belly.Category))
                throw new ArgumentException("Only Lechon Belly items can be assigned to the Peak Oven.");
            var wave = PeakWave(order);
            var branch = await _context.KitchenBranches.SingleOrDefaultAsync(candidate => candidate.Code == order.KitchenBranch);
            if (wave == null || branch?.PeakOvenEnabled != true || !branch.IsActive ||
                order.IsCancelled || order.IsDraft || order.IsTimeTbd)
                throw new ArgumentException("The Peak Oven is unavailable for this order date and branch.");

            var schedule = belly.Schedule;
            if (schedule.CookingStationOverride == request.Station)
                return;

            var before = await _kitchenCapacity.GetPeakStationLoadAsync(branch, wave.Value.Day, wave.Value.Index, scheduleId);
            if (request.Station == "Oven" && !before.IsInOven && before.OvenUsed >= branch.PeakOvenBellyCapacity &&
                !request.AllowOverCapacityOverride)
                throw new InvalidOperationException("The Peak Oven is full for this departure wave. Approve an Owner override to continue.");

            if (request.Station == "Oven")
            {
                var targetDate = DateOnly.FromDateTime(order.TargetDeliveryTime!.Value);
                var link = await _context.PiggybackPoleLinks.FirstOrDefaultAsync(link =>
                    link.ScheduleDate == targetDate && link.BranchId == branch.Id &&
                    (link.BellyScheduleId == scheduleId || (link.BellyOrderId == orderId && link.BellyUnitIndex == belly.OrderUnitIndex)));
                var group = await _context.BellyPoleGroups.Include(group => group.Members).FirstOrDefaultAsync(group =>
                    group.ScheduleDate == targetDate && group.BranchId == branch.Id && group.Members.Any(member =>
                        member.BellyScheduleId == scheduleId || (member.BellyOrderId == orderId && member.BellyUnitIndex == belly.OrderUnitIndex)));
                var affectedOrders = (group?.Members.Select(member => member.BellyOrderId) ?? [])
                    .Concat(link is null ? [] : [link.HostOrderId]).Append(orderId).Distinct().OrderBy(id => id);
                foreach (var affectedOrder in affectedOrders)
                    await SplitRiderSchema.LockOrderAsync(_context, affectedOrder);

                if (link != null)
                {
                    var hostOrder = link.HostOrderId == orderId ? order : await LoadOrderWithRoastsAsync(link.HostOrderId);
                    var hostSchedule = hostOrder == null ? null : FindOrderSchedule(hostOrder, false, link.HostScheduleId, link.HostHeadIndex);
                    if (hostSchedule != null)
                        RestoreHostSchedule(hostSchedule, link);
                    RestoreBellySchedule(schedule, link);
                    _context.PiggybackPoleLinks.Remove(link);
                    AddPoleAuditLog(link.HostOrderId, "Steel Pole Unlinked", $"Released {link.PoleLabel} for a Peak Oven move.", CurrentUser);
                }
                if (group != null)
                    await DetachBellyFromGroupAsync(group, orderId, belly.OrderUnitIndex, scheduleId, "Moved to Peak Oven", false,
                        loadedOrders: new Dictionary<int, Order> { [orderId] = order });
                if (link != null || group != null)
                    await ResequencePoleLabelsAsync(targetDate, branch.Id, persist: false);
            }

            var previous = schedule.CookingStationOverride ?? "Automatic";
            schedule.CookingStationOverride = request.Station;
            await _context.SaveChangesAsync();
            var after = await _kitchenCapacity.GetPeakStationLoadAsync(branch, wave.Value.Day, wave.Value.Index, scheduleId);
            if (!request.AllowOverCapacityOverride &&
                ((after.OvenUsed > branch.PeakOvenBellyCapacity && after.OvenUsed > before.OvenUsed) ||
                 (after.Pits > branch.TotalPits && after.Pits > before.Pits)))
                throw new InvalidOperationException("This move exceeds capacity for the departure wave. Approve an Owner override to continue.");

            var approval = request.AllowOverCapacityOverride ? " Owner capacity override approved." : string.Empty;
            AddPoleAuditLog(orderId, "Cooking Station Updated",
                $"Belly unit {belly.OrderUnitIndex}: {previous} → {request.Station ?? "Automatic"}.{approval}", CurrentUser);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
        }

        public async Task<int> SyncOvenWaveSalangAsync(SyncOvenWaveSalangRequest request)
        {
            var day = request.Date.ToDateTime(TimeOnly.MinValue);
            if (!KitchenPiggybackMatcher.IsPeakWaveDay(day) ||
                !KitchenPiggybackMatcher.PeakDepartureWaves(day.Day == 25).Any(wave => wave.Code == request.WaveCode))
                throw new ArgumentException("Select a Peak Oven departure wave.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            var branch = await _context.KitchenBranches.SingleOrDefaultAsync(candidate => candidate.Code == request.BranchCode);
            if (branch?.PeakOvenEnabled != true || !branch.IsActive)
                throw new ArgumentException("The Peak Oven is disabled for this branch.");

            var roster = await _kitchenCapacity.GetPeakKitchenRosterAsync(branch, day, day, CancellationToken.None);
            var waveRows = roster.OvenBySchedule.Where(row => row.Key > 0 && row.Value.WaveCode == request.WaveCode)
                .ToDictionary();
            if (waveRows.Count == 0)
                throw new ArgumentException("There are no Oven bellies in this wave.");

            var ids = waveRows.Keys.ToList();
            var schedules = await _context.OrderItemSchedules.Include(schedule => schedule.OrderItem)
                .Where(schedule => ids.Contains(schedule.Id)).ToListAsync();
            var salang = waveRows.Values.Min(row => row.Salang);
            foreach (var schedule in schedules)
            {
                schedule.TahiStartTime = salang.AddHours(-1);
                schedule.SalangStartTime = salang;
                schedule.IsManualOverride = true;
            }
            foreach (var orderId in schedules.Select(schedule => schedule.OrderItem!.OrderId).Distinct())
                AddPoleAuditLog(orderId, "Oven Wave Salang Synced", $"{request.WaveCode} oven load synced to {salang:h:mm tt}.", CurrentUser);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return schedules.Count;
        }

        public Task<OrderItemSchedule> OverrideScheduleAsync(int orderItemId, OverrideScheduleRequest request)
            => OverrideScheduleItemAsync(orderItemId, request);

        public async Task<OrderItemSchedule> OverrideScheduleItemAsync(int orderItemId, OverrideScheduleRequest request)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            if (request.RestoreSnapshots is { Count: > 0 })
            {
                var restoredPrimary = await RestoreScheduleSnapshotsAsync(orderItemId, request.UnitIndex, request.RestoreSnapshots);
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return restoredPrimary;
            }

            var unitIndex = request.UnitIndex ?? 1;
            var riderOrderId = await _context.OrderItemSchedules
                .Where(candidate => (candidate.OrderItemId == orderItemId && candidate.UnitIndex == unitIndex)
                    || (!request.UnitIndex.HasValue && candidate.Id == orderItemId))
                .OrderByDescending(candidate => candidate.OrderItemId == orderItemId && candidate.UnitIndex == unitIndex)
                .Select(candidate => (int?)candidate.OrderItem!.OrderId).FirstOrDefaultAsync()
                ?? await _context.OrderItems.Where(item => item.Id == orderItemId).Select(item => (int?)item.OrderId).FirstOrDefaultAsync();
            if (riderOrderId.HasValue)
                await SplitRiderSchema.LockOrderAsync(_context, riderOrderId.Value);
            var scheduleQuery = _context.OrderItemSchedules
                .Include(s => s.OrderItem)
                    .ThenInclude(oi => oi!.ItemCategory)
                .Include(s => s.OrderItem)
                    .ThenInclude(oi => oi!.FulfilledItemCategory)
                .Include(s => s.OrderItem)
                    .ThenInclude(oi => oi!.Order)
                        .ThenInclude(o => o!.DeliveryTrip);
            var schedule = await scheduleQuery.FirstOrDefaultAsync(s => s.OrderItemId == orderItemId && s.UnitIndex == unitIndex);
            if (schedule == null && !request.UnitIndex.HasValue)
            {
                schedule = await scheduleQuery.FirstOrDefaultAsync(s => s.Id == orderItemId);
            }

            if (schedule == null)
            {
                var item = await _context.OrderItems
                    .Include(orderItem => orderItem.Order)
                    .Include(orderItem => orderItem.OrderItemSchedules)
                    .Include(orderItem => orderItem.ItemCategory)
                    .Include(orderItem => orderItem.FulfilledItemCategory)
                    .FirstOrDefaultAsync(orderItem => orderItem.Id == orderItemId);
                var category = item?.FulfilledItemCategory ?? item?.ItemCategory;
                if (item?.Order?.TargetDeliveryTime != null && category != null && item.OrderItemSchedules.Count == 0)
                {
                    if (category.MinimumWeightKg > 0)
                    {
                        await SynchronizeItemSchedulesAsync(item, item.Order, category);
                        schedule = item.OrderItemSchedules.FirstOrDefault(candidate => candidate.UnitIndex == unitIndex);
                    }
                    else if (!request.UnitIndex.HasValue)
                    {
                        schedule = await CalculateScheduleAsync(item.Id, item.Order.TargetDeliveryTime.Value, category.Id, item.Order.RiderDepartureTime);
                        _context.OrderItemSchedules.Add(schedule);
                    }
                }
            }

            if (schedule == null)
                throw new KeyNotFoundException($"Schedule for OrderItem #{orderItemId} not found.");

            var scheduleOrder = schedule.OrderItem?.Order
                ?? throw new InvalidOperationException("Schedule is not linked to an order.");
            var oldTahi = schedule.TahiStartTime;
            var oldSalang = schedule.SalangStartTime;
            var oldPackaging = schedule.PackagingStartTime;
            var oldDeparture = scheduleOrder.RiderDepartureTime;
            var oldEffectiveCatId = schedule.OrderItem?.FulfilledItemCategoryId ?? schedule.OrderItem?.ItemCategoryId ?? 0;
            var existingLink = await FindLinkForScheduleAsync(schedule, scheduleOrder);
            var existingBellyGroup = await FindBellyPoleGroupForScheduleAsync(schedule, scheduleOrder);
            var targetDeliveryTime = NormalizeToLocalStoreTime(
                scheduleOrder.TargetDeliveryTime ?? schedule.TargetDeliveryTime);
            var requestedDeparture = request.DepartureTime ?? request.RiderDepartureTime;
            var normalizedRequestedDeparture = requestedDeparture.HasValue
                ? AnchorClockToTargetDate(requestedDeparture.Value, targetDeliveryTime)
                : (DateTime?)null;
            var unshiftedSalang = request.SalangStartTime.HasValue
                ? NormalizeToLocalStoreTime(request.SalangStartTime.Value)
                : oldSalang;
            if (normalizedRequestedDeparture.HasValue && normalizedRequestedDeparture.Value != oldDeparture &&
                normalizedRequestedDeparture.Value.Date == unshiftedSalang.Date &&
                normalizedRequestedDeparture.Value < unshiftedSalang && request.ConfirmDepartureBeforeSalang == false)
                throw new ArgumentException("Departure is earlier than Salang. Confirm the departure time to save it.");
            var effectiveDepartureForAnchoring = normalizedRequestedDeparture
                ?? (scheduleOrder.RiderDepartureTime.HasValue
                    ? AnchorClockToTargetDate(scheduleOrder.RiderDepartureTime.Value, targetDeliveryTime)
                    : targetDeliveryTime);

            if (request.CustomWeightDisplay != null)
            {
                schedule.CustomWeightDisplay = string.IsNullOrWhiteSpace(request.CustomWeightDisplay)
                    ? null
                    : request.CustomWeightDisplay.Trim();
            }

            if (request.FulfilledItemCategoryId.HasValue && schedule.OrderItem != null)
            {
                var targetFulfilledCatId = request.FulfilledItemCategoryId.Value > 0 
                    ? (int?)request.FulfilledItemCategoryId.Value 
                    : null;
                var oldFulfilledCatId = schedule.OrderItem.FulfilledItemCategoryId;

                if (oldFulfilledCatId != targetFulfilledCatId)
                {
                    var fromCatId = oldFulfilledCatId ?? schedule.OrderItem.ItemCategoryId;
                    var toCatId = targetFulfilledCatId ?? schedule.OrderItem.ItemCategoryId;

                    var fromCat = await _context.ItemCategories.FindAsync(fromCatId);
                    var toCat = await _context.ItemCategories.FindAsync(toCatId);

                    var fromName = fromCat?.Name ?? $"Cat #{fromCatId}";
                    var toName = toCat?.Name ?? $"Cat #{toCatId}";

                    // If item has Quantity > 1 and is being upgraded, split 1 unit off into a sibling OrderItem!
                    if (schedule.OrderItem.Quantity > 1 && targetFulfilledCatId.HasValue)
                    {
                        var originalItem = schedule.OrderItem;
                        originalItem.Quantity -= 1;
                        originalItem.TotalPrice = originalItem.Price * originalItem.Quantity;

                        var splitItem = new OrderItem
                        {
                            Order = scheduleOrder,
                            ItemCategoryId = originalItem.ItemCategoryId,
                            FulfilledItemCategoryId = targetFulfilledCatId,
                            Quantity = 1,
                            Price = originalItem.Price,
                            TotalPrice = originalItem.Price,
                            CreatedAt = DateTime.UtcNow
                        };
                        _context.OrderItems.Add(splitItem);
                        var originalSchedules = _context.Entry(originalItem).Collection(item => item.OrderItemSchedules);
                        await originalSchedules.LoadAsync();
                        var remainingSchedules = originalItem.OrderItemSchedules
                            .Where(sibling => sibling != schedule)
                            .OrderBy(sibling => sibling.UnitIndex)
                            .ToList();
                        for (var index = 0; index < remainingSchedules.Count; index++)
                        {
                            remainingSchedules[index].UnitTotal = remainingSchedules.Count;
                            // Free the final index values before reassigning them under the unique index.
                            remainingSchedules[index].UnitIndex = -(index + 1);
                        }

                        schedule.OrderItem = splitItem;
                        schedule.UnitIndex = 1;
                        schedule.UnitTotal = 1;
                        await _context.SaveChangesAsync();
                        if (remainingSchedules.Count == 0 && fromCat != null)
                        {
                            await SynchronizeItemSchedulesAsync(originalItem, scheduleOrder, fromCat);
                        }
                        for (var index = 0; index < remainingSchedules.Count; index++)
                        {
                            remainingSchedules[index].UnitIndex = index + 1;
                        }

                        var anchorTime = normalizedRequestedDeparture
                            ?? scheduleOrder.RiderDepartureTime
                            ?? targetDeliveryTime;

                        var splitSchedule = await CalculateScheduleAsync(
                            splitItem.Id,
                            targetDeliveryTime,
                            toCatId,
                            anchorTime);

                        if (!request.TahiStartTime.HasValue && !request.SalangStartTime.HasValue)
                        {
                            schedule.TahiStartTime = splitSchedule.TahiStartTime;
                            schedule.SalangStartTime = splitSchedule.SalangStartTime;
                            schedule.PackagingStartTime = splitSchedule.PackagingStartTime;
                        }

                        var reservations = await _context.InventoryReservations
                            .Where(r => r.OrderId == scheduleOrder.Id && r.ItemCategoryId == fromCatId &&
                                !r.IsCancelled && r.Status != ReservationStatus.Cancelled &&
                                r.ReservationStatus != ReservationStatus.Cancelled &&
                                r.Status != ReservationStatus.Fulfilled && r.ReservationStatus != ReservationStatus.Fulfilled)
                            .OrderBy(r => r.Id).ToListAsync();
                        if (reservations.Count > originalItem.Quantity)
                            reservations[^1].ItemCategoryId = toCatId;
                        else
                            _context.InventoryReservations.Add(new InventoryReservation
                            {
                                OrderId = scheduleOrder.Id,
                                ItemCategoryId = toCatId,
                                ReservationDate = targetDeliveryTime.Date,
                                Status = ReservationStatus.Committed,
                                ReservationStatus = ReservationStatus.Committed
                            });

                        _context.OrderAuditLogs.Add(new OrderAuditLog
                        {
                            OrderId = scheduleOrder.Id,
                            ActionType = "Stock Substitution Updated",
                            Changes = $"Freezer stock partial upgrade: 1x '{fromName}' of {originalItem.Quantity + 1}x order split and fulfilled using '{toName}' stock (Complimentary upgrade).",
                            ChangedBy = CurrentUser,
                            Timestamp = DateTime.UtcNow
                        });

                    }
                    else
                    {
                        schedule.OrderItem.FulfilledItemCategoryId = targetFulfilledCatId;

                        // Update committed inventory reservation to point to the effective category
                        var reservations = await _context.InventoryReservations
                            .Where(r => r.OrderId == scheduleOrder.Id && r.ItemCategoryId == fromCatId &&
                                !r.IsCancelled && r.Status != ReservationStatus.Cancelled &&
                                r.ReservationStatus != ReservationStatus.Cancelled &&
                                r.Status != ReservationStatus.Fulfilled && r.ReservationStatus != ReservationStatus.Fulfilled)
                            .OrderBy(r => r.Id).Take(schedule.OrderItem.Quantity).ToListAsync();
                        foreach (var reservation in reservations)
                            reservation.ItemCategoryId = toCatId;

                        _context.OrderAuditLogs.Add(new OrderAuditLog
                        {
                            OrderId = schedule.OrderItem.OrderId,
                            ActionType = "Stock Substitution Updated",
                            Changes = targetFulfilledCatId.HasValue
                                ? $"Freezer stock fulfillment changed from '{fromName}' to '{toName}' (Complimentary upgrade)."
                                : $"Freezer stock fulfillment reverted to booked size '{toName}'.",
                            ChangedBy = CurrentUser,
                            Timestamp = DateTime.UtcNow
                        });

                        // Dynamic schedule recalculation (Auto-Shift Tahi & Salang Earlier) on size upgrade / substitution
                        // If caller did not provide explicit manual tahi / salang times, auto-shift using new cooking profile!
                        if (!request.TahiStartTime.HasValue && !request.SalangStartTime.HasValue)
                        {
                            var profile = await _context.ProductCookingProfiles
                                .FirstOrDefaultAsync(p => p.ItemCategoryId == toCatId);
                            int tahiDuration = profile?.TahiDurationMinutes ?? 60;
                            int salangDuration = profile?.SalangDurationMinutes ?? 180;

                            var anchorTime = normalizedRequestedDeparture
                                ?? schedule.OrderItem.Order?.RiderDepartureTime
                                ?? targetDeliveryTime;

                            var normalizedAnchor = AnchorClockToTargetDate(anchorTime, targetDeliveryTime);
                            schedule.PackagingStartTime = normalizedAnchor.AddMinutes(-KitchenCapacityService.PackagingMinutes);
                            schedule.SalangStartTime = schedule.PackagingStartTime.AddMinutes(-salangDuration);
                            schedule.TahiStartTime = schedule.SalangStartTime.AddMinutes(-tahiDuration);
                        }
                    }
                }
            }

            if (normalizedRequestedDeparture.HasValue)
            {
                scheduleOrder.RiderDepartureTime = normalizedRequestedDeparture.Value;
            }

            if (!string.IsNullOrWhiteSpace(request.Remarks) || (request.Remarks != null &&
                PeakWave(scheduleOrder).HasValue && IsBellyCategory((schedule.OrderItem?.FulfilledItemCategory ?? schedule.OrderItem?.ItemCategory)?.Name ?? string.Empty)))
                scheduleOrder.Remarks = request.Remarks;

            if (request.RiderName != null)
            {
                var rider = SplitRiderService.NormalizeName(request.RiderName);
                if (rider is not null && scheduleOrder.Fulfillment != FulfillmentType.Delivery)
                    throw new InvalidOperationException("Only Delivery orders can be assigned to freelance riders.");
                if (rider is not null && !SplitRiderService.SameName(rider, scheduleOrder.DeliveryTrip?.RiderName))
                    await RiderRegistrationHelper.EnsureRiderRegisteredAsync(_context, rider);
                await _context.Entry(scheduleOrder).Collection(order => order.OrderItems)
                    .Query().Include(item => item.OrderItemSchedules).LoadAsync();
                _splitRiders.SetLead(scheduleOrder, rider, CurrentUser);
            }

            var requestedTahi = request.TahiStartTime.HasValue
                ? AnchorClockToTargetDate(request.TahiStartTime.Value, targetDeliveryTime, effectiveDepartureForAnchoring)
                : (DateTime?)null;
            var requestedSalang = request.SalangStartTime.HasValue
                ? AnchorClockToTargetDate(request.SalangStartTime.Value, targetDeliveryTime,
                    request.ConfirmDepartureBeforeSalang == true ? null : effectiveDepartureForAnchoring)
                : (DateTime?)null;

            if (request.PackagingStartTime.HasValue)
                schedule.PackagingStartTime = AnchorClockToTargetDate(
                    request.PackagingStartTime.Value,
                    targetDeliveryTime,
                    effectiveDepartureForAnchoring);

            var shiftedWholePole = false;
            if (request.ShiftEntirePole && (requestedTahi.HasValue || requestedSalang.HasValue))
            {
                shiftedWholePole = await TryApplyWholePoleShiftAsync(
                    schedule,
                    scheduleOrder,
                    oldTahi,
                    oldSalang,
                    requestedTahi,
                    requestedSalang,
                    existingLink,
                    existingBellyGroup,
                    request.PoleScheduleIds);
            }

            if (!shiftedWholePole)
            {
                if (requestedTahi.HasValue)
                    schedule.TahiStartTime = requestedTahi.Value;

                if (requestedSalang.HasValue)
                    schedule.SalangStartTime = requestedSalang.Value;

                var newEffectiveCatId = schedule.OrderItem?.FulfilledItemCategoryId ?? schedule.OrderItem?.ItemCategoryId ?? 0;
                var timesOrCategoryChanged =
                    schedule.TahiStartTime != oldTahi ||
                    schedule.SalangStartTime != oldSalang ||
                    schedule.PackagingStartTime != oldPackaging ||
                    scheduleOrder.RiderDepartureTime != oldDeparture ||
                    newEffectiveCatId != oldEffectiveCatId;

                if (existingLink == null && existingBellyGroup == null)
                {
                    if (request.TahiStartTime.HasValue || request.SalangStartTime.HasValue || request.PackagingStartTime.HasValue ||
                        request.FulfilledItemCategoryId.HasValue)
                    {
                        schedule.IsManualOverride = request.IsManualOverride ?? true;
                    }
                    else if (request.IsManualOverride.HasValue)
                    {
                        schedule.IsManualOverride = request.IsManualOverride.Value;
                    }
                }
                else if (timesOrCategoryChanged)
                {
                    schedule.IsManualOverride = request.IsManualOverride ?? true;
                    if (existingLink != null)
                        await ReconcileSingleScheduleLinkAsync(existingLink, schedule, scheduleOrder);
                    if (existingBellyGroup != null)
                        await ReconcileSingleBellyPoleGroupAsync(existingBellyGroup, schedule, scheduleOrder);
                }
            }

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return schedule;
        }

        public async Task<ResetScheduleAutoResponse> ResetSchedulesToAutoAsync(ResetScheduleAutoRequest request)
        {
            if (request == null)
                throw new ArgumentException("A valid reset request is required.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            var requestedTargets = request.Targets is { Count: > 0 }
                ? request.Targets
                : request.ScheduleId.HasValue || request.OrderItemId.HasValue
                    ? [new ResetScheduleTargetDto(request.OrderItemId ?? 0, request.UnitIndex, request.ScheduleId)]
                    : [];
            if (requestedTargets.Count == 0)
                throw new ArgumentException("At least one schedule item must be specified to reset.");

            var initialSchedules = new List<OrderItemSchedule>();
            foreach (var target in requestedTargets)
            {
                var found = await FindScheduleByTargetAsync(target.OrderItemId, target.UnitIndex, target.ScheduleId);
                if (found == null)
                    throw new KeyNotFoundException($"Schedule for OrderItem #{target.OrderItemId} not found.");
                if (initialSchedules.All(s => s.Id != found.Id))
                    initialSchedules.Add(found);
            }

            var targetScheduleIds = initialSchedules.Select(s => s.Id).ToHashSet();
            var primary = initialSchedules[0];
            var primaryOrder = primary.OrderItem?.Order
                ?? throw new InvalidOperationException("Schedule is not linked to an order.");

            if (request.ResetEntirePole && targetScheduleIds.Count == 1 && primaryOrder.TargetDeliveryTime.HasValue)
            {
                var scheduleDate = DateOnly.FromDateTime(primaryOrder.TargetDeliveryTime.Value);
                var link = await _context.PiggybackPoleLinks
                    .AsNoTracking()
                    .FirstOrDefaultAsync(l => l.ScheduleDate == scheduleDate &&
                        (l.HostScheduleId == primary.Id || l.BellyScheduleId == primary.Id));
                if (link != null)
                {
                    if (link.HostScheduleId.HasValue) targetScheduleIds.Add(link.HostScheduleId.Value);
                    if (link.BellyScheduleId.HasValue) targetScheduleIds.Add(link.BellyScheduleId.Value);
                }
                else
                {
                    var group = await _context.BellyPoleGroups
                        .AsNoTracking()
                        .Include(g => g.Members)
                        .FirstOrDefaultAsync(g => g.ScheduleDate == scheduleDate &&
                            g.Members.Any(m => m.BellyScheduleId == primary.Id));
                    if (group != null)
                    {
                        foreach (var member in group.Members)
                        {
                            if (member.BellyScheduleId.HasValue)
                                targetScheduleIds.Add(member.BellyScheduleId.Value);
                        }
                    }
                    else if (IsBellyCategory((primary.OrderItem?.FulfilledItemCategory ?? primary.OrderItem?.ItemCategory)?.Name ?? ""))
                    {
                        var autoIds = await ResolveAutoBellyClusterScheduleIdsAsync(primary, primaryOrder, primary.TahiStartTime, primary.SalangStartTime);
                        foreach (var id in autoIds)
                            targetScheduleIds.Add(id);
                    }
                }
            }

            var scheduleDateSet = initialSchedules
                .Select(s => s.OrderItem?.Order?.TargetDeliveryTime)
                .Where(d => d.HasValue)
                .Select(d => DateOnly.FromDateTime(d!.Value))
                .Distinct()
                .ToList();

            var affectedLinks = await _context.PiggybackPoleLinks
                .Where(l => scheduleDateSet.Contains(l.ScheduleDate) &&
                    ((l.HostScheduleId.HasValue && targetScheduleIds.Contains(l.HostScheduleId.Value)) ||
                     (l.BellyScheduleId.HasValue && targetScheduleIds.Contains(l.BellyScheduleId.Value))))
                .ToListAsync();
            var affectedGroups = await _context.BellyPoleGroups
                .Include(g => g.Members)
                .Where(g => scheduleDateSet.Contains(g.ScheduleDate) &&
                    g.Members.Any(m => m.BellyScheduleId.HasValue && targetScheduleIds.Contains(m.BellyScheduleId.Value)))
                .ToListAsync();

            var lockOrderIds = (await _context.OrderItemSchedules
                .Where(s => targetScheduleIds.Contains(s.Id))
                .Select(s => s.OrderItem!.OrderId)
                .ToListAsync())
                .Concat(affectedLinks.SelectMany(l => new[] { l.HostOrderId, l.BellyOrderId }))
                .Concat(affectedGroups.SelectMany(g => g.Members.Select(m => m.BellyOrderId)))
                .Distinct()
                .OrderBy(id => id)
                .ToList();
            foreach (var orderId in lockOrderIds)
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var targetSchedules = await _context.OrderItemSchedules
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.ItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.FulfilledItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.Order)
                .Where(s => targetScheduleIds.Contains(s.Id))
                .OrderBy(s => s.Id)
                .ToListAsync();

            var results = new List<ResetScheduleItemResultDto>(targetSchedules.Count);
            var touchedOrders = new HashSet<int>();
            foreach (var sched in targetSchedules)
            {
                var order = sched.OrderItem?.Order
                    ?? throw new InvalidOperationException($"Schedule #{sched.Id} is not linked to an order.");
                var cat = sched.OrderItem?.FulfilledItemCategory ?? sched.OrderItem?.ItemCategory
                    ?? throw new InvalidOperationException($"Schedule #{sched.Id} has no item category.");
                if (!order.TargetDeliveryTime.HasValue)
                    throw new InvalidOperationException($"Order #{order.OrderReference} has no confirmed delivery time.");

                var auto = await CalculateScheduleAsync(
                    sched.OrderItemId,
                    order.TargetDeliveryTime.Value,
                    cat.Id,
                    order.RiderDepartureTime);

                sched.TargetDeliveryTime = auto.TargetDeliveryTime;
                sched.PackagingStartTime = auto.PackagingStartTime;
                sched.SalangStartTime = auto.SalangStartTime;
                sched.TahiStartTime = auto.TahiStartTime;
                sched.IsManualOverride = false;
                touchedOrders.Add(order.Id);
            }

            var resetById = targetSchedules.ToDictionary(s => s.Id);
            var touchedBuckets = new HashSet<(DateOnly ScheduleDate, int BranchId)>();

            foreach (var link in affectedLinks)
            {
                await ReconcilePiggybackLinkAfterBatchUpdateAsync(link, resetById);
                touchedBuckets.Add((link.ScheduleDate, link.BranchId));
            }

            foreach (var group in affectedGroups)
            {
                await ReconcileBellyGroupAfterBatchUpdateAsync(group, resetById);
                touchedBuckets.Add((group.ScheduleDate, group.BranchId));
            }

            foreach (var orderId in touchedOrders.OrderBy(id => id))
            {
                var orderSchedules = targetSchedules.Where(s => s.OrderItem?.OrderId == orderId).ToList();
                var summary = string.Join(", ", orderSchedules.Select(s =>
                {
                    var catName = (s.OrderItem?.FulfilledItemCategory ?? s.OrderItem?.ItemCategory)?.Name ?? "Lechon";
                    return $"{catName} (#{s.UnitIndex}): Tahi {s.TahiStartTime:h:mm tt}, Salang {s.SalangStartTime:h:mm tt}";
                }));
                AddPoleAuditLog(orderId, "Schedule Reset to Auto", $"Reset schedule back to auto clock ({summary}).", CurrentUser);
            }

            foreach (var sched in targetSchedules)
            {
                results.Add(new ResetScheduleItemResultDto(
                    sched.Id,
                    sched.OrderItemId,
                    sched.UnitIndex,
                    sched.TahiStartTime,
                    sched.SalangStartTime,
                    sched.PackagingStartTime,
                    sched.IsManualOverride));
            }

            await _context.SaveChangesAsync();
            foreach (var bucket in touchedBuckets)
                await ResequencePoleLabelsAsync(bucket.ScheduleDate, bucket.BranchId);

            await transaction.CommitAsync();
            return new ResetScheduleAutoResponse(results.Count, results);
        }

        public Task<FreebiesPrepResponseDto> GetFreebiesPrepAsync(DateTime? date = null)
        {
            var targetDate = (date ?? PhilippineTime.Today).Date;
            targetDate = PhilippineTime.NormalizeYear(targetDate);
            return GetFreebiesPrepSheetAsync(targetDate);
        }

        public async Task<FreebiesPrepResponseDto> GetFreebiesPrepSheetAsync(DateTime targetDate)
        {
            targetDate = PhilippineTime.NormalizeYear(targetDate).Date;

            // 1. Fetch active customer orders by departure/pickup day.
            var activeOrders = await _context.Orders
                .AsNoTracking()
                .Include(o => o.DeliveryTrip)
                .Include(o => o.OrderItems)
                    .ThenInclude(oi => oi.ItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(oi => oi.FulfilledItemCategory)
                .Where(o => !o.IsCancelled
                         && !o.IsDraft
                         && (o.RiderDepartureTime ?? o.TargetDeliveryTime) >= targetDate
                         && (o.RiderDepartureTime ?? o.TargetDeliveryTime) < targetDate.AddDays(1))
                .ToListAsync();

            // 2. Fetch KitchenPrepRequests for targetDate
            var prepRequests = await _context.KitchenPrepRequests
                .AsNoTracking()
                .Where(p => p.TargetDate.Date == targetDate)
                .OrderBy(p => p.TargetTime)
                .ToListAsync();

            // Load even inactive promo definitions: historical orders retain their
            // selected package and must continue contributing exact prep quantities.
            var referencedPromoCodes = activeOrders
                .SelectMany(order =>
                {
                    var codes = FreebiesHelper.ExtractPromoSplitCodes(order.FreebiesConfigJson);
                    if (!string.IsNullOrWhiteSpace(order.PromoPackageCode) &&
                        !string.Equals(order.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                    {
                        codes.Add(order.PromoPackageCode.Trim());
                    }
                    return codes;
                })
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            var upperReferencedCodes = referencedPromoCodes.Select(c => c.ToUpperInvariant()).ToList();
            var referencedPromos = upperReferencedCodes.Count == 0
                ? new List<PromoPackage>()
                : await _context.PromoPackages
                    .AsNoTracking()
                    .Where(promo => upperReferencedCodes.Contains(promo.Code.ToUpper()))
                    .ToListAsync();
            var promosByCode = referencedPromos.ToDictionary(
                promo => promo.Code,
                StringComparer.OrdinalIgnoreCase);

            var summary = new FreebiesPrepSummaryDto();
            var roster = new List<FreebiePrepRosterRowDto>();
            var prepRequestDtos = new List<KitchenPrepRequestDto>();

            // 3. Process each customer order
            foreach (var order in activeOrders)
            {
                var contribution = new FreebiesPrepSummaryDto();
                var row = ProcessOrderFreebies(order, contribution, promosByCode);
                MergePrepSummary(summary, contribution, row.TimeNeeded, row.IsTimeTbd);
                roster.Add(row);
            }

            // 4. Process each KitchenPrepRequest (Store Paluto)
            foreach (var prep in prepRequests)
            {
                var contribution = new FreebiesPrepSummaryDto();
                var itemsDict = DeserializePrepItems(prep.ItemsJson);
                prepRequestDtos.Add(new KitchenPrepRequestDto
                {
                    Id = prep.Id,
                    TargetDate = prep.TargetDate,
                    TargetTime = prep.TargetTime,
                    TargetTimeDisplay = prep.TargetTime.ToString("hh:mm tt"),
                    Category = prep.Category,
                    RecipientOrLabel = prep.RecipientOrLabel,
                    ItemsJson = prep.ItemsJson,
                    Items = itemsDict,
                    Remarks = prep.Remarks,
                    CreatedBy = prep.CreatedBy,
                    CreatedAt = prep.CreatedAt
                });

                var pills = new List<PackItemPillDto>();
                foreach (var (itemName, qty) in itemsDict)
                {
                    if (qty <= 0) continue;
                    var normalized = NormalizeSideItemName(itemName);
                    switch (normalized)
                    {
                        case "Sarsa":
                            contribution.Sarsa.Paluto += qty;
                            break;
                        case "Pancit":
                            contribution.Pancit.Paluto += qty;
                            break;
                        case "Palabok":
                            contribution.Palabok.Paluto += qty;
                            break;
                        case "Spaghetti":
                            contribution.Spaghetti.Paluto += qty;
                            break;
                        case "Dinuguan":
                            contribution.Dinuguan.Paluto += qty;
                            break;
                        case "Puto":
                            contribution.Puto.Paluto += qty;
                            break;
                        case "1.5L Coke":
                            contribution.Coke15L.Paluto += qty;
                            break;
                        case "Raw Innards":
                            contribution.RawInnardsHilaw.Paluto += qty;
                            break;
                        case "Fried Chicken":
                            contribution.FriedChicken.Paluto += qty;
                            break;
                        case "Shanghai":
                            contribution.Shanghai.Paluto += qty;
                            break;
                        case "Bopis":
                            contribution.Bopis.Paluto += qty;
                            break;
                    }

                    pills.Add(new PackItemPillDto
                    {
                        ItemName = normalized,
                        Quantity = qty,
                        BadgeType = "Paluto",
                        Label = $"{qty}x {normalized} (Paluto)"
                    });
                }

                MergePrepSummary(summary, contribution, prep.TargetTime, prep.TargetTime == default);

                string categoryBadge = prep.Category switch
                {
                    "Staff Meryenda" => "👥 Staff Meryenda",
                    "Owner / Family" => "👑 Owner / Family",
                    "VIP Gift" => "🎁 VIP Gift",
                    "Store Buffer" => "🏪 Store Buffer",
                    _ => prep.Category.Contains("Staff", StringComparison.OrdinalIgnoreCase) ? "👥 Staff Meryenda" :
                         prep.Category.Contains("Owner", StringComparison.OrdinalIgnoreCase) || prep.Category.Contains("Family", StringComparison.OrdinalIgnoreCase) ? "👑 Owner / Family" :
                         prep.Category.Contains("VIP", StringComparison.OrdinalIgnoreCase) ? "🎁 VIP Gift" :
                         prep.Category.Contains("Buffer", StringComparison.OrdinalIgnoreCase) ? "🏪 Store Buffer" :
                         $"🏠 {prep.Category}"
                };

                roster.Add(new FreebiePrepRosterRowDto
                {
                    Id = $"prep-{prep.Id}",
                    RowType = "Paluto",
                    PrepRequestId = prep.Id,
                    IsPrepRequest = true,
                    OrderRef = $"PALUTO-{prep.Id}",
                    OrderReference = $"PALUTO-{prep.Id}",
                    Recipient = prep.RecipientOrLabel,
                    TypeItem = categoryBadge,
                    Category = prep.Category,
                    FulfillmentType = "Internal",
                    RouteDisplay = "🏠 Internal Kitchen",
                    TimeNeeded = prep.TargetTime,
                    TimeNeededDisplay = prep.TargetTime.ToString("hh:mm tt"),
                    IsTimeTbd = false,
                    IsNoFreebies = false,
                    IsRawInnards = false,
                    FreebiesSummary = null,
                    ChecklistPills = pills,
                    Remarks = prep.Remarks ?? string.Empty,
                    CreatedBy = prep.CreatedBy
                });
            }

            // 5. Chronological Sort:
            // Scheduled items sort ascending by TimeNeeded (earliest first). Time TBD orders sort at the bottom.
            var sortedRoster = roster
                .OrderBy(r => r.IsTimeTbd ? 1 : 0)
                .ThenBy(r => r.TimeNeeded ?? DateTime.MaxValue)
                .ThenBy(r => r.IsPrepRequest ? 1 : 0)
                .ThenBy(r => r.OrderRef)
                .ToList();

            return new FreebiesPrepResponseDto
            {
                TargetDate = targetDate.ToString("yyyy-MM-dd"),
                FormattedDate = targetDate.ToString("dddd, MMMM dd, yyyy"),
                Summary = summary,
                Roster = sortedRoster,
                PrepRequests = prepRequestDtos
            };
        }

        public async Task<KitchenPrepRequestDto> CreateKitchenPrepRequestAsync(CreateKitchenPrepRequestDto request, string createdBy)
        {
            var targetDate = NormalizeToLocalStoreTime(request.TargetDate).Date;
            targetDate = PhilippineTime.NormalizeYear(targetDate);
            var targetTime = NormalizeToLocalStoreTime(request.TargetTime);

            string itemsJson;
            Dictionary<string, int> itemsDict;
            if (request.Items != null && request.Items.Count > 0)
            {
                itemsDict = request.Items;
                itemsJson = JsonSerializer.Serialize(request.Items);
            }
            else if (!string.IsNullOrWhiteSpace(request.ItemsJson))
            {
                itemsJson = request.ItemsJson;
                itemsDict = DeserializePrepItems(itemsJson);
            }
            else
            {
                itemsJson = "{}";
                itemsDict = new Dictionary<string, int>();
            }

            var author = !string.IsNullOrWhiteSpace(createdBy)
                ? createdBy
                : CurrentUser;

            var prep = new KitchenPrepRequest
            {
                TargetDate = targetDate,
                TargetTime = targetTime,
                Category = request.Category.Trim(),
                RecipientOrLabel = request.RecipientOrLabel.Trim(),
                ItemsJson = itemsJson,
                Remarks = request.Remarks?.Trim(),
                CreatedBy = author,
                CreatedAt = DateTime.UtcNow
            };

            _context.KitchenPrepRequests.Add(prep);
            await _context.SaveChangesAsync();

            return new KitchenPrepRequestDto
            {
                Id = prep.Id,
                TargetDate = prep.TargetDate,
                TargetTime = prep.TargetTime,
                TargetTimeDisplay = prep.TargetTime.ToString("hh:mm tt"),
                Category = prep.Category,
                RecipientOrLabel = prep.RecipientOrLabel,
                ItemsJson = prep.ItemsJson,
                Items = itemsDict,
                Remarks = prep.Remarks,
                CreatedBy = prep.CreatedBy,
                CreatedAt = prep.CreatedAt
            };
        }

        public async Task<bool> DeleteKitchenPrepRequestAsync(int id)
        {
            var prep = await _context.KitchenPrepRequests.FindAsync(id);
            if (prep == null) return false;

            _context.KitchenPrepRequests.Remove(prep);
            await _context.SaveChangesAsync();
            return true;
        }

        private static void MergeBaseSummary(
            FreebieItemSummaryDto target,
            FreebieItemSummaryDto contribution,
            DateTime? timeNeeded,
            bool isTimeTbd)
        {
            target.Freebies += contribution.Freebies;
            target.PaidAddOns += contribution.PaidAddOns;
            target.Paluto += contribution.Paluto;
            target.AddTiming(contribution.TotalCount, timeNeeded, isTimeTbd);
        }

        private static void MergePrepSummary(
            FreebiesPrepSummaryDto target,
            FreebiesPrepSummaryDto contribution,
            DateTime? timeNeeded,
            bool isTimeTbd)
        {
            target.Sarsa.WholeFreebies += contribution.Sarsa.WholeFreebies;
            target.Sarsa.BellyFreebies += contribution.Sarsa.BellyFreebies;
            target.Sarsa.NoFreebiesSarsaGuaranteed += contribution.Sarsa.NoFreebiesSarsaGuaranteed;
            target.Sarsa.PaidAddOns += contribution.Sarsa.PaidAddOns;
            target.Sarsa.Paluto += contribution.Sarsa.Paluto;
            target.Sarsa.AddTiming(contribution.Sarsa.TotalCount, timeNeeded, isTimeTbd);

            MergeBaseSummary(target.Pancit, contribution.Pancit, timeNeeded, isTimeTbd);
            MergeBaseSummary(target.Palabok, contribution.Palabok, timeNeeded, isTimeTbd);
            MergeBaseSummary(target.Spaghetti, contribution.Spaghetti, timeNeeded, isTimeTbd);

            MergeBaseSummary(target.Dinuguan, contribution.Dinuguan, timeNeeded, isTimeTbd);
            target.Dinuguan.ExcludedRawInnardsOrders += contribution.Dinuguan.ExcludedRawInnardsOrders;

            MergeBaseSummary(target.Puto, contribution.Puto, timeNeeded, isTimeTbd);
            MergeBaseSummary(target.FriedChicken, contribution.FriedChicken, timeNeeded, isTimeTbd);
            MergeBaseSummary(target.Shanghai, contribution.Shanghai, timeNeeded, isTimeTbd);
            MergeBaseSummary(target.Bopis, contribution.Bopis, timeNeeded, isTimeTbd);

            target.Coke15L.Freebies += contribution.Coke15L.Freebies;
            target.Coke15L.PaidAddOns += contribution.Coke15L.PaidAddOns;
            target.Coke15L.Paluto += contribution.Coke15L.Paluto;
            target.Coke15L.BellySwaps += contribution.Coke15L.BellySwaps;
            target.Coke15L.AddTiming(contribution.Coke15L.TotalCount, timeNeeded, isTimeTbd);

            target.RawInnardsHilaw.Bags += contribution.RawInnardsHilaw.Bags;
            target.RawInnardsHilaw.PaidAddOns += contribution.RawInnardsHilaw.PaidAddOns;
            target.RawInnardsHilaw.Paluto += contribution.RawInnardsHilaw.Paluto;
            target.RawInnardsHilaw.AddTiming(contribution.RawInnardsHilaw.TotalCount, timeNeeded, isTimeTbd);
        }

        private FreebiePrepRosterRowDto ProcessOrderFreebies(
            Order order,
            FreebiesPrepSummaryDto summary,
            IReadOnlyDictionary<string, PromoPackage> promosByCode)
        {
            var wholePigItems = order.OrderItems
                .Where(oi => oi.ItemCategory != null && oi.ItemCategory.MinimumWeightKg >= 13)
                .ToList();
            int wholePigCount = wholePigItems.Sum(oi => oi.Quantity);

            var bellyItems = order.OrderItems
                .Where(oi => oi.ItemCategory != null && oi.ItemCategory.MinimumWeightKg >= 2 && oi.ItemCategory.MinimumWeightKg <= 5)
                .ToList();

            var paidAddOnItems = order.OrderItems
                .Where(oi => oi.ItemCategory != null && oi.ItemCategory.MinimumWeightKg <= 0)
                .ToList();

            PromoPackage? promoPackage = null;
            if (!string.IsNullOrWhiteSpace(order.PromoPackageCode) &&
                !string.Equals(order.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
            {
                promosByCode.TryGetValue(order.PromoPackageCode.Trim(), out promoPackage);
            }

            var parsedSplits = FreebiesHelper.ParsePromoSplits(order.FreebiesConfigJson);
            var hasPromoSplits = wholePigCount > 0 && parsedSplits.Count > 0;

            // Determine Freebie State. A persisted promo package (or promoSplits) is authoritative
            // for Whole Lechon quantities; belly customization stays independent.
            var (isNoFreebies, isRawInnards, hasBellyCokeSwap, isPromoCustomized, counts, bellyCounts) =
                ResolveFreebiesState(order, wholePigCount, bellyItems, promoPackage, skipWholeTextFallback: hasPromoSplits);

            var pills = new List<PackItemPillDto>();

            // 1. Process Whole Lechon Freebies
            if (wholePigCount > 0)
            {
                if (hasPromoSplits)
                {
                    var splitNorm = FreebiesHelper.NormalizePromoSplits(parsedSplits, promosByCode);
                    isNoFreebies = splitNorm.PigsWithFreebies == 0;
                    var rawInnardsCount = splitNorm.RawInnardsCount;
                    isRawInnards = rawInnardsCount > 0;
                    isPromoCustomized = splitNorm.PromoCustomized;
                    counts = splitNorm.CombinedCounts;

                    int wholeFreebieSarsa = splitNorm.Splits
                        .Where(r => r.DiscountAmount <= 0m)
                        .Sum(r => r.Counts.GetValueOrDefault("Sarsa", 0));
                    int guaranteedNoFreebiesSarsa = splitNorm.Splits
                        .Where(r => r.DiscountAmount > 0m)
                        .Sum(r => r.Counts.GetValueOrDefault("Sarsa", 0));
                    var discountRowLabel = string.Join(" + ", splitNorm.Splits
                        .Where(r => r.DiscountAmount > 0m)
                        .Select(r => !string.IsNullOrWhiteSpace(r.PromoPackageLabel) ? r.PromoPackageLabel! : "No Freebies")
                        .Distinct(StringComparer.OrdinalIgnoreCase));

                    int cokeQty = counts.GetValueOrDefault("1.5L Coke", 0);
                    int pancitQty = counts.GetValueOrDefault("Pancit", 0);
                    int palabokQty = counts.GetValueOrDefault("Palabok", 0);
                    int spagQty = counts.GetValueOrDefault("Spaghetti", 0);
                    int putoQty = counts.GetValueOrDefault("Puto", 0);
                    int friedChickenQty = counts.GetValueOrDefault("Fried Chicken", 0);
                    int shanghaiQty = counts.GetValueOrDefault("Shanghai", 0);
                    int bopisQty = counts.GetValueOrDefault("Bopis", 0);
                    int dinuguanQty = counts.GetValueOrDefault("Dinuguan", 0);

                    summary.Sarsa.WholeFreebies += wholeFreebieSarsa;
                    summary.Sarsa.NoFreebiesSarsaGuaranteed += guaranteedNoFreebiesSarsa;
                    summary.Coke15L.Freebies += cokeQty;
                    summary.Pancit.Freebies += pancitQty;
                    summary.Palabok.Freebies += palabokQty;
                    summary.Spaghetti.Freebies += spagQty;
                    summary.Puto.Freebies += putoQty;
                    summary.FriedChicken.Freebies += friedChickenQty;
                    summary.Shanghai.Freebies += shanghaiQty;
                    summary.Bopis.Freebies += bopisQty;

                    if (rawInnardsCount > 0)
                    {
                        summary.RawInnardsHilaw.Bags += rawInnardsCount;
                        summary.Dinuguan.ExcludedRawInnardsOrders += rawInnardsCount;
                        pills.Add(new PackItemPillDto
                        {
                            ItemName = "Raw Innards",
                            Quantity = rawInnardsCount,
                            BadgeType = "Special",
                            Label = $"🥩 {rawInnardsCount}x Raw Innards (Hilaw - Do NOT Cook Dinuguan)"
                        });
                    }

                    summary.Dinuguan.Freebies += dinuguanQty;
                    if (dinuguanQty > 0)
                    {
                        pills.Add(new PackItemPillDto
                        {
                            ItemName = "Dinuguan",
                            Quantity = dinuguanQty,
                            BadgeType = "Freebie",
                            Label = $"{dinuguanQty}x Dinuguan"
                        });
                    }

                    if (wholeFreebieSarsa > 0)
                    {
                        pills.Add(new PackItemPillDto
                        {
                            ItemName = "Sarsa",
                            Quantity = wholeFreebieSarsa,
                            BadgeType = "Freebie",
                            Label = $"{wholeFreebieSarsa}x Sarsa"
                        });
                    }

                    if (guaranteedNoFreebiesSarsa > 0)
                    {
                        pills.Add(new PackItemPillDto
                        {
                            ItemName = "Sarsa",
                            Quantity = guaranteedNoFreebiesSarsa,
                            BadgeType = "NoFreebies",
                            Label = wholeFreebieSarsa == 0
                                ? $"{guaranteedNoFreebiesSarsa}x Sarsa Only"
                                : $"{(string.IsNullOrWhiteSpace(discountRowLabel) ? "No Freebies" : discountRowLabel)} • {guaranteedNoFreebiesSarsa}x Sarsa Only"
                        });
                    }

                    if (pancitQty > 0) pills.Add(new PackItemPillDto { ItemName = "Pancit", Quantity = pancitQty, BadgeType = "Freebie", Label = $"{pancitQty}x Pancit" });
                    if (palabokQty > 0) pills.Add(new PackItemPillDto { ItemName = "Palabok", Quantity = palabokQty, BadgeType = "Freebie", Label = $"{palabokQty}x Palabok" });
                    if (spagQty > 0) pills.Add(new PackItemPillDto { ItemName = "Spaghetti", Quantity = spagQty, BadgeType = "Freebie", Label = $"{spagQty}x Spaghetti" });
                    if (putoQty > 0) pills.Add(new PackItemPillDto { ItemName = "Puto", Quantity = putoQty, BadgeType = "Freebie", Label = $"{putoQty}x Puto" });
                    if (cokeQty > 0) pills.Add(new PackItemPillDto { ItemName = "1.5L Coke", Quantity = cokeQty, BadgeType = "Freebie", Label = $"{cokeQty}x 1.5L Coke" });
                    if (friedChickenQty > 0) pills.Add(new PackItemPillDto { ItemName = "Fried Chicken", Quantity = friedChickenQty, BadgeType = "Freebie", Label = $"{friedChickenQty}x Fried Chicken" });
                    if (shanghaiQty > 0) pills.Add(new PackItemPillDto { ItemName = "Shanghai", Quantity = shanghaiQty, BadgeType = "Freebie", Label = $"{shanghaiQty}x Shanghai" });
                    if (bopisQty > 0) pills.Add(new PackItemPillDto { ItemName = "Bopis", Quantity = bopisQty, BadgeType = "Freebie", Label = $"{bopisQty}x Bopis" });
                }
                else if (isNoFreebies && promoPackage == null)
                {
                    // Guarantees 1x Sarsa per whole pig even when opted out of the 7 freebies (Less ₱2k)
                    summary.Sarsa.NoFreebiesSarsaGuaranteed += wholePigCount;
                    pills.Add(new PackItemPillDto
                    {
                        ItemName = "Sarsa",
                        Quantity = wholePigCount,
                        BadgeType = "NoFreebies",
                        Label = $"🚫 NO FREEBIES (Less ₱2k) • {wholePigCount}x Sarsa Only"
                    });
                }
                else
                {
                    var defaultMissingQty = string.IsNullOrWhiteSpace(order.PromoPackageCode) ? wholePigCount : 0;
                    int sarsaQty = counts.GetValueOrDefault("Sarsa", defaultMissingQty);
                    int cokeQty = counts.GetValueOrDefault("1.5L Coke", defaultMissingQty);
                    int pancitQty = counts.GetValueOrDefault("Pancit", defaultMissingQty);
                    int palabokQty = counts.GetValueOrDefault("Palabok", defaultMissingQty);
                    int spagQty = counts.GetValueOrDefault("Spaghetti", defaultMissingQty);
                    int putoQty = counts.GetValueOrDefault("Puto", defaultMissingQty);
                    int friedChickenQty = counts.GetValueOrDefault("Fried Chicken", 0);
                    int shanghaiQty = counts.GetValueOrDefault("Shanghai", 0);
                    int bopisQty = counts.GetValueOrDefault("Bopis", 0);

                    if (isNoFreebies)
                    {
                        summary.Sarsa.NoFreebiesSarsaGuaranteed += sarsaQty;
                    }
                    else
                    {
                        summary.Sarsa.WholeFreebies += sarsaQty;
                    }
                    summary.Coke15L.Freebies += cokeQty;
                    summary.Pancit.Freebies += pancitQty;
                    summary.Palabok.Freebies += palabokQty;
                    summary.Spaghetti.Freebies += spagQty;
                    summary.Puto.Freebies += putoQty;
                    summary.FriedChicken.Freebies += friedChickenQty;
                    summary.Shanghai.Freebies += shanghaiQty;
                    summary.Bopis.Freebies += bopisQty;

                    if (isRawInnards)
                    {
                        summary.RawInnardsHilaw.Bags += wholePigCount;
                        summary.Dinuguan.ExcludedRawInnardsOrders += wholePigCount;
                        pills.Add(new PackItemPillDto
                        {
                            ItemName = "Raw Innards",
                            Quantity = wholePigCount,
                            BadgeType = "Special",
                            Label = $"🥩 {wholePigCount}x Raw Innards (Hilaw - Do NOT Cook Dinuguan)"
                        });
                    }
                    else
                    {
                        int dinuguanQty = counts.GetValueOrDefault("Dinuguan", defaultMissingQty);
                        summary.Dinuguan.Freebies += dinuguanQty;
                        if (dinuguanQty > 0)
                        {
                            pills.Add(new PackItemPillDto
                            {
                                ItemName = "Dinuguan",
                                Quantity = dinuguanQty,
                                BadgeType = "Freebie",
                                Label = $"{dinuguanQty}x Dinuguan"
                            });
                        }
                    }

                    if (sarsaQty > 0) pills.Add(new PackItemPillDto
                    {
                        ItemName = "Sarsa",
                        Quantity = sarsaQty,
                        BadgeType = isNoFreebies ? "NoFreebies" : "Freebie",
                        Label = isNoFreebies
                            ? $"{promoPackage?.Name ?? "No Freebies"} • {sarsaQty}x Sarsa Only"
                            : $"{sarsaQty}x Sarsa"
                    });
                    if (pancitQty > 0) pills.Add(new PackItemPillDto { ItemName = "Pancit", Quantity = pancitQty, BadgeType = "Freebie", Label = $"{pancitQty}x Pancit" });
                    if (palabokQty > 0) pills.Add(new PackItemPillDto { ItemName = "Palabok", Quantity = palabokQty, BadgeType = "Freebie", Label = $"{palabokQty}x Palabok" });
                    if (spagQty > 0) pills.Add(new PackItemPillDto { ItemName = "Spaghetti", Quantity = spagQty, BadgeType = "Freebie", Label = $"{spagQty}x Spaghetti" });
                    if (putoQty > 0) pills.Add(new PackItemPillDto { ItemName = "Puto", Quantity = putoQty, BadgeType = "Freebie", Label = $"{putoQty}x Puto" });
                    if (cokeQty > 0) pills.Add(new PackItemPillDto { ItemName = "1.5L Coke", Quantity = cokeQty, BadgeType = "Freebie", Label = $"{cokeQty}x 1.5L Coke" });
                    if (friedChickenQty > 0) pills.Add(new PackItemPillDto { ItemName = "Fried Chicken", Quantity = friedChickenQty, BadgeType = "Freebie", Label = $"{friedChickenQty}x Fried Chicken" });
                    if (shanghaiQty > 0) pills.Add(new PackItemPillDto { ItemName = "Shanghai", Quantity = shanghaiQty, BadgeType = "Freebie", Label = $"{shanghaiQty}x Shanghai" });
                    if (bopisQty > 0) pills.Add(new PackItemPillDto { ItemName = "Bopis", Quantity = bopisQty, BadgeType = "Freebie", Label = $"{bopisQty}x Bopis" });
                }
            }

            // 2. Process Belly Freebies
            foreach (var (item, qty) in bellyCounts)
            {
                if (qty <= 0) continue;
                var normalized = NormalizeSideItemName(item);
                if (normalized == "Sarsa")
                {
                    summary.Sarsa.BellyFreebies += qty;
                    pills.Add(new PackItemPillDto
                    {
                        ItemName = "Sarsa",
                        Quantity = qty,
                        BadgeType = "Freebie",
                        Label = $"{qty}x Sarsa (Belly Freebie)"
                    });
                }
                else if (normalized == "1.5L Coke")
                {
                    // 4x Coke per 5kg belly bilao swap
                    summary.Coke15L.BellySwaps += qty;
                    pills.Add(new PackItemPillDto
                    {
                        ItemName = "1.5L Coke",
                        Quantity = qty,
                        BadgeType = "Special",
                        Label = $"{qty}x 1.5L Coke (Bilao Swapped)"
                    });
                }
                else if (normalized == "Pancit")
                {
                    summary.Pancit.Freebies += qty;
                    pills.Add(new PackItemPillDto { ItemName = "Pancit", Quantity = qty, BadgeType = "Freebie", Label = $"{qty}x Pancit" });
                }
                else if (normalized == "Palabok")
                {
                    summary.Palabok.Freebies += qty;
                    pills.Add(new PackItemPillDto { ItemName = "Palabok", Quantity = qty, BadgeType = "Freebie", Label = $"{qty}x Palabok" });
                }
                else if (normalized == "Spaghetti")
                {
                    summary.Spaghetti.Freebies += qty;
                    pills.Add(new PackItemPillDto { ItemName = "Spaghetti", Quantity = qty, BadgeType = "Freebie", Label = $"{qty}x Spaghetti" });
                }
                else if (normalized == "Dinuguan")
                {
                    summary.Dinuguan.Freebies += qty;
                    pills.Add(new PackItemPillDto { ItemName = "Dinuguan", Quantity = qty, BadgeType = "Freebie", Label = $"{qty}x Dinuguan" });
                }
                else if (normalized == "Puto")
                {
                    summary.Puto.Freebies += qty;
                    pills.Add(new PackItemPillDto { ItemName = "Puto", Quantity = qty, BadgeType = "Freebie", Label = $"{qty}x Puto" });
                }
            }

            // 3. Process Customer Paid Side-Dish Add-Ons
            var addOnItemsDict = ExtractPaidAddOns(order, paidAddOnItems);
            foreach (var (item, qty) in addOnItemsDict)
            {
                if (qty <= 0) continue;
                var normalized = NormalizeSideItemName(item);
                switch (normalized)
                {
                    case "Sarsa":
                        summary.Sarsa.PaidAddOns += qty;
                        break;
                    case "Pancit":
                        summary.Pancit.PaidAddOns += qty;
                        break;
                    case "Palabok":
                        summary.Palabok.PaidAddOns += qty;
                        break;
                    case "Spaghetti":
                        summary.Spaghetti.PaidAddOns += qty;
                        break;
                    case "Dinuguan":
                        summary.Dinuguan.PaidAddOns += qty;
                        break;
                    case "Puto":
                        summary.Puto.PaidAddOns += qty;
                        break;
                    case "1.5L Coke":
                        summary.Coke15L.PaidAddOns += qty;
                        break;
                    case "Raw Innards":
                        summary.RawInnardsHilaw.PaidAddOns += qty;
                        break;
                    case "Fried Chicken":
                        summary.FriedChicken.PaidAddOns += qty;
                        break;
                    case "Shanghai":
                        summary.Shanghai.PaidAddOns += qty;
                        break;
                    case "Bopis":
                        summary.Bopis.PaidAddOns += qty;
                        break;
                }

                pills.Add(new PackItemPillDto
                {
                    ItemName = normalized,
                    Quantity = qty,
                    BadgeType = "PaidAddOn",
                    Label = $"+ {qty}x {normalized} (Paid Add-On)"
                });
            }

            // Build Route Display
            string routeDisplay = order.Fulfillment switch
            {
                FulfillmentType.Pickup => "🏪 Store Pickup",
                FulfillmentType.Lalamove => "📦 Lalamove",
                _ => $"🛵 {(order.DeliveryTrip != null && !string.IsNullOrWhiteSpace(order.DeliveryTrip.RiderName) ? order.DeliveryTrip.RiderName : "Unassigned")}"
            };

            // Build Item Type Display
            var itemSummaries = new List<string>();
            foreach (var item in order.OrderItems.Where(i => i.ItemCategory != null && i.ItemCategory.MinimumWeightKg > 0))
            {
                var categoryName = item.FulfilledItemCategory?.Name ?? item.ItemCategory!.Name;
                itemSummaries.Add($"{item.Quantity}x {categoryName}");
            }
            string typeItem = itemSummaries.Count > 0 ? string.Join(", ", itemSummaries) : "Sides Only";

            DateTime? timeNeeded = order.RiderDepartureTime ?? order.TargetDeliveryTime;
            string timeNeededDisplay = order.IsTimeTbd || !timeNeeded.HasValue
                ? "⏳ TIME TBD"
                : timeNeeded.Value.ToString("hh:mm tt");

            return new FreebiePrepRosterRowDto
            {
                Id = $"ord-{order.OrderReference}",
                RowType = "Order",
                OrderId = order.Id,
                IsPrepRequest = false,
                OrderRef = order.OrderReference.StartsWith("#") ? order.OrderReference : $"#{order.OrderReference}",
                OrderReference = order.OrderReference.StartsWith("#") ? order.OrderReference : $"#{order.OrderReference}",
                Recipient = order.CustomerName,
                CustomerName = order.CustomerName,
                FacebookName = order.FacebookName,
                Source = order.Source,
                TypeItem = typeItem,
                FulfillmentType = order.Fulfillment.ToString(),
                RouteDisplay = routeDisplay,
                RiderName = order.DeliveryTrip?.RiderName,
                TimeNeeded = timeNeeded,
                TimeNeededDisplay = timeNeededDisplay,
                IsTimeTbd = order.IsTimeTbd || !timeNeeded.HasValue,
                IsNoFreebies = isNoFreebies,
                IsRawInnards = isRawInnards,
                HasBellyCokeSwap = hasBellyCokeSwap,
                IsPromoCustomized = isPromoCustomized,
                FreebiesSummary = FreebiesHelper.ResolveDisplaySummary(order, promoPackage, promosByCode: promosByCode),
                FreebiesConfigJson = order.FreebiesConfigJson,
                PromoPackageCode = order.PromoPackageCode,
                PromoPackageLabel = AppendCustomSwapBadge(
                    order.PromoPackageLabel ?? promoPackage?.Name,
                    isPromoCustomized),
                ChecklistPills = pills,
                Remarks = order.Remarks ?? string.Empty,
                CreatedBy = order.CreatedBy
            };
        }

        private (bool isNoFreebies, bool isRawInnards, bool hasBellyCokeSwap, bool isPromoCustomized, Dictionary<string, int> counts, Dictionary<string, int> bellyCounts)
            ResolveFreebiesState(
                Order order,
                int wholePigCount,
                List<OrderItem> bellyItems,
                PromoPackage? promoPackage,
                bool skipWholeTextFallback = false)
        {
            bool isNoFreebies = false;
            int? parsedPigsWithFreebies = null;
            bool isRawInnards = false;
            bool hasBellyCokeSwap = false;
            bool promoCustomizationRequested = false;
            Dictionary<string, int>? promoCustomCounts = null;
            var counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var bellyCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

            // Try parsing FreebiesConfigJson first
            if (!string.IsNullOrWhiteSpace(order.FreebiesConfigJson))
            {
                try
                {
                    using var doc = JsonDocument.Parse(order.FreebiesConfigJson);
                    var root = doc.RootElement;
                    if (root.TryGetProperty("optOut", out var optOutProp) && optOutProp.GetBoolean())
                        isNoFreebies = true;
                    if (root.TryGetProperty("mode", out var modeProp) && modeProp.GetString()?.Equals("none", StringComparison.OrdinalIgnoreCase) == true)
                        isNoFreebies = true;
                    if (root.TryGetProperty("pigsWithFreebies", out var pwfProp) && pwfProp.TryGetInt32(out var pwfVal))
                    {
                        parsedPigsWithFreebies = pwfVal;
                        if (pwfVal == 0 && wholePigCount > 0)
                            isNoFreebies = true;
                    }
                    if (root.TryGetProperty("rawInnards", out var rawProp) && rawProp.GetBoolean())
                        isRawInnards = true;

                    promoCustomizationRequested =
                        root.TryGetProperty("promoCustomized", out var customizedProp) &&
                        customizedProp.ValueKind is JsonValueKind.True;

                    if (root.TryGetProperty("counts", out var countsProp) && countsProp.ValueKind == JsonValueKind.Object)
                    {
                        counts = FreebiesHelper.ParseNormalizedItemCounts(countsProp);
                    }

                    if (!promoCustomizationRequested &&
                        promoPackage == null &&
                        root.TryGetProperty("promoCounts", out var fallbackPromoProp) &&
                        TryDeserializeItemMap(fallbackPromoProp, out var parsedFallbackPromoCounts) &&
                        parsedFallbackPromoCounts.Values.Any(v => v > 0))
                    {
                        counts = parsedFallbackPromoCounts;
                    }

                    if (root.TryGetProperty("bellyCounts", out var bellyProp) && bellyProp.ValueKind == JsonValueKind.Object)
                    {
                        foreach (var prop in bellyProp.EnumerateObject())
                        {
                            if (prop.Value.TryGetInt32(out int val))
                            {
                                bellyCounts[prop.Name] = val;
                                if (prop.Name.Contains("Coke", StringComparison.OrdinalIgnoreCase) && val > 1)
                                {
                                    hasBellyCokeSwap = true;
                                }
                            }
                        }
                    }

                    if (promoCustomizationRequested)
                    {
                        foreach (var propertyName in new[]
                                 {
                                     "promoCounts",
                                     "wholeLechonFreebies",
                                     "wholeLechonFreebiesJson",
                                     "counts"
                                 })
                        {
                            if (root.TryGetProperty(propertyName, out var customCountsProp) &&
                                TryDeserializeItemMap(customCountsProp, out var parsedCustomCounts))
                            {
                                promoCustomCounts = parsedCustomCounts;
                                break;
                            }
                        }
                    }
                }
                catch
                {
                    // Fallback to string scanning if JSON parse fails
                }
            }

            var isPromoCustomized =
                !string.IsNullOrWhiteSpace(order.PromoPackageCode) &&
                promoCustomizationRequested &&
                promoCustomCounts != null;

            if (isPromoCustomized)
            {
                // Explicit custom allocations are the immutable order snapshot and
                // take precedence over later CMS edits to the selected package.
                counts = PromoKitchenItemNames.ToDictionary(
                    itemName => itemName,
                    _ => 0,
                    StringComparer.OrdinalIgnoreCase);
                foreach (var (itemName, quantity) in promoCustomCounts!)
                {
                    var normalized = NormalizeSideItemName(itemName);
                    if (counts.ContainsKey(normalized))
                    {
                        counts[normalized] = Math.Max(0, quantity);
                    }
                }
            }
            else if (promoPackage != null)
            {
                // Promo JSON is quantity-per-Whole-Lechon. Explicit zero entries
                // prevent legacy Standard-7 defaults from filling omitted dishes.
                counts.Clear();
                foreach (var itemName in PromoKitchenItemNames)
                {
                    counts[itemName] = 0;
                }

                foreach (var (itemName, quantityPerWhole) in
                         DeserializePrepItems(promoPackage.IncludedItemsJson))
                {
                    if (quantityPerWhole <= 0)
                    {
                        continue;
                    }

                    var normalized = NormalizeSideItemName(itemName);
                    counts[normalized] = counts.GetValueOrDefault(normalized) +
                                         (quantityPerWhole * wholePigCount);
                }

                isNoFreebies = promoPackage.DiscountAmount > 0;
            }

            // Inspect FreebiesSummary and Remarks as secondary authority / fallback
            string combinedText = $"{order.FreebiesSummary ?? ""} {order.Remarks ?? ""}";
            if (!skipWholeTextFallback)
            {
                if (!isNoFreebies &&
                    !(parsedPigsWithFreebies > 0) &&
                    Regex.IsMatch(combinedText, @"no\s*freebies|less\s*(?:₱\s*)?2(?:,000|k)?", RegexOptions.IgnoreCase))
                {
                    isNoFreebies = true;
                }
                if (promoPackage != null)
                {
                    isNoFreebies = promoPackage.DiscountAmount > 0;
                }
                if (!isRawInnards && Regex.IsMatch(combinedText, @"raw\s*innards|walang\s*dinuguan|hilaw|lamang-loob", RegexOptions.IgnoreCase))
                {
                    isRawInnards = true;
                }
            }
            if (!hasBellyCokeSwap && Regex.IsMatch(combinedText, @"coke|bilao\s*swapped|4\s*pcs\s*1\.5\s*coke", RegexOptions.IgnoreCase))
            {
                hasBellyCokeSwap = true;
            }

            // If bellyCounts empty but belly items present, derive default belly freebies
            if (bellyCounts.Count == 0 && bellyItems.Count > 0)
            {
                foreach (var belly in bellyItems)
                {
                    int kg = (int)Math.Round(belly.ItemCategory?.MinimumWeightKg ?? 2.0m);
                    int qty = belly.Quantity;
                    bellyCounts["Sarsa"] = bellyCounts.GetValueOrDefault("Sarsa") + qty;

                    if (kg == 2 || kg == 3)
                    {
                        bellyCounts["Dinuguan"] = bellyCounts.GetValueOrDefault("Dinuguan") + qty;
                    }
                    else if (kg == 4)
                    {
                        bellyCounts["Puto"] = bellyCounts.GetValueOrDefault("Puto") + qty;
                    }
                    else if (kg == 5)
                    {
                        // Check if swapped for Coke
                        if (hasBellyCokeSwap || Regex.IsMatch(combinedText, @"coke|bilao\s*swapped|4\s*pcs\s*1\.5\s*coke", RegexOptions.IgnoreCase))
                        {
                            hasBellyCokeSwap = true;
                            bellyCounts["1.5L Coke"] = bellyCounts.GetValueOrDefault("1.5L Coke") + (4 * qty);
                        }
                        else if (Regex.IsMatch(combinedText, @"palabok", RegexOptions.IgnoreCase))
                        {
                            bellyCounts["Palabok"] = bellyCounts.GetValueOrDefault("Palabok") + qty;
                        }
                        else
                        {
                            bellyCounts["Pancit"] = bellyCounts.GetValueOrDefault("Pancit") + qty;
                        }
                    }
                }
            }

            return (isNoFreebies, isRawInnards, hasBellyCokeSwap, isPromoCustomized, counts, bellyCounts);
        }

        private static string? AppendCustomSwapBadge(string? label, bool isPromoCustomized)
        {
            if (!isPromoCustomized || string.IsNullOrWhiteSpace(label) ||
                label.Contains("Custom", StringComparison.OrdinalIgnoreCase))
            {
                return label;
            }

            return $"{label} • Custom Swap";
        }

        private static bool TryDeserializeItemMap(
            JsonElement element,
            out Dictionary<string, int> items)
        {
            items = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            if (element.ValueKind == JsonValueKind.String)
            {
                items = DeserializePrepItems(element.GetString() ?? string.Empty);
                return items.Count > 0;
            }

            if (element.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            foreach (var property in element.EnumerateObject())
            {
                if (property.Value.TryGetInt32(out var quantity))
                {
                    var normalized = NormalizeSideItemName(property.Name);
                    if (!string.IsNullOrWhiteSpace(normalized))
                    {
                        items[normalized] = items.GetValueOrDefault(normalized) + Math.Max(0, quantity);
                    }
                }
            }

            return true;
        }

        private Dictionary<string, int> ExtractPaidAddOns(Order order, List<OrderItem> paidAddOnItems)
        {
            var result = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);

            if (paidAddOnItems.Count > 0)
            {
                foreach (var item in paidAddOnItems)
                {
                    var name = item.ItemCategory?.Name ?? "Add-On";
                    var normalized = NormalizeSideItemName(name);
                    result[normalized] = result.GetValueOrDefault(normalized) + item.Quantity;
                }
            }
            else if (!string.IsNullOrWhiteSpace(order.AddOns) && order.AddOns != "-")
            {
                // Fallback: parse free-text AddOns string (e.g. "+ 1x Palabok", "Additional Sarsa (₱120)")
                var matches = Regex.Matches(order.AddOns, @"(?:(\d+)\s*x?\s*)?(Fried Chicken|Shanghai|Bopis|Pancit|Palabok|Spaghetti|Dinuguan|Puto|Sarsa|Coke|Raw Innards)", RegexOptions.IgnoreCase);
                foreach (Match match in matches)
                {
                    int qty = 1;
                    if (match.Groups[1].Success && int.TryParse(match.Groups[1].Value, out int parsedQty))
                    {
                        qty = parsedQty;
                    }
                    var name = match.Groups[2].Value;
                    var normalized = NormalizeSideItemName(name);
                    result[normalized] = result.GetValueOrDefault(normalized) + qty;
                }
            }

            return result;
        }

        private static string NormalizeSideItemName(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
            var trimmed = raw.Trim();
            var canonicalKitchen = FreebiesHelper.NormalizeKitchenItemName(trimmed);
            if (!string.IsNullOrEmpty(canonicalKitchen))
                return canonicalKitchen;
            if (trimmed.Contains("Sarsa", StringComparison.OrdinalIgnoreCase) || trimmed.Contains("Liver Sauce", StringComparison.OrdinalIgnoreCase))
                return "Sarsa";
            if (trimmed.Contains("Coke", StringComparison.OrdinalIgnoreCase))
                return "1.5L Coke";
            if (trimmed.Contains("Palabok", StringComparison.OrdinalIgnoreCase))
                return "Palabok";
            if (trimmed.Contains("Spaghetti", StringComparison.OrdinalIgnoreCase) || trimmed.Contains("Spag", StringComparison.OrdinalIgnoreCase))
                return "Spaghetti";
            if (trimmed.Contains("Pancit", StringComparison.OrdinalIgnoreCase))
                return "Pancit";
            if (trimmed.Contains("Dinuguan", StringComparison.OrdinalIgnoreCase))
                return "Dinuguan";
            if (trimmed.Contains("Puto", StringComparison.OrdinalIgnoreCase))
                return "Puto";
            if (trimmed.Contains("Fried Chicken", StringComparison.OrdinalIgnoreCase) || trimmed.Equals("Chicken", StringComparison.OrdinalIgnoreCase))
                return "Fried Chicken";
            if (trimmed.Contains("Shanghai", StringComparison.OrdinalIgnoreCase))
                return "Shanghai";
            if (trimmed.Contains("Bopis", StringComparison.OrdinalIgnoreCase))
                return "Bopis";
            if (trimmed.Contains("Raw", StringComparison.OrdinalIgnoreCase) || trimmed.Contains("Lamang", StringComparison.OrdinalIgnoreCase) || trimmed.Contains("Hilaw", StringComparison.OrdinalIgnoreCase))
                return "Raw Innards";
            return trimmed;
        }

        private static Dictionary<string, int> DeserializePrepItems(string itemsJson)
        {
            var dict = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            if (string.IsNullOrWhiteSpace(itemsJson)) return dict;

            try
            {
                var parsed = JsonSerializer.Deserialize<Dictionary<string, int>>(itemsJson);
                if (parsed != null)
                {
                    foreach (var kvp in parsed)
                    {
                        var normalized = NormalizeSideItemName(kvp.Key);
                        if (!string.IsNullOrWhiteSpace(normalized))
                        {
                            dict[normalized] = dict.GetValueOrDefault(normalized) + Math.Max(0, kvp.Value);
                        }
                    }
                }
            }
            catch
            {
                // Ignore JSON parse errors for corrupted manual edits
            }

            return dict;
        }

        private sealed record OrderedRoastUnit(
            OrderItemSchedule Schedule,
            OrderItem Item,
            ItemCategory Category,
            int OrderUnitIndex);

        private static (DateTime Day, int Index)? PeakWave(DailySheetItemDto row) =>
            KitchenCapacityService.PeakWaveFor(row.TargetDeliveryTime, row.RiderDepartureTime, (FulfillmentType)row.Fulfillment);

        private static (DateTime Day, int Index)? PeakWave(Order order) =>
            KitchenCapacityService.PeakWaveFor(order.TargetDeliveryTime, order.RiderDepartureTime, order.Fulfillment);

        public async Task<PiggybackPoleLinkDto> CreatePiggybackPoleLinkAsync(CreatePiggybackPoleLinkRequest request)
        {
            if (request.ScheduleDate == default)
                throw new ArgumentException("A valid schedule date is required.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            var preGroup = await _context.BellyPoleGroups
                .Include(group => group.Members)
                .FirstOrDefaultAsync(group =>
                    group.ScheduleDate == request.ScheduleDate &&
                    group.Members.Any(member =>
                        (request.BellyScheduleId.HasValue && member.BellyScheduleId == request.BellyScheduleId.Value) ||
                        (member.BellyOrderId == request.BellyOrderId && member.BellyUnitIndex == request.BellyUnitIndex)));
            var lockOrderIds = new[] { request.HostOrderId, request.BellyOrderId }
                .Concat(preGroup?.Members.Select(m => m.BellyOrderId) ?? Array.Empty<int>())
                .Distinct()
                .OrderBy(id => id).ToArray();
            foreach (var orderId in lockOrderIds)
            {
                await SplitRiderSchema.LockOrderAsync(_context, orderId);
            }

            var ordersById = await LoadOrdersWithRoastsAsync(lockOrderIds);
            var hostOrder = ordersById.GetValueOrDefault(request.HostOrderId)
                ?? throw new KeyNotFoundException($"Host order #{request.HostOrderId} was not found.");
            var bellyOrder = ordersById.GetValueOrDefault(request.BellyOrderId)
                ?? throw new KeyNotFoundException($"Belly order #{request.BellyOrderId} was not found.");

            ValidateOrderForScheduleDate(hostOrder, request.ScheduleDate, "Host");
            ValidateOrderForScheduleDate(bellyOrder, request.ScheduleDate, "Belly");
            if (PeakWave(hostOrder)?.Day != PeakWave(bellyOrder)?.Day)
                throw new ArgumentException("Host and Belly must belong to the same roasting date.");

            if (!string.Equals(hostOrder.KitchenBranch, bellyOrder.KitchenBranch, StringComparison.OrdinalIgnoreCase))
                throw new ArgumentException("Host and Belly must belong to the same roasting branch.");

            var branch = await _context.KitchenBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Code == hostOrder.KitchenBranch)
                ?? await _context.KitchenBranches.AsNoTracking().OrderByDescending(b => b.IsDefault).FirstOrDefaultAsync()
                ?? throw new ArgumentException("Kitchen branch configuration was not found.");

            if (!branch.AllowBellyPiggybackOnSmallMedium)
                throw new ArgumentException($"Steel-pole belly piggybacking is disabled for {branch.Name}.");

            var hostUnits = ExtractOrderedRoastUnits(hostOrder, isBelly: false);
            var hostUnit = ResolveUnit(hostUnits, request.HostHeadIndex, request.HostScheduleId, "Host whole lechon head");
            if (!KitchenPiggybackMatcher.IsEligibleHostSize(hostUnit.Category.Name))
                throw new ArgumentException($"Only XXS, XS, S, and M whole lechon heads can host a belly on a steel pole ({hostUnit.Category.Name} is ineligible).");

            var bellyUnits = ExtractOrderedRoastUnits(bellyOrder, isBelly: true);
            var bellyUnit = ResolveUnit(bellyUnits, request.BellyUnitIndex, request.BellyScheduleId, "Belly unit");
            if (!IsBellyCategory(bellyUnit.Category.Name))
                throw new ArgumentException($"Selected item '{bellyUnit.Category.Name}' is not a Lechon Belly.");
            if (branch.PeakOvenEnabled && PeakWave(bellyOrder).HasValue && bellyUnit.Schedule.CookingStationOverride == "Oven")
                throw new ArgumentException("Move this belly to Charcoal before locking it onto a steel pole.");

            var conflictingLinks = await _context.PiggybackPoleLinks.AsNoTracking()
                .Where(link => link.ScheduleDate == request.ScheduleDate &&
                    (link.HostScheduleId == hostUnit.Schedule.Id ||
                     (link.HostOrderId == hostOrder.Id && link.HostHeadIndex == hostUnit.OrderUnitIndex) ||
                     link.BellyScheduleId == bellyUnit.Schedule.Id ||
                     (link.BellyOrderId == bellyOrder.Id && link.BellyUnitIndex == bellyUnit.OrderUnitIndex)))
                .ToListAsync();
            if (conflictingLinks.Any(link => link.HostScheduleId == hostUnit.Schedule.Id ||
                    (link.HostOrderId == hostOrder.Id && link.HostHeadIndex == hostUnit.OrderUnitIndex)))
                throw new InvalidOperationException($"Host Head {hostUnit.OrderUnitIndex} on #{hostOrder.OrderReference} is already locked onto a steel pole.");
            if (conflictingLinks.Count > 0)
                throw new InvalidOperationException($"Belly Unit {bellyUnit.OrderUnitIndex} on #{bellyOrder.OrderReference} is already locked onto a steel pole.");

            var existingBellyGroup = preGroup ?? await _context.BellyPoleGroups
                .Include(group => group.Members)
                .FirstOrDefaultAsync(group =>
                    group.ScheduleDate == request.ScheduleDate &&
                    group.Members.Any(member =>
                        (member.BellyScheduleId.HasValue && member.BellyScheduleId.Value == bellyUnit.Schedule.Id) ||
                        (member.BellyOrderId == bellyOrder.Id && member.BellyUnitIndex == bellyUnit.OrderUnitIndex)));
            if (existingBellyGroup != null)
            {
                foreach (var partnerOrderId in existingBellyGroup.Members
                    .Select(m => m.BellyOrderId)
                    .Where(id => id != hostOrder.Id && id != bellyOrder.Id && !(preGroup?.Members.Any(pm => pm.BellyOrderId == id) ?? false))
                    .Distinct()
                    .OrderBy(id => id))
                {
                    await SplitRiderSchema.LockOrderAsync(_context, partnerOrderId);
                }

                await DetachBellyFromGroupAsync(
                    existingBellyGroup,
                    bellyOrder.Id,
                    bellyUnit.OrderUnitIndex,
                    bellyUnit.Schedule.Id,
                    $"Switched Belly Unit {bellyUnit.OrderUnitIndex} (#{bellyOrder.OrderReference}) onto ≤M host {hostUnit.Category.Name} (#{hostOrder.OrderReference})",
                    optOutAutoGroup: false,
                    loadedOrders: ordersById);
            }

            var bellyProfile = await _context.ProductCookingProfiles
                .AsNoTracking()
                .FirstOrDefaultAsync(profile => profile.ItemCategoryId == bellyUnit.Category.Id);
            var bellyCookMinutes = bellyProfile?.SalangDurationMinutes ?? (bellyUnit.Category.MinimumWeightKg >= 5m ? 135 : 120);
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime);

            var sync = KitchenPiggybackMatcher.EvaluateSteelPoleSync(
                hostUnit.Schedule.TahiStartTime,
                hostUnit.Schedule.SalangStartTime,
                bellyUnit.Schedule.SalangStartTime,
                bellyCookMinutes,
                earliestTime);
            if (!sync.IsValid)
                throw new ArgumentException(sync.ErrorMessage ?? "Selected items cannot be paired on a steel pole.");

            var staleStandalones = await _context.PiggybackStandaloneBellies
                .Where(row => row.ScheduleDate == request.ScheduleDate &&
                    ((row.BellyScheduleId.HasValue && row.BellyScheduleId.Value == bellyUnit.Schedule.Id) ||
                     (row.BellyOrderId == bellyOrder.Id && row.BellyUnitIndex == bellyUnit.OrderUnitIndex)))
                .ToListAsync();
            if (staleStandalones.Count > 0)
                _context.PiggybackStandaloneBellies.RemoveRange(staleStandalones);

            var staleOptOuts = await _context.BellyAutoGroupOptOuts
                .Where(row => row.ScheduleDate == request.ScheduleDate &&
                    ((row.BellyScheduleId.HasValue && row.BellyScheduleId.Value == bellyUnit.Schedule.Id) ||
                     (row.BellyOrderId == bellyOrder.Id && row.BellyUnitIndex == bellyUnit.OrderUnitIndex)))
                .ToListAsync();
            if (staleOptOuts.Count > 0)
                _context.BellyAutoGroupOptOuts.RemoveRange(staleOptOuts);

            var matchTypeName = sync.MatchType == PiggybackMatchType.HostExact ? "HostExact" : "HostEarly";
            var link = new PiggybackPoleLink
            {
                BranchId = branch.Id,
                ScheduleDate = request.ScheduleDate,
                HostOrderId = hostOrder.Id,
                HostHeadIndex = hostUnit.OrderUnitIndex,
                HostOrderItemId = hostUnit.Item.Id,
                HostScheduleId = hostUnit.Schedule.Id,
                BellyOrderId = bellyOrder.Id,
                BellyUnitIndex = bellyUnit.OrderUnitIndex,
                BellyOrderItemId = bellyUnit.Item.Id,
                BellyScheduleId = bellyUnit.Schedule.Id,
                PoleLabel = "POLE A",
                MatchType = matchTypeName,
                SyncedTahiTime = sync.SyncedTahiTime,
                SyncedSalangTime = sync.SyncedSalangTime,
                HostShiftMinutes = sync.HostShiftMinutes,
                BellyShiftMinutes = sync.BellyShiftMinutes,
                BellyPullOffTime = sync.BellyPullOffTime,
                OriginalHostTahiTime = hostUnit.Schedule.TahiStartTime,
                OriginalHostSalangTime = hostUnit.Schedule.SalangStartTime,
                OriginalHostIsManualOverride = hostUnit.Schedule.IsManualOverride,
                OriginalBellyTahiTime = bellyUnit.Schedule.TahiStartTime,
                OriginalBellySalangTime = bellyUnit.Schedule.SalangStartTime,
                OriginalBellyIsManualOverride = bellyUnit.Schedule.IsManualOverride,
                CreatedBy = CurrentUser,
                CreatedAt = DateTime.UtcNow
            };

            hostUnit.Schedule.TahiStartTime = sync.SyncedTahiTime;
            hostUnit.Schedule.SalangStartTime = sync.SyncedSalangTime;
            if (sync.MatchType == PiggybackMatchType.HostEarly)
                hostUnit.Schedule.IsManualOverride = true;

            bellyUnit.Schedule.TahiStartTime = sync.SyncedTahiTime;
            bellyUnit.Schedule.SalangStartTime = sync.SyncedSalangTime;

            _context.PiggybackPoleLinks.Add(link);
            await ResequencePoleLabelsAsync(request.ScheduleDate, branch.Id, persist: false);

            var actor = CurrentUser;
            var auditMessage = $"Locked {link.PoleLabel} ({matchTypeName}): Host Head {hostUnit.OrderUnitIndex} (#{hostOrder.OrderReference} {hostUnit.Category.Name}) + Belly Unit {bellyUnit.OrderUnitIndex} (#{bellyOrder.OrderReference} {bellyUnit.Category.Name}). Synced Tahi {sync.SyncedTahiTime:h:mm tt}, Synced Salang {sync.SyncedSalangTime:h:mm tt}, Pull Belly {sync.BellyPullOffTime:h:mm tt}.";
            AddPoleAuditLog(hostOrder.Id, "Steel Pole Paired", auditMessage, actor);
            if (bellyOrder.Id != hostOrder.Id)
                AddPoleAuditLog(bellyOrder.Id, "Steel Pole Paired", auditMessage, actor);

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return new PiggybackPoleLinkDto(
                link.Id,
                link.ScheduleDate,
                link.BranchId,
                link.PoleLabel,
                link.MatchType,
                link.HostOrderId,
                link.HostHeadIndex,
                hostUnit.Schedule.Id,
                hostOrder.OrderReference,
                hostOrder.CustomerName,
                hostUnit.Category.Name,
                null,
                link.BellyOrderId,
                link.BellyUnitIndex,
                bellyUnit.Schedule.Id,
                bellyOrder.OrderReference,
                bellyOrder.CustomerName,
                bellyUnit.Category.Name,
                null,
                link.SyncedTahiTime,
                link.SyncedSalangTime,
                link.HostShiftMinutes,
                link.BellyShiftMinutes,
                link.BellyPullOffTime,
                link.OriginalHostTahiTime,
                link.OriginalHostSalangTime,
                link.OriginalBellyTahiTime,
                link.OriginalBellySalangTime,
                link.OriginalHostIsManualOverride,
                link.OriginalBellyIsManualOverride);
        }

        public async Task<BellyPoleGroupDto> UpsertBellyPoleGroupAsync(UpsertBellyPoleGroupRequest request, bool isOwner)
        {
            if (request.ScheduleDate == default)
                throw new ArgumentException("A valid schedule date is required.");
            if (request.Members == null || request.Members.Count < 2)
                throw new ArgumentException("A Belly-Only Steel Pole group requires at least 2 bellies.");
            if (request.Members.Count > 4)
                throw new ArgumentException("At most 4 bellies can share a Belly-Only Steel Pole.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            BellyPoleGroup? existingGroup = null;
            if (request.GroupId.HasValue)
            {
                existingGroup = await _context.BellyPoleGroups
                    .Include(group => group.Members)
                    .FirstOrDefaultAsync(group => group.Id == request.GroupId.Value)
                    ?? throw new KeyNotFoundException($"Belly steel pole group #{request.GroupId.Value} was not found.");
                if (existingGroup.ScheduleDate != request.ScheduleDate)
                    throw new ArgumentException("Existing belly pole group does not belong to the requested schedule date.");
            }

            var lockOrderIds = request.Members.Select(m => m.OrderId)
                .Concat(existingGroup?.Members.Select(m => m.BellyOrderId) ?? Array.Empty<int>())
                .Distinct()
                .OrderBy(id => id).ToArray();
            foreach (var orderId in lockOrderIds)
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var ordersById = await LoadOrdersWithRoastsAsync(lockOrderIds);
            foreach (var orderId in lockOrderIds)
                if (!ordersById.ContainsKey(orderId))
                    throw new KeyNotFoundException($"Order #{orderId} was not found.");

            var resolvedUnits = new List<(Order Order, OrderedRoastUnit Unit)>(request.Members.Count);
            var seenScheduleIds = new HashSet<int>();
            string? branchCode = null;
            foreach (var memberReq in request.Members)
            {
                var order = ordersById[memberReq.OrderId];
                ValidateOrderForScheduleDate(order, request.ScheduleDate, "Belly");
                branchCode ??= order.KitchenBranch;
                if (!string.Equals(branchCode, order.KitchenBranch, StringComparison.OrdinalIgnoreCase))
                    throw new ArgumentException("All bellies on a steel pole must belong to the same roasting branch.");

                var bellyUnits = ExtractOrderedRoastUnits(order, isBelly: true);
                var bellyUnit = ResolveUnit(bellyUnits, memberReq.UnitIndex, memberReq.ScheduleId, "Belly unit");
                if (!IsBellyCategory(bellyUnit.Category.Name))
                    throw new ArgumentException($"Selected item '{bellyUnit.Category.Name}' is not a Lechon Belly.");
                if (!seenScheduleIds.Add(bellyUnit.Schedule.Id))
                    throw new ArgumentException("Duplicate belly units cannot be placed on the same steel pole.");
                resolvedUnits.Add((order, bellyUnit));
            }
            if (resolvedUnits.Select(entry => PeakWave(entry.Order)?.Day).Distinct().Count() > 1)
                throw new ArgumentException("Bellies sharing a steel pole must belong to the same roasting date.");

            var branch = await _context.KitchenBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Code == branchCode)
                ?? await _context.KitchenBranches.AsNoTracking().OrderByDescending(b => b.IsDefault).FirstOrDefaultAsync()
                ?? throw new ArgumentException("Kitchen branch configuration was not found.");

            var safeLimit = Math.Clamp(branch.SafeBelliesPerPit, 2, 4);
            var maxSqueeze = Math.Max(safeLimit, Math.Clamp(branch.MaxSqueezeBelliesPerPit, 2, 4));
            if (resolvedUnits.Count > maxSqueeze)
                throw new ArgumentException($"At most {maxSqueeze} bellies can share a Belly-Only Steel Pole.");
            if (!isOwner && (resolvedUnits.Count > safeLimit || resolvedUnits.Count == 4))
                throw new UnauthorizedAccessException($"Adding a 4th belly onto a steel pole ({resolvedUnits.Count}/{maxSqueeze} squeeze) is strictly Owner-only.");

            var unitScheduleIds = resolvedUnits.Select(x => x.Unit.Schedule.Id).ToHashSet();
            var unitKeySet = resolvedUnits.Select(x => (x.Order.Id, x.Unit.OrderUnitIndex)).ToHashSet();
            if (branch.PeakOvenEnabled && resolvedUnits.Any(entry =>
                PeakWave(entry.Order).HasValue && entry.Unit.Schedule.CookingStationOverride == "Oven"))
                throw new ArgumentException("Move Oven bellies to Charcoal before locking them onto a steel pole.");

            var dayLinks = await _context.PiggybackPoleLinks
                .AsNoTracking()
                .Where(link => link.ScheduleDate == request.ScheduleDate &&
                    (lockOrderIds.Contains(link.BellyOrderId) ||
                     (link.BellyScheduleId.HasValue && unitScheduleIds.Contains(link.BellyScheduleId.Value))))
                .ToListAsync();
            var conflictingPiggyback = dayLinks.FirstOrDefault(link =>
                (link.BellyScheduleId.HasValue && unitScheduleIds.Contains(link.BellyScheduleId.Value)) ||
                unitKeySet.Contains((link.BellyOrderId, link.BellyUnitIndex)));
            if (conflictingPiggyback != null)
                throw new InvalidOperationException($"A selected belly is already locked onto ≤M host {conflictingPiggyback.PoleLabel}. Unlink it first.");

            var existingGroupId = existingGroup?.Id;
            var dayGroupMembers = await _context.BellyPoleGroupMembers
                .AsNoTracking()
                .Include(m => m.Group)
                .Where(m => m.Group != null && m.Group.ScheduleDate == request.ScheduleDate &&
                    (lockOrderIds.Contains(m.BellyOrderId) ||
                     (m.BellyScheduleId.HasValue && unitScheduleIds.Contains(m.BellyScheduleId.Value))))
                .ToListAsync();
            var otherGroupConflict = dayGroupMembers.FirstOrDefault(m =>
                (!existingGroupId.HasValue || m.GroupId != existingGroupId.Value) &&
                ((m.BellyScheduleId.HasValue && unitScheduleIds.Contains(m.BellyScheduleId.Value)) ||
                 unitKeySet.Contains((m.BellyOrderId, m.BellyUnitIndex))));
            if (otherGroupConflict != null)
                throw new InvalidOperationException($"A selected belly is already locked onto {otherGroupConflict.Group!.PoleLabel}. Unlink it first.");

            if (existingGroup != null)
            {
                if (existingGroup.BranchId != branch.Id)
                    throw new ArgumentException("Cannot mix bellies across different roasting branches.");

                foreach (var oldMember in existingGroup.Members.ToList())
                {
                    var oldOrder = ordersById.GetValueOrDefault(oldMember.BellyOrderId);
                    var oldSchedule = oldOrder != null
                        ? FindOrderSchedule(oldOrder, isBelly: true, oldMember.BellyScheduleId, oldMember.BellyUnitIndex)
                        : null;
                    if (oldSchedule != null)
                        RestoreBellyMemberSchedule(oldSchedule, oldMember);
                }
            }

            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime);
            var windows = resolvedUnits
                .Select((entry, index) => new KitchenPiggybackMatcher.BellyPoleWindow(
                    entry.Unit.Schedule.TahiStartTime,
                    entry.Unit.Schedule.SalangStartTime,
                    entry.Order.RiderDepartureTime ?? entry.Order.TargetDeliveryTime ?? entry.Unit.Schedule.SalangStartTime,
                    index,
                    entry.Order.CapacityOverrideApproved || entry.Unit.Schedule.IsManualOverride))
                .ToList();
            var sync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(windows, earliestTime, maxSqueeze);
            if (!sync.IsValid)
                throw new ArgumentException(sync.ErrorMessage ?? "Selected bellies cannot share a steel pole.");

            var staleStandalones = await _context.PiggybackStandaloneBellies
                .Where(row => row.ScheduleDate == request.ScheduleDate &&
                    (row.BellyScheduleId.HasValue && unitScheduleIds.Contains(row.BellyScheduleId.Value)))
                .ToListAsync();
            if (staleStandalones.Count > 0)
                _context.PiggybackStandaloneBellies.RemoveRange(staleStandalones);

            var staleOptOuts = await _context.BellyAutoGroupOptOuts
                .Where(row => row.ScheduleDate == request.ScheduleDate &&
                    (row.BellyScheduleId.HasValue && unitScheduleIds.Contains(row.BellyScheduleId.Value)))
                .ToListAsync();
            if (staleOptOuts.Count > 0)
                _context.BellyAutoGroupOptOuts.RemoveRange(staleOptOuts);

            var group = existingGroup ?? new BellyPoleGroup
            {
                BranchId = branch.Id,
                ScheduleDate = request.ScheduleDate,
                PoleLabel = "POLE A",
                CreatedBy = CurrentUser,
                CreatedAt = DateTime.UtcNow
            };
            group.SyncedTahiTime = sync.SyncedTahiTime;
            group.SyncedSalangTime = sync.SyncedSalangTime;
            group.IsSqueeze = resolvedUnits.Count > safeLimit;

            if (existingGroup == null)
            {
                _context.BellyPoleGroups.Add(group);
            }
            var retainedMembers = group.Members.ToDictionary(member => (member.BellyOrderId, member.BellyUnitIndex));
            foreach (var (key, member) in retainedMembers)
            {
                if (unitKeySet.Contains(key)) continue;
                group.Members.Remove(member);
                _context.BellyPoleGroupMembers.Remove(member);
            }

            var actor = CurrentUser;
            for (var i = 0; i < resolvedUnits.Count; i++)
            {
                var (order, unit) = resolvedUnits[i];
                var memberSync = sync.Members[i];
                var key = (order.Id, unit.OrderUnitIndex);
                if (!retainedMembers.TryGetValue(key, out var entity))
                {
                    entity = new BellyPoleGroupMember
                    {
                        ScheduleDate = request.ScheduleDate,
                        BellyOrderId = order.Id,
                        BellyUnitIndex = unit.OrderUnitIndex
                    };
                    group.Members.Add(entity);
                }
                entity.BellyOrderItemId = unit.Item.Id;
                entity.BellyScheduleId = unit.Schedule.Id;
                entity.OriginalBellyTahiTime = unit.Schedule.TahiStartTime;
                entity.OriginalBellySalangTime = unit.Schedule.SalangStartTime;
                entity.OriginalBellyIsManualOverride = unit.Schedule.IsManualOverride;
                entity.BellyShiftMinutes = memberSync.ShiftMinutes;

                unit.Schedule.TahiStartTime = memberSync.SyncedTahiTime;
                unit.Schedule.SalangStartTime = memberSync.SyncedSalangTime;
            }

            await ResequencePoleLabelsAsync(request.ScheduleDate, branch.Id, persist: false);

            var memberSummary = string.Join(" + ", resolvedUnits.Select(u =>
                $"#{u.Order.OrderReference} Belly {u.Unit.OrderUnitIndex} ({u.Unit.Category.Name})"));
            var actionLabel = existingGroup == null ? "Belly Pole Grouped" : "Belly Pole Updated";
            var squeezeTag = group.IsSqueeze ? $" [{resolvedUnits.Count}/{maxSqueeze} OWNER SQUEEZE]" : $" [{resolvedUnits.Count}/{safeLimit}]";
            var auditMsg = $"Locked {group.PoleLabel} Belly-Only Pole{squeezeTag}: {memberSummary}. Synced Tahi {group.SyncedTahiTime:h:mm tt}, Synced Salang {group.SyncedSalangTime:h:mm tt}.";
            foreach (var order in resolvedUnits.Select(x => x.Order).DistinctBy(o => o.Id))
                AddPoleAuditLog(order.Id, actionLabel, auditMsg, actor);

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return BuildBellyPoleGroupDto(group, resolvedUnits, maxAllowed: maxSqueeze, safeLimit: safeLimit);
        }

        public async Task<bool> DeleteBellyPoleGroupAsync(int groupId, bool optOutAutoGroup = true)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            var group = await _context.BellyPoleGroups
                .Include(g => g.Members)
                .FirstOrDefaultAsync(g => g.Id == groupId);
            if (group == null)
                return false;

            var orderIds = group.Members.Select(m => m.BellyOrderId).Distinct().OrderBy(id => id).ToArray();
            foreach (var orderId in orderIds)
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var ordersById = await LoadOrdersWithRoastsAsync(orderIds);

            var removedPoleLabel = group.PoleLabel;
            var scheduleDate = group.ScheduleDate;
            var branchId = group.BranchId;
            var actor = CurrentUser;
            var scheduleIds = group.Members.Where(member => member.BellyScheduleId.HasValue)
                .Select(member => member.BellyScheduleId!.Value).ToArray();
            var optOutRows = optOutAutoGroup
                ? await LoadBellyAutoGroupOptOutsAsync(scheduleDate, orderIds, scheduleIds)
                : [];

            foreach (var member in group.Members)
            {
                if (ordersById.TryGetValue(member.BellyOrderId, out var order))
                {
                    var schedule = FindOrderSchedule(order, isBelly: true, member.BellyScheduleId, member.BellyUnitIndex);
                    if (schedule != null)
                        RestoreBellyMemberSchedule(schedule, member);
                }

                if (optOutAutoGroup)
                {
                    var existing = optOutRows.FirstOrDefault(row =>
                        MatchesBellyUnit(row, member.BellyOrderId, member.BellyUnitIndex, member.BellyScheduleId));
                    SetBellyAutoGroupOptOutRow(existing, branchId, scheduleDate, member.BellyOrderId,
                        member.BellyUnitIndex, member.BellyOrderItemId, member.BellyScheduleId, actor);
                }
            }

            _context.BellyPoleGroups.Remove(group);
            await ResequencePoleLabelsAsync(scheduleDate, branchId, persist: false);

            var memberRefs = string.Join(", ", group.Members.Select(m =>
                $"#{(ordersById.TryGetValue(m.BellyOrderId, out var ord) ? ord.OrderReference : m.BellyOrderId.ToString())} Belly {m.BellyUnitIndex}"));
            var msg = $"Ungrouped {removedPoleLabel} Belly-Only Pole ({memberRefs}) and restored original Tahi/Salang times.";
            foreach (var order in ordersById.Values)
                AddPoleAuditLog(order.Id, "Belly Pole Ungrouped", msg, actor);

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return true;
        }

        public async Task<bool> RemoveBellyFromPoleGroupAsync(int groupId, int bellyOrderId, int bellyUnitIndex, bool optOutAutoGroup = true)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            var group = await _context.BellyPoleGroups
                .Include(g => g.Members)
                .FirstOrDefaultAsync(g => g.Id == groupId);
            if (group == null)
                return false;

            var targetMember = group.Members.FirstOrDefault(m => m.BellyOrderId == bellyOrderId && m.BellyUnitIndex == bellyUnitIndex);
            if (targetMember == null)
                return false;

            var orderIds = group.Members.Select(m => m.BellyOrderId).Distinct().OrderBy(id => id).ToArray();
            foreach (var orderId in orderIds)
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var ordersById = await LoadOrdersWithRoastsAsync(orderIds);

            await DetachBellyFromGroupAsync(
                group,
                bellyOrderId,
                bellyUnitIndex,
                targetMember.BellyScheduleId,
                reason: $"Unlinked Belly Unit {bellyUnitIndex} from {group.PoleLabel}",
                optOutAutoGroup: optOutAutoGroup,
                loadedOrders: ordersById);
            await ResequencePoleLabelsAsync(group.ScheduleDate, group.BranchId, persist: false);

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return true;
        }

        public async Task<bool> SetBellyAutoGroupOptOutAsync(SetBellyAutoGroupOptOutRequest request)
        {
            if (request.ScheduleDate == default)
                throw new ArgumentException("A valid schedule date is required.");

            var requestedUnits = (request.Units is { Count: > 0 }
                ? request.Units
                : [new BellyUnitRef(request.BellyOrderId, request.BellyUnitIndex, request.BellyScheduleId)])
                .ToList();
            if (requestedUnits.Count == 0)
                throw new ArgumentException("At least one belly unit must be specified.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            var orderIds = requestedUnits.Select(unit => unit.OrderId).Distinct().OrderBy(id => id).ToArray();
            foreach (var orderId in orderIds)
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var ordersById = await LoadOrdersWithRoastsAsync(orderIds);
            var branches = await _context.KitchenBranches.AsNoTracking()
                .OrderByDescending(branch => branch.IsDefault).ToListAsync();
            var defaultBranch = branches.FirstOrDefault()
                ?? throw new ArgumentException("Kitchen branch configuration was not found.");
            var branchesByCode = branches.ToDictionary(branch => branch.Code, StringComparer.OrdinalIgnoreCase);
            var resolved = requestedUnits.Select(requested =>
            {
                var order = ordersById.GetValueOrDefault(requested.OrderId)
                    ?? throw new KeyNotFoundException($"Belly order #{requested.OrderId} was not found.");
                ValidateOrderForScheduleDate(order, request.ScheduleDate, "Belly");
                var unit = ResolveUnit(ExtractOrderedRoastUnits(order, isBelly: true),
                    requested.UnitIndex, requested.ScheduleId, "Belly unit");
                return (Order: order, Unit: unit);
            }).DistinctBy(entry => entry.Unit.Schedule.Id).ToList();

            var scheduleIds = resolved.Select(entry => entry.Unit.Schedule.Id).ToArray();
            var unitKeys = resolved.Select(entry => (entry.Order.Id, entry.Unit.OrderUnitIndex)).ToHashSet();
            var lockedLinks = await _context.PiggybackPoleLinks.AsNoTracking()
                .Where(link => link.ScheduleDate == request.ScheduleDate && (orderIds.Contains(link.BellyOrderId) ||
                    (link.BellyScheduleId.HasValue && scheduleIds.Contains(link.BellyScheduleId.Value))))
                .Select(link => new { link.BellyOrderId, link.BellyUnitIndex, link.BellyScheduleId })
                .ToListAsync();
            if (lockedLinks.Any(link => unitKeys.Contains((link.BellyOrderId, link.BellyUnitIndex)) ||
                    (link.BellyScheduleId.HasValue && scheduleIds.Contains(link.BellyScheduleId.Value))))
                throw new InvalidOperationException("This belly is currently locked onto a ≤M steel pole. Unlink it first.");

            var lockedMembers = await _context.BellyPoleGroupMembers.AsNoTracking()
                .Where(member => member.Group != null && member.Group.ScheduleDate == request.ScheduleDate &&
                    (orderIds.Contains(member.BellyOrderId) ||
                     (member.BellyScheduleId.HasValue && scheduleIds.Contains(member.BellyScheduleId.Value))))
                .Select(member => new { member.BellyOrderId, member.BellyUnitIndex, member.BellyScheduleId })
                .ToListAsync();
            if (lockedMembers.Any(member => unitKeys.Contains((member.BellyOrderId, member.BellyUnitIndex)) ||
                    (member.BellyScheduleId.HasValue && scheduleIds.Contains(member.BellyScheduleId.Value))))
                throw new InvalidOperationException("This belly is currently locked onto a Belly-Only steel pole. Unlink it first.");

            var optOutRows = await LoadBellyAutoGroupOptOutsAsync(request.ScheduleDate, orderIds, scheduleIds);
            var actor = CurrentUser;
            foreach (var (order, unit) in resolved)
            {
                var existing = optOutRows.Where(row => MatchesBellyUnit(row, order.Id, unit.OrderUnitIndex, unit.Schedule.Id)).ToList();
                if (request.IsOptedOut)
                {
                    var branch = branchesByCode.GetValueOrDefault(order.KitchenBranch) ?? defaultBranch;
                    SetBellyAutoGroupOptOutRow(existing.FirstOrDefault(), branch.Id, request.ScheduleDate, order.Id,
                        unit.OrderUnitIndex, unit.Item.Id, unit.Schedule.Id, actor);
                    AddPoleAuditLog(order.Id, "Belly Auto-Grouping Opt-Out",
                        $"Marked Belly Unit {unit.OrderUnitIndex} (#{order.OrderReference} {unit.Category.Name}) ungrouped (opted out of auto belly pole).",
                        actor);
                }
                else if (existing.Count > 0)
                {
                    _context.BellyAutoGroupOptOuts.RemoveRange(existing);
                    AddPoleAuditLog(order.Id, "Belly Auto-Grouping Re-enabled",
                        $"Re-enabled automatic Belly-Only steel-pole grouping for Belly Unit {unit.OrderUnitIndex} (#{order.OrderReference} {unit.Category.Name}).",
                        actor);
                }
            }

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return request.IsOptedOut;
        }

        public async Task<bool> DeletePiggybackPoleLinkAsync(int linkId)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            var link = await _context.PiggybackPoleLinks.FirstOrDefaultAsync(l => l.Id == linkId);
            if (link == null)
                return false;

            var orderIds = new[] { link.HostOrderId, link.BellyOrderId }.Distinct().OrderBy(id => id).ToArray();
            foreach (var orderId in orderIds)
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var ordersById = await LoadOrdersWithRoastsAsync(orderIds);
            var hostOrder = ordersById.GetValueOrDefault(link.HostOrderId);
            var bellyOrder = ordersById.GetValueOrDefault(link.BellyOrderId);

            if (hostOrder != null)
            {
                var hostSchedule = FindOrderSchedule(hostOrder, isBelly: false, link.HostScheduleId, link.HostHeadIndex);
                if (hostSchedule != null)
                    RestoreHostSchedule(hostSchedule, link);
            }

            if (bellyOrder != null)
            {
                var bellySchedule = FindOrderSchedule(bellyOrder, isBelly: true, link.BellyScheduleId, link.BellyUnitIndex);
                if (bellySchedule != null)
                    RestoreBellySchedule(bellySchedule, link);
            }

            var removedPoleLabel = link.PoleLabel;
            var scheduleDate = link.ScheduleDate;
            var branchId = link.BranchId;
            var hostOrderId = link.HostOrderId;
            var bellyOrderId = link.BellyOrderId;

            _context.PiggybackPoleLinks.Remove(link);
            await ResequencePoleLabelsAsync(scheduleDate, branchId, persist: false);

            var actor = CurrentUser;
            var hostRef = hostOrder?.OrderReference ?? $"Order #{hostOrderId}";
            var bellyRef = bellyOrder?.OrderReference ?? $"Order #{bellyOrderId}";
            var message = $"Unlinked {removedPoleLabel} (#{hostRef} Head {link.HostHeadIndex} + #{bellyRef} Belly {link.BellyUnitIndex}) and restored original Tahi/Salang times.";
            if (hostOrder != null)
                AddPoleAuditLog(hostOrder.Id, "Steel Pole Unlinked", message, actor);
            if (bellyOrder != null && bellyOrder.Id != hostOrderId)
                AddPoleAuditLog(bellyOrder.Id, "Steel Pole Unlinked", message, actor);

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return true;
        }

        public async Task<bool> SetStandaloneBellyAsync(SetPiggybackStandaloneRequest request)
        {
            if (request.ScheduleDate == default)
                throw new ArgumentException("A valid schedule date is required.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            await SplitRiderSchema.LockOrderAsync(_context, request.BellyOrderId);

            var bellyOrder = await LoadOrderWithRoastsAsync(request.BellyOrderId)
                ?? throw new KeyNotFoundException($"Belly order #{request.BellyOrderId} was not found.");
            ValidateOrderForScheduleDate(bellyOrder, request.ScheduleDate, "Belly");

            var branch = await _context.KitchenBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Code == bellyOrder.KitchenBranch)
                ?? await _context.KitchenBranches.AsNoTracking().OrderByDescending(b => b.IsDefault).FirstOrDefaultAsync()
                ?? throw new ArgumentException("Kitchen branch configuration was not found.");

            var bellyUnits = ExtractOrderedRoastUnits(bellyOrder, isBelly: true);
            var bellyUnit = ResolveUnit(bellyUnits, request.BellyUnitIndex, request.BellyScheduleId, "Belly unit");

            var lockedLink = await _context.PiggybackPoleLinks.AnyAsync(link =>
                link.ScheduleDate == request.ScheduleDate &&
                ((link.BellyScheduleId.HasValue && link.BellyScheduleId.Value == bellyUnit.Schedule.Id) ||
                 (link.BellyOrderId == bellyOrder.Id && link.BellyUnitIndex == bellyUnit.OrderUnitIndex)));
            if (lockedLink)
                throw new InvalidOperationException("This belly is currently locked onto a steel pole. Unlink the pole first before changing standalone status.");

            var existing = await _context.PiggybackStandaloneBellies
                .Where(row => row.ScheduleDate == request.ScheduleDate &&
                    ((row.BellyScheduleId.HasValue && row.BellyScheduleId.Value == bellyUnit.Schedule.Id) ||
                     (row.BellyOrderId == bellyOrder.Id && row.BellyUnitIndex == bellyUnit.OrderUnitIndex)))
                .ToListAsync();

            if (request.IsStandalone)
            {
                if (existing.Count == 0)
                {
                    _context.PiggybackStandaloneBellies.Add(new PiggybackStandaloneBelly
                    {
                        BranchId = branch.Id,
                        ScheduleDate = request.ScheduleDate,
                        BellyOrderId = bellyOrder.Id,
                        BellyUnitIndex = bellyUnit.OrderUnitIndex,
                        BellyOrderItemId = bellyUnit.Item.Id,
                        BellyScheduleId = bellyUnit.Schedule.Id,
                        CreatedBy = CurrentUser,
                        CreatedAt = DateTime.UtcNow
                    });
                }
                else
                {
                    existing[0].BranchId = branch.Id;
                    existing[0].BellyOrderItemId = bellyUnit.Item.Id;
                    existing[0].BellyScheduleId = bellyUnit.Schedule.Id;
                }
                AddPoleAuditLog(bellyOrder.Id, "Standalone Belly Updated",
                    $"Marked Belly Unit {bellyUnit.OrderUnitIndex} (#{bellyOrder.OrderReference} {bellyUnit.Category.Name}) as Standalone Belly Pole.",
                    CurrentUser);
            }
            else if (existing.Count > 0)
            {
                _context.PiggybackStandaloneBellies.RemoveRange(existing);
                AddPoleAuditLog(bellyOrder.Id, "Standalone Belly Updated",
                    $"Cleared Standalone Belly Pole flag for Belly Unit {bellyUnit.OrderUnitIndex} (#{bellyOrder.OrderReference} {bellyUnit.Category.Name}).",
                    CurrentUser);
            }

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return request.IsStandalone;
        }

        public async Task PrepareOrderSchedulesForRescheduleAsync(Order order)
        {
            var links = await _context.PiggybackPoleLinks
                .Where(link => link.HostOrderId == order.Id || link.BellyOrderId == order.Id)
                .ToListAsync();
            foreach (var link in links)
            {
                if (link.HostOrderId == order.Id)
                {
                    var hostSchedule = FindOrderSchedule(order, isBelly: false, link.HostScheduleId, link.HostHeadIndex);
                    if (hostSchedule != null)
                        RestoreHostSchedule(hostSchedule, link);
                }

                if (link.BellyOrderId == order.Id)
                {
                    var bellySchedule = FindOrderSchedule(order, isBelly: true, link.BellyScheduleId, link.BellyUnitIndex);
                    if (bellySchedule != null)
                        RestoreBellySchedule(bellySchedule, link);
                }
            }

            var bellyMembers = await _context.BellyPoleGroupMembers
                .Where(m => m.BellyOrderId == order.Id)
                .ToListAsync();
            foreach (var member in bellyMembers)
            {
                var bellySchedule = FindOrderSchedule(order, isBelly: true, member.BellyScheduleId, member.BellyUnitIndex);
                if (bellySchedule != null)
                    RestoreBellyMemberSchedule(bellySchedule, member);
            }
        }

        public async Task ReconcileOrderPiggybackLinksAsync(int orderId, bool forceUnlink = false)
        {
            var links = await _context.PiggybackPoleLinks
                .Where(link => link.HostOrderId == orderId || link.BellyOrderId == orderId)
                .ToListAsync();
            var standalones = await _context.PiggybackStandaloneBellies
                .Where(row => row.BellyOrderId == orderId)
                .ToListAsync();
            var bellyGroups = await _context.BellyPoleGroups
                .Include(g => g.Members)
                .Where(g => g.Members.Any(m => m.BellyOrderId == orderId))
                .ToListAsync();
            var bellyOptOuts = await _context.BellyAutoGroupOptOuts
                .Where(row => row.BellyOrderId == orderId)
                .ToListAsync();

            if (links.Count == 0 && standalones.Count == 0 && bellyGroups.Count == 0 && bellyOptOuts.Count == 0)
                return;

            var partnerIds = links
                .SelectMany(link => new[] { link.HostOrderId, link.BellyOrderId })
                .Concat(bellyGroups.SelectMany(g => g.Members.Select(m => m.BellyOrderId)))
                .Where(id => id != orderId)
                .Distinct()
                .OrderBy(id => id)
                .ToList();
            foreach (var partnerId in partnerIds)
                await SplitRiderSchema.LockOrderAsync(_context, partnerId);

            var order = await LoadOrderWithRoastsAsync(orderId);
            var touchedBuckets = new HashSet<(DateOnly ScheduleDate, int BranchId)>();

            var isInvalidOrderState = forceUnlink || order == null || order.IsCancelled || order.IsDraft || order.IsTimeTbd || !order.TargetDeliveryTime.HasValue;
            if (isInvalidOrderState)
            {
                if (standalones.Count > 0)
                    _context.PiggybackStandaloneBellies.RemoveRange(standalones);
                if (bellyOptOuts.Count > 0)
                    _context.BellyAutoGroupOptOuts.RemoveRange(bellyOptOuts);

                foreach (var link in links)
                {
                    await UnlinkAndRestorePartnerAsync(link, editedOrderId: orderId,
                        forceUnlink ? "Order cancelled" : "Order moved to draft, Time TBD, or cancelled");
                    touchedBuckets.Add((link.ScheduleDate, link.BranchId));
                }

                foreach (var group in bellyGroups)
                {
                    await RebalanceOrDissolveBellyPoleGroupAsync(
                        group,
                        editedOrder: null,
                        editedOrderId: orderId,
                        currentScheduleDate: null,
                        currentBranch: null,
                        reason: forceUnlink ? "Order cancelled" : "Order moved to draft, Time TBD, or cancelled");
                    touchedBuckets.Add((group.ScheduleDate, group.BranchId));
                }

                await _context.SaveChangesAsync();
                foreach (var bucket in touchedBuckets)
                    await ResequencePoleLabelsAsync(bucket.ScheduleDate, bucket.BranchId);
                return;
            }

            var currentScheduleDate = DateOnly.FromDateTime(order!.TargetDeliveryTime!.Value);
            var branch = await _context.KitchenBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Code == order.KitchenBranch)
                ?? await _context.KitchenBranches.AsNoTracking().OrderByDescending(b => b.IsDefault).FirstOrDefaultAsync();
            var currentBranchId = branch?.Id ?? 1;
            var allowPiggyback = branch?.AllowBellyPiggybackOnSmallMedium ?? true;
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch?.EarliestSalangTime);

            var wholeUnits = ExtractOrderedRoastUnits(order, isBelly: false);
            var bellyUnits = ExtractOrderedRoastUnits(order, isBelly: true);

            foreach (var standalone in standalones)
            {
                var matchedBelly = bellyUnits.FirstOrDefault(u =>
                    (standalone.BellyScheduleId.HasValue && u.Schedule.Id == standalone.BellyScheduleId.Value) ||
                    u.OrderUnitIndex == standalone.BellyUnitIndex);
                if (standalone.ScheduleDate != currentScheduleDate || standalone.BranchId != currentBranchId || matchedBelly == null)
                {
                    _context.PiggybackStandaloneBellies.Remove(standalone);
                }
                else
                {
                    standalone.BellyUnitIndex = matchedBelly.OrderUnitIndex;
                    standalone.BellyOrderItemId = matchedBelly.Item.Id;
                    standalone.BellyScheduleId = matchedBelly.Schedule.Id;
                }
            }

            foreach (var optOut in bellyOptOuts)
            {
                var matchedBelly = bellyUnits.FirstOrDefault(u =>
                    (optOut.BellyScheduleId.HasValue && u.Schedule.Id == optOut.BellyScheduleId.Value) ||
                    u.OrderUnitIndex == optOut.BellyUnitIndex);
                if (optOut.ScheduleDate != currentScheduleDate || optOut.BranchId != currentBranchId || matchedBelly == null)
                {
                    _context.BellyAutoGroupOptOuts.Remove(optOut);
                }
                else
                {
                    optOut.BellyUnitIndex = matchedBelly.OrderUnitIndex;
                    optOut.BellyOrderItemId = matchedBelly.Item.Id;
                    optOut.BellyScheduleId = matchedBelly.Schedule.Id;
                }
            }

            var profilesByCatId = await _context.ProductCookingProfiles
                .AsNoTracking()
                .ToDictionaryAsync(profile => profile.ItemCategoryId);

            foreach (var link in links)
            {
                if (!allowPiggyback || link.ScheduleDate != currentScheduleDate || link.BranchId != currentBranchId)
                {
                    await UnlinkAndRestorePartnerAsync(link, editedOrderId: orderId, "Schedule date, branch, or kitchen policy changed");
                    touchedBuckets.Add((link.ScheduleDate, link.BranchId));
                    continue;
                }

                var hostOrder = link.HostOrderId == orderId ? order : await LoadOrderWithRoastsAsync(link.HostOrderId);
                var bellyOrder = link.BellyOrderId == orderId ? order : await LoadOrderWithRoastsAsync(link.BellyOrderId);
                if (hostOrder == null || bellyOrder == null || hostOrder.IsCancelled || bellyOrder.IsCancelled)
                {
                    await UnlinkAndRestorePartnerAsync(link, editedOrderId: orderId, "Linked order missing or cancelled");
                    touchedBuckets.Add((link.ScheduleDate, link.BranchId));
                    continue;
                }

                var hostUnitList = link.HostOrderId == orderId ? wholeUnits : ExtractOrderedRoastUnits(hostOrder, isBelly: false);
                var bellyUnitList = link.BellyOrderId == orderId ? bellyUnits : ExtractOrderedRoastUnits(bellyOrder, isBelly: true);
                var hostUnit = FindMatchingRoastUnit(hostUnitList, link.HostScheduleId, link.HostHeadIndex);
                var bellyUnit = FindMatchingRoastUnit(bellyUnitList, link.BellyScheduleId, link.BellyUnitIndex);

                if (hostUnit == null || bellyUnit == null ||
                    !KitchenPiggybackMatcher.IsEligibleHostSize(hostUnit.Category.Name) ||
                    !IsBellyCategory(bellyUnit.Category.Name))
                {
                    await UnlinkAndRestorePartnerAsync(link, editedOrderId: orderId, "Order item removed or resized past ≤M host limit");
                    touchedBuckets.Add((link.ScheduleDate, link.BranchId));
                    continue;
                }

                var hostBaseTahi = link.HostOrderId == orderId
                    ? hostUnit.Schedule.TahiStartTime
                    : (link.OriginalHostTahiTime ?? hostUnit.Schedule.TahiStartTime);
                var hostBaseSalang = link.HostOrderId == orderId
                    ? hostUnit.Schedule.SalangStartTime
                    : (link.OriginalHostSalangTime ?? hostUnit.Schedule.SalangStartTime);
                var hostBaseMod = link.HostOrderId == orderId
                    ? hostUnit.Schedule.IsManualOverride
                    : link.OriginalHostIsManualOverride;

                var bellyBaseTahi = link.BellyOrderId == orderId
                    ? bellyUnit.Schedule.TahiStartTime
                    : (link.OriginalBellyTahiTime ?? bellyUnit.Schedule.TahiStartTime);
                var bellyBaseSalang = link.BellyOrderId == orderId
                    ? bellyUnit.Schedule.SalangStartTime
                    : (link.OriginalBellySalangTime ?? bellyUnit.Schedule.SalangStartTime);
                var bellyBaseMod = link.BellyOrderId == orderId
                    ? bellyUnit.Schedule.IsManualOverride
                    : link.OriginalBellyIsManualOverride;

                var bellyCookMinutes = profilesByCatId.TryGetValue(bellyUnit.Category.Id, out var profile)
                    ? profile.SalangDurationMinutes
                    : (bellyUnit.Category.MinimumWeightKg >= 5m ? 135 : 120);
                var sync = KitchenPiggybackMatcher.EvaluateSteelPoleSync(
                    hostBaseTahi, hostBaseSalang, bellyBaseSalang, bellyCookMinutes, earliestTime);

                if (!sync.IsValid)
                {
                    await UnlinkAndRestorePartnerAsync(link, editedOrderId: orderId,
                        sync.ErrorMessage ?? "Schedule gap exceeded ±30 minutes after order edit");
                    touchedBuckets.Add((link.ScheduleDate, link.BranchId));
                    continue;
                }

                link.HostHeadIndex = hostUnit.OrderUnitIndex;
                link.HostOrderItemId = hostUnit.Item.Id;
                link.HostScheduleId = hostUnit.Schedule.Id;
                link.BellyUnitIndex = bellyUnit.OrderUnitIndex;
                link.BellyOrderItemId = bellyUnit.Item.Id;
                link.BellyScheduleId = bellyUnit.Schedule.Id;
                link.OriginalHostTahiTime = hostBaseTahi;
                link.OriginalHostSalangTime = hostBaseSalang;
                link.OriginalHostIsManualOverride = hostBaseMod;
                link.OriginalBellyTahiTime = bellyBaseTahi;
                link.OriginalBellySalangTime = bellyBaseSalang;
                link.OriginalBellyIsManualOverride = bellyBaseMod;
                link.MatchType = sync.MatchType == PiggybackMatchType.HostExact ? "HostExact" : "HostEarly";
                link.SyncedTahiTime = sync.SyncedTahiTime;
                link.SyncedSalangTime = sync.SyncedSalangTime;
                link.HostShiftMinutes = sync.HostShiftMinutes;
                link.BellyShiftMinutes = sync.BellyShiftMinutes;
                link.BellyPullOffTime = sync.BellyPullOffTime;

                hostUnit.Schedule.TahiStartTime = sync.SyncedTahiTime;
                hostUnit.Schedule.SalangStartTime = sync.SyncedSalangTime;
                hostUnit.Schedule.IsManualOverride = hostBaseMod || sync.MatchType == PiggybackMatchType.HostEarly;

                bellyUnit.Schedule.TahiStartTime = sync.SyncedTahiTime;
                bellyUnit.Schedule.SalangStartTime = sync.SyncedSalangTime;
                bellyUnit.Schedule.IsManualOverride = bellyBaseMod;

                touchedBuckets.Add((link.ScheduleDate, link.BranchId));
            }

            foreach (var group in bellyGroups)
            {
                await RebalanceOrDissolveBellyPoleGroupAsync(
                    group,
                    editedOrder: order,
                    editedOrderId: orderId,
                    currentScheduleDate: currentScheduleDate,
                    currentBranch: branch,
                    reason: "Order edited or rescheduled");
                touchedBuckets.Add((group.ScheduleDate, group.BranchId));
            }

            await _context.SaveChangesAsync();
            foreach (var bucket in touchedBuckets)
                await ResequencePoleLabelsAsync(bucket.ScheduleDate, bucket.BranchId);
        }

        private async Task<PiggybackPoleLink?> FindLinkForScheduleAsync(OrderItemSchedule schedule, Order order)
        {
            if (!order.TargetDeliveryTime.HasValue)
                return null;
            var scheduleDate = DateOnly.FromDateTime(order.TargetDeliveryTime.Value);
            return await _context.PiggybackPoleLinks.FirstOrDefaultAsync(link =>
                link.ScheduleDate == scheduleDate &&
                (link.HostScheduleId == schedule.Id || link.BellyScheduleId == schedule.Id));
        }

        private async Task ReconcileSingleScheduleLinkAsync(PiggybackPoleLink link, OrderItemSchedule editedSchedule, Order editedOrder)
        {
            var isHost = link.HostScheduleId == editedSchedule.Id ||
                (link.HostOrderId == editedOrder.Id && !IsBellyCategory((editedSchedule.OrderItem?.FulfilledItemCategory ?? editedSchedule.OrderItem?.ItemCategory)?.Name ?? ""));
            var partnerOrderId = isHost ? link.BellyOrderId : link.HostOrderId;
            if (partnerOrderId != editedOrder.Id)
                await SplitRiderSchema.LockOrderAsync(_context, partnerOrderId);

            var partnerOrder = partnerOrderId == editedOrder.Id
                ? editedOrder
                : await LoadOrderWithRoastsAsync(partnerOrderId);
            var branch = await _context.KitchenBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Code == editedOrder.KitchenBranch)
                ?? await _context.KitchenBranches.AsNoTracking().OrderByDescending(b => b.IsDefault).FirstOrDefaultAsync();

            var editedCat = editedSchedule.OrderItem?.FulfilledItemCategory ?? editedSchedule.OrderItem?.ItemCategory;
            if (partnerOrder == null || editedCat == null || branch == null || !branch.AllowBellyPiggybackOnSmallMedium)
            {
                await UnlinkAndRestorePartnerAsync(link, editedOrder.Id, "Schedule override invalidated steel-pole eligibility");
                await _context.SaveChangesAsync();
                await ResequencePoleLabelsAsync(link.ScheduleDate, link.BranchId);
                return;
            }

            if (isHost && !KitchenPiggybackMatcher.IsEligibleHostSize(editedCat.Name))
            {
                await UnlinkAndRestorePartnerAsync(link, editedOrder.Id, $"Host upgraded to ineligible size '{editedCat.Name}'");
                await _context.SaveChangesAsync();
                await ResequencePoleLabelsAsync(link.ScheduleDate, link.BranchId);
                return;
            }

            var partnerSchedule = FindOrderSchedule(
                partnerOrder,
                isBelly: isHost,
                isHost ? link.BellyScheduleId : link.HostScheduleId,
                isHost ? link.BellyUnitIndex : link.HostHeadIndex);
            var partnerCat = partnerSchedule?.OrderItem?.FulfilledItemCategory ?? partnerSchedule?.OrderItem?.ItemCategory;
            if (partnerSchedule == null || partnerCat == null)
            {
                await UnlinkAndRestorePartnerAsync(link, editedOrder.Id, "Partner roast unit missing");
                await _context.SaveChangesAsync();
                await ResequencePoleLabelsAsync(link.ScheduleDate, link.BranchId);
                return;
            }

            var hostSchedule = isHost ? editedSchedule : partnerSchedule;
            var bellySchedule = isHost ? partnerSchedule : editedSchedule;
            var bellyCat = isHost ? partnerCat : editedCat;

            var hostBaseTahi = isHost ? editedSchedule.TahiStartTime : (link.OriginalHostTahiTime ?? partnerSchedule.TahiStartTime);
            var hostBaseSalang = isHost ? editedSchedule.SalangStartTime : (link.OriginalHostSalangTime ?? partnerSchedule.SalangStartTime);
            var hostBaseMod = isHost ? editedSchedule.IsManualOverride : link.OriginalHostIsManualOverride;
            var bellyBaseTahi = isHost ? (link.OriginalBellyTahiTime ?? partnerSchedule.TahiStartTime) : editedSchedule.TahiStartTime;
            var bellyBaseSalang = isHost ? (link.OriginalBellySalangTime ?? partnerSchedule.SalangStartTime) : editedSchedule.SalangStartTime;
            var bellyBaseMod = isHost ? link.OriginalBellyIsManualOverride : editedSchedule.IsManualOverride;

            var bellyProfile = await _context.ProductCookingProfiles
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.ItemCategoryId == bellyCat.Id);
            var bellyCookMinutes = bellyProfile?.SalangDurationMinutes ?? (bellyCat.MinimumWeightKg >= 5m ? 135 : 120);
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime);
            var sync = KitchenPiggybackMatcher.EvaluateSteelPoleSync(hostBaseTahi, hostBaseSalang, bellyBaseSalang, bellyCookMinutes, earliestTime);

            if (!sync.IsValid)
            {
                await UnlinkAndRestorePartnerAsync(link, editedOrder.Id, sync.ErrorMessage ?? "Schedule override exceeded ±30 minute rule");
                await _context.SaveChangesAsync();
                await ResequencePoleLabelsAsync(link.ScheduleDate, link.BranchId);
                return;
            }

            link.OriginalHostTahiTime = hostBaseTahi;
            link.OriginalHostSalangTime = hostBaseSalang;
            link.OriginalHostIsManualOverride = hostBaseMod;
            link.OriginalBellyTahiTime = bellyBaseTahi;
            link.OriginalBellySalangTime = bellyBaseSalang;
            link.OriginalBellyIsManualOverride = bellyBaseMod;
            link.MatchType = sync.MatchType == PiggybackMatchType.HostExact ? "HostExact" : "HostEarly";
            link.SyncedTahiTime = sync.SyncedTahiTime;
            link.SyncedSalangTime = sync.SyncedSalangTime;
            link.HostShiftMinutes = sync.HostShiftMinutes;
            link.BellyShiftMinutes = sync.BellyShiftMinutes;
            link.BellyPullOffTime = sync.BellyPullOffTime;

            hostSchedule.TahiStartTime = sync.SyncedTahiTime;
            hostSchedule.SalangStartTime = sync.SyncedSalangTime;
            hostSchedule.IsManualOverride = hostBaseMod || sync.MatchType == PiggybackMatchType.HostEarly;
            bellySchedule.TahiStartTime = sync.SyncedTahiTime;
            bellySchedule.SalangStartTime = sync.SyncedSalangTime;
            bellySchedule.IsManualOverride = bellyBaseMod;

            await _context.SaveChangesAsync();
            await ResequencePoleLabelsAsync(link.ScheduleDate, link.BranchId);
        }

        private async Task UnlinkAndRestorePartnerAsync(PiggybackPoleLink link, int editedOrderId, string reason)
        {
            var hostOrder = link.HostOrderId != editedOrderId ? await LoadOrderWithRoastsAsync(link.HostOrderId) : null;
            var bellyOrder = link.BellyOrderId != editedOrderId
                ? (link.BellyOrderId == link.HostOrderId ? hostOrder : await LoadOrderWithRoastsAsync(link.BellyOrderId))
                : null;

            if (hostOrder != null)
            {
                var hostSchedule = FindOrderSchedule(hostOrder, isBelly: false, link.HostScheduleId, link.HostHeadIndex);
                if (hostSchedule != null)
                    RestoreHostSchedule(hostSchedule, link);
            }

            if (bellyOrder != null)
            {
                var bellySchedule = FindOrderSchedule(bellyOrder, isBelly: true, link.BellyScheduleId, link.BellyUnitIndex);
                if (bellySchedule != null)
                    RestoreBellySchedule(bellySchedule, link);
            }

            var message = $"Automatically unlinked {link.PoleLabel} ({reason}). Original partner Tahi/Salang times restored.";
            AddPoleAuditLog(link.HostOrderId, "Steel Pole Unlinked", message, CurrentUser);
            if (link.BellyOrderId != link.HostOrderId)
                AddPoleAuditLog(link.BellyOrderId, "Steel Pole Unlinked", message, CurrentUser);

            _context.PiggybackPoleLinks.Remove(link);
        }

        private async Task ResequencePoleLabelsAsync(DateOnly scheduleDate, int branchId, bool persist = true)
        {
            await _context.PiggybackPoleLinks
                .Where(link => link.ScheduleDate == scheduleDate && link.BranchId == branchId)
                .LoadAsync();
            await _context.BellyPoleGroups
                .Include(group => group.Members)
                .Where(group => group.ScheduleDate == scheduleDate && group.BranchId == branchId)
                .LoadAsync();

            // Local includes new poles and excludes removed ones inside the current transaction.
            var remainingLinks = _context.PiggybackPoleLinks.Local
                .Where(link => link.ScheduleDate == scheduleDate && link.BranchId == branchId);
            var remainingGroups = _context.BellyPoleGroups.Local
                .Where(group => group.ScheduleDate == scheduleDate && group.BranchId == branchId);

            var orderedEntries = remainingLinks
                .Select(link => (
                    Salang: link.SyncedSalangTime,
                    KindRank: 0,
                    OrderId: link.HostOrderId,
                    UnitIndex: link.HostHeadIndex,
                    Id: link.Id,
                    Link: (PiggybackPoleLink?)link,
                    Group: (BellyPoleGroup?)null))
                .Concat(remainingGroups.Select(group =>
                {
                    var firstMember = group.Members
                        .OrderBy(m => m.OriginalBellySalangTime ?? group.SyncedSalangTime)
                        .ThenBy(m => m.BellyOrderId)
                        .ThenBy(m => m.BellyUnitIndex)
                        .FirstOrDefault();
                    return (
                        Salang: group.SyncedSalangTime,
                        KindRank: 1,
                        OrderId: firstMember?.BellyOrderId ?? 0,
                        UnitIndex: firstMember?.BellyUnitIndex ?? 0,
                        Id: group.Id,
                        Link: (PiggybackPoleLink?)null,
                        Group: (BellyPoleGroup?)group);
                }))
                .OrderBy(entry => entry.Salang)
                .ThenBy(entry => entry.KindRank)
                .ThenBy(entry => entry.OrderId)
                .ThenBy(entry => entry.UnitIndex)
                .ThenBy(entry => entry.Id)
                .ToList();

            var changed = false;
            for (var index = 0; index < orderedEntries.Count; index++)
            {
                var expected = KitchenPiggybackMatcher.FormatPoleLabel(index);
                var entry = orderedEntries[index];
                if (entry.Link != null && !string.Equals(entry.Link.PoleLabel, expected, StringComparison.Ordinal))
                {
                    entry.Link.PoleLabel = expected;
                    changed = true;
                }
                else if (entry.Group != null && !string.Equals(entry.Group.PoleLabel, expected, StringComparison.Ordinal))
                {
                    entry.Group.PoleLabel = expected;
                    changed = true;
                }
            }
            if (persist && changed)
                await _context.SaveChangesAsync();
        }

        private async Task<BellyPoleGroup?> FindBellyPoleGroupForScheduleAsync(OrderItemSchedule schedule, Order order)
        {
            if (!order.TargetDeliveryTime.HasValue)
                return null;
            var scheduleDate = DateOnly.FromDateTime(order.TargetDeliveryTime.Value);
            return await _context.BellyPoleGroups
                .Include(group => group.Members)
                .FirstOrDefaultAsync(group =>
                    group.ScheduleDate == scheduleDate &&
                    group.Members.Any(member => member.BellyScheduleId == schedule.Id));
        }

        private async Task ReconcileSingleBellyPoleGroupAsync(BellyPoleGroup group, OrderItemSchedule editedSchedule, Order editedOrder)
        {
            var partnerIds = group.Members
                .Select(m => m.BellyOrderId)
                .Where(id => id != editedOrder.Id)
                .Distinct()
                .OrderBy(id => id);
            foreach (var partnerId in partnerIds)
                await SplitRiderSchema.LockOrderAsync(_context, partnerId);

            var currentScheduleDate = editedOrder.TargetDeliveryTime.HasValue
                ? DateOnly.FromDateTime(editedOrder.TargetDeliveryTime.Value)
                : (DateOnly?)null;
            var branch = await _context.KitchenBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Code == editedOrder.KitchenBranch)
                ?? await _context.KitchenBranches.AsNoTracking().OrderByDescending(b => b.IsDefault).FirstOrDefaultAsync();

            var editedCat = editedSchedule.OrderItem?.FulfilledItemCategory ?? editedSchedule.OrderItem?.ItemCategory;
            if (editedCat == null || !IsBellyCategory(editedCat.Name))
            {
                await RebalanceOrDissolveBellyPoleGroupAsync(
                    group, editedOrder: null, editedOrderId: editedOrder.Id,
                    currentScheduleDate: currentScheduleDate, currentBranch: branch,
                    reason: "Belly item changed to non-belly category");
            }
            else
            {
                await RebalanceOrDissolveBellyPoleGroupAsync(
                    group, editedOrder: editedOrder, editedOrderId: editedOrder.Id,
                    currentScheduleDate: currentScheduleDate, currentBranch: branch,
                    reason: "Schedule override updated Belly-Only pole");
            }

            await _context.SaveChangesAsync();
            await ResequencePoleLabelsAsync(group.ScheduleDate, group.BranchId);
        }

        private async Task DetachBellyFromGroupAsync(
            BellyPoleGroup group,
            int bellyOrderId,
            int bellyUnitIndex,
            int? bellyScheduleId,
            string reason,
            bool optOutAutoGroup,
            Dictionary<int, Order>? loadedOrders = null)
        {
            var ordersById = loadedOrders != null
                ? new Dictionary<int, Order>(loadedOrders)
                : new Dictionary<int, Order>();
            var missingOrderIds = group.Members.Select(member => member.BellyOrderId)
                .Distinct().Where(id => !ordersById.ContainsKey(id)).ToArray();
            if (missingOrderIds.Length > 0)
                foreach (var (id, order) in await LoadOrdersWithRoastsAsync(missingOrderIds))
                    ordersById[id] = order;

            var removedMember = group.Members.FirstOrDefault(m =>
                (bellyScheduleId.HasValue && m.BellyScheduleId == bellyScheduleId.Value) ||
                (m.BellyOrderId == bellyOrderId && m.BellyUnitIndex == bellyUnitIndex));
            if (removedMember == null)
                return;

            if (ordersById.TryGetValue(removedMember.BellyOrderId, out var removedOrder))
            {
                var schedule = FindOrderSchedule(removedOrder, isBelly: true, removedMember.BellyScheduleId, removedMember.BellyUnitIndex);
                if (schedule != null)
                    RestoreBellyMemberSchedule(schedule, removedMember);
            }

            if (optOutAutoGroup)
            {
                await UpsertBellyAutoGroupOptOutRowAsync(
                    group.BranchId,
                    group.ScheduleDate,
                    removedMember.BellyOrderId,
                    removedMember.BellyUnitIndex,
                    removedMember.BellyOrderItemId,
                    removedMember.BellyScheduleId,
                    CurrentUser);
            }

            var remainingMembers = group.Members.Where(m => m != removedMember).ToList();
            if (remainingMembers.Count < 2)
            {
                foreach (var remaining in remainingMembers)
                {
                    if (ordersById.TryGetValue(remaining.BellyOrderId, out var remainingOrder))
                    {
                        var schedule = FindOrderSchedule(remainingOrder, isBelly: true, remaining.BellyScheduleId, remaining.BellyUnitIndex);
                        if (schedule != null)
                            RestoreBellyMemberSchedule(schedule, remaining);
                    }
                    if (optOutAutoGroup && remainingMembers.Count == 1)
                    {
                        AddPoleAuditLog(remaining.BellyOrderId, "Belly Pole Dissolved",
                            $"{group.PoleLabel} Belly-Only Pole dissolved ({reason}) and remaining belly restored to baseline times.",
                            CurrentUser);
                    }
                }

                AddPoleAuditLog(removedMember.BellyOrderId, "Belly Pole Unlinked", reason, CurrentUser);
                _context.BellyPoleGroups.Remove(group);
                return;
            }

            // Re-sync remaining >= 2 members to their baseline times
            var branch = await _context.KitchenBranches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == group.BranchId);
            var safeLimit = Math.Clamp(branch?.SafeBelliesPerPit ?? 3, 2, 4);
            var maxSqueeze = Math.Max(safeLimit, Math.Clamp(branch?.MaxSqueezeBelliesPerPit ?? 4, 2, 4));
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch?.EarliestSalangTime);

            var windows = new List<KitchenPiggybackMatcher.BellyPoleWindow>(remainingMembers.Count);
            var resolvedSchedules = new List<(BellyPoleGroupMember Member, OrderItemSchedule Schedule)>(remainingMembers.Count);
            foreach (var m in remainingMembers)
            {
                if (!ordersById.TryGetValue(m.BellyOrderId, out var mOrder))
                    continue;
                var sched = FindOrderSchedule(mOrder, isBelly: true, m.BellyScheduleId, m.BellyUnitIndex);
                if (sched == null)
                    continue;
                var baseTahi = m.OriginalBellyTahiTime ?? sched.TahiStartTime;
                var baseSalang = m.OriginalBellySalangTime ?? sched.SalangStartTime;
                windows.Add(new KitchenPiggybackMatcher.BellyPoleWindow(
                    baseTahi,
                    baseSalang,
                    mOrder.RiderDepartureTime ?? mOrder.TargetDeliveryTime ?? baseSalang,
                    windows.Count,
                    mOrder.CapacityOverrideApproved || m.OriginalBellyIsManualOverride));
                resolvedSchedules.Add((m, sched));
            }

            var sync = resolvedSchedules.Count >= 2
                ? KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(windows, earliestTime, maxSqueeze)
                : default;

            if (resolvedSchedules.Count < 2 || !sync.IsValid)
            {
                foreach (var (m, sched) in resolvedSchedules)
                    RestoreBellyMemberSchedule(sched, m);
                foreach (var oId in ordersById.Keys)
                    AddPoleAuditLog(oId, "Belly Pole Dissolved", $"{group.PoleLabel} dissolved after {reason}.", CurrentUser);
                _context.BellyPoleGroups.Remove(group);
            }
            else
            {
                group.Members.Remove(removedMember);
                _context.BellyPoleGroupMembers.Remove(removedMember);
                group.SyncedTahiTime = sync.SyncedTahiTime;
                group.SyncedSalangTime = sync.SyncedSalangTime;
                group.IsSqueeze = resolvedSchedules.Count > safeLimit;
                for (var i = 0; i < resolvedSchedules.Count; i++)
                {
                    var (m, sched) = resolvedSchedules[i];
                    var mSync = sync.Members[i];
                    m.BellyShiftMinutes = mSync.ShiftMinutes;
                    sched.TahiStartTime = mSync.SyncedTahiTime;
                    sched.SalangStartTime = mSync.SyncedSalangTime;
                }
                AddPoleAuditLog(removedMember.BellyOrderId, "Belly Pole Unlinked", reason, CurrentUser);
            }
        }

        private async Task RebalanceOrDissolveBellyPoleGroupAsync(
            BellyPoleGroup group,
            Order? editedOrder,
            int editedOrderId,
            DateOnly? currentScheduleDate,
            KitchenBranch? currentBranch,
            string reason)
        {
            var ordersById = new Dictionary<int, Order>();
            if (editedOrder != null)
                ordersById[editedOrderId] = editedOrder;
            foreach (var id in group.Members.Select(m => m.BellyOrderId).Distinct())
            {
                if (!ordersById.ContainsKey(id) && (id != editedOrderId || editedOrder != null))
                {
                    var loaded = await LoadOrderWithRoastsAsync(id);
                    if (loaded != null)
                        ordersById[id] = loaded;
                }
            }

            var safeLimit = Math.Clamp(currentBranch?.SafeBelliesPerPit ?? 3, 2, 4);
            var maxSqueeze = Math.Max(safeLimit, Math.Clamp(currentBranch?.MaxSqueezeBelliesPerPit ?? 4, 2, 4));
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(currentBranch?.EarliestSalangTime);

            var surviving = new List<(BellyPoleGroupMember Member, Order Order, OrderedRoastUnit Unit, DateTime BaseTahi, DateTime BaseSalang, bool BaseMod)>();
            var dropped = new List<BellyPoleGroupMember>();

            foreach (var member in group.Members.ToList())
            {
                if (member.BellyOrderId == editedOrderId &&
                    (editedOrder == null || editedOrder.IsCancelled || editedOrder.IsDraft || editedOrder.IsTimeTbd ||
                     currentScheduleDate != group.ScheduleDate || (currentBranch?.Id ?? group.BranchId) != group.BranchId))
                {
                    dropped.Add(member);
                    continue;
                }

                if (!ordersById.TryGetValue(member.BellyOrderId, out var memberOrder) || memberOrder.IsCancelled || memberOrder.IsDraft || memberOrder.IsTimeTbd)
                {
                    dropped.Add(member);
                    continue;
                }

                var bellyUnits = ExtractOrderedRoastUnits(memberOrder, isBelly: true);
                var unit = FindMatchingRoastUnit(bellyUnits, member.BellyScheduleId, member.BellyUnitIndex);
                if (unit == null || !IsBellyCategory(unit.Category.Name))
                {
                    dropped.Add(member);
                    continue;
                }

                var isEditedMember = member.BellyOrderId == editedOrderId;
                var baseTahi = isEditedMember ? unit.Schedule.TahiStartTime : (member.OriginalBellyTahiTime ?? unit.Schedule.TahiStartTime);
                var baseSalang = isEditedMember ? unit.Schedule.SalangStartTime : (member.OriginalBellySalangTime ?? unit.Schedule.SalangStartTime);
                var baseMod = isEditedMember ? unit.Schedule.IsManualOverride : member.OriginalBellyIsManualOverride;
                surviving.Add((member, memberOrder, unit, baseTahi, baseSalang, baseMod));
            }

            if (surviving.Count >= 2 && surviving.Count <= maxSqueeze)
            {
                var windows = surviving
                    .Select((entry, idx) => new KitchenPiggybackMatcher.BellyPoleWindow(
                        entry.BaseTahi,
                        entry.BaseSalang,
                        entry.Order.RiderDepartureTime ?? entry.Order.TargetDeliveryTime ?? entry.BaseSalang,
                        idx,
                        entry.Order.CapacityOverrideApproved || entry.BaseMod))
                    .ToList();
                var sync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(windows, earliestTime, maxSqueeze);
                if (sync.IsValid)
                {
                    foreach (var d in dropped)
                    {
                        group.Members.Remove(d);
                        _context.BellyPoleGroupMembers.Remove(d);
                    }

                    group.SyncedTahiTime = sync.SyncedTahiTime;
                    group.SyncedSalangTime = sync.SyncedSalangTime;
                    group.IsSqueeze = surviving.Count > safeLimit;

                    for (var i = 0; i < surviving.Count; i++)
                    {
                        var (member, _, unit, baseTahi, baseSalang, baseMod) = surviving[i];
                        var mSync = sync.Members[i];
                        member.BellyUnitIndex = unit.OrderUnitIndex;
                        member.BellyOrderItemId = unit.Item.Id;
                        member.BellyScheduleId = unit.Schedule.Id;
                        member.OriginalBellyTahiTime = baseTahi;
                        member.OriginalBellySalangTime = baseSalang;
                        member.OriginalBellyIsManualOverride = baseMod;
                        member.BellyShiftMinutes = mSync.ShiftMinutes;

                        unit.Schedule.TahiStartTime = mSync.SyncedTahiTime;
                        unit.Schedule.SalangStartTime = mSync.SyncedSalangTime;
                        unit.Schedule.IsManualOverride = baseMod;
                    }
                    return;
                }
            }

            // Otherwise dissolve and restore non-edited partner schedules
            foreach (var entry in surviving)
            {
                if (entry.Member.BellyOrderId != editedOrderId)
                    RestoreBellyMemberSchedule(entry.Unit.Schedule, entry.Member);
            }

            var message = $"Automatically unlinked {group.PoleLabel} Belly-Only Pole ({reason}). Original partner Tahi/Salang times restored.";
            foreach (var orderIdToLog in group.Members.Select(m => m.BellyOrderId).Distinct())
                AddPoleAuditLog(orderIdToLog, "Belly Pole Unlinked", message, CurrentUser);

            _context.BellyPoleGroups.Remove(group);
        }

        private async Task UpsertBellyAutoGroupOptOutRowAsync(
            int branchId,
            DateOnly scheduleDate,
            int bellyOrderId,
            int bellyUnitIndex,
            int? bellyOrderItemId,
            int? bellyScheduleId,
            string actor)
        {
            var existing = await _context.BellyAutoGroupOptOuts.FirstOrDefaultAsync(row =>
                row.ScheduleDate == scheduleDate &&
                ((bellyScheduleId.HasValue && row.BellyScheduleId == bellyScheduleId.Value) ||
                 (row.BellyOrderId == bellyOrderId && row.BellyUnitIndex == bellyUnitIndex)));
            SetBellyAutoGroupOptOutRow(existing, branchId, scheduleDate, bellyOrderId, bellyUnitIndex,
                bellyOrderItemId, bellyScheduleId, actor);
        }

        private Task<List<BellyAutoGroupOptOut>> LoadBellyAutoGroupOptOutsAsync(
            DateOnly date, int[] orderIds, int[] scheduleIds) =>
            _context.BellyAutoGroupOptOuts.Where(row => row.ScheduleDate == date &&
                (orderIds.Contains(row.BellyOrderId) ||
                 (row.BellyScheduleId.HasValue && scheduleIds.Contains(row.BellyScheduleId.Value))))
                .ToListAsync();

        private static bool MatchesBellyUnit(BellyAutoGroupOptOut row, int orderId, int unitIndex, int? scheduleId) =>
            (scheduleId.HasValue && row.BellyScheduleId == scheduleId) ||
            (row.BellyOrderId == orderId && row.BellyUnitIndex == unitIndex);

        private void SetBellyAutoGroupOptOutRow(BellyAutoGroupOptOut? existing, int branchId, DateOnly scheduleDate,
            int bellyOrderId, int bellyUnitIndex, int? bellyOrderItemId, int? bellyScheduleId, string actor)
        {
            if (existing == null)
            {
                _context.BellyAutoGroupOptOuts.Add(new BellyAutoGroupOptOut
                {
                    BranchId = branchId,
                    ScheduleDate = scheduleDate,
                    BellyOrderId = bellyOrderId,
                    BellyUnitIndex = bellyUnitIndex,
                    BellyOrderItemId = bellyOrderItemId,
                    BellyScheduleId = bellyScheduleId,
                    CreatedBy = actor,
                    CreatedAt = DateTime.UtcNow
                });
            }
            else
            {
                existing.BranchId = branchId;
                existing.BellyOrderItemId = bellyOrderItemId;
                existing.BellyScheduleId = bellyScheduleId;
            }
        }

        private static void RestoreBellyMemberSchedule(OrderItemSchedule bellySchedule, BellyPoleGroupMember member)
        {
            if (member.OriginalBellyTahiTime.HasValue)
                bellySchedule.TahiStartTime = member.OriginalBellyTahiTime.Value;
            if (member.OriginalBellySalangTime.HasValue)
                bellySchedule.SalangStartTime = member.OriginalBellySalangTime.Value;
            bellySchedule.IsManualOverride = member.OriginalBellyIsManualOverride;
        }

        private static BellyPoleGroupDto BuildBellyPoleGroupDto(
            BellyPoleGroup group,
            IReadOnlyList<(Order Order, OrderedRoastUnit Unit)> resolvedUnits,
            int maxAllowed,
            int safeLimit)
        {
            var members = group.Members.ToDictionary(member => (member.BellyOrderId, member.BellyUnitIndex));
            var memberDtos = resolvedUnits
                .Select(entry =>
                {
                    var member = members[(entry.Order.Id, entry.Unit.OrderUnitIndex)];
                    return new BellyPoleMemberDto(
                        entry.Order.Id,
                        entry.Unit.OrderUnitIndex,
                        entry.Unit.Schedule.Id,
                        entry.Order.OrderReference,
                        entry.Order.CustomerName,
                        entry.Unit.Category.Name,
                        null,
                        member.OriginalBellyTahiTime ?? entry.Unit.Schedule.TahiStartTime,
                        member.OriginalBellySalangTime ?? entry.Unit.Schedule.SalangStartTime,
                        entry.Order.RiderDepartureTime ?? entry.Order.TargetDeliveryTime ?? entry.Unit.Schedule.SalangStartTime,
                        member.BellyShiftMinutes,
                        member.OriginalBellyIsManualOverride);
                })
                .ToList();

            return new BellyPoleGroupDto(
                GroupKey: $"locked-{group.Id}",
                GroupId: group.Id,
                ScheduleDate: group.ScheduleDate,
                BranchId: group.BranchId,
                PoleLabel: group.PoleLabel,
                IsLocked: true,
                IsSqueeze: group.IsSqueeze,
                MemberCount: memberDtos.Count,
                SafeCapacity: safeLimit,
                MaxSqueezeCapacity: maxAllowed,
                SyncedTahiTime: group.SyncedTahiTime,
                SyncedSalangTime: group.SyncedSalangTime,
                Members: memberDtos);
        }

        private IQueryable<Order> OrdersWithRoasts() =>
            _context.Orders
                .AsSplitQuery()
                .Include(o => o.OrderItems)
                    .ThenInclude(item => item.ItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(item => item.FulfilledItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(item => item.OrderItemSchedules);

        private Task<Order?> LoadOrderWithRoastsAsync(int orderId) =>
            OrdersWithRoasts().FirstOrDefaultAsync(order => order.Id == orderId);

        private Task<Dictionary<int, Order>> LoadOrdersWithRoastsAsync(int[] orderIds) =>
            OrdersWithRoasts().Where(order => orderIds.Contains(order.Id)).ToDictionaryAsync(order => order.Id);

        private static void ValidateOrderForScheduleDate(Order order, DateOnly scheduleDate, string role)
        {
            if (order.IsCancelled)
                throw new ArgumentException($"{role} order #{order.OrderReference} is cancelled.");
            if (order.IsDraft || order.IsTimeTbd || !order.TargetDeliveryTime.HasValue)
                throw new ArgumentException($"{role} order #{order.OrderReference} does not have a confirmed schedule.");
            if (DateOnly.FromDateTime(order.TargetDeliveryTime.Value) != scheduleDate)
                throw new ArgumentException($"{role} order #{order.OrderReference} is not scheduled on {scheduleDate:yyyy-MM-dd}.");
        }

        private static List<OrderedRoastUnit> ExtractOrderedRoastUnits(Order order, bool isBelly)
        {
            var units = new List<OrderedRoastUnit>();
            var runningIndex = 0;
            foreach (var item in order.OrderItems.OrderBy(i => i.Id))
            {
                var effectiveCategory = item.FulfilledItemCategory ?? item.ItemCategory;
                if (effectiveCategory == null || effectiveCategory.MinimumWeightKg <= 0 || item.Quantity <= 0)
                    continue;
                if (IsBellyCategory(effectiveCategory.Name) != isBelly)
                    continue;

                foreach (var schedule in item.OrderItemSchedules.OrderBy(s => s.UnitIndex))
                {
                    if (schedule.UnitIndex >= 1 && schedule.UnitIndex <= item.Quantity)
                    {
                        units.Add(new OrderedRoastUnit(schedule, item, effectiveCategory, ++runningIndex));
                    }
                }
            }
            return units;
        }

        private static OrderedRoastUnit ResolveUnit(
            List<OrderedRoastUnit> units, int requestedIndex, int? scheduleId, string label)
        {
            OrderedRoastUnit? match = null;
            if (scheduleId.HasValue)
                match = units.FirstOrDefault(u => u.Schedule.Id == scheduleId.Value);
            match ??= units.FirstOrDefault(u => u.OrderUnitIndex == requestedIndex);
            return match ?? throw new KeyNotFoundException($"{label} #{requestedIndex} was not found on this order.");
        }

        private static OrderedRoastUnit? FindMatchingRoastUnit(
            List<OrderedRoastUnit> units, int? scheduleId, int orderUnitIndex)
        {
            if (scheduleId.HasValue)
            {
                var byId = units.FirstOrDefault(u => u.Schedule.Id == scheduleId.Value);
                if (byId != null)
                    return byId;
            }
            return units.FirstOrDefault(u => u.OrderUnitIndex == orderUnitIndex);
        }

        private static OrderItemSchedule? FindOrderSchedule(Order order, bool isBelly, int? scheduleId, int orderUnitIndex)
        {
            if (scheduleId.HasValue)
            {
                var byId = order.OrderItems
                    .SelectMany(item => item.OrderItemSchedules)
                    .FirstOrDefault(s => s.Id == scheduleId.Value);
                if (byId != null)
                    return byId;
            }
            return FindMatchingRoastUnit(ExtractOrderedRoastUnits(order, isBelly), scheduleId, orderUnitIndex)?.Schedule;
        }

        private static void RestoreHostSchedule(OrderItemSchedule hostSchedule, PiggybackPoleLink link)
        {
            if (link.OriginalHostTahiTime.HasValue)
                hostSchedule.TahiStartTime = link.OriginalHostTahiTime.Value;
            if (link.OriginalHostSalangTime.HasValue)
                hostSchedule.SalangStartTime = link.OriginalHostSalangTime.Value;
            hostSchedule.IsManualOverride = link.OriginalHostIsManualOverride;
        }

        private static void RestoreBellySchedule(OrderItemSchedule bellySchedule, PiggybackPoleLink link)
        {
            if (link.OriginalBellyTahiTime.HasValue)
                bellySchedule.TahiStartTime = link.OriginalBellyTahiTime.Value;
            if (link.OriginalBellySalangTime.HasValue)
                bellySchedule.SalangStartTime = link.OriginalBellySalangTime.Value;
            bellySchedule.IsManualOverride = link.OriginalBellyIsManualOverride;
        }

        private async Task<OrderItemSchedule?> FindScheduleByTargetAsync(int orderItemId, int? unitIndex, int? scheduleId)
        {
            var query = _context.OrderItemSchedules
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.ItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.FulfilledItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.Order).ThenInclude(o => o!.DeliveryTrip);

            if (scheduleId.HasValue && scheduleId.Value > 0)
            {
                var byId = await query.FirstOrDefaultAsync(s => s.Id == scheduleId.Value);
                if (byId != null)
                    return byId;
            }

            if (orderItemId > 0)
            {
                var targetUnitIndex = unitIndex ?? 1;
                var byOrderItem = await query.FirstOrDefaultAsync(s => s.OrderItemId == orderItemId && s.UnitIndex == targetUnitIndex);
                if (byOrderItem != null)
                    return byOrderItem;

                if (!unitIndex.HasValue)
                {
                    return await query.FirstOrDefaultAsync(s => s.Id == orderItemId);
                }
            }

            return null;
        }

        private async Task<KitchenBranch?> LoadBranchForOrderAsync(string? branchCode) =>
            await _context.KitchenBranches
                .AsNoTracking()
                .FirstOrDefaultAsync(b => b.Code == branchCode)
            ?? await _context.KitchenBranches
                .AsNoTracking()
                .OrderByDescending(b => b.IsDefault)
                .FirstOrDefaultAsync();

        private static void ValidateWholePoleShiftMember(
            DateTime newSalang,
            DateTime newTahi,
            DateTime prevSalang,
            DateTime? departure,
            TimeSpan earliestTime,
            bool hasEarlyApproval,
            string label)
        {
            if (newTahi > newSalang)
            {
                throw new ArgumentException(
                    $"Whole-pole shift rejected: Tahi time ({newTahi:h:mm tt}) cannot be later than Salang time ({newSalang:h:mm tt}).");
            }

            var newBoundary = newSalang.Date.Add(earliestTime);
            var prevBoundary = prevSalang.Date.Add(earliestTime);
            if (newSalang < newBoundary && !(prevSalang < prevBoundary && hasEarlyApproval))
            {
                throw new ArgumentException(
                    $"Whole-pole shift rejected: Salang ({newSalang:h:mm tt}) cannot be earlier than {newBoundary:h:mm tt} kitchen open.");
            }

            if (departure.HasValue)
            {
                var normalizedDeparture = NormalizeToLocalStoreTime(departure.Value);
                if (newSalang >= normalizedDeparture)
                {
                    throw new ArgumentException(
                        $"Whole-pole shift rejected: Shifted Salang ({newSalang:h:mm tt}) must be earlier than {label}'s departure/pickup time ({normalizedDeparture:h:mm tt}).");
                }
            }
        }

        private async Task<List<int>> ResolveAutoBellyClusterScheduleIdsAsync(
            OrderItemSchedule anchorSchedule,
            Order anchorOrder,
            DateTime anchorPrevTahi,
            DateTime anchorPrevSalang)
        {
            if (!anchorOrder.TargetDeliveryTime.HasValue)
                return [];

            var scheduleDate = DateOnly.FromDateTime(anchorOrder.TargetDeliveryTime.Value);
            var branch = await LoadBranchForOrderAsync(anchorOrder.KitchenBranch);
            var branchCode = branch?.Code ?? anchorOrder.KitchenBranch ?? "CARMONA";
            var branchId = branch?.Id ?? 1;
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch?.EarliestSalangTime);
            var safeBellyCap = Math.Clamp(branch?.SafeBelliesPerPit ?? 3, 2, 4);

            var linkedScheduleIds = (await _context.PiggybackPoleLinks
                    .AsNoTracking()
                    .Where(l => l.ScheduleDate == scheduleDate && l.BranchId == branchId && l.BellyScheduleId.HasValue)
                    .Select(l => l.BellyScheduleId!.Value)
                    .ToListAsync())
                .Concat(await _context.BellyPoleGroupMembers
                    .AsNoTracking()
                    .Where(m => m.ScheduleDate == scheduleDate && m.BellyScheduleId.HasValue)
                    .Select(m => m.BellyScheduleId!.Value)
                    .ToListAsync())
                .Concat(await _context.PiggybackStandaloneBellies
                    .AsNoTracking()
                    .Where(s => s.ScheduleDate == scheduleDate && s.BranchId == branchId && s.BellyScheduleId.HasValue)
                    .Select(s => s.BellyScheduleId!.Value)
                    .ToListAsync())
                .Concat(await _context.BellyAutoGroupOptOuts
                    .AsNoTracking()
                    .Where(o => o.ScheduleDate == scheduleDate && o.BranchId == branchId && o.BellyScheduleId.HasValue)
                    .Select(o => o.BellyScheduleId!.Value)
                    .ToListAsync())
                .ToHashSet();

            if (linkedScheduleIds.Contains(anchorSchedule.Id))
                return [];

            var dayBellies = await _context.OrderItemSchedules
                .AsNoTracking()
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.ItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.FulfilledItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.Order)
                .Where(s => s.OrderItem != null
                         && s.OrderItem.Order != null
                         && !s.OrderItem.Order.IsDraft
                         && !s.OrderItem.Order.IsTimeTbd
                         && !s.OrderItem.Order.IsCancelled
                         && s.OrderItem.Order.TargetDeliveryTime.HasValue
                         && s.OrderItem.Order.TargetDeliveryTime.Value.Date == scheduleDate.ToDateTime(TimeOnly.MinValue)
                         && s.OrderItem.Order.KitchenBranch == branchCode)
                .ToListAsync();

            var candidateRows = dayBellies
                .Where(s =>
                {
                    var cat = s.OrderItem?.FulfilledItemCategory ?? s.OrderItem?.ItemCategory;
                    return cat != null && cat.MinimumWeightKg > 0 && IsBellyCategory(cat.Name) && !linkedScheduleIds.Contains(s.Id);
                })
                .Select(s => (
                    Schedule: s,
                    Tahi: s.Id == anchorSchedule.Id ? anchorPrevTahi : s.TahiStartTime,
                    Salang: s.Id == anchorSchedule.Id ? anchorPrevSalang : s.SalangStartTime,
                    Departure: s.OrderItem!.Order!.RiderDepartureTime ?? s.OrderItem.Order.TargetDeliveryTime ?? s.SalangStartTime,
                    EarlyApproved: s.OrderItem.Order.CapacityOverrideApproved || s.IsManualOverride))
                .OrderBy(entry => entry.Salang)
                .ThenBy(entry => entry.Tahi)
                .ThenBy(entry => entry.Schedule.OrderItemId)
                .ThenBy(entry => entry.Schedule.UnitIndex)
                .ToList();

            if (candidateRows.Count < 2)
                return [];

            var windows = candidateRows
                .Select((entry, idx) => new KitchenPiggybackMatcher.BellyPoleWindow(
                    entry.Tahi,
                    entry.Salang,
                    entry.Departure,
                    idx,
                    entry.EarlyApproved))
                .ToList();

            var clusters = KitchenPiggybackMatcher.AutoClusterBellies(windows, earliestTime, safeBellyCap);
            foreach (var cluster in clusters)
            {
                var ids = cluster.MemberIndices.Select(idx => candidateRows[idx].Schedule.Id).ToList();
                if (ids.Contains(anchorSchedule.Id))
                    return ids;
            }

            return [];
        }

        private async Task<bool> TryApplyWholePoleShiftAsync(
            OrderItemSchedule schedule,
            Order scheduleOrder,
            DateTime oldTahi,
            DateTime oldSalang,
            DateTime? requestedTahi,
            DateTime? requestedSalang,
            PiggybackPoleLink? existingLink,
            BellyPoleGroup? existingBellyGroup,
            List<int>? requestedPoleScheduleIds)
        {
            var branch = await LoadBranchForOrderAsync(scheduleOrder.KitchenBranch);
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch?.EarliestSalangTime);

            if (existingLink != null)
            {
                var isHost = existingLink.HostScheduleId == schedule.Id ||
                    (existingLink.HostOrderId == scheduleOrder.Id &&
                     !IsBellyCategory((schedule.OrderItem?.FulfilledItemCategory ?? schedule.OrderItem?.ItemCategory)?.Name ?? ""));
                var partnerOrderId = isHost ? existingLink.BellyOrderId : existingLink.HostOrderId;
                if (partnerOrderId != scheduleOrder.Id)
                    await SplitRiderSchema.LockOrderAsync(_context, partnerOrderId);

                var partnerOrder = partnerOrderId == scheduleOrder.Id
                    ? scheduleOrder
                    : await LoadOrderWithRoastsAsync(partnerOrderId);
                if (partnerOrder == null)
                    return false;

                var partnerSchedule = FindOrderSchedule(
                    partnerOrder,
                    isBelly: isHost,
                    isHost ? existingLink.BellyScheduleId : existingLink.HostScheduleId,
                    isHost ? existingLink.BellyUnitIndex : existingLink.HostHeadIndex);
                if (partnerSchedule == null)
                    return false;

                var hostOrder = isHost ? scheduleOrder : partnerOrder;
                var bellyOrder = isHost ? partnerOrder : scheduleOrder;
                var hostSchedule = isHost ? schedule : partnerSchedule;
                var bellySchedule = isHost ? partnerSchedule : schedule;
                var hostCat = hostSchedule.OrderItem?.FulfilledItemCategory ?? hostSchedule.OrderItem?.ItemCategory;
                var bellyCat = bellySchedule.OrderItem?.FulfilledItemCategory ?? bellySchedule.OrderItem?.ItemCategory;
                if (hostCat == null || bellyCat == null || !KitchenPiggybackMatcher.IsEligibleHostSize(hostCat.Name))
                    return false;

                var prevSyncedSalang = existingLink.SyncedSalangTime;
                var prevSyncedTahi = existingLink.SyncedTahiTime;
                var newSyncedSalang = requestedSalang ?? prevSyncedSalang;
                var newSyncedTahi = requestedTahi ?? prevSyncedTahi;
                var salangDelta = newSyncedSalang - prevSyncedSalang;
                var tahiDelta = newSyncedTahi - prevSyncedTahi;
                if (salangDelta == TimeSpan.Zero && tahiDelta == TimeSpan.Zero)
                    return true;

                var hostApproval = hostOrder.CapacityOverrideApproved || hostSchedule.IsManualOverride;
                var bellyApproval = bellyOrder.CapacityOverrideApproved || bellySchedule.IsManualOverride;
                var hostDeparture = hostOrder.RiderDepartureTime ?? hostOrder.TargetDeliveryTime;
                var bellyDeparture = bellyOrder.RiderDepartureTime ?? bellyOrder.TargetDeliveryTime;

                ValidateWholePoleShiftMember(newSyncedSalang, newSyncedTahi, prevSyncedSalang, hostDeparture, earliestTime, hostApproval, $"Host #{hostOrder.OrderReference}");
                ValidateWholePoleShiftMember(newSyncedSalang, newSyncedTahi, prevSyncedSalang, bellyDeparture, earliestTime, bellyApproval, $"Belly #{bellyOrder.OrderReference}");

                var bellyProfile = await _context.ProductCookingProfiles
                    .AsNoTracking()
                    .FirstOrDefaultAsync(p => p.ItemCategoryId == bellyCat.Id);
                var bellyCookMinutes = bellyProfile?.SalangDurationMinutes ?? (bellyCat.MinimumWeightKg >= 5m ? 135 : 120);

                existingLink.SyncedTahiTime = newSyncedTahi;
                existingLink.SyncedSalangTime = newSyncedSalang;
                existingLink.BellyPullOffTime = newSyncedSalang.AddMinutes(bellyCookMinutes);
                existingLink.OriginalHostTahiTime = (existingLink.OriginalHostTahiTime ?? prevSyncedTahi) + tahiDelta;
                existingLink.OriginalHostSalangTime = (existingLink.OriginalHostSalangTime ?? prevSyncedSalang) + salangDelta;
                existingLink.OriginalHostIsManualOverride = true;
                existingLink.OriginalBellyTahiTime = (existingLink.OriginalBellyTahiTime ?? prevSyncedTahi) + tahiDelta;
                existingLink.OriginalBellySalangTime = (existingLink.OriginalBellySalangTime ?? prevSyncedSalang) + salangDelta;
                existingLink.OriginalBellyIsManualOverride = true;

                hostSchedule.TahiStartTime = newSyncedTahi;
                hostSchedule.SalangStartTime = newSyncedSalang;
                hostSchedule.IsManualOverride = true;

                bellySchedule.TahiStartTime = newSyncedTahi;
                bellySchedule.SalangStartTime = newSyncedSalang;
                bellySchedule.IsManualOverride = true;

                var shiftMessage = $"Shifted entire {existingLink.PoleLabel} together: Tahi {newSyncedTahi:h:mm tt}, Salang {newSyncedSalang:h:mm tt}.";
                AddPoleAuditLog(hostOrder.Id, "Steel Pole Shifted", shiftMessage, CurrentUser);
                if (bellyOrder.Id != hostOrder.Id)
                    AddPoleAuditLog(bellyOrder.Id, "Steel Pole Shifted", shiftMessage, CurrentUser);

                await _context.SaveChangesAsync();
                await ResequencePoleLabelsAsync(existingLink.ScheduleDate, existingLink.BranchId);
                return true;
            }

            if (existingBellyGroup != null)
            {
                var partnerIds = existingBellyGroup.Members
                    .Select(m => m.BellyOrderId)
                    .Where(id => id != scheduleOrder.Id)
                    .Distinct()
                    .OrderBy(id => id)
                    .ToList();
                foreach (var partnerId in partnerIds)
                    await SplitRiderSchema.LockOrderAsync(_context, partnerId);

                var ordersById = new Dictionary<int, Order> { [scheduleOrder.Id] = scheduleOrder };
                foreach (var partnerId in partnerIds)
                {
                    var loaded = await LoadOrderWithRoastsAsync(partnerId);
                    if (loaded != null)
                        ordersById[partnerId] = loaded;
                }

                var memberSchedules = new List<(BellyPoleGroupMember Member, Order Order, OrderItemSchedule Schedule)>(existingBellyGroup.Members.Count);
                foreach (var member in existingBellyGroup.Members)
                {
                    if (!ordersById.TryGetValue(member.BellyOrderId, out var memberOrder))
                        return false;
                    var memberSched = member.BellyScheduleId == schedule.Id
                        ? schedule
                        : FindOrderSchedule(memberOrder, isBelly: true, member.BellyScheduleId, member.BellyUnitIndex);
                    if (memberSched == null)
                        return false;
                    memberSchedules.Add((member, memberOrder, memberSched));
                }

                var prevSyncedSalang = existingBellyGroup.SyncedSalangTime;
                var prevSyncedTahi = existingBellyGroup.SyncedTahiTime;
                var newSyncedSalang = requestedSalang ?? prevSyncedSalang;
                var newSyncedTahi = requestedTahi ?? prevSyncedTahi;
                var salangDelta = newSyncedSalang - prevSyncedSalang;
                var tahiDelta = newSyncedTahi - prevSyncedTahi;
                if (salangDelta == TimeSpan.Zero && tahiDelta == TimeSpan.Zero)
                    return true;

                foreach (var (member, memberOrder, memberSched) in memberSchedules)
                {
                    var prevBaseSalang = member.OriginalBellySalangTime ?? prevSyncedSalang;
                    var prevBaseTahi = member.OriginalBellyTahiTime ?? prevSyncedTahi;
                    var candidateBaseSalang = prevBaseSalang + salangDelta;
                    var candidateBaseTahi = prevBaseTahi + tahiDelta;
                    var earlyApproval = memberOrder.CapacityOverrideApproved || memberSched.IsManualOverride || member.OriginalBellyIsManualOverride;
                    var departure = memberOrder.RiderDepartureTime ?? memberOrder.TargetDeliveryTime;

                    ValidateWholePoleShiftMember(newSyncedSalang, newSyncedTahi, prevSyncedSalang, departure, earliestTime, earlyApproval, $"#{memberOrder.OrderReference}");
                    ValidateWholePoleShiftMember(candidateBaseSalang, candidateBaseTahi, prevBaseSalang, departure, earliestTime, earlyApproval, $"#{memberOrder.OrderReference}");
                }

                existingBellyGroup.SyncedTahiTime = newSyncedTahi;
                existingBellyGroup.SyncedSalangTime = newSyncedSalang;

                foreach (var (member, _, memberSched) in memberSchedules)
                {
                    var nextBaseTahi = (member.OriginalBellyTahiTime ?? prevSyncedTahi) + tahiDelta;
                    var nextBaseSalang = (member.OriginalBellySalangTime ?? prevSyncedSalang) + salangDelta;
                    member.OriginalBellyTahiTime = nextBaseTahi;
                    member.OriginalBellySalangTime = nextBaseSalang;
                    member.OriginalBellyIsManualOverride = true;
                    member.BellyShiftMinutes = (int)Math.Round((newSyncedSalang - nextBaseSalang).TotalMinutes);

                    memberSched.TahiStartTime = newSyncedTahi;
                    memberSched.SalangStartTime = newSyncedSalang;
                    memberSched.IsManualOverride = true;
                }

                var msg = $"Shifted entire {existingBellyGroup.PoleLabel} Belly-Only Pole together: Tahi {newSyncedTahi:h:mm tt}, Salang {newSyncedSalang:h:mm tt}.";
                foreach (var orderIdToLog in memberSchedules.Select(entry => entry.Order.Id).Distinct())
                    AddPoleAuditLog(orderIdToLog, "Belly Pole Shifted", msg, CurrentUser);

                await _context.SaveChangesAsync();
                await ResequencePoleLabelsAsync(existingBellyGroup.ScheduleDate, existingBellyGroup.BranchId);
                return true;
            }

            // Auto Belly-Only Pole
            var scheduleCat = schedule.OrderItem?.FulfilledItemCategory ?? schedule.OrderItem?.ItemCategory;
            if (scheduleCat == null || !IsBellyCategory(scheduleCat.Name) || !scheduleOrder.TargetDeliveryTime.HasValue)
                return false;

            var targetDate = DateOnly.FromDateTime(scheduleOrder.TargetDeliveryTime.Value);
            var candidateIds = requestedPoleScheduleIds is { Count: >= 2 }
                ? requestedPoleScheduleIds.Distinct().ToList()
                : await ResolveAutoBellyClusterScheduleIdsAsync(schedule, scheduleOrder, oldTahi, oldSalang);

            if (candidateIds.Count < 2 || !candidateIds.Contains(schedule.Id))
                return false;

            var partnerAutoOrderIds = await _context.OrderItemSchedules
                .Where(s => candidateIds.Contains(s.Id) && s.OrderItem != null && s.OrderItem.OrderId != scheduleOrder.Id)
                .Select(s => s.OrderItem!.OrderId)
                .Distinct()
                .OrderBy(id => id)
                .ToListAsync();
            foreach (var partnerId in partnerAutoOrderIds)
                await SplitRiderSchema.LockOrderAsync(_context, partnerId);

            var autoMembers = await _context.OrderItemSchedules
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.ItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.FulfilledItemCategory)
                .Include(s => s.OrderItem).ThenInclude(oi => oi!.Order)
                .Where(s => candidateIds.Contains(s.Id))
                .ToListAsync();

            var lockedInPole = await _context.PiggybackPoleLinks
                .AnyAsync(l => l.ScheduleDate == targetDate && l.BellyScheduleId.HasValue && candidateIds.Contains(l.BellyScheduleId.Value))
                || await _context.BellyPoleGroupMembers
                .AnyAsync(m => m.ScheduleDate == targetDate && m.BellyScheduleId.HasValue && candidateIds.Contains(m.BellyScheduleId.Value));
            if (lockedInPole || autoMembers.Count < 2)
                return false;

            var allSameDayAndBranchBelly = autoMembers.All(m =>
            {
                var mOrder = m.OrderItem?.Order;
                var mCat = m.OrderItem?.FulfilledItemCategory ?? m.OrderItem?.ItemCategory;
                return mOrder != null
                    && !mOrder.IsCancelled
                    && !mOrder.IsDraft
                    && !mOrder.IsTimeTbd
                    && mOrder.TargetDeliveryTime.HasValue
                    && DateOnly.FromDateTime(mOrder.TargetDeliveryTime.Value) == targetDate
                    && string.Equals(mOrder.KitchenBranch, scheduleOrder.KitchenBranch, StringComparison.OrdinalIgnoreCase)
                    && mCat != null
                    && IsBellyCategory(mCat.Name);
            });
            if (!allSameDayAndBranchBelly)
                return false;

            var preStates = autoMembers
                .Select((m, idx) =>
                {
                    var mOrder = m.OrderItem!.Order!;
                    var prevTahi = m.Id == schedule.Id ? oldTahi : m.TahiStartTime;
                    var prevSalang = m.Id == schedule.Id ? oldSalang : m.SalangStartTime;
                    var dep = mOrder.RiderDepartureTime ?? mOrder.TargetDeliveryTime ?? prevSalang;
                    var early = mOrder.CapacityOverrideApproved || m.IsManualOverride;
                    return (Schedule: m, Order: mOrder, PrevTahi: prevTahi, PrevSalang: prevSalang, Departure: dep, Early: early, SortIdx: idx);
                })
                .ToList();

            var prevSync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(
                preStates.Select(p => new KitchenPiggybackMatcher.BellyPoleWindow(p.PrevTahi, p.PrevSalang, p.Departure, p.SortIdx, p.Early)).ToList(),
                earliestTime,
                Math.Max(2, autoMembers.Count));
            if (!prevSync.IsValid)
                return false;

            var nextSyncedSalang = requestedSalang ?? prevSync.SyncedSalangTime;
            var nextSyncedTahi = requestedTahi ?? prevSync.SyncedTahiTime;
            var autoSalangDelta = nextSyncedSalang - prevSync.SyncedSalangTime;
            var autoTahiDelta = nextSyncedTahi - prevSync.SyncedTahiTime;
            if (autoSalangDelta == TimeSpan.Zero && autoTahiDelta == TimeSpan.Zero)
                return true;

            foreach (var entry in preStates)
            {
                var candidateSalang = entry.PrevSalang + autoSalangDelta;
                var candidateTahi = entry.PrevTahi + autoTahiDelta;
                ValidateWholePoleShiftMember(nextSyncedSalang, nextSyncedTahi, prevSync.SyncedSalangTime, entry.Departure, earliestTime, entry.Early, $"#{entry.Order.OrderReference}");
                ValidateWholePoleShiftMember(candidateSalang, candidateTahi, entry.PrevSalang, entry.Departure, earliestTime, entry.Early, $"#{entry.Order.OrderReference}");
            }

            foreach (var entry in preStates)
            {
                entry.Schedule.TahiStartTime = entry.PrevTahi + autoTahiDelta;
                entry.Schedule.SalangStartTime = entry.PrevSalang + autoSalangDelta;
                entry.Schedule.IsManualOverride = true;
            }

            var deltaMinutes = (int)Math.Round(autoSalangDelta.TotalMinutes);
            var autoMsg = $"Shifted entire Auto Belly-Only Pole ({preStates.Count} bellies) together: Tahi {nextSyncedTahi:h:mm tt}, Salang {nextSyncedSalang:h:mm tt} ({(deltaMinutes >= 0 ? "+" : "")}{deltaMinutes}m).";
            foreach (var orderIdToLog in preStates.Select(entry => entry.Order.Id).Distinct())
                AddPoleAuditLog(orderIdToLog, "Belly Pole Shifted", autoMsg, CurrentUser);

            return true;
        }

        private async Task<OrderItemSchedule> RestoreScheduleSnapshotsAsync(
            int primaryOrderItemId,
            int? primaryUnitIndex,
            IReadOnlyList<ScheduleSnapshotRestoreDto> snapshots)
        {
            var resolvedTargets = new List<(ScheduleSnapshotRestoreDto Snap, OrderItemSchedule Schedule)>(snapshots.Count);
            foreach (var snap in snapshots)
            {
                var found = await FindScheduleByTargetAsync(snap.OrderItemId, snap.UnitIndex, snap.ScheduleId);
                if (found == null)
                    throw new KeyNotFoundException($"Schedule snapshot for OrderItem #{snap.OrderItemId} was not found.");
                if (resolvedTargets.All(x => x.Schedule.Id != found.Id))
                    resolvedTargets.Add((snap, found));
            }

            if (resolvedTargets.Count == 0)
                throw new ArgumentException("At least one valid schedule snapshot is required for undo restoration.");

            var targetScheduleIds = resolvedTargets.Select(x => x.Schedule.Id).ToHashSet();
            var scheduleDates = resolvedTargets
                .Select(x => x.Schedule.OrderItem?.Order?.TargetDeliveryTime)
                .Where(d => d.HasValue)
                .Select(d => DateOnly.FromDateTime(d!.Value))
                .Distinct()
                .ToList();

            var affectedLinks = await _context.PiggybackPoleLinks
                .Where(l => scheduleDates.Contains(l.ScheduleDate) &&
                    ((l.HostScheduleId.HasValue && targetScheduleIds.Contains(l.HostScheduleId.Value)) ||
                     (l.BellyScheduleId.HasValue && targetScheduleIds.Contains(l.BellyScheduleId.Value))))
                .ToListAsync();
            var affectedGroups = await _context.BellyPoleGroups
                .Include(g => g.Members)
                .Where(g => scheduleDates.Contains(g.ScheduleDate) &&
                    g.Members.Any(m => m.BellyScheduleId.HasValue && targetScheduleIds.Contains(m.BellyScheduleId.Value)))
                .ToListAsync();

            var lockOrderIds = resolvedTargets
                .Select(x => x.Schedule.OrderItem!.OrderId)
                .Concat(affectedLinks.SelectMany(l => new[] { l.HostOrderId, l.BellyOrderId }))
                .Concat(affectedGroups.SelectMany(g => g.Members.Select(m => m.BellyOrderId)))
                .Distinct()
                .OrderBy(id => id)
                .ToList();
            foreach (var orderId in lockOrderIds)
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var updatedOrders = new HashSet<int>();
            var updatedById = new Dictionary<int, OrderItemSchedule>(resolvedTargets.Count);
            foreach (var (snap, sched) in resolvedTargets)
            {
                var order = sched.OrderItem?.Order
                    ?? throw new InvalidOperationException($"Schedule #{sched.Id} is not linked to an order.");

                sched.TahiStartTime = NormalizeToLocalStoreTime(snap.TahiStartTime);
                sched.SalangStartTime = NormalizeToLocalStoreTime(snap.SalangStartTime);
                if (snap.PackagingStartTime.HasValue)
                    sched.PackagingStartTime = NormalizeToLocalStoreTime(snap.PackagingStartTime.Value);
                sched.IsManualOverride = snap.IsManualOverride;

                if (snap.ClearRiderDepartureTime)
                {
                    order.RiderDepartureTime = null;
                }
                else if (snap.RiderDepartureTime.HasValue)
                {
                    order.RiderDepartureTime = NormalizeToLocalStoreTime(snap.RiderDepartureTime.Value);
                }

                updatedById[sched.Id] = sched;
                updatedOrders.Add(order.Id);
            }

            var touchedBuckets = new HashSet<(DateOnly ScheduleDate, int BranchId)>();
            foreach (var link in affectedLinks)
            {
                await ReconcilePiggybackLinkAfterBatchUpdateAsync(link, updatedById);
                touchedBuckets.Add((link.ScheduleDate, link.BranchId));
            }
            foreach (var group in affectedGroups)
            {
                await ReconcileBellyGroupAfterBatchUpdateAsync(group, updatedById);
                touchedBuckets.Add((group.ScheduleDate, group.BranchId));
            }

            foreach (var orderId in updatedOrders.OrderBy(id => id))
            {
                AddPoleAuditLog(orderId, "Schedule Restored (Undo)", "Restored schedule timings from Dispatch Planner Undo.", CurrentUser);
            }

            await _context.SaveChangesAsync();
            foreach (var bucket in touchedBuckets)
                await ResequencePoleLabelsAsync(bucket.ScheduleDate, bucket.BranchId);

            var targetUnitIdx = primaryUnitIndex ?? 1;
            return resolvedTargets
                .FirstOrDefault(x => x.Schedule.OrderItemId == primaryOrderItemId && x.Schedule.UnitIndex == targetUnitIdx).Schedule
                ?? resolvedTargets[0].Schedule;
        }

        private async Task ReconcilePiggybackLinkAfterBatchUpdateAsync(
            PiggybackPoleLink link,
            IReadOnlyDictionary<int, OrderItemSchedule> updatedById)
        {
            var hostOrder = await LoadOrderWithRoastsAsync(link.HostOrderId);
            var bellyOrder = link.BellyOrderId == link.HostOrderId
                ? hostOrder
                : await LoadOrderWithRoastsAsync(link.BellyOrderId);

            var hostSchedule = hostOrder != null
                ? FindOrderSchedule(hostOrder, isBelly: false, link.HostScheduleId, link.HostHeadIndex)
                : null;
            var bellySchedule = bellyOrder != null
                ? FindOrderSchedule(bellyOrder, isBelly: true, link.BellyScheduleId, link.BellyUnitIndex)
                : null;

            var branch = await LoadBranchForOrderAsync(hostOrder?.KitchenBranch ?? bellyOrder?.KitchenBranch);
            var hostCat = hostSchedule?.OrderItem?.FulfilledItemCategory ?? hostSchedule?.OrderItem?.ItemCategory;
            var bellyCat = bellySchedule?.OrderItem?.FulfilledItemCategory ?? bellySchedule?.OrderItem?.ItemCategory;

            if (hostOrder == null || bellyOrder == null || hostSchedule == null || bellySchedule == null ||
                hostCat == null || bellyCat == null || branch == null || !branch.AllowBellyPiggybackOnSmallMedium ||
                !KitchenPiggybackMatcher.IsEligibleHostSize(hostCat.Name))
            {
                if (hostSchedule != null && !updatedById.ContainsKey(hostSchedule.Id))
                    RestoreHostSchedule(hostSchedule, link);
                if (bellySchedule != null && !updatedById.ContainsKey(bellySchedule.Id))
                    RestoreBellySchedule(bellySchedule, link);
                _context.PiggybackPoleLinks.Remove(link);
                return;
            }

            if (updatedById.TryGetValue(hostSchedule.Id, out var updatedHost))
            {
                link.OriginalHostTahiTime = updatedHost.TahiStartTime;
                link.OriginalHostSalangTime = updatedHost.SalangStartTime;
                link.OriginalHostIsManualOverride = updatedHost.IsManualOverride;
            }
            if (updatedById.TryGetValue(bellySchedule.Id, out var updatedBelly))
            {
                link.OriginalBellyTahiTime = updatedBelly.TahiStartTime;
                link.OriginalBellySalangTime = updatedBelly.SalangStartTime;
                link.OriginalBellyIsManualOverride = updatedBelly.IsManualOverride;
            }

            var hostBaseTahi = link.OriginalHostTahiTime ?? hostSchedule.TahiStartTime;
            var hostBaseSalang = link.OriginalHostSalangTime ?? hostSchedule.SalangStartTime;
            var bellyBaseSalang = link.OriginalBellySalangTime ?? bellySchedule.SalangStartTime;

            var bellyProfile = await _context.ProductCookingProfiles
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.ItemCategoryId == bellyCat.Id);
            var bellyCookMinutes = bellyProfile?.SalangDurationMinutes ?? (bellyCat.MinimumWeightKg >= 5m ? 135 : 120);
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime);
            var sync = KitchenPiggybackMatcher.EvaluateSteelPoleSync(hostBaseTahi, hostBaseSalang, bellyBaseSalang, bellyCookMinutes, earliestTime);

            if (!sync.IsValid)
            {
                if (!updatedById.ContainsKey(hostSchedule.Id))
                    RestoreHostSchedule(hostSchedule, link);
                if (!updatedById.ContainsKey(bellySchedule.Id))
                    RestoreBellySchedule(bellySchedule, link);

                var reason = sync.ErrorMessage ?? "Schedule update exceeded ±30 minute steel-pole rule";
                AddPoleAuditLog(link.HostOrderId, "Steel Pole Unlinked", $"Automatically unlinked {link.PoleLabel} ({reason}).", CurrentUser);
                if (link.BellyOrderId != link.HostOrderId)
                    AddPoleAuditLog(link.BellyOrderId, "Steel Pole Unlinked", $"Automatically unlinked {link.PoleLabel} ({reason}).", CurrentUser);

                _context.PiggybackPoleLinks.Remove(link);
                return;
            }

            link.MatchType = sync.MatchType == PiggybackMatchType.HostExact ? "HostExact" : "HostEarly";
            link.SyncedTahiTime = sync.SyncedTahiTime;
            link.SyncedSalangTime = sync.SyncedSalangTime;
            link.HostShiftMinutes = sync.HostShiftMinutes;
            link.BellyShiftMinutes = sync.BellyShiftMinutes;
            link.BellyPullOffTime = sync.BellyPullOffTime;

            hostSchedule.TahiStartTime = sync.SyncedTahiTime;
            hostSchedule.SalangStartTime = sync.SyncedSalangTime;
            hostSchedule.IsManualOverride = link.OriginalHostIsManualOverride || sync.MatchType == PiggybackMatchType.HostEarly;

            bellySchedule.TahiStartTime = sync.SyncedTahiTime;
            bellySchedule.SalangStartTime = sync.SyncedSalangTime;
            bellySchedule.IsManualOverride = link.OriginalBellyIsManualOverride;
        }

        private async Task ReconcileBellyGroupAfterBatchUpdateAsync(
            BellyPoleGroup group,
            IReadOnlyDictionary<int, OrderItemSchedule> updatedById)
        {
            var ordersById = new Dictionary<int, Order>();
            foreach (var orderId in group.Members.Select(m => m.BellyOrderId).Distinct())
            {
                var loaded = await LoadOrderWithRoastsAsync(orderId);
                if (loaded != null)
                    ordersById[orderId] = loaded;
            }

            var branch = await _context.KitchenBranches.AsNoTracking().FirstOrDefaultAsync(b => b.Id == group.BranchId);
            var safeLimit = Math.Clamp(branch?.SafeBelliesPerPit ?? 3, 2, 4);
            var maxSqueeze = Math.Max(safeLimit, Math.Clamp(branch?.MaxSqueezeBelliesPerPit ?? 4, 2, 4));
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch?.EarliestSalangTime);

            var resolved = new List<(BellyPoleGroupMember Member, Order Order, OrderItemSchedule Schedule, DateTime BaseTahi, DateTime BaseSalang, bool BaseMod)>();
            foreach (var member in group.Members)
            {
                if (!ordersById.TryGetValue(member.BellyOrderId, out var memberOrder) || memberOrder.IsCancelled || memberOrder.IsDraft || memberOrder.IsTimeTbd)
                    continue;
                var sched = FindOrderSchedule(memberOrder, isBelly: true, member.BellyScheduleId, member.BellyUnitIndex);
                if (sched == null)
                    continue;

                if (updatedById.TryGetValue(sched.Id, out var updatedSched))
                {
                    member.OriginalBellyTahiTime = updatedSched.TahiStartTime;
                    member.OriginalBellySalangTime = updatedSched.SalangStartTime;
                    member.OriginalBellyIsManualOverride = updatedSched.IsManualOverride;
                }

                var baseTahi = member.OriginalBellyTahiTime ?? sched.TahiStartTime;
                var baseSalang = member.OriginalBellySalangTime ?? sched.SalangStartTime;
                resolved.Add((member, memberOrder, sched, baseTahi, baseSalang, member.OriginalBellyIsManualOverride));
            }

            var sync = resolved.Count >= 2 && resolved.Count <= maxSqueeze
                ? KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(
                    resolved.Select((entry, idx) => new KitchenPiggybackMatcher.BellyPoleWindow(
                        entry.BaseTahi,
                        entry.BaseSalang,
                        entry.Order.RiderDepartureTime ?? entry.Order.TargetDeliveryTime ?? entry.BaseSalang,
                        idx,
                        entry.Order.CapacityOverrideApproved || entry.BaseMod)).ToList(),
                    earliestTime,
                    maxSqueeze)
                : default;

            if (resolved.Count < 2 || !sync.IsValid)
            {
                foreach (var (member, _, sched, _, _, _) in resolved)
                {
                    if (!updatedById.ContainsKey(sched.Id))
                        RestoreBellyMemberSchedule(sched, member);
                }

                var msg = $"Automatically unlinked {group.PoleLabel} Belly-Only Pole after schedule update.";
                foreach (var orderIdToLog in group.Members.Select(m => m.BellyOrderId).Distinct())
                    AddPoleAuditLog(orderIdToLog, "Belly Pole Unlinked", msg, CurrentUser);
                _context.BellyPoleGroups.Remove(group);
                return;
            }

            group.SyncedTahiTime = sync.SyncedTahiTime;
            group.SyncedSalangTime = sync.SyncedSalangTime;
            group.IsSqueeze = resolved.Count > safeLimit;

            for (var i = 0; i < resolved.Count; i++)
            {
                var (member, _, sched, _, _, baseMod) = resolved[i];
                member.BellyShiftMinutes = sync.Members[i].ShiftMinutes;
                sched.TahiStartTime = sync.SyncedTahiTime;
                sched.SalangStartTime = sync.SyncedSalangTime;
                sched.IsManualOverride = baseMod;
            }
        }

        private void AddPoleAuditLog(int orderId, string actionType, string changes, string actor) =>
            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = orderId,
                ActionType = actionType,
                Changes = changes,
                ChangedBy = actor,
                Timestamp = DateTime.UtcNow
            });
    }
}
