using LechonSystem.Api.Common;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Services
{
    // 1. THE DTOs
    public class PendingConfirmationDto
    {
        public int Id { get; set; }
        public int OrderId { get; set; }
        public string OrderReference { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string? FacebookName { get; set; }
        public string Source { get; set; } = string.Empty;
        public string ContactNumber { get; set; } = string.Empty;
        public string PhoneNumber { get; set; } = string.Empty;
        public DateTime TargetDeliveryTime { get; set; }
        public decimal GrandTotal { get; set; }
        public decimal TotalAmount { get; set; }
        public decimal BalanceDue { get; set; }
        public string ItemsSummary { get; set; } = string.Empty;
        public int DaysUntil { get; set; }
        public string[] AttentionFlags { get; set; } = [];
    }

    public class DeliveryVerificationDto
    {
        public int Id { get; set; }
        public string OrderReference { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string? FacebookName { get; set; }
        public string Source { get; set; } = string.Empty;
        public string DeliveryAddress { get; set; } = string.Empty;
        public string? Landmark { get; set; }
        public string PhoneNumber { get; set; } = string.Empty;
        public DateTime TargetDeliveryTime { get; set; }
        public DateTime? RiderDepartureTime { get; set; }
    }

    public class PendingOwnerConfirmationDto
    {
        public int Id { get; set; }
        public int OrderId { get; set; }
        public string OrderReference { get; set; } = string.Empty;
        public string CustomerName { get; set; } = string.Empty;
        public string? FacebookName { get; set; }
        public string Source { get; set; } = string.Empty;
        public DateTime? TargetDeliveryTime { get; set; }
        public bool IsTimeTbd { get; set; }
        public string ContactNumber { get; set; } = string.Empty;
        public DateTime? RiderDepartureTime { get; set; }
        public int Fulfillment { get; set; }
        public string? DeliveryAddress { get; set; }
        public decimal BalanceDue { get; set; }
        public string? PromoPackageLabel { get; set; }
        public string? AssistedByAdmin { get; set; }
        public string ItemsSummary { get; set; } = string.Empty;
        public string? FreebiesSummary { get; set; }
        public string? FreebiesConfigJson { get; set; }
        public decimal DeliveryFee { get; set; }
        public decimal GrandTotal { get; set; }
        public decimal Downpayment { get; set; }
        public string DownpaymentMethod { get; set; } = "None";
        public string CreatedBy { get; set; } = string.Empty;
        public DateTime CreatedAt { get; set; }
        public bool IsOwnerConfirmed { get; set; }
        public DateTime? OwnerConfirmedAt { get; set; }
        public string? OwnerConfirmedBy { get; set; }
    }

    public class DefrostRosterDto
    {
        public int Id { get; set; }
        public int OrderId { get; set; }
        public string OrderReference { get; set; } = string.Empty;
        public int ItemCategoryId { get; set; }
        public string WeightCategory { get; set; } = string.Empty;
        public string CategoryName { get; set; } = string.Empty;
        public string WeightRange { get; set; } = string.Empty;
        public string? CustomWeightDisplay { get; set; }
        public decimal MinimumWeightKg { get; set; }
        public decimal MaximumWeightKg { get; set; }
        public int Quantity { get; set; }
        public DateTime TahiStartTime { get; set; }

        public string CustomerName { get; set; } = string.Empty;
        public string? FacebookName { get; set; }
        public string Source { get; set; } = string.Empty;
        public string? EventType { get; set; }
        public string? Landmark { get; set; }
        public DateTime TargetDeliveryTime { get; set; }
        public DateTime? RiderDepartureTime { get; set; }
        public bool IsTrustedCustomer { get; set; }
        public bool IsRushDefrost { get; set; }
        public bool IsDraft { get; set; }
        public bool HasNoDownpayment { get; set; }
        public bool HasScheduledTahi { get; set; }
        public bool IsTimeTbd { get; set; }
        public string DeliveryAddress { get; set; } = string.Empty;
        public int Fulfillment { get; set; }
        public decimal GrandTotal { get; set; }
        public decimal Downpayment { get; set; }
        public decimal BalanceDue { get; set; }
    }

    public sealed record OrderCalendarWholeSizeDto(string SizeLabel, long Count, int SortOrder, bool IsHeavyweight);

    public sealed record OrderCalendarBellySizeDto(string SizeLabel, long Count, int SortOrder);

    public sealed record OrderCalendarDayDto(DateOnly Date, long WholeHeadsCount, long BellyCount,
        long HeavyweightCount, int OrderCount, int DraftCount, bool IsPeakHoliday,
        IReadOnlyList<OrderCalendarWholeSizeDto>? WholeSizeBreakdown = null,
        IReadOnlyList<OrderCalendarBellySizeDto>? BellySizeBreakdown = null)
    {
        public IReadOnlyList<OrderCalendarSlotDto> SlotStatuses { get; init; } = [];
        public int TimeTbdCount { get; init; }
        public int FullSlotCount => SlotStatuses.Count(slot => slot.Status == "full");
        public int TotalSlotCount => SlotStatuses.Count;
        public bool HasFullSlot => FullSlotCount > 0;
        public bool IsFullyBooked => TotalSlotCount > 0 && FullSlotCount == TotalSlotCount;
    }

    public sealed record OrderCalendarSlotDto(string Label, string Status, long UsedPits, int TotalPits,
        bool PeakOvenEnabled, int OvenUsedBellies, int OvenCapacityBellies)
    {
        public long RemainingPits => Math.Max(0, TotalPits - UsedPits);
        public int? OvenUsed => PeakOvenEnabled ? OvenUsedBellies : null;
        public int? OvenTotal => PeakOvenEnabled ? OvenCapacityBellies : null;
        public int? OvenRemaining => PeakOvenEnabled ? Math.Max(0, OvenCapacityBellies - OvenUsedBellies) : null;
    }

    public sealed record OrderCalendarDto(IReadOnlyList<OrderCalendarDayDto> Days,
        long TotalWholeHeads, long TotalBellies, long TotalHeavyweight, int TotalOrders,
        DateOnly? BusiestDate, long BusiestWholeHeads);

    // 2. THE INTERFACE
    public interface IDashboardService
    {
        Task<List<PendingConfirmationDto>> GetPendingConfirmationsAsync();
        Task<List<PendingOwnerConfirmationDto>> GetPendingOwnerConfirmationsAsync();
        Task<List<DeliveryVerificationDto>> GetDeliveryVerificationsAsync();
        Task<List<DefrostRosterDto>> GetDefrostingRosterAsync();
        Task<List<RenegotiationTaskDto>> GetRenegotiationTasksAsync();
        Task<OrderCalendarDto> GetOrderCalendarAsync(DateOnly firstOfMonth, CancellationToken cancellationToken);
    }

    // 3. THE IMPLEMENTATION
    public class DashboardService : IDashboardService
    {
        private readonly LechonDbContext _context;

        private readonly KitchenCapacityService _capacity;

        public DashboardService(LechonDbContext context, KitchenCapacityService capacity)
        {
            _context = context;
            _capacity = capacity;
        }

        public async Task<OrderCalendarDto> GetOrderCalendarAsync(DateOnly firstOfMonth, CancellationToken cancellationToken)
        {
            // TargetDeliveryTime is stored as Philippine local wall time.
            var start = firstOfMonth.ToDateTime(TimeOnly.MinValue);
            var dayCount = DateTime.DaysInMonth(start.Year, start.Month);
            var endInclusive = start.AddDays(dayCount - 1).AddTicks(TimeSpan.TicksPerDay - 1);
            var calendarOrders = _context.Orders.AsNoTracking()
                .Where(order => !order.IsCancelled && order.TargetDeliveryTime > DateTime.MinValue
                    && order.TargetDeliveryTime >= start && order.TargetDeliveryTime <= endInclusive);
            var bookings = await calendarOrders.Select(order => new
            {
                Date = order.TargetDeliveryTime!.Value,
                IsTentative = order.IsDraft || order.IsTimeTbd,
                order.IsTimeTbd
            }).ToListAsync(cancellationToken);
            var roasts = await (from order in calendarOrders
                    join item in _context.OrderItems.AsNoTracking() on order.Id equals item.OrderId
                    where item.Quantity > 0
                    select new
                    {
                        Date = order.TargetDeliveryTime!.Value,
                        item.Quantity,
                        Name = item.FulfilledItemCategory != null
                            ? item.FulfilledItemCategory.Name : item.ItemCategory!.Name,
                        MinimumWeightKg = item.FulfilledItemCategory != null
                            ? item.FulfilledItemCategory.MinimumWeightKg : item.ItemCategory!.MinimumWeightKg
                    })
                .Where(item => item.MinimumWeightKg > 0)
                .ToListAsync(cancellationToken);

            var slotsByDate = await _capacity.GetMonthlySlotsAsync(firstOfMonth, cancellationToken);
            var bookingsByDate = bookings.ToLookup(booking => DateOnly.FromDateTime(booking.Date));
            var roastsByDate = roasts.ToLookup(item => DateOnly.FromDateTime(item.Date));
            var days = Enumerable.Range(0, dayCount).Select(offset =>
            {
                var date = firstOfMonth.AddDays(offset);
                var orders = bookingsByDate[date];
                long wholeHeads = 0, bellies = 0, heavyweights = 0;
                var wholeBySize = new Dictionary<string, (long Count, int SortOrder, bool IsHeavyweight)>(StringComparer.OrdinalIgnoreCase);
                var bellyBySize = new Dictionary<string, (long Count, int SortOrder)>(StringComparer.OrdinalIgnoreCase);

                foreach (var item in roastsByDate[date])
                {
                    var label = item.Name.Trim();
                    if (FreebiesHelper.IsBellyCategoryName(label, item.MinimumWeightKg))
                    {
                        bellies += item.Quantity;
                        var sortOrder = (int)Math.Round(item.MinimumWeightKg * 10m);
                        if (bellyBySize.TryGetValue(label, out var existing))
                            bellyBySize[label] = (existing.Count + item.Quantity, Math.Min(existing.SortOrder, sortOrder));
                        else
                            bellyBySize[label] = (item.Quantity, sortOrder);
                    }
                    else if (item.MinimumWeightKg >= 13m)
                    {
                        wholeHeads += item.Quantity;
                        var isHeavy = label.Equals("Jumbo", StringComparison.OrdinalIgnoreCase) ||
                                      label.Equals("S. Jumbo", StringComparison.OrdinalIgnoreCase) ||
                                      label.Equals("Super Jumbo", StringComparison.OrdinalIgnoreCase);
                        if (isHeavy)
                            heavyweights += item.Quantity;

                        var sortOrder = WholeSizeSortOrder(label, item.MinimumWeightKg);
                        if (wholeBySize.TryGetValue(label, out var existing))
                            wholeBySize[label] = (existing.Count + item.Quantity, Math.Min(existing.SortOrder, sortOrder), existing.IsHeavyweight || isHeavy);
                        else
                            wholeBySize[label] = (item.Quantity, sortOrder, isHeavy);
                    }
                }

                var wholeBreakdown = wholeBySize
                    .Select(kvp => new OrderCalendarWholeSizeDto(kvp.Key, kvp.Value.Count, kvp.Value.SortOrder, kvp.Value.IsHeavyweight))
                    .OrderBy(entry => entry.SortOrder)
                    .ThenBy(entry => entry.SizeLabel, StringComparer.OrdinalIgnoreCase)
                    .ToList();

                var bellyBreakdown = bellyBySize
                    .Select(kvp => new OrderCalendarBellySizeDto(kvp.Key, kvp.Value.Count, kvp.Value.SortOrder))
                    .OrderBy(entry => entry.SortOrder)
                    .ThenBy(entry => entry.SizeLabel, StringComparer.OrdinalIgnoreCase)
                    .ToList();

                return new OrderCalendarDayDto(date, wholeHeads, bellies, heavyweights,
                    orders.Count(), orders.Count(order => order.IsTentative),
                    PromoDateRules.IsPeakHoliday(date), wholeBreakdown, bellyBreakdown)
                {
                    SlotStatuses = slotsByDate.GetValueOrDefault(date) ?? [],
                    TimeTbdCount = orders.Count(order => order.IsTimeTbd)
                };
            }).ToList();

            var busiest = days.Where(day => day.WholeHeadsCount > 0)
                .OrderByDescending(day => day.WholeHeadsCount).ThenBy(day => day.Date).FirstOrDefault();
            return new(days, days.Sum(day => day.WholeHeadsCount), days.Sum(day => day.BellyCount),
                days.Sum(day => day.HeavyweightCount), days.Sum(day => day.OrderCount),
                busiest?.Date, busiest?.WholeHeadsCount ?? 0);
        }

        private static readonly string[] WholeSizeOrderDescending =
        [
            "S. Jumbo", "Jumbo", "XXL", "XL", "L", "M", "S", "XS", "XXS"
        ];

        private static int WholeSizeSortOrder(string label, decimal minWeightKg)
        {
            if (label.Equals("Super Jumbo", StringComparison.OrdinalIgnoreCase))
                return 0;
            var idx = Array.FindIndex(WholeSizeOrderDescending, candidate => candidate.Equals(label, StringComparison.OrdinalIgnoreCase));
            return idx >= 0 ? idx : 1000 - (int)Math.Round(minWeightKg * 10m);
        }

        public async Task<List<PendingConfirmationDto>> GetPendingConfirmationsAsync()
        {
            var today = PhilippineTime.Today;
            var endExclusive = today.AddDays(8);

            var orders = await _context.Orders
                .AsNoTracking()
                .Include(o => o.OrderItems)
                    .ThenInclude(oi => oi.ItemCategory)
                .Where(o => !o.IsCancelled
                         && o.TargetDeliveryTime >= today
                         && o.TargetDeliveryTime < endExclusive)
                .OrderBy(o => o.TargetDeliveryTime)
                .ToListAsync();

            var followUps = new List<PendingConfirmationDto>();
            foreach (var o in orders)
            {
                var balanceDue = OrderService.CalculateOperationalBalanceDue(o, o.Downpayment);
                var attentionFlags = OrderAttention.GetFlags(o, balanceDue);
                if (attentionFlags.Length == 0) continue;

                var itemParts = o.OrderItems.Select(oi =>
                    $"{oi.Quantity}x {oi.ItemCategory?.Name ?? "Lechon"}"
                ).ToList();

                if (!string.IsNullOrWhiteSpace(o.AddOns))
                {
                    itemParts.Add(o.AddOns.Trim());
                }

                var summary = itemParts.Count > 0
                    ? string.Join(", ", itemParts)
                    : "Lechon Reservation";

                var contact = o.ContactNumber ?? string.Empty;

                var target = o.TargetDeliveryTime!.Value;
                followUps.Add(new PendingConfirmationDto
                {
                    Id = o.Id,
                    OrderId = o.Id,
                    OrderReference = o.OrderReference,
                    CustomerName = o.CustomerName,
                    FacebookName = o.FacebookName,
                    Source = o.Source,
                    ContactNumber = contact,
                    PhoneNumber = contact,
                    TargetDeliveryTime = target,
                    GrandTotal = o.GrandTotal,
                    TotalAmount = o.GrandTotal,
                    BalanceDue = balanceDue,
                    ItemsSummary = summary,
                    DaysUntil = (target.Date - today).Days,
                    AttentionFlags = attentionFlags
                });
            }
            return followUps;
        }

        public async Task<List<PendingOwnerConfirmationDto>> GetPendingOwnerConfirmationsAsync()
        {
            var orders = await _context.Orders
                .AsNoTracking()
                .Include(o => o.OrderItems)
                    .ThenInclude(oi => oi.ItemCategory)
                .Where(o => !o.IsCancelled && !o.IsDraft && !o.IsOwnerConfirmed)
                .OrderByDescending(o => o.CreatedAt)
                .ToListAsync();

            var promoCodes = orders.SelectMany(order =>
                FreebiesHelper.ExtractPromoSplitCodes(order.FreebiesConfigJson).Append(order.PromoPackageCode))
                .OfType<string>().Select(code => code.ToUpperInvariant()).Distinct().ToList();

            var promosByCode = await _context.PromoPackages
                .AsNoTracking()
                .Where(p => promoCodes.Contains(p.Code.ToUpper()) || p.Code == "REGULAR_LESS_2K")
                .ToDictionaryAsync(p => p.Code, StringComparer.OrdinalIgnoreCase);

            decimal noFreebiesDiscount = promosByCode.TryGetValue("REGULAR_LESS_2K", out var regLess2k) &&
                                         regLess2k.DiscountAmount > 0m
                ? regLess2k.DiscountAmount
                : 2000m;

            return orders.Select(o =>
            {
                var itemParts = o.OrderItems
                    .Select(oi => $"{oi.Quantity}x {oi.ItemCategory?.Name ?? "Lechon"}")
                    .ToList();
                if (!string.IsNullOrWhiteSpace(o.AddOns)) itemParts.Add(o.AddOns.Trim());

                PromoPackage? promoPkg = null;
                if (!string.IsNullOrWhiteSpace(o.PromoPackageCode))
                {
                    promosByCode.TryGetValue(o.PromoPackageCode, out promoPkg);
                }

                return new PendingOwnerConfirmationDto
                {
                    Id = o.Id,
                    OrderId = o.Id,
                    OrderReference = o.OrderReference,
                    CustomerName = o.CustomerName,
                    FacebookName = o.FacebookName,
                    IsTimeTbd = o.IsTimeTbd,
                    ContactNumber = o.ContactNumber,
                    RiderDepartureTime = o.RiderDepartureTime,
                    Fulfillment = (int)o.Fulfillment,
                    DeliveryAddress = o.DeliveryAddress,
                    BalanceDue = OrderService.CalculateOperationalBalanceDue(o, o.Downpayment),
                    PromoPackageLabel = o.PromoPackageLabel ?? promoPkg?.Name,
                    AssistedByAdmin = o.AssistedByAdmin,
                    Source = o.Source,
                    TargetDeliveryTime = o.TargetDeliveryTime,
                    ItemsSummary = itemParts.Count > 0 ? string.Join(", ", itemParts) : "Lechon Reservation",
                    FreebiesSummary = FreebiesHelper.ResolveDisplaySummary(o, promoPkg, noFreebiesDiscount, promosByCode: promosByCode),
                    FreebiesConfigJson = o.FreebiesConfigJson,
                    DeliveryFee = o.DeliveryFee,
                    GrandTotal = o.GrandTotal,
                    Downpayment = o.Downpayment,
                    DownpaymentMethod = o.DownpaymentMethod,
                    CreatedBy = o.CreatedBy,
                    CreatedAt = o.CreatedAt,
                    IsOwnerConfirmed = o.IsOwnerConfirmed,
                    OwnerConfirmedAt = o.OwnerConfirmedAt,
                    OwnerConfirmedBy = o.OwnerConfirmedBy
                };
            }).ToList();
        }

        public async Task<List<DeliveryVerificationDto>> GetDeliveryVerificationsAsync()
        {
            var twoDaysFromNow = DateTime.UtcNow.AddDays(2);

            return await _context.Orders
                .AsNoTracking()
                .Where(o => !o.IsDraft
                         && !o.IsCancelled
                         && o.TargetDeliveryTime != null
                         && o.TargetDeliveryTime.Value >= DateTime.UtcNow
                         && o.TargetDeliveryTime.Value <= twoDaysFromNow
                         && o.IsDeliveryDetailsConfirmed == false)
                .Select(o => new DeliveryVerificationDto
                {
                    Id = o.Id,
                    OrderReference = o.OrderReference,
                    CustomerName = o.CustomerName,
                    FacebookName = o.FacebookName,
                    Source = o.Source,
                    TargetDeliveryTime = o.TargetDeliveryTime!.Value,
                    RiderDepartureTime = o.RiderDepartureTime,
                    DeliveryAddress = o.DeliveryAddress ?? string.Empty,
                    Landmark = o.Landmark,
                    PhoneNumber = o.ContactNumber ?? string.Empty
                })
                .ToListAsync();
        }

        public async Task<List<DefrostRosterDto>> GetDefrostingRosterAsync()
        {
            var tomorrow = PhilippineTime.Tomorrow;

            var dayEnd = tomorrow.AddDays(1);
            var items = await _context.OrderItems
                .AsNoTracking()
                .Include(item => item.ItemCategory)
                .Include(item => item.FulfilledItemCategory)
                .Include(item => item.Order)
                .Include(item => item.OrderItemSchedules.Where(schedule =>
                    schedule.TahiStartTime >= tomorrow && schedule.TahiStartTime < dayEnd))
                .Where(item => item.Quantity > 0 && item.Order != null && !item.Order.IsCancelled
                    && item.Order.TargetDeliveryTime > DateTime.MinValue && item.ItemCategory != null
                    && (item.FulfilledItemCategory != null
                        ? item.FulfilledItemCategory.MinimumWeightKg : item.ItemCategory.MinimumWeightKg) > 0
                    && ((!item.Order.IsTimeTbd && item.OrderItemSchedules.Any(schedule =>
                            schedule.TahiStartTime >= tomorrow && schedule.TahiStartTime < dayEnd))
                        || (item.Order.TargetDeliveryTime >= tomorrow && item.Order.TargetDeliveryTime < dayEnd
                            && (item.Order.IsTimeTbd || !item.OrderItemSchedules.Any(schedule =>
                                schedule.TahiStartTime > DateTime.MinValue)))))
                .ToListAsync();

            return items.Select(item =>
            {
                var order = item.Order!;
                var schedule = order.IsTimeTbd ? null : item.OrderItemSchedules.MinBy(s => s.TahiStartTime);
                var tahi = schedule?.TahiStartTime ?? tomorrow;
                var effectiveCategory = item.FulfilledItemCategory ?? item.ItemCategory;
                var catName = effectiveCategory?.Name ?? "Lechon";
                var itemCatId = item.FulfilledItemCategoryId ?? item.ItemCategoryId;
                var minWeight = effectiveCategory?.MinimumWeightKg ?? 0m;
                var maxWeight = effectiveCategory?.MaximumWeightKg ?? 0m;
                var weightRange = (minWeight > 0 || maxWeight > 0)
                    ? (minWeight == maxWeight
                        ? $"{minWeight:0.##}"
                        : $"{minWeight:0.##}-{maxWeight:0.##}")
                    : string.Empty;
                var customWeight = schedule?.CustomWeightDisplay?.Trim();
                if (!string.IsNullOrWhiteSpace(customWeight))
                {
                    weightRange = customWeight;
                }

                var rushCutoff = tahi.Date.AddDays(tahi.Hour >= 12 ? 0 : -1).AddHours(12);

                return new DefrostRosterDto
                {
                    Id = item.Id,
                    OrderId = order.Id,
                    OrderReference = order.OrderReference,
                    ItemCategoryId = itemCatId,
                    WeightCategory = catName,
                    CategoryName = catName,
                    WeightRange = weightRange,
                    CustomWeightDisplay = string.IsNullOrWhiteSpace(customWeight) ? null : customWeight,
                    MinimumWeightKg = minWeight,
                    MaximumWeightKg = maxWeight,
                    Quantity = schedule is { UnitTotal: > 1 } ? item.OrderItemSchedules.Count : item.Quantity,
                    TahiStartTime = tahi,
                    CustomerName = order.CustomerName,
                    FacebookName = order.FacebookName,
                    Source = order.Source,
                    EventType = order.EventType,
                    Landmark = order.Landmark,
                    TargetDeliveryTime = order.TargetDeliveryTime ?? DateTime.MinValue,
                    RiderDepartureTime = order.RiderDepartureTime,
                    IsTrustedCustomer = order.IsTrustedCustomer,
                    IsRushDefrost = schedule != null && order.CreatedAt >= rushCutoff,
                    IsDraft = order.IsDraft,
                    HasNoDownpayment = order.Downpayment <= 0m,
                    HasScheduledTahi = schedule != null,
                    IsTimeTbd = order.IsTimeTbd,
                    Fulfillment = (int)order.Fulfillment,
                    DeliveryAddress = order.DeliveryAddress ?? string.Empty,
                    GrandTotal = order.GrandTotal,
                    Downpayment = order.Downpayment,
                    BalanceDue = order.GrandTotal - order.Downpayment
                };
            }).OrderByDescending(item => item.HasScheduledTahi).ThenBy(item => item.TahiStartTime).ToList();
        }

        public async Task<List<RenegotiationTaskDto>> GetRenegotiationTasksAsync()
        {
            return await _context.OrderItems
                .Where(item => 
                    !item.Order!.IsDraft &&
                    !item.Order.IsCancelled &&
                    !item.Order.IsPriceWaived &&
                    item.Order.TargetDeliveryTime != null &&
                    item.Order.TargetDeliveryTime >= PhilippineTime.Today &&
                    item.ItemCategory!.MinimumWeightKg > 0 &&
                    item.Price > 0 &&
                    item.Price < item.ItemCategory.BasePrice)
                .GroupBy(item => new
                {
                    item.OrderId,
                    OrderReference = item.Order!.OrderReference,
                    CustomerName = item.Order!.CustomerName,
                    FacebookName = item.Order.FacebookName,
                    Source = item.Order.Source,
                    TargetDeliveryTime = item.Order.TargetDeliveryTime!.Value
                })
                .Select(g => new RenegotiationTaskDto
                {
                    OrderId = g.Key.OrderId,
                    OrderReference = g.Key.OrderReference,
                    CustomerName = g.Key.CustomerName,
                    FacebookName = g.Key.FacebookName,
                    Source = g.Key.Source,
                    TargetDeliveryTime = g.Key.TargetDeliveryTime,
                    PriceGap = g.Sum(item => item.ItemCategory!.BasePrice - item.Price)
                })
                .AsNoTracking()
                .ToListAsync();
        }
    }
}
