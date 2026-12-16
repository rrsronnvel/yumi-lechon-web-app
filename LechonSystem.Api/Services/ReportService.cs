using LechonSystem.Api.Common;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Services;

public interface IReportService
{
    Task<List<AdminPerformanceRowDto>> GetAdminPerformanceAsync(
        DateTime? startDate,
        DateTime? endDate,
        string? preset);
    Task<ReportsAnalyticsDto> GetAnalyticsAsync(
        DateTime? startDate,
        DateTime? endDate,
        string? preset);
}

public class ReportService : IReportService
{
    private static readonly string[] LechonSizeOrder =
    [
        "XXS", "XS", "S", "M", "L", "XL", "XXL", "Jumbo", "S. Jumbo", "Belly Cuts"
    ];

    private readonly LechonDbContext _context;
    private readonly SalesAdminService _salesAdmins;

    public ReportService(LechonDbContext context, SalesAdminService salesAdmins)
    {
        _context = context;
        _salesAdmins = salesAdmins;
    }

    public async Task<List<AdminPerformanceRowDto>> GetAdminPerformanceAsync(
        DateTime? startDate,
        DateTime? endDate,
        string? preset)
    {
        var (rangeStart, rangeEnd, _) = ResolveRange(startDate, endDate, preset);
        var activeOrders = await OrdersInRange(rangeStart, rangeEnd)
            .Where(order => !order.IsCancelled)
            .Select(order => new Order
            {
                Id = order.Id,
                AssistedByAdmin = order.AssistedByAdmin,
                RoutingStatus = order.RoutingStatus,
                SettlementCustodyStatus = order.SettlementCustodyStatus,
                GrandTotal = order.GrandTotal,
                Price = order.Price,
                DeliveryFee = order.DeliveryFee,
                Discount = order.Discount
            })
            .ToListAsync();
        return BuildAdminPerformance(activeOrders, await _salesAdmins.LoadNameMapAsync());
    }

    public async Task<ReportsAnalyticsDto> GetAnalyticsAsync(
        DateTime? startDate,
        DateTime? endDate,
        string? preset)
    {
        var (rangeStart, rangeEnd, normalizedPreset) = ResolveRange(startDate, endDate, preset);

        var orders = await OrdersInRange(rangeStart, rangeEnd)
            .Include(order => order.OrderItems)
                .ThenInclude(item => item.ItemCategory)
            .Include(order => order.OrderItems)
                .ThenInclude(item => item.FulfilledItemCategory)
            .ToListAsync();

        var activeOrders = orders.Where(order => !order.IsCancelled).ToList();
        var activeOrderIds = activeOrders.Select(order => order.Id).ToList();
        var payments = activeOrderIds.Count == 0
            ? []
            : await _context.PaymentLogs
                .AsNoTracking()
                .Where(payment => activeOrderIds.Contains(payment.OrderId)
                    && payment.Status == PaymentStatus.Success)
                .ToListAsync();
        var approvedQrReferences = await _context.SettlementQrSessions
            .AsNoTracking()
            .Where(session => activeOrderIds.Contains(session.OrderId)
                && session.HopStage == "StaffToOwner"
                && session.OwnerApprovedAt != null && session.ReferenceNumber != null)
            .Select(session => new { session.OrderId, session.ReferenceNumber, session.OwnerApprovedAt })
            .ToListAsync();

        var grossSales = activeOrders.Sum(GetOrderTotal);
        var completedOrders = activeOrders.Count(IsCompleted);
        var sizeRows = BuildSizeBreakdown(activeOrders);
        var adminRows = BuildAdminPerformance(activeOrders, await _salesAdmins.LoadNameMapAsync());

        var paymentReport = BuildPaymentReport(activeOrders, payments, grossSales,
            approvedQrReferences.ToLookup(session => session.OrderId,
                session => (Reference: session.ReferenceNumber!, ApprovedAt: session.OwnerApprovedAt!.Value)));

        return new ReportsAnalyticsDto
        {
            StartDate = rangeStart,
            EndDate = rangeEnd,
            Preset = normalizedPreset,
            OrderSummary = new OrderSummaryReportDto
            {
                TotalOrders = orders.Count,
                ConfirmedOrders = activeOrders.Count - completedOrders,
                CompletedOrders = completedOrders,
                CancelledOrders = orders.Count(order => order.IsCancelled),
                TotalGrossRevenue = grossSales,
                AverageOrderValue = activeOrders.Count == 0 ? 0 : grossSales / activeOrders.Count,
                LechonSizes = sizeRows
            },
            AdminPerformance = adminRows,
            PaymentCollection = paymentReport
        };
    }

