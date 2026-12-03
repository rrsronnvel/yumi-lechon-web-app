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
            var unitTotal = category.MinimumWeightKg <= 0 || item.Quantity <= 0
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
            var dailySheets = await GetDailySheetsAsync(targetDate);
            return dailySheets.Items;
        }

        public async Task<DailySheetsResponseDto> GetDailySheetsAsync(DateTime? date = null)
        {
            var targetDate = (date ?? PhilippineTime.Today).Date;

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
                         && s.OrderItem.ItemCategory.MinimumWeightKg > 0
                         && s.OrderItem.Order != null
                         && !s.OrderItem.Order.IsDraft
                         && !s.OrderItem.Order.IsTimeTbd
                         && !s.OrderItem.Order.IsCancelled
                         && s.OrderItem.Order.TargetDeliveryTime.HasValue
                         && s.OrderItem.Order.TargetDeliveryTime.Value.Date == targetDate)
                .OrderBy(s => s.OrderItemId).ThenBy(s => s.UnitIndex)
                .Select(s => new
                {
                    id = s.Id,
                    orderItemId = s.OrderItemId,
                    orderId = s.OrderItem!.OrderId,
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
                    isManualOverride = s.IsManualOverride
                })
                .ToListAsync();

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
                    Location = s.location,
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
            foreach (var sheet in result.GroupBy(row => row.KitchenBranch ?? "CARMONA", StringComparer.OrdinalIgnoreCase))
            {
                var sheetRows = sheet.ToList();
                branchesByCode.TryGetValue(sheet.Key, out var branch);
                var branchId = branch?.Id ?? 1;
                var branchLinks = activeLinks.Where(link => link.BranchId == branchId).ToList();
                var branchStandalones = standaloneRows.Where(row => row.BranchId == branchId).ToList();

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
                    if (hostRow == null || bellyRow == null)
                        continue;

                    usedHostIds.Add(hostRow.Id);
                    usedBellyIds.Add(bellyRow.Id);
                    resolvedLinks.Add((hostRow, bellyRow, link));
                }

                var lockedPairs = resolvedLinks
                    .Select(pair => (pair.Host.Id, pair.Belly.Id))
                    .ToList();

                var orderedBranch = KitchenPiggybackMatcher.OrderWithLockedPoles(
                    sheetRows,
                    lockedPairs,
                    row => row.Id,
                    row => (
                        row.SalangStartTime ?? row.TahiStartTime ?? DateTime.MaxValue,
                        row.TahiStartTime ?? DateTime.MaxValue,
                        row.OrderItemId,
                        row.UnitIndex));

                for (var idx = 0; idx < orderedBranch.Count; idx++)
                {
                    orderedBranch[idx].Priority = idx + 1;
                }

                foreach (var (hostRow, bellyRow, link) in resolvedLinks)
                {
                    var linkDto = new PiggybackPoleLinkDto(
                        link.Id,
                        link.ScheduleDate,
                        link.BranchId,
                        link.PoleLabel,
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
                        link.OriginalBellySalangTime);
                    hostRow.PiggybackLink = linkDto;
                    bellyRow.PiggybackLink = linkDto;
                }

                var allowPiggyback = branch?.AllowBellyPiggybackOnSmallMedium ?? true;
                var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch?.EarliestSalangTime);
                var unusedHosts = allowPiggyback
                    ? orderedBranch
                        .Where(r => !r.IsBelly && r.PiggybackLink == null && r.SalangStartTime.HasValue && r.TahiStartTime.HasValue
                            && KitchenPiggybackMatcher.IsEligibleHostSize(r.Size))
                        .ToList()
                    : new List<DailySheetItemDto>();

                foreach (var row in orderedBranch)
                {
                    if (!row.IsBelly || row.PiggybackLink != null)
                        continue;

                    row.IsStandaloneBelly = branchStandalones.Any(standalone =>
                        (standalone.BellyScheduleId.HasValue && standalone.BellyScheduleId.Value == row.Id) ||
                        (standalone.BellyOrderId == row.OrderId && standalone.BellyUnitIndex == row.OrderUnitIndex));

                    if (!allowPiggyback || !row.SalangStartTime.HasValue || unusedHosts.Count == 0)
                        continue;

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
                                row.SalangStartTime!.Value,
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

                orderedRoasts.AddRange(orderedBranch);
            }

            result = orderedRoasts;

            var datedOrders = await _context.Orders
                .AsNoTracking()
                .AsSplitQuery()
                .Include(o => o.DeliveryTrip)
                .Include(o => o.OrderItems).ThenInclude(item => item.ItemCategory)
                .Include(o => o.OrderItems).ThenInclude(item => item.FulfilledItemCategory)
                .Where(o => !o.IsCancelled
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
                    Location = order.DeliveryAddress ?? string.Empty,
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
                    && (order.IsDraft || order.IsTimeTbd || OrderAttention.IsMissingLocation(order)))
                .Select(order => CreateAttentionDraft(order, financials[order.Id]))
                .OrderByDescending(order => order.HasJumboOrSJumbo)
                .ThenBy(order => order.OrderReference)
                .ToList();

            var sheetOrders = datedOrders.Where(order => scheduledOrderIds.Contains(order.Id)).ToList();
            if (sheetOrders.Count > 0)
            {
                var promoCodes = sheetOrders
                    .Where(o => !string.IsNullOrWhiteSpace(o.PromoPackageCode))
                    .Select(o => o.PromoPackageCode!)
                    .Distinct()
                    .ToList();

                var promosByCode = await _context.PromoPackages
                    .AsNoTracking()
                    .Where(p => promoCodes.Contains(p.Code) || p.Code == "REGULAR_LESS_2K")
                    .ToDictionaryAsync(p => p.Code, StringComparer.OrdinalIgnoreCase);

                decimal noFreebiesDiscount = promosByCode.TryGetValue("REGULAR_LESS_2K", out var regLess2k) &&
                                             regLess2k.DiscountAmount > 0m
                    ? regLess2k.DiscountAmount
                    : 2000m;

                var normalizedByOrderId = new Dictionary<int, (string? Summary, string? ConfigJson)>(sheetOrders.Count);
                foreach (var order in sheetOrders)
                {
                    PromoPackage? promo = null;
                    if (!string.IsNullOrWhiteSpace(order.PromoPackageCode))
                    {
                        promosByCode.TryGetValue(order.PromoPackageCode, out promo);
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
                        noFreebiesDiscount);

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
                Items = items,
                ItemsSummary = items.Count > 0 ? FormatItems(items) : order.AddOns ?? string.Empty,
                HasJumboOrSJumbo = heavyweightItems.Count > 0,
                HeavyweightSizeLabel = heavyweightItems.Count > 0 ? FormatItems(heavyweightItems) : null,
                DeliveryAddress = order.DeliveryAddress,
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

        public Task<OrderItemSchedule> OverrideScheduleAsync(int orderItemId, OverrideScheduleRequest request)
            => OverrideScheduleItemAsync(orderItemId, request);

        public async Task<OrderItemSchedule> OverrideScheduleItemAsync(int orderItemId, OverrideScheduleRequest request)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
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
            var targetDeliveryTime = NormalizeToLocalStoreTime(
                scheduleOrder.TargetDeliveryTime ?? schedule.TargetDeliveryTime);
            var requestedDeparture = request.DepartureTime ?? request.RiderDepartureTime;
            var normalizedRequestedDeparture = requestedDeparture.HasValue
                ? AnchorClockToTargetDate(requestedDeparture.Value, targetDeliveryTime)
                : (DateTime?)null;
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

                        _context.InventoryReservations.Add(new InventoryReservation
                        {
                            OrderId = scheduleOrder.Id,
                            ItemCategoryId = toCatId,
                            ReservationDate = targetDeliveryTime.Date,
                            Status = ReservationStatus.Committed,
                            ReservationStatus = ReservationStatus.Committed,
                            CreatedAt = DateTime.UtcNow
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
                        var reservation = await _context.InventoryReservations
                            .FirstOrDefaultAsync(r => r.OrderId == schedule.OrderItem.OrderId && r.ItemCategoryId == fromCatId);
                        if (reservation != null)
                        {
                            reservation.ItemCategoryId = toCatId;
                        }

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

            if (request.TahiStartTime.HasValue)
                schedule.TahiStartTime = AnchorClockToTargetDate(
                    request.TahiStartTime.Value,
                    targetDeliveryTime,
                    effectiveDepartureForAnchoring);

            if (request.SalangStartTime.HasValue)
                schedule.SalangStartTime = AnchorClockToTargetDate(
                    request.SalangStartTime.Value,
                    targetDeliveryTime,
                    effectiveDepartureForAnchoring);

            if (request.PackagingStartTime.HasValue)
                schedule.PackagingStartTime = AnchorClockToTargetDate(
                    request.PackagingStartTime.Value,
                    targetDeliveryTime,
                    effectiveDepartureForAnchoring);

            if (normalizedRequestedDeparture.HasValue)
            {
                scheduleOrder.RiderDepartureTime = normalizedRequestedDeparture.Value;
            }

            var newEffectiveCatId = schedule.OrderItem?.FulfilledItemCategoryId ?? schedule.OrderItem?.ItemCategoryId ?? 0;
            var timesOrCategoryChanged =
                schedule.TahiStartTime != oldTahi ||
                schedule.SalangStartTime != oldSalang ||
                schedule.PackagingStartTime != oldPackaging ||
                scheduleOrder.RiderDepartureTime != oldDeparture ||
                newEffectiveCatId != oldEffectiveCatId;

            if (existingLink == null)
            {
                if (request.TahiStartTime.HasValue || request.SalangStartTime.HasValue || request.PackagingStartTime.HasValue ||
                    request.FulfilledItemCategoryId.HasValue)
                {
                    schedule.IsManualOverride = true;
                }
            }
            else if (timesOrCategoryChanged)
            {
                schedule.IsManualOverride = true;
                await ReconcileSingleScheduleLinkAsync(existingLink, schedule, scheduleOrder);
            }

            if (!string.IsNullOrWhiteSpace(request.Remarks) && schedule.OrderItem?.Order != null)
                schedule.OrderItem.Order.Remarks = request.Remarks;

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

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return schedule;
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

            // 1. Fetch active customer orders for targetDate (non-cancelled, non-draft, with target time on date)
            var activeOrders = await _context.Orders
                .AsNoTracking()
                .Include(o => o.DeliveryTrip)
                .Include(o => o.OrderItems)
                    .ThenInclude(oi => oi.ItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(oi => oi.FulfilledItemCategory)
                .Where(o => !o.IsCancelled
                         && !o.IsDraft
                         && o.TargetDeliveryTime.HasValue
                         && o.TargetDeliveryTime.Value.Date == targetDate)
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
                .Select(order => order.PromoPackageCode)
                .Where(code => !string.IsNullOrWhiteSpace(code))
                .Cast<string>()
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            var referencedPromos = referencedPromoCodes.Count == 0
                ? new List<PromoPackage>()
                : await _context.PromoPackages
                    .AsNoTracking()
                    .Where(promo => referencedPromoCodes.Contains(promo.Code))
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
                MergePrepSummary(summary, contribution, IsMorningShift(row.TimeNeeded));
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

                MergePrepSummary(summary, contribution, IsMorningShift(prep.TargetTime));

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

        private static bool IsMorningShift(DateTime? timeNeeded) =>
            timeNeeded.HasValue && timeNeeded.Value.TimeOfDay < new TimeSpan(12, 31, 0);

        private static void AddShiftCount(FreebieItemSummaryDto target, int quantity, bool isMorning)
        {
            if (isMorning)
            {
                target.MorningCount += quantity;
            }
            else
            {
                target.AfternoonCount += quantity;
            }
        }

        private static void MergeBaseSummary(
            FreebieItemSummaryDto target,
            FreebieItemSummaryDto contribution,
            bool isMorning)
        {
            target.Freebies += contribution.Freebies;
            target.PaidAddOns += contribution.PaidAddOns;
            target.Paluto += contribution.Paluto;
            AddShiftCount(target, contribution.TotalCount, isMorning);
        }

        private static void MergePrepSummary(
            FreebiesPrepSummaryDto target,
            FreebiesPrepSummaryDto contribution,
            bool isMorning)
        {
            target.Sarsa.WholeFreebies += contribution.Sarsa.WholeFreebies;
            target.Sarsa.BellyFreebies += contribution.Sarsa.BellyFreebies;
            target.Sarsa.NoFreebiesSarsaGuaranteed += contribution.Sarsa.NoFreebiesSarsaGuaranteed;
            target.Sarsa.PaidAddOns += contribution.Sarsa.PaidAddOns;
            target.Sarsa.Paluto += contribution.Sarsa.Paluto;
            AddShiftCount(target.Sarsa, contribution.Sarsa.TotalCount, isMorning);

            MergeBaseSummary(target.Pancit, contribution.Pancit, isMorning);
            MergeBaseSummary(target.Palabok, contribution.Palabok, isMorning);
            MergeBaseSummary(target.Spaghetti, contribution.Spaghetti, isMorning);

            MergeBaseSummary(target.Dinuguan, contribution.Dinuguan, isMorning);
            target.Dinuguan.ExcludedRawInnardsOrders += contribution.Dinuguan.ExcludedRawInnardsOrders;

            MergeBaseSummary(target.Puto, contribution.Puto, isMorning);
            MergeBaseSummary(target.FriedChicken, contribution.FriedChicken, isMorning);
            MergeBaseSummary(target.Shanghai, contribution.Shanghai, isMorning);
            MergeBaseSummary(target.Bopis, contribution.Bopis, isMorning);

            target.Coke15L.Freebies += contribution.Coke15L.Freebies;
            target.Coke15L.PaidAddOns += contribution.Coke15L.PaidAddOns;
            target.Coke15L.Paluto += contribution.Coke15L.Paluto;
            target.Coke15L.BellySwaps += contribution.Coke15L.BellySwaps;
            AddShiftCount(target.Coke15L, contribution.Coke15L.TotalCount, isMorning);

            target.RawInnardsHilaw.Bags += contribution.RawInnardsHilaw.Bags;
            target.RawInnardsHilaw.PaidAddOns += contribution.RawInnardsHilaw.PaidAddOns;
            target.RawInnardsHilaw.Paluto += contribution.RawInnardsHilaw.Paluto;
            if (isMorning)
            {
                target.RawInnardsHilaw.MorningCount += contribution.RawInnardsHilaw.TotalCount;
            }
            else
            {
                target.RawInnardsHilaw.AfternoonCount += contribution.RawInnardsHilaw.TotalCount;
            }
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
            if (!string.IsNullOrWhiteSpace(order.PromoPackageCode))
            {
                promosByCode.TryGetValue(order.PromoPackageCode, out promoPackage);
            }

            // Determine Freebie State. A persisted promo package is authoritative
            // for Whole Lechon quantities; belly customization stays independent.
            var (isNoFreebies, isRawInnards, hasBellyCokeSwap, isPromoCustomized, counts, bellyCounts) =
                ResolveFreebiesState(order, wholePigCount, bellyItems, promoPackage);

            var pills = new List<PackItemPillDto>();

            // 1. Process Whole Lechon Freebies
            if (wholePigCount > 0)
            {
                if (isNoFreebies && promoPackage == null)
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
                    int sarsaQty = counts.GetValueOrDefault("Sarsa", wholePigCount);
                    int cokeQty = counts.GetValueOrDefault("1.5L Coke", wholePigCount);
                    int pancitQty = counts.GetValueOrDefault("Pancit", wholePigCount);
                    int palabokQty = counts.GetValueOrDefault("Palabok", wholePigCount);
                    int spagQty = counts.GetValueOrDefault("Spaghetti", wholePigCount);
                    int putoQty = counts.GetValueOrDefault("Puto", wholePigCount);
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
                        int dinuguanQty = counts.GetValueOrDefault("Dinuguan", wholePigCount);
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
                FreebiesSummary = FreebiesHelper.ResolveDisplaySummary(order, promoPackage),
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
                PromoPackage? promoPackage)
        {
            bool isNoFreebies = false;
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
                    if (root.TryGetProperty("pigsWithFreebies", out var pwfProp) && pwfProp.GetInt32() == 0 && wholePigCount > 0)
                        isNoFreebies = true;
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
            if (!isNoFreebies && Regex.IsMatch(combinedText, @"no\s*freebies|less\s*(?:₱\s*)?2(?:,000|k)?", RegexOptions.IgnoreCase))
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

        public async Task<PiggybackPoleLinkDto> CreatePiggybackPoleLinkAsync(CreatePiggybackPoleLinkRequest request)
        {
            if (request.ScheduleDate == default)
                throw new ArgumentException("A valid schedule date is required.");

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            foreach (var orderId in new[] { request.HostOrderId, request.BellyOrderId }.Distinct().OrderBy(id => id))
            {
                await SplitRiderSchema.LockOrderAsync(_context, orderId);
            }

            var hostOrder = await LoadOrderWithRoastsAsync(request.HostOrderId)
                ?? throw new KeyNotFoundException($"Host order #{request.HostOrderId} was not found.");
            var bellyOrder = request.BellyOrderId == request.HostOrderId
                ? hostOrder
                : await LoadOrderWithRoastsAsync(request.BellyOrderId)
                    ?? throw new KeyNotFoundException($"Belly order #{request.BellyOrderId} was not found.");

            ValidateOrderForScheduleDate(hostOrder, request.ScheduleDate, "Host");
            ValidateOrderForScheduleDate(bellyOrder, request.ScheduleDate, "Belly");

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

            var existingHostLink = await _context.PiggybackPoleLinks.AnyAsync(link =>
                link.ScheduleDate == request.ScheduleDate &&
                ((link.HostScheduleId.HasValue && link.HostScheduleId.Value == hostUnit.Schedule.Id) ||
                 (link.HostOrderId == hostOrder.Id && link.HostHeadIndex == hostUnit.OrderUnitIndex)));
            if (existingHostLink)
                throw new InvalidOperationException($"Host Head {hostUnit.OrderUnitIndex} on #{hostOrder.OrderReference} is already locked onto a steel pole.");

            var existingBellyLink = await _context.PiggybackPoleLinks.AnyAsync(link =>
                link.ScheduleDate == request.ScheduleDate &&
                ((link.BellyScheduleId.HasValue && link.BellyScheduleId.Value == bellyUnit.Schedule.Id) ||
                 (link.BellyOrderId == bellyOrder.Id && link.BellyUnitIndex == bellyUnit.OrderUnitIndex)));
            if (existingBellyLink)
                throw new InvalidOperationException($"Belly Unit {bellyUnit.OrderUnitIndex} on #{bellyOrder.OrderReference} is already locked onto a steel pole.");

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
            await _context.SaveChangesAsync();
            await ResequencePoleLabelsAsync(request.ScheduleDate, branch.Id);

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
                link.OriginalBellySalangTime);
        }

        public async Task<bool> DeletePiggybackPoleLinkAsync(int linkId)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            var link = await _context.PiggybackPoleLinks.FirstOrDefaultAsync(l => l.Id == linkId);
            if (link == null)
                return false;

            foreach (var orderId in new[] { link.HostOrderId, link.BellyOrderId }.Distinct().OrderBy(id => id))
            {
                await SplitRiderSchema.LockOrderAsync(_context, orderId);
            }

            var hostOrder = await LoadOrderWithRoastsAsync(link.HostOrderId);
            var bellyOrder = link.BellyOrderId == link.HostOrderId
                ? hostOrder
                : await LoadOrderWithRoastsAsync(link.BellyOrderId);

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
            await _context.SaveChangesAsync();
            await ResequencePoleLabelsAsync(scheduleDate, branchId);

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
            if (links.Count == 0)
                return;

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
        }

        public async Task ReconcileOrderPiggybackLinksAsync(int orderId, bool forceUnlink = false)
        {
            var links = await _context.PiggybackPoleLinks
                .Where(link => link.HostOrderId == orderId || link.BellyOrderId == orderId)
                .ToListAsync();
            var standalones = await _context.PiggybackStandaloneBellies
                .Where(row => row.BellyOrderId == orderId)
                .ToListAsync();

            if (links.Count == 0 && standalones.Count == 0)
                return;

            var partnerIds = links
                .SelectMany(link => new[] { link.HostOrderId, link.BellyOrderId })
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

                foreach (var link in links)
                {
                    await UnlinkAndRestorePartnerAsync(link, editedOrderId: orderId,
                        forceUnlink ? "Order cancelled" : "Order moved to draft, Time TBD, or cancelled");
                    touchedBuckets.Add((link.ScheduleDate, link.BranchId));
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

        private async Task ResequencePoleLabelsAsync(DateOnly scheduleDate, int branchId)
        {
            var remaining = await _context.PiggybackPoleLinks
                .Where(link => link.ScheduleDate == scheduleDate && link.BranchId == branchId)
                .OrderBy(link => link.SyncedSalangTime)
                .ThenBy(link => link.HostOrderId)
                .ThenBy(link => link.HostHeadIndex)
                .ThenBy(link => link.Id)
                .ToListAsync();
            var changed = false;
            for (var index = 0; index < remaining.Count; index++)
            {
                var expected = KitchenPiggybackMatcher.FormatPoleLabel(index);
                if (!string.Equals(remaining[index].PoleLabel, expected, StringComparison.Ordinal))
                {
                    remaining[index].PoleLabel = expected;
                    changed = true;
                }
            }
            if (changed)
                await _context.SaveChangesAsync();
        }

        private Task<Order?> LoadOrderWithRoastsAsync(int orderId) =>
            _context.Orders
                .AsSplitQuery()
                .Include(o => o.OrderItems)
                    .ThenInclude(item => item.ItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(item => item.FulfilledItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(item => item.OrderItemSchedules)
                .FirstOrDefaultAsync(o => o.Id == orderId);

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