    private IQueryable<Order> OrdersInRange(DateTime start, DateTime end)
    {
        var exclusiveEnd = end.AddDays(1);
        return _context.Orders.AsNoTracking()
            .Where(order => !order.IsDraft
                && order.TargetDeliveryTime.HasValue
                && order.TargetDeliveryTime.Value >= start
                && order.TargetDeliveryTime.Value < exclusiveEnd);
    }

    internal static List<AdminPerformanceRowDto> BuildAdminPerformance(
        IEnumerable<Order> orders,
        IReadOnlyDictionary<string, string> nameMap) => orders
        .OrderBy(order => order.Id)
        .GroupBy(order => SalesAdminService.NormalizeName(order.AssistedByAdmin, nameMap), StringComparer.OrdinalIgnoreCase)
        .Select(group => new AdminPerformanceRowDto
        {
            AdminName = group.Key ?? "Unassigned / Direct",
            IsUnassigned = group.Key is null,
            TotalOrdersAssisted = group.Count(),
            TotalSalesGenerated = group.Sum(GetOrderTotal),
            CompletedOrdersCount = group.Count(IsCompleted)
        })
        .OrderBy(row => row.IsUnassigned)
        .ThenByDescending(row => row.TotalSalesGenerated)
        .ThenBy(row => row.AdminName, StringComparer.OrdinalIgnoreCase)
        .ToList();

    private static List<LechonSizeBreakdownDto> BuildSizeBreakdown(List<Order> orders)
    {
        var totals = LechonSizeOrder.ToDictionary(
            size => size,
            _ => (Count: 0, Revenue: 0m),
            StringComparer.OrdinalIgnoreCase);

        foreach (var item in orders.SelectMany(order => order.OrderItems))
        {
            var category = item.FulfilledItemCategory ?? item.ItemCategory;
            if (category == null || category.MinimumWeightKg <= 0) continue;

            var canonicalSize = category.Name.Contains("Belly", StringComparison.OrdinalIgnoreCase)
                ? "Belly Cuts"
                : NormalizeWholeLechonSize(category.Name);
            if (canonicalSize == null || !totals.ContainsKey(canonicalSize)) continue;

            var current = totals[canonicalSize];
            var lineRevenue = item.TotalPrice > 0
                ? item.TotalPrice
                : item.Price * item.Quantity;
            totals[canonicalSize] = (current.Count + item.Quantity, current.Revenue + lineRevenue);
        }

        return LechonSizeOrder.Select(size => new LechonSizeBreakdownDto
        {
            Size = size,
            Count = totals[size].Count,
            Revenue = totals[size].Revenue
        }).ToList();
    }

    private static PaymentCollectionReportDto BuildPaymentReport(
        List<Order> activeOrders,
        List<PaymentLog> payments,
        decimal grossSales,
        ILookup<int, (string Reference, DateTime ApprovedAt)> qrReferencesByOrder)
    {
        const string unspecified = "Legacy / Unspecified";
        var byOrder = payments.ToLookup(payment => payment.OrderId);
        var report = new PaymentCollectionReportDto { TotalGrossSales = grossSales };

        foreach (var order in activeOrders)
        {
            decimal advance = 0, handover = 0, cashHandover = 0;
            var hasAdvanceHistory = false;
            foreach (var payment in byOrder[order.Id])
            {
                var isAdvance = AdvanceBookingLedger.IsAdvanceReference(payment)
                    && !payment.GatewayReferenceId.StartsWith("LALAMOVE_", StringComparison.OrdinalIgnoreCase)
                    && !qrReferencesByOrder[order.Id].Any(session => payment.CreatedAt >= session.ApprovedAt
                        && !string.IsNullOrWhiteSpace(session.Reference)
                        && (payment.GatewayReferenceId.Equals(session.Reference, StringComparison.OrdinalIgnoreCase)
                            || payment.GatewayReferenceId.StartsWith(session.Reference + "_VERIFY_", StringComparison.OrdinalIgnoreCase)));
                hasAdvanceHistory |= isAdvance;
                if (payment.IsVoided || payment.Amount <= 0) continue;

                var channel = PaymentChannels.Normalize(payment.PaymentMethod, PaymentChannels.FromProvider(payment.Provider));
                AddChannel(report.PaymentChannels, channel, payment.Amount);
                if (isAdvance)
                {
                    advance += payment.Amount;
                }
                else
                {
                    handover += payment.Amount;
                    if (channel == "Cash") cashHandover += payment.Amount;
                }
            }

            if (!hasAdvanceHistory && order.Downpayment > 0)
            {
                // Pre-release courier collections also update the cached downpayment.
                advance = order.Fulfillment == FulfillmentType.Lalamove
                    ? Math.Max(0, order.Downpayment - handover)
                    : order.Downpayment;
                AddChannel(report.PaymentChannels, PaymentChannels.Normalize(order.DownpaymentMethod, unspecified), advance);
            }

            var drawer = 0m;
            if ((order.SettlementCustodyStatus is "InStaffDrawer" or "AwaitingOwnerDigitalVerification" or "PendingOwnerVerification")
                && (order.Fulfillment != FulfillmentType.Lalamove || order.DigitalTransferAmount > 0))
            {
                // Ordinary courier counter cash is already booked before release.
                drawer = Math.Max(0, order.HeldByStaffAmount ?? 0);
                var drawerChannel = order.DigitalTransferAmount > 0
                    ? "Cash"
                    : PaymentChannels.Normalize(order.HeldByStaffMethod, unspecified);
                AddChannel(report.PaymentChannels, drawerChannel, drawer);
                if (drawerChannel == "Cash") cashHandover += drawer;
            }

            // Freelance deliveries with a recorded cash handover book the store-net
            // amount. Full-digital deliveries, pickups and courier releases do not.
            var riderRetained = order.Fulfillment == FulfillmentType.Delivery && cashHandover > 0
                ? Math.Max(0, order.DeliveryFee)
                : 0;
            var customerPaid = advance + handover + drawer + riderRetained;
            var balance = GetOrderTotal(order) - customerPaid;

            report.TotalDownpaymentCollected += advance;
            report.TotalCollectedAtHandover += handover + drawer;
            report.CashInStaffDrawer += drawer;
            report.RiderRetainedFees += riderRetained;
            report.TotalOutstandingBalance += Math.Max(0, balance);
            report.OverpaymentsTotal += Math.Max(0, -balance);
        }

        report.StoreCollected = report.TotalDownpaymentCollected + report.TotalCollectedAtHandover;
        report.TotalCollected = report.StoreCollected + report.RiderRetainedFees;
        return report;
    }

    private static void AddChannel(PaymentChannelBreakdownDto channels, string channel, decimal amount)
    {
        switch (channel)
        {
            case "Cash": channels.Cash += amount; break;
            case "GCash": channels.GCash += amount; break;
            case "Maya": channels.Maya += amount; break;
            case "Bank Transfer": channels.BankTransfer += amount; break;
            default: channels.LegacyUnspecified += amount; break;
        }
    }

    private static decimal GetOrderTotal(Order order) =>
        order.GrandTotal > 0
            ? order.GrandTotal
            : Math.Max(0, order.Price + order.DeliveryFee - order.Discount);

    private static bool IsCompleted(Order order) =>
        order.RoutingStatus == DeliveryStatus.Delivered ||
        string.Equals(order.SettlementCustodyStatus, "Settled", StringComparison.OrdinalIgnoreCase);

    private static string? NormalizeWholeLechonSize(string name)
    {
        var compact = name.Trim().Replace(" ", "", StringComparison.Ordinal).Replace(".", "", StringComparison.Ordinal);
        if (compact.Equals("SuperJumbo", StringComparison.OrdinalIgnoreCase) ||
            compact.Equals("SJumbo", StringComparison.OrdinalIgnoreCase)) return "S. Jumbo";
        return LechonSizeOrder.FirstOrDefault(size =>
            !size.Equals("Belly Cuts", StringComparison.OrdinalIgnoreCase) &&
            size.Replace(" ", "", StringComparison.Ordinal).Replace(".", "", StringComparison.Ordinal)
                .Equals(compact, StringComparison.OrdinalIgnoreCase));
    }

    private static (DateTime Start, DateTime End, string Preset) ResolveRange(
        DateTime? startDate,
        DateTime? endDate,
        string? preset)
    {
        var today = PhilippineTime.Today;
        if (startDate.HasValue || endDate.HasValue)
        {
            var start = (startDate ?? endDate ?? today).Date;
            var end = (endDate ?? startDate ?? today).Date;
            if (end < start) (start, end) = (end, start);
            return (start, end, string.IsNullOrWhiteSpace(preset) ? "Custom Range" : preset.Trim());
        }

        switch ((preset ?? "This Month").Trim().ToLowerInvariant())
        {
            case "today":
                return (today, today, "Today");
            case "this week":
            case "thisweek":
                var daysSinceMonday = ((int)today.DayOfWeek + 6) % 7;
                return (today.AddDays(-daysSinceMonday), today.AddDays(6 - daysSinceMonday), "This Week");
            case "last month":
            case "lastmonth":
                var lastMonthStart = new DateTime(today.Year, today.Month, 1).AddMonths(-1);
                return (lastMonthStart, lastMonthStart.AddMonths(1).AddDays(-1), "Last Month");
            default:
                var monthStart = new DateTime(today.Year, today.Month, 1);
                return (monthStart, monthStart.AddMonths(1).AddDays(-1), "This Month");
        }
    }
}
