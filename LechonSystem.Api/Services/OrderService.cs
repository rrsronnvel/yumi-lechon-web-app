using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using LechonSystem.Api.Data;
using LechonSystem.Api.Models;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Interfaces;
using LechonSystem.Api.Models.DTOs;
using LechonSystem.Api.Common;

namespace LechonSystem.Api.Services
{
    public class OrderService : IOrderService
    {
        private readonly LechonDbContext _context;
        private readonly ISchedulingService _schedulingService;
        private readonly KitchenCapacityService _kitchenCapacity;
        private readonly SplitRiderService _splitRiders;
        private readonly IInventoryService _inventoryService;
        private readonly INotificationSender _notificationSender;
        private readonly IHttpContextAccessor _httpContextAccessor;
        private readonly SalesAdminService _salesAdmins;

        private string CurrentUser => UserIdentityHelper.ResolveDisplayName(_httpContextAccessor.HttpContext?.User);
        private string? CurrentRole => _httpContextAccessor.HttpContext?.User.FindFirst(ClaimTypes.Role)?.Value;

        private static string NormalizeAuditText(string? value) =>
            string.IsNullOrWhiteSpace(value) ? string.Empty : value.Trim();

        private async Task<decimal> GetNoFreebiesDiscountPerPigAsync()
        {
            var setting = await _context.SystemSettings
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.SettingKey == "NoFreebiesDiscountPerPig");
            if (setting != null && decimal.TryParse(
                    setting.SettingValue,
                    System.Globalization.NumberStyles.Any,
                    System.Globalization.CultureInfo.InvariantCulture,
                    out var parsed) &&
                parsed >= 0)
            {
                return parsed;
            }

            return 2000m;
        }

        private static string? TruncatePromoCode(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            var trimmed = value.Trim();
            return trimmed.Length > 100 ? trimmed[..100] : trimmed;
        }

        private static string? TruncatePromoLabel(string? value)
        {
            if (string.IsNullOrWhiteSpace(value)) return null;
            var trimmed = value.Trim();
            return trimmed.Length > 200 ? trimmed[..197] + "..." : trimmed;
        }

        private async Task<(List<PromoPackage> AllPromos, Dictionary<string, PromoPackage> ByCode)> LoadPromoCatalogAsync()
        {
            var allPromos = await _context.PromoPackages
                .AsNoTracking()
                .ToListAsync();
            var byCode = allPromos.ToDictionary(p => p.Code, StringComparer.OrdinalIgnoreCase);
            return (allPromos, byCode);
        }

        private async Task<Dictionary<string, PromoPackage>> LoadPromosForCodesAsync(IEnumerable<string> codes)
        {
            var distinctCodes = codes
                .Where(c => !string.IsNullOrWhiteSpace(c) && !string.Equals(c, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                .Select(c => c.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            if (distinctCodes.Count == 0)
            {
                return new Dictionary<string, PromoPackage>(StringComparer.OrdinalIgnoreCase);
            }

            var upperCodes = distinctCodes.Select(c => c.ToUpperInvariant()).ToList();
            var matched = await _context.PromoPackages
                .AsNoTracking()
                .Where(p => upperCodes.Contains(p.Code.ToUpper()))
                .ToListAsync();

            return matched.ToDictionary(p => p.Code, StringComparer.OrdinalIgnoreCase);
        }

        private static string? BuildSplitPromoLabel(
            IReadOnlyList<PromoSplitRow> splits,
            IReadOnlyDictionary<string, PromoPackage> promosByCode)
        {
            if (splits.Count == 0) return null;
            var parts = splits
                .Where(r => r.PigCount > 0)
                .Select(r =>
                {
                    var label = !string.IsNullOrWhiteSpace(r.PromoPackageLabel)
                        ? r.PromoPackageLabel.Trim()
                        : (promosByCode.TryGetValue(r.PromoPackageCode ?? string.Empty, out var pkg)
                            ? pkg.Name
                            : r.PromoPackageCode);
                    return $"{r.PigCount}× {label}";
                })
                .ToList();

            return parts.Count > 0 ? TruncatePromoLabel(string.Join(" + ", parts)) : null;
        }

        private static void ValidatePromoAndSplits(
            string? promoPackageCode,
            IReadOnlyList<PromoSplitRow> splits,
            DateTime? targetDeliveryTime,
            IReadOnlyList<PromoPackage> allPromos,
            IReadOnlyDictionary<string, PromoPackage> promosByCode,
            bool validateSinglePromo,
            bool validateAllSplits,
            IReadOnlySet<string>? existingSplitCodes = null)
        {
            if (validateSinglePromo &&
                !string.IsNullOrWhiteSpace(promoPackageCode) &&
                !string.Equals(promoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
            {
                promosByCode.TryGetValue(promoPackageCode.Trim(), out var singlePromo);
                PromoDateRules.ValidateSelection(singlePromo, targetDeliveryTime, allPromos);
            }

            if (splits.Count == 0) return;

            foreach (var row in splits)
            {
                var code = (row.PromoPackageCode ?? string.Empty).Trim();
                if (string.IsNullOrWhiteSpace(code))
                {
                    if (validateAllSplits || existingSplitCodes == null)
                    {
                        throw new ArgumentException("Each split promo row must specify a promo package code.");
                    }
                    continue;
                }

                var isExistingCode = existingSplitCodes != null && existingSplitCodes.Contains(code);
                if (!validateAllSplits && isExistingCode)
                {
                    continue;
                }

                if (!promosByCode.TryGetValue(code, out var rowPromo))
                {
                    if (!isExistingCode)
                    {
                        throw new ArgumentException($"Promo package '{code}' was not found.");
                    }
                    continue;
                }

                PromoDateRules.ValidateSelection(rowPromo, targetDeliveryTime, allPromos);
            }
        }

        private static (int WholePigCount, List<(int Kg, int Quantity)> BellyItems) ExtractCategoryCounts(
            IEnumerable<(int ItemCategoryId, int Quantity)> items,
            IReadOnlyDictionary<int, ItemCategory> categories)
        {
            int wholePigCount = 0;
            var bellyGrouped = new Dictionary<int, int>();
            foreach (var (categoryId, quantity) in items)
            {
                if (quantity <= 0 || !categories.TryGetValue(categoryId, out var category)) continue;
                if (category.MinimumWeightKg >= 13m)
                {
                    wholePigCount += quantity;
                }
                else if (FreebiesHelper.IsBellyCategoryName(category.Name, category.MinimumWeightKg))
                {
                    var kg = FreebiesHelper.ExtractBellyKg(category.Name, category.MinimumWeightKg);
                    if (kg >= 2 && kg <= 5)
                    {
                        bellyGrouped[kg] = bellyGrouped.GetValueOrDefault(kg) + quantity;
                    }
                }
            }

            return (wholePigCount, bellyGrouped.OrderBy(k => k.Key).Select(k => (k.Key, k.Value)).ToList());
        }

        internal static bool IsHop2SettlementReference(string? gatewayReferenceId)
        {
            if (string.IsNullOrWhiteSpace(gatewayReferenceId)) return false;
            var reference = gatewayReferenceId.Trim();
            return reference.StartsWith("OWNER_", StringComparison.OrdinalIgnoreCase) ||
                   reference.StartsWith("QR_SETTLE_", StringComparison.OrdinalIgnoreCase) ||
                   reference.StartsWith("SETTLE_", StringComparison.OrdinalIgnoreCase) ||
                   reference.Contains("_ORDER_", StringComparison.OrdinalIgnoreCase);
        }

        internal static bool HasRiderDoorFeeSettlementEvidence(
            FulfillmentType fulfillment,
            decimal deliveryFee,
            DateTime? ownerApprovedAt,
            string? ownerApprovedBy,
            decimal? riderRemittedAmount,
            string? riderSignedBy,
            bool hasHop2PaymentLog) =>
            fulfillment == FulfillmentType.Delivery &&
            deliveryFee > 0m &&
            (hasHop2PaymentLog ||
             ownerApprovedAt.HasValue ||
             !string.IsNullOrWhiteSpace(ownerApprovedBy) ||
             riderRemittedAmount.HasValue ||
             !string.IsNullOrWhiteSpace(riderSignedBy));

        internal static decimal CalculateOperationalBalanceDue(
            FulfillmentType fulfillment,
            decimal grandTotal,
            decimal deliveryFee,
            string? settlementCustodyStatus,
            decimal? heldByStaffAmount,
            decimal? digitalTransferAmount,
            decimal? riderRemittedAmount,
            decimal remittanceVariance,
            DateTime? ownerApprovedAt,
            string? ownerApprovedBy,
            string? riderSignedBy,
            decimal paidAmount,
            bool hasHop2PaymentLog = false)
        {
            var rawBalance = Math.Max(0m, grandTotal - paidAmount);
            var shortageCredit = remittanceVariance < 0m ? Math.Abs(remittanceVariance) : 0m;

            if (string.Equals(settlementCustodyStatus, "Settled", StringComparison.OrdinalIgnoreCase))
            {
                if (rawBalance == 0m)
                {
                    return 0m;
                }

                var settledStoreNetTotal = Math.Max(0m, grandTotal - deliveryFee);
                var hasRiderDoorSettlement = HasRiderDoorFeeSettlementEvidence(
                    fulfillment,
                    deliveryFee,
                    ownerApprovedAt,
                    ownerApprovedBy,
                    riderRemittedAmount,
                    riderSignedBy,
                    hasHop2PaymentLog);

                if (hasRiderDoorSettlement)
                {
                    return paidAmount + shortageCredit >= settledStoreNetTotal
                        ? 0m
                        : Math.Max(0m, settledStoreNetTotal - (paidAmount + shortageCredit));
                }

                if (paidAmount + shortageCredit >= grandTotal)
                {
                    return 0m;
                }

                return rawBalance;
            }

            if (fulfillment != FulfillmentType.Delivery)
            {
                return rawBalance;
            }

            var storeNetTotal = Math.Max(0m, grandTotal - deliveryFee);
            var expectedOutstandingStoreRemittance = Math.Max(0m, storeNetTotal - paidAmount);
            var isAwaitingOwnerVerification =
                string.Equals(settlementCustodyStatus, "InStaffDrawer", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(settlementCustodyStatus, "PendingOwnerVerification", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(settlementCustodyStatus, "AwaitingOwnerDigitalVerification", StringComparison.OrdinalIgnoreCase);
            var staffHasFullNetRemittance =
                isAwaitingOwnerVerification &&
                (paidAmount >= storeNetTotal ||
                 (riderRemittedAmount ?? 0m) + shortageCredit >= expectedOutstandingStoreRemittance ||
                 (Math.Max(0m, heldByStaffAmount ?? 0m) +
                  Math.Max(0m, digitalTransferAmount ?? 0m) +
                  shortageCredit) >= expectedOutstandingStoreRemittance);

            return staffHasFullNetRemittance ? 0m : rawBalance;
        }

        internal static decimal CalculateOperationalBalanceDue(Order order, decimal paidAmount, bool hasHop2PaymentLog = false) =>
            CalculateOperationalBalanceDue(
                order.Fulfillment,
                order.GrandTotal,
                order.DeliveryFee,
                order.SettlementCustodyStatus,
                order.HeldByStaffAmount,
                order.DigitalTransferAmount,
                order.RiderRemittedAmount,
                order.RemittanceVariance,
                order.OwnerApprovedAt,
                order.OwnerApprovedBy,
                order.RiderSignedBy,
                paidAmount,
                hasHop2PaymentLog);

        private static DateTime AsUtc(DateTime value) =>
            DateTime.SpecifyKind(value, DateTimeKind.Utc);

        private static DateTime? AsUtc(DateTime? value) =>
            value.HasValue ? DateTime.SpecifyKind(value.Value, DateTimeKind.Utc) : null;

        public static async Task<int> ReopenStaleSettledOrdersAsync(LechonDbContext context)
        {
            var settledOrders = await context.Orders
                .Where(o => !o.IsCancelled && o.SettlementCustodyStatus == "Settled")
                .ToListAsync();

            if (settledOrders.Count == 0) return 0;

            var activePayments = await context.PaymentLogs
                .AsNoTracking()
                .Where(p => p.Order != null &&
                            !p.Order.IsCancelled &&
                            p.Order.SettlementCustodyStatus == "Settled" &&
                            p.Status == PaymentStatus.Success &&
                            !p.IsVoided)
                .Select(p => new { p.OrderId, p.Amount, p.GatewayReferenceId })
                .ToListAsync();

            var paymentLookup = activePayments.ToLookup(p => p.OrderId);
            var repairedCount = 0;
            var now = DateTime.UtcNow;

            foreach (var order in settledOrders)
            {
                var orderPayments = paymentLookup[order.Id].ToList();
                var ledgerTotal = orderPayments.Sum(p => p.Amount);
                var hasHop2PaymentLog = orderPayments.Any(p => IsHop2SettlementReference(p.GatewayReferenceId));
                var effectiveTotalPaid = Math.Max(ledgerTotal, order.Downpayment);

                // Never disturb legacy pre-ledger settled orders that have OwnerApprovedAt
                // recorded without any payment logs or cached downpayment.
                if (order.OwnerApprovedAt.HasValue && ledgerTotal == 0m && order.Downpayment == 0m)
                {
                    continue;
                }

                var hasActiveCustody =
                    (order.HeldByStaffAmount ?? 0m) > 0m || (order.DigitalTransferAmount ?? 0m) > 0m;
                if (hasActiveCustody)
                {
                    continue;
                }

                var balanceDue = CalculateOperationalBalanceDue(order, effectiveTotalPaid, hasHop2PaymentLog);
                if (balanceDue <= 0m)
                {
                    continue;
                }

                order.SettlementCustodyStatus = "Uncollected";
                order.HeldByStaffAmount = null;
                order.HeldByStaffMethod = null;
                order.DigitalTransferAmount = null;
                order.DigitalTransferMethod = null;
                order.DigitalReferenceNote = null;
                order.UpdatedAt = now;

                context.OrderAuditLogs.Add(new OrderAuditLog
                {
                    OrderId = order.Id,
                    ActionType = "Balance Reopened (Startup Repair)",
                    Changes = $"[Startup Repair] Order was stuck in Settled status with Grand Total ₱{order.GrandTotal:N2} exceeding Total Paid ₱{effectiveTotalPaid:N2}. Re-opened settlement custody to Uncollected (Balance Due: ₱{balanceDue:N2}).",
                    ChangedBy = "System Startup Repair",
                    Timestamp = now,
                    CreatedAt = now
                });

                repairedCount++;
            }

            if (repairedCount > 0)
            {
                await context.SaveChangesAsync();
            }

            return repairedCount;
        }

        private static decimal CalculateRiderFeeSettledAtDoor(Order order, decimal paidAmount, decimal balanceDue)
        {
            var storeNetTotal = Math.Max(0, order.GrandTotal - order.DeliveryFee);
            var shortageCredit = Math.Max(0m, -order.RemittanceVariance);
            return order.Fulfillment == FulfillmentType.Delivery &&
                   balanceDue == 0 &&
                   order.DeliveryFee > 0 &&
                   paidAmount + shortageCredit == storeNetTotal
                ? order.DeliveryFee
                : 0;
        }

        public OrderService(
            LechonDbContext context,
            ISchedulingService schedulingService,
            KitchenCapacityService kitchenCapacity,
            SplitRiderService splitRiders,
            IInventoryService inventoryService,
            INotificationSender notificationSender,
            IHttpContextAccessor httpContextAccessor,
            SalesAdminService salesAdmins)
        {
            _context = context;
            _schedulingService = schedulingService;
            _kitchenCapacity = kitchenCapacity;
            _splitRiders = splitRiders;
            _inventoryService = inventoryService;
            _notificationSender = notificationSender;
            _httpContextAccessor = httpContextAccessor;
            _salesAdmins = salesAdmins;
        }

        private static DateTime AsStoreLocal(DateTime value) =>
            DateTime.SpecifyKind(value, DateTimeKind.Unspecified);

        internal static bool IsPriorDayDeparture(DateTime target, DateTime departure, FulfillmentType fulfillment) =>
            departure.Date == target.Date.AddDays(-1) &&
            (fulfillment == FulfillmentType.Lalamove ||
             (fulfillment == FulfillmentType.Delivery && departure > target.AddDays(-1)));

        internal static DateTime ResolveDepartureTime(
            DateTime targetDeliveryTime,
            DateTime? requestedDepartureTime,
            FulfillmentType fulfillment)
        {
            var target = AsStoreLocal(targetDeliveryTime);

            if (requestedDepartureTime.HasValue)
            {
                var requested = AsStoreLocal(requestedDepartureTime.Value);
                // Keep genuine overnight departures and normalize stale dates from edits.
                if (IsPriorDayDeparture(target, requested, fulfillment))
                {
                    return requested;
                }

                return target.Date.Add(requested.TimeOfDay);
            }

            if (fulfillment == FulfillmentType.Pickup || fulfillment == FulfillmentType.Lalamove)
            {
                return target;
            }

            return target.AddHours(-1);
        }

        public async Task<Order> CreateOrderAsync(CreateOrderRequest request)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);

            var isDraft = request.IsDraft || !request.TargetDeliveryTime.HasValue;
            var effectiveTargetDeliveryTime = request.IsTimeTbd && request.TargetDeliveryTime.HasValue
                ? request.TargetDeliveryTime.Value.Date.AddHours(12)
                : request.TargetDeliveryTime;

            if (!isDraft && effectiveTargetDeliveryTime.HasValue && effectiveTargetDeliveryTime.Value.Year < 2025)
            {
                effectiveTargetDeliveryTime = PhilippineTime.NormalizeYear(effectiveTargetDeliveryTime.Value);
            }
            if (request.RiderDepartureTime.HasValue && request.RiderDepartureTime.Value.Year < 2025)
            {
                request.RiderDepartureTime = PhilippineTime.NormalizeYear(request.RiderDepartureTime.Value);
            }

            var isOwner = _httpContextAccessor.HttpContext?.User.IsInRole(AppRoles.Owner) ?? false;
            var isOwnerConfirmed = isOwner;
            var downpaymentMethod = request.Downpayment > 0
                ? PaymentChannels.Normalize(request.DownpaymentMethod, "GCash")
                : "None";
            var today = PhilippineTime.Today;
            var todayCount = await _context.Orders.CountAsync(o => o.CreatedAt >= today && o.CreatedAt < today.AddDays(1));
            var orderReference = $"{today:MMddyy}-{(todayCount + 1):D3}";

            DateTime? effectiveDepartureTime = null;
            if (!request.IsTimeTbd && effectiveTargetDeliveryTime.HasValue)
            {
                effectiveTargetDeliveryTime = AsStoreLocal(effectiveTargetDeliveryTime.Value);
                effectiveDepartureTime = ResolveDepartureTime(
                    effectiveTargetDeliveryTime.Value,
                    request.RiderDepartureTime,
                    request.Fulfillment);
            }
            else if (!request.IsTimeTbd)
            {
                effectiveDepartureTime = request.RiderDepartureTime;
            }

            var bookingItems = request.Items.Select(item =>
                new KitchenCapacityItem(item.ItemCategoryId, item.Quantity)).ToList();
            var capacity = !isDraft && !request.IsTimeTbd && effectiveTargetDeliveryTime.HasValue
                ? await _kitchenCapacity.EvaluateAsync(effectiveTargetDeliveryTime.Value, effectiveDepartureTime,
                    request.Fulfillment, request.KitchenBranch, request.KitchenBatchCode, bookingItems, null)
                : null;
            RequireCapacityApproval(capacity, isOwner && request.CapacityOverrideApproved);
            var kitchenBranch = capacity?.BranchCode ?? (await _kitchenCapacity.ResolveBranchAsync(request.KitchenBranch)).Code;

            var rawContactNumber = !string.IsNullOrWhiteSpace(request.ContactNumber)
                ? request.ContactNumber.Trim()
                : (request.CustomerPhone ?? string.Empty).Trim();
            var rawPrimaryPhone = CustomerService.ExtractPrimaryContactNumber(rawContactNumber);
            var normalizedPhone = CustomerService.NormalizePhoneNumber(rawContactNumber);

            var rawDeliveryAddress = !string.IsNullOrWhiteSpace(request.DeliveryAddress)
                ? request.DeliveryAddress
                : request.Address;
            var resolvedDeliveryAddress = OrderAttention.SanitizeAddressForFulfillment(rawDeliveryAddress, request.Fulfillment);

            var order = new Order
            {
                // -- Core Details --
                OrderReference = orderReference,
                IsDraft = isDraft,
                IsTimeTbd = request.IsTimeTbd,
                CustomerName = request.CustomerName,
                FacebookName = request.FacebookName,
                TargetDeliveryTime = effectiveTargetDeliveryTime,
                RiderDepartureTime = effectiveDepartureTime,
                KitchenBranch = kitchenBranch,
                KitchenBatchCode = capacity is { IncomingPits: > 0 } ? capacity.BatchCode : null,
                CapacityOverrideApproved = capacity?.RequiresOwnerOverride == true,
                CapacityOverrideReason = capacity?.RequiresOwnerOverride == true
                    ? NormalizeCapacityReason(request.CapacityOverrideReason)
                    : null,
                Fulfillment = request.Fulfillment,
                IsDeliveryDetailsConfirmed = false,

                // -- 🚀 NEW MAPPINGS HERE --
                ContactNumber = rawContactNumber,
                DeliveryAddress = resolvedDeliveryAddress,
                Landmark = request.Landmark,
                Source = request.Source,
                EventType = request.EventType,
                Remarks = request.Remarks,
                IsTrustedCustomer = request.IsTrustedCustomer,

                // -- 💰 FINANCIAL MAPPINGS --
                Price = request.Price,
                AddOns = request.AddOns,
                DeliveryFee = request.DeliveryFee,
                Downpayment = request.Downpayment,
                DownpaymentMethod = downpaymentMethod,
                FreebiesSummary = request.FreebiesSummary,
                FreebiesConfigJson = request.FreebiesConfigJson,
                PromoPackageCode = TruncatePromoCode(request.PromoPackageCode),
                PromoPackageLabel = TruncatePromoLabel(request.PromoPackageLabel),
                IsOwnerConfirmed = isOwnerConfirmed,
                OwnerConfirmedAt = isOwnerConfirmed ? DateTime.UtcNow : null,
                OwnerConfirmedBy = isOwnerConfirmed ? CurrentUser : null,
                Discount = request.Discount,
                GrandTotal = request.GrandTotal,
                CreatedBy = CurrentUser,
                AssistedByAdmin = await _salesAdmins.NormalizeForOrderAsync(request.AssistedByAdmin)
            };

            if (!string.IsNullOrWhiteSpace(normalizedPhone))
            {
                var profile = await _context.CustomerProfiles
                    .FirstOrDefaultAsync(c => c.ContactNumber == normalizedPhone || c.ContactNumber == rawPrimaryPhone);

                if (profile != null)
                {
                    profile.TotalOrdersCount += 1;
                    profile.FullName = request.CustomerName;
                    profile.FacebookName = !string.IsNullOrWhiteSpace(request.FacebookName)
                        ? request.FacebookName.Trim()
                        : profile.FacebookName;
                    profile.DefaultAddress = !string.IsNullOrWhiteSpace(resolvedDeliveryAddress)
                        && !OrderAttention.IsStorePickupAddressPlaceholder(resolvedDeliveryAddress)
                        ? resolvedDeliveryAddress.Trim()
                        : profile.DefaultAddress;
                    profile.DefaultLandmark = !string.IsNullOrWhiteSpace(request.Landmark)
                        ? request.Landmark.Trim()
                        : profile.DefaultLandmark;
                    profile.IsVip = request.IsTrustedCustomer || profile.IsVip;
                    profile.UpdatedAt = DateTime.UtcNow;
                }
                else
                {
                    var priorOrdersCount = await _context.Orders
                        .CountAsync(o => !o.IsCancelled && (o.ContactNumber.Contains(normalizedPhone) || o.ContactNumber.Contains(rawPrimaryPhone)));

                    var newProfile = new CustomerProfile
                    {
                        ContactNumber = normalizedPhone,
                        FullName = request.CustomerName,
                        FacebookName = string.IsNullOrWhiteSpace(request.FacebookName) ? null : request.FacebookName.Trim(),
                        DefaultAddress = string.IsNullOrWhiteSpace(resolvedDeliveryAddress) ? null : resolvedDeliveryAddress.Trim(),
                        DefaultLandmark = string.IsNullOrWhiteSpace(request.Landmark) ? null : request.Landmark.Trim(),
                        IsVip = request.IsTrustedCustomer,
                        TotalOrdersCount = priorOrdersCount + 1,
                        CreatedAt = DateTime.UtcNow,
                        UpdatedAt = DateTime.UtcNow
                    };
                    _context.CustomerProfiles.Add(newProfile);
                }
            }

            var categoryIds = request.Items.Select(i => i.ItemCategoryId).Distinct().ToList();
            var categories = await _context.ItemCategories
                .Where(c => categoryIds.Contains(c.Id))
                .ToDictionaryAsync(c => c.Id, c => c);

            foreach (var itemDto in request.Items)
            {
                if (!categories.TryGetValue(itemDto.ItemCategoryId, out var category))
                {
                    throw new InvalidOperationException($"Category with ID {itemDto.ItemCategoryId} not found.");
                }

                var orderItem = new OrderItem
                {
                    ItemCategoryId = itemDto.ItemCategoryId,
                    Quantity = itemDto.Quantity,
                    Price = category.BasePrice,
                    TotalPrice = category.BasePrice * itemDto.Quantity
                };
                order.OrderItems.Add(orderItem);
            }

            var isNonLechonOrder = request.Items.Any() && request.Items.All(item =>
                categories.TryGetValue(item.ItemCategoryId, out var category) && category.MinimumWeightKg <= 0);
            if (isNonLechonOrder)
            {
                order.EventType = null;
                order.RiderDepartureTime = null;
                order.FreebiesSummary = null;
                order.FreebiesConfigJson = null;
                order.PromoPackageCode = null;
                order.PromoPackageLabel = null;
            }
            else
            {
                var (wholePigCount, bellyItems) = ExtractCategoryCounts(request.Items.Select(i => (i.ItemCategoryId, i.Quantity)), categories);
                var createSplits = FreebiesHelper.ParsePromoSplits(order.FreebiesConfigJson);
                if (createSplits.Count > 0 && string.IsNullOrWhiteSpace(order.PromoPackageCode))
                {
                    order.PromoPackageCode = "MIXED_SPLIT";
                }

                var hasPromoSelection = !string.IsNullOrWhiteSpace(order.PromoPackageCode) || createSplits.Count > 0;
                List<PromoPackage> allPromos = [];
                var promosByCode = new Dictionary<string, PromoPackage>(StringComparer.OrdinalIgnoreCase);
                PromoPackage? promoPackage = null;
                if (hasPromoSelection)
                {
                    (allPromos, promosByCode) = await LoadPromoCatalogAsync();
                    if (!string.IsNullOrWhiteSpace(order.PromoPackageCode) &&
                        !string.Equals(order.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                    {
                        promosByCode.TryGetValue(order.PromoPackageCode, out promoPackage);
                    }

                    ValidatePromoAndSplits(
                        order.PromoPackageCode,
                        createSplits,
                        effectiveTargetDeliveryTime,
                        allPromos,
                        promosByCode,
                        validateSinglePromo: true,
                        validateAllSplits: true);
                }

                if (string.IsNullOrWhiteSpace(order.PromoPackageLabel))
                {
                    if (createSplits.Count > 0)
                    {
                        order.PromoPackageLabel = BuildSplitPromoLabel(createSplits, promosByCode);
                    }
                    else if (promoPackage != null)
                    {
                        order.PromoPackageLabel = TruncatePromoLabel(promoPackage.Name);
                    }
                }
                else
                {
                    order.PromoPackageLabel = TruncatePromoLabel(order.PromoPackageLabel);
                }

                order.PromoPackageCode = TruncatePromoCode(order.PromoPackageCode);

                var noFreebiesDiscount = await GetNoFreebiesDiscountPerPigAsync();
                var (normalizedSummary, normalizedJson) = FreebiesHelper.NormalizeOrderFreebies(
                    order.FreebiesConfigJson,
                    order.FreebiesSummary,
                    order.PromoPackageCode,
                    order.PromoPackageLabel,
                    promoPackage,
                    wholePigCount,
                    bellyItems,
                    noFreebiesDiscount,
                    includeConfig: true,
                    promosByCode: promosByCode);
                order.FreebiesSummary = normalizedSummary;
                order.FreebiesConfigJson = normalizedJson;
            }

            _context.Orders.Add(order);
            await _context.SaveChangesAsync();

            if (order.Downpayment > 0)
            {
                _context.PaymentLogs.Add(new PaymentLog
                {
                    OrderId = order.Id,
                    GatewayReferenceId = $"ORDER_DP_{order.Id}_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}",
                    Provider = PaymentChannels.ToProvider(order.DownpaymentMethod),
                    PaymentMethod = order.DownpaymentMethod,
                    Amount = order.Downpayment,
                    Status = PaymentStatus.Success,
                    RecordedByRole = CurrentRole
                });
            }

            if (!order.IsDraft && !order.IsTimeTbd && order.TargetDeliveryTime.HasValue)
            {
                foreach (var savedItem in order.OrderItems)
                {
                    if (!categories.TryGetValue(savedItem.ItemCategoryId, out var cat) || cat.MinimumWeightKg <= 0)
                    {
                        continue; // Exclude add-ons from kitchen schedules and freezer reservations
                    }

                    await _schedulingService.SynchronizeItemSchedulesAsync(savedItem, order, cat);

                    await _inventoryService.CreatePendingReservationAsync(
                        order.Id,
                        savedItem.ItemCategoryId,
                        order.TargetDeliveryTime.Value,
                        order.IsTrustedCustomer,
                        order.Downpayment,
                        savedItem.Quantity
                    );
                }
            }

            var auditLog = new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = order.IsDraft ? "Draft Created" : "Order Created",
                Changes = order.IsDraft
                    ? $"Draft inquiry #{order.OrderReference} created for {order.CustomerName} (Est. Total: ₱{order.GrandTotal:N2})"
                    : $"Order #{order.OrderReference} created for {order.CustomerName} (Total: ₱{order.GrandTotal:N2})",
                ChangedBy = CurrentUser,
                Timestamp = DateTime.UtcNow
            };
            if (order.AssistedByAdmin is not null)
                auditLog.Changes += $" | Assisted by admin: '{order.AssistedByAdmin}'";
            _context.OrderAuditLogs.Add(auditLog);
            if (capacity?.RequiresOwnerOverride == true)
                RecordCapacityOverride(order, capacity);

            await _context.SaveChangesAsync();
            if (!order.IsTimeTbd && order.TargetDeliveryTime.HasValue)
            {
                await _schedulingService.RealignOrderScheduleDatesAsync(order.Id);
            }
            await transaction.CommitAsync();
            return order;
        }

        private static string? NormalizeCapacityReason(string? reason) =>
            string.IsNullOrWhiteSpace(reason) ? null : reason.Trim();

        private static void RequireCapacityApproval(KitchenCapacityEvaluation? capacity, bool approved)
        {
            if (capacity?.RequiresOwnerOverride == true && !approved)
                throw new KitchenCapacityExceededException(capacity);
        }

        private void RecordCapacityOverride(Order order, KitchenCapacityEvaluation capacity)
        {
            var note = order.CapacityOverrideReason is null ? string.Empty : $" Reason: {order.CapacityOverrideReason}";
            void Record(string action, string changes) => _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = action,
                Changes = changes + note,
                ChangedBy = CurrentUser,
                Timestamp = DateTime.UtcNow
            });

            if (capacity.ViolatesEarliestSalang)
                Record("Owner VIP Early Salang Override",
                    FormattableString.Invariant($"Owner approved early Salang at {capacity.ComputedSalangTime:MMM dd, yyyy h:mm tt} before kitchen opening at {capacity.EarliestAllowedSalangTime:MMM dd, yyyy h:mm tt}."));
            if (capacity.SizeCapBlocked)
                Record("Owner Peak Size Cap Override", $"Owner approved booking above XXL: {string.Join(", ", capacity.BlockedHeavyweightSizes ?? [])}.");
            if (capacity.ProjectedPits > capacity.MaxPits)
            {
                var result = capacity.CanFitWithOwnerSqueeze ? "belly squeeze" : "force-book";
                Record("Kitchen Capacity Override", $"Owner approved pit capacity override / {result} ({capacity.ProjectedPits}/{capacity.MaxPits} pits). " +
                    $"Squeezed projection: {capacity.SqueezedProjectedPits}/{capacity.MaxPits} pits.");
            }
        }

        public async Task<bool> ConfirmPaymentAsync(int orderId)
        {
            var reservations = await _context.InventoryReservations
                .Where(r => r.OrderId == orderId && !r.IsCancelled &&
                    r.Status != ReservationStatus.Cancelled && r.ReservationStatus != ReservationStatus.Cancelled &&
                    r.Status != ReservationStatus.Fulfilled && r.ReservationStatus != ReservationStatus.Fulfilled)
                .ToListAsync();

            if (reservations.Count == 0)
            {
                // Payment processing can still move an order to Settled even when
                // the order has no reservation row (for example, a repaired legacy
                // order). The shared inventory gate is idempotent and will no-op
                // unless the order is in a completed state with a stock bracket.
                await _inventoryService.DeductOrderStockIfCompletedAsync(orderId, CurrentUser);
                return false;
            }

            foreach (var reservation in reservations)
            {
                reservation.Status = ReservationStatus.Committed;
                reservation.ReservationStatus = ReservationStatus.Committed;
            }

            var order = await _context.Orders.FindAsync(orderId);
            if (order == null) return false;

            string customerPhone = order.ContactNumber;
            string message = $"Hi {order.CustomerName}, your downpayment for your Yumi's Lechon booking has been verified! Your lechon reservation is now locked in. 🐷";

            bool dispatchSuccess = await _notificationSender.SendMessageAsync(customerPhone, message);

            var log = new NotificationLog
            {
                OrderId = order.Id,
                RecipientPhone = customerPhone,
                MessageBody = message,
                SentAt = DateTime.UtcNow,
                IsSuccess = dispatchSuccess
            };

            _context.NotificationLogs.Add(log);
            await _context.SaveChangesAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(orderId, CurrentUser);
            return true;
        }

        public async Task<bool> ConfirmDeliveryDetailsAsync(int orderId)
        {
            var order = await _context.Orders.FindAsync(orderId);

            if (order == null) return false;

            order.IsDeliveryDetailsConfirmed = true;

            await _context.SaveChangesAsync();
            return true;
        }

        public async Task<bool> ConfirmOrderByOwnerAsync(int orderId, string ownerUsername)
        {
            var order = await _context.Orders.FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null || order.IsCancelled) return false;

            var confirmedBy = await UserIdentityHelper.ResolveDisplayNameAsync(_httpContextAccessor.HttpContext?.User, _context, ownerUsername);
            order.IsOwnerConfirmed = true;
            order.OwnerConfirmedAt = DateTime.UtcNow;
            order.OwnerConfirmedBy = confirmedBy;
            order.UpdatedAt = DateTime.UtcNow;

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = "Owner Confirmation",
                Changes = $"Order verified and confirmed by Owner ({confirmedBy})",
                ChangedBy = confirmedBy,
                Timestamp = DateTime.UtcNow
            });

            await _context.SaveChangesAsync();
            return true;
        }

        public async Task<bool> CancelOrderAsync(int orderId, string reason = "Cancelled by dispatcher")
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            await SplitRiderSchema.LockOrderAsync(_context, orderId);

            // 1. Find the master order
            var order = await _context.Orders.FindAsync(orderId);

            // 2. Protect against bad requests (order doesn't exist or is already cancelled)
            if (order == null || order.IsCancelled) return false;

            // 3. Flip the kill-switch
            order.IsCancelled = true;
            order.CancellationReason = reason;
            order.UpdatedAt = DateTime.UtcNow;

            // 4. Release/cancel all linked InventoryReservations
            var reservations = await _context.InventoryReservations
                .Where(r => r.OrderId == orderId)
                .ToListAsync();

            foreach (var res in reservations)
            {
                res.IsCancelled = true;
                res.Status = ReservationStatus.Cancelled;
                res.ReservationStatus = ReservationStatus.Cancelled;
            }

            var auditLog = new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = "Order Cancelled",
                Changes = $"Order cancelled. Reason: {reason}",
                ChangedBy = CurrentUser,
                Timestamp = DateTime.UtcNow
            };
            _context.OrderAuditLogs.Add(auditLog);

            // 5. Save everything to the SQL database and unlink any steel-pole pairings cleanly
            await _context.SaveChangesAsync();
            await _schedulingService.ReconcileOrderPiggybackLinksAsync(orderId, forceUnlink: true);
            await transaction.CommitAsync();

            return true;
        }

        public async Task<List<OrderDirectoryDto>> GetOrderDirectoryAsync(string? searchTerm, string? filterTab, DateTime? date = null, DateOnly? createdDate = null)
        {
            var query = _context.Orders.AsNoTracking().AsQueryable();

            if (!string.IsNullOrWhiteSpace(searchTerm))
            {
                var term = searchTerm.Trim().TrimStart('#');
                query = query.Where(o => 
                    o.CustomerName.Contains(term) ||
                    (o.FacebookName != null && o.FacebookName.Contains(term)) ||
                    o.OrderReference.Contains(term) ||
                    o.ContactNumber.Contains(term) ||
                    o.Id.ToString().Contains(term));
            }

            var tab = (filterTab ?? "upcoming").Trim().ToLowerInvariant();
            var byCreation = tab is "created-date" or "createdtoday";
            switch (tab)
            {
                case "created-date":
                case "createdtoday":
                    var startUtc = PhilippineTime.DayStartUtc(createdDate ?? DateOnly.FromDateTime(PhilippineTime.Today));
                    var endUtc = startUtc.AddDays(1);
                    query = query.Where(o => !o.IsCancelled && o.CreatedAt >= startUtc && o.CreatedAt < endUtc)
                        .OrderByDescending(o => o.CreatedAt).ThenByDescending(o => o.Id);
                    break;
                case "drafts":
                    query = query.Where(o => !o.IsCancelled && o.IsDraft);
                    query = query.OrderByDescending(o => o.UpdatedAt ?? o.CreatedAt);
                    break;

                case "recent":
                    var cutoff = DateTime.UtcNow.AddHours(-48);
                    query = query.Where(o => 
                        !o.IsDraft &&
                        ((o.UpdatedAt.HasValue && o.UpdatedAt.Value >= cutoff) ||
                        _context.OrderAuditLogs.Any(a => a.OrderId == o.Id && a.Timestamp >= cutoff)));
                    query = query.OrderByDescending(o => o.UpdatedAt ?? o.CreatedAt);
                    break;

                case "balance-due":
                    query = query.Where(o => !o.IsDraft && !o.IsCancelled
                        && o.SettlementCustodyStatus != "Settled"
                        && ((o.GrandTotal - o.Downpayment) > 0
                            || o.SettlementCustodyStatus == "InStaffDrawer"));
                    query = query.OrderBy(o => o.TargetDeliveryTime);
                    break;

                case "past-30":
                    var past30Cutoff = PhilippineTime.Today.AddDays(-30);
                    var today = PhilippineTime.Today;
                    query = query.Where(o => !o.IsDraft && !o.IsCancelled && o.TargetDeliveryTime != null && o.TargetDeliveryTime < today && o.TargetDeliveryTime >= past30Cutoff);
                    query = query.OrderByDescending(o => o.TargetDeliveryTime);
                    break;

                case "cancelled":
                    query = query.Where(o => o.IsCancelled == true);
                    query = query.OrderByDescending(o => o.UpdatedAt ?? o.CreatedAt);
                    break;

                case "all":
                case "all-time":
                    query = query.Where(o => !o.IsCancelled);
                    query = query.OrderByDescending(o => o.TargetDeliveryTime);
                    break;

                case "upcoming":
                default:
                    var upcomingToday = PhilippineTime.Today;
                    query = query.Where(o =>
                        !o.IsCancelled &&
                        o.TargetDeliveryTime.HasValue &&
                        o.TargetDeliveryTime.Value.Year >= 2025 &&
                        o.TargetDeliveryTime.Value >= upcomingToday);
                    query = query.OrderBy(o => o.TargetDeliveryTime);
                    break;
            }

            if (!byCreation && date.HasValue)
            {
                var targetDate = date.Value.Date;
                var nextDate = targetDate.AddDays(1);
                query = query.Where(o => o.TargetDeliveryTime.HasValue
                    && o.TargetDeliveryTime.Value >= targetDate
                    && o.TargetDeliveryTime.Value < nextDate);
            }

            var recentCutoff = DateTime.UtcNow.AddHours(-48);

            var directoryRows = await query
                .AsSplitQuery()
                .Select(o => new
                {
                    o.DeliveryFee,
                    o.OwnerApprovedAt,
                    o.OwnerApprovedBy,
                    o.RiderRemittedAmount,
                    o.RiderSignedBy,
                    o.DigitalTransferAmount,
                    Dto = new OrderDirectoryDto
                    {
                        Id = o.Id,
                        OrderReference = o.OrderReference,
                        IsDraft = o.IsDraft,
                        IsTimeTbd = o.IsTimeTbd,
                        CustomerName = o.CustomerName,
                        FacebookName = o.FacebookName,
                        ContactNumber = o.ContactNumber ?? string.Empty,
                        Source = o.Source ?? string.Empty,
                        EventType = o.EventType,
                        DeliveryAddress = o.DeliveryAddress,
                        Landmark = o.Landmark,
                        Remarks = o.Remarks,
                        Fulfillment = (int)o.Fulfillment,
                        RoutingStatus = o.RoutingStatus.ToString(),
                        TargetDeliveryTime = o.TargetDeliveryTime,
                        RiderDepartureTime = o.RiderDepartureTime,
                        ItemsCount = o.OrderItems.Sum(i => i.Quantity),
                        HasRoastItems = o.OrderItems.Any(i => i.ItemCategory != null && i.ItemCategory.MinimumWeightKg > 0),
                        GrandTotal = o.GrandTotal,
                        Downpayment = o.Downpayment,
                        DownpaymentMethod = o.DownpaymentMethod,
                        FreebiesSummary = o.FreebiesSummary,
                        FreebiesConfigJson = o.FreebiesConfigJson,
                        PromoPackageCode = o.PromoPackageCode,
                        PromoPackageLabel = o.PromoPackageLabel,
                        BalanceDue = 0m,
                        IsTrustedCustomer = o.IsTrustedCustomer,
                        IsCancelled = o.IsCancelled,
                        CancellationReason = o.CancellationReason,
                        CreatedBy = o.CreatedBy,
                        CreatedAt = DateTime.SpecifyKind(o.CreatedAt, DateTimeKind.Utc),
                        AssistedByAdmin = o.AssistedByAdmin,
                        UpdatedAt = o.UpdatedAt.HasValue ? DateTime.SpecifyKind(o.UpdatedAt.Value, DateTimeKind.Utc) : null,
                        HasRecentEdits = o.UpdatedAt.HasValue && o.UpdatedAt.Value >= recentCutoff,
                        SettlementCustodyStatus = o.SettlementCustodyStatus ?? "Uncollected",
                        HeldByStaffAmount = o.HeldByStaffAmount,
                        HeldPaymentMethod = o.HeldByStaffMethod,
                        IsRemittedToOwner = o.SettlementCustodyStatus == "Settled",
                        RiderName = o.DeliveryTrip != null ? o.DeliveryTrip.RiderName : o.RiderSignedBy,
                        ExpectedNetRemittance = o.Fulfillment != FulfillmentType.Delivery ? 0m
                            : o.RemittanceVariance != 0m && o.RiderRemittedAmount.HasValue
                                ? o.RiderRemittedAmount.Value - o.RemittanceVariance
                                : Math.Max(0m, (o.GrandTotal > 0m ? o.GrandTotal - o.DeliveryFee : o.Price - o.Discount) - o.Downpayment),
                        RemittanceVariance = o.RemittanceVariance,
                        RiderShortageCollected = o.RiderShortageCollected,
                        IsOwnerConfirmed = o.IsOwnerConfirmed,
                        OwnerConfirmedAt = o.OwnerConfirmedAt.HasValue ? DateTime.SpecifyKind(o.OwnerConfirmedAt.Value, DateTimeKind.Utc) : null,
                        OwnerConfirmedBy = o.OwnerConfirmedBy,
                        Items = o.OrderItems.Select(i => new OrderDirectoryItemDto
                        {
                            Quantity = i.Quantity,
                            CategoryName = i.ItemCategory != null ? i.ItemCategory.Name : string.Empty,
                            MinimumWeightKg = i.ItemCategory != null ? i.ItemCategory.MinimumWeightKg : 0,
                            MaximumWeightKg = i.ItemCategory != null ? i.ItemCategory.MaximumWeightKg : 0,
                            FulfilledCategoryName = i.FulfilledItemCategory != null ? i.FulfilledItemCategory.Name : null,
                            IsRoastItem = i.ItemCategory != null && i.ItemCategory.MinimumWeightKg > 0,
                            CustomWeightDisplay = i.OrderItemSchedules.Where(schedule => schedule.UnitIndex == 1)
                                .Select(schedule => schedule.CustomWeightDisplay).FirstOrDefault()
                        }).ToList()
                    }
                })
                .ToListAsync();

            var directory = directoryRows.Select(r => r.Dto).ToList();
            if (directory.Count == 0) return directory;

            var directoryOrderIds = query.Select(o => o.Id);
            var directoryPayments = await _context.PaymentLogs
                .AsNoTracking()
                .Where(p => directoryOrderIds.Contains(p.OrderId) &&
                            p.Status == PaymentStatus.Success &&
                            !p.IsVoided)
                .Select(p => new { p.OrderId, p.PaymentMethod, p.Provider, p.Amount, p.GatewayReferenceId })
                .ToListAsync();
            var paymentsByOrder = directoryPayments.ToLookup(p => p.OrderId);

            foreach (var row in directoryRows)
            {
                var orderLogs = paymentsByOrder[row.Dto.Id].ToList();
                var ledgerPaid = orderLogs.Sum(p => p.Amount);
                var hasHop2Payment = orderLogs.Any(p => IsHop2SettlementReference(p.GatewayReferenceId));
                var effectivePaid = Math.Max(ledgerPaid, row.Dto.Downpayment);

                row.Dto.BalanceDue = CalculateOperationalBalanceDue(
                    (FulfillmentType)row.Dto.Fulfillment,
                    row.Dto.GrandTotal,
                    row.DeliveryFee,
                    row.Dto.SettlementCustodyStatus,
                    row.Dto.HeldByStaffAmount,
                    row.DigitalTransferAmount,
                    row.RiderRemittedAmount,
                    row.Dto.RemittanceVariance,
                    row.OwnerApprovedAt,
                    row.OwnerApprovedBy,
                    row.RiderSignedBy,
                    effectivePaid,
                    hasHop2Payment);
                row.Dto.IsRemittedToOwner =
                    string.Equals(row.Dto.SettlementCustodyStatus, "Settled", StringComparison.OrdinalIgnoreCase) &&
                    row.Dto.BalanceDue == 0m;
            }

            var promoCodes = directory
                .SelectMany(o =>
                {
                    var splitCodes = FreebiesHelper.ExtractPromoSplitCodes(o.FreebiesConfigJson);
                    if (!string.IsNullOrWhiteSpace(o.PromoPackageCode) &&
                        !string.Equals(o.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                    {
                        splitCodes.Add(o.PromoPackageCode.Trim());
                    }
                    return splitCodes;
                })
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            var promosByCode = await LoadPromosForCodesAsync(promoCodes);
            var hasFreebiesConfig = promoCodes.Count > 0 || directory.Any(o => !string.IsNullOrWhiteSpace(o.FreebiesConfigJson));
            var noFreebiesDiscount = hasFreebiesConfig ? await GetNoFreebiesDiscountPerPigAsync() : 2000m;

            foreach (var item in directory)
            {
                if (!string.IsNullOrWhiteSpace(item.PromoPackageCode) || !string.IsNullOrWhiteSpace(item.FreebiesConfigJson))
                {
                    PromoPackage? promoPkg = null;
                    if (!string.IsNullOrWhiteSpace(item.PromoPackageCode) &&
                        !string.Equals(item.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                    {
                        promosByCode.TryGetValue(item.PromoPackageCode, out promoPkg);
                    }
                    var wholePigCount = item.Items
                        .Where(i => i.MinimumWeightKg >= 13m)
                        .Sum(i => i.Quantity);
                    var bellyGrouped = new Dictionary<int, int>();
                    foreach (var line in item.Items)
                    {
                        if (line.Quantity <= 0) continue;
                        if (FreebiesHelper.IsBellyCategoryName(line.CategoryName, line.MinimumWeightKg))
                        {
                            var kg = FreebiesHelper.ExtractBellyKg(line.CategoryName, line.MinimumWeightKg);
                            if (kg >= 2 && kg <= 5)
                                bellyGrouped[kg] = bellyGrouped.GetValueOrDefault(kg) + line.Quantity;
                        }
                    }
                    var bellyItems = bellyGrouped.OrderBy(k => k.Key).Select(k => (k.Key, k.Value)).ToList();
                    var (resolvedSummary, _) = FreebiesHelper.NormalizeOrderFreebies(
                        item.FreebiesConfigJson,
                        item.FreebiesSummary,
                        item.PromoPackageCode,
                        item.PromoPackageLabel,
                        promoPkg,
                        wholePigCount,
                        bellyItems,
                        noFreebiesDiscount,
                        includeConfig: false,
                        promosByCode: promosByCode);
                    if (!string.IsNullOrWhiteSpace(resolvedSummary))
                    {
                        item.FreebiesSummary = resolvedSummary;
                    }
                }

                item.PaymentChannelsSummary = paymentsByOrder[item.Id]
                    .GroupBy(p => PaymentChannels.Normalize(p.PaymentMethod, PaymentChannels.FromProvider(p.Provider)))
                    .Select(g => new PaymentChannelTotalDto
                    {
                        PaymentMethod = g.Key,
                        Amount = g.Sum(p => p.Amount)
                    })
                    .OrderBy(p => Array.IndexOf(PaymentChannels.Supported, p.PaymentMethod))
                    .ToList();

                if (item.PaymentChannelsSummary.Count > 1)
                {
                    var channels = item.PaymentChannelsSummary.Select(c => c.PaymentMethod).ToList();
                    item.DownpaymentMethod = $"Split ({string.Join(" + ", channels)})";
                }
                else if (item.PaymentChannelsSummary.Count == 0 && item.Downpayment > 0)
                {
                    item.PaymentChannelsSummary.Add(new PaymentChannelTotalDto
                    {
                        PaymentMethod = PaymentChannels.Normalize(item.DownpaymentMethod, "GCash"),
                        Amount = item.Downpayment
                    });
                }
            }

            return directory;
        }

        public async Task UpdateOrderAsync(int id, UpdateOrderDto request)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await KitchenCapacitySchema.LockAsync(_context);
            await SplitRiderSchema.LockOrderAsync(_context, id);

            var order = await _context.Orders
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.ItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.FulfilledItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.OrderItemSchedules)
                .Include(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(o => o.Id == id);

            if (order == null)
            {
                throw new KeyNotFoundException($"Order with ID {id} not found.");
            }

            var auditChanges = new List<string>();
            var oldAddOns = NormalizeAuditText(order.AddOns);
            var newAddOns = NormalizeAuditText(request.AddOns);
            var oldRemarks = NormalizeAuditText(order.Remarks);
            var newRemarks = NormalizeAuditText(request.Remarks);
            var oldDeliveryAddress = NormalizeAuditText(order.DeliveryAddress);
            var sanitizedDeliveryAddress = OrderAttention.SanitizeAddressForFulfillment(request.DeliveryAddress, request.Fulfillment);
            var newDeliveryAddress = NormalizeAuditText(sanitizedDeliveryAddress);
            var oldLandmark = NormalizeAuditText(order.Landmark);
            var newLandmark = NormalizeAuditText(request.Landmark);

            bool wasDraft = order.IsDraft;
            bool requestedDraft = request.IsDraft || !request.TargetDeliveryTime.HasValue;
            bool isFinalizing = wasDraft && !requestedDraft;
            bool staysDraft = wasDraft && requestedDraft;
            var isOwner = _httpContextAccessor.HttpContext?.User.IsInRole(AppRoles.Owner) ?? false;
            var isCashier = _httpContextAccessor.HttpContext?.User.IsInRole(AppRoles.Cashier) ?? false;
            var previousDownpayment = order.Downpayment;
            var requestedCategoryIds = request.Items
                .SelectMany(item => new[] { item.ItemCategoryId, item.FulfilledItemCategoryId ?? item.ItemCategoryId })
                .Distinct()
                .ToList();
            var requestedCategories = await _context.ItemCategories
                .Where(category => requestedCategoryIds.Contains(category.Id))
                .ToDictionaryAsync(category => category.Id);
            var existingItems = order.OrderItems.ToDictionary(item => item.Id);
            var submittedIds = new HashSet<int>();
            foreach (var item in request.Items)
            {
                var existing = existingItems.GetValueOrDefault(item.Id);
                if (item.Id != 0 && (existing is null || !submittedIds.Add(item.Id)))
                    throw new ArgumentException("An edited item must belong to this order and appear only once.");
                if (item.Quantity <= 0 || !requestedCategories.TryGetValue(item.ItemCategoryId, out var booked) ||
                    (!booked.IsActive && (existing?.ItemCategoryId != booked.Id || item.Quantity > existing.Quantity)))
                    throw new ArgumentException("Choose a valid catalog item and quantity before saving.");
                if (item.FulfilledItemCategoryId is int fulfilledId && fulfilledId != booked.Id &&
                    (!requestedCategories.TryGetValue(fulfilledId, out var fulfilled) ||
                     fulfilled.MinimumWeightKg <= 0 || booked.MinimumWeightKg <= 0 ||
                     (!fulfilled.IsActive && existing?.FulfilledItemCategoryId != fulfilledId)))
                    throw new ArgumentException("Choose a valid freezer stock substitution before saving.");
            }
            var requiresRoastItemReview = RequiresRoastItemReview(order);
            var hasRoastItems = request.Items.Any(item => requestedCategories[item.ItemCategoryId].MinimumWeightKg > 0);
            var isNonLechonOrder = request.Items.Count != 0 && !hasRoastItems;
            if ((hasRoastItems && request.IsNonLechonOnly == true) ||
                (!hasRoastItems && request.IsNonLechonOnly == false && !requestedDraft) ||
                (!hasRoastItems && request.IsNonLechonOnly != true && requiresRoastItemReview))
                throw new ArgumentException("Select a valid Whole / Belly Lechon item or explicitly switch to Non-Lechon / Extras Only.");
            var wasNonLechonOrder = order.OrderItems.Count > 0 &&
                order.OrderItems.All(item => item.ItemCategory?.MinimumWeightKg <= 0);
            var timingUnchanged = !isFinalizing &&
                order.TargetDeliveryTime == request.TargetDeliveryTime &&
                order.RiderDepartureTime == request.RiderDepartureTime &&
                order.IsTimeTbd == request.IsTimeTbd &&
                order.Fulfillment == request.Fulfillment &&
                wasNonLechonOrder == isNonLechonOrder;
            var effectiveTargetDeliveryTime = !timingUnchanged && request.IsTimeTbd && request.TargetDeliveryTime.HasValue
                ? request.TargetDeliveryTime.Value.Date.AddHours(12)
                : request.TargetDeliveryTime;

            if (!timingUnchanged && !requestedDraft && effectiveTargetDeliveryTime.HasValue && effectiveTargetDeliveryTime.Value.Year < 2025)
            {
                effectiveTargetDeliveryTime = PhilippineTime.NormalizeYear(effectiveTargetDeliveryTime.Value);
            }
            if (request.RiderDepartureTime.HasValue && request.RiderDepartureTime.Value.Year < 2025)
            {
                request.RiderDepartureTime = PhilippineTime.NormalizeYear(request.RiderDepartureTime.Value);
            }

            var targetDeliveryTimeChanged = order.TargetDeliveryTime != effectiveTargetDeliveryTime;

            if (isCashier && !isOwner && targetDeliveryTimeChanged &&
                effectiveTargetDeliveryTime.HasValue &&
                effectiveTargetDeliveryTime.Value < PhilippineTime.Now)
            {
                throw new ArgumentException(
                    "Cashiers cannot reschedule an order to a delivery time in the past. Choose a future date/time or ask an Owner to apply the override.");
            }

            if (isFinalizing)
            {
                if (!request.TargetDeliveryTime.HasValue)
                {
                    throw new ArgumentException("Target delivery/pickup time is required to finalize order.");
                }
                if (!request.Items.Any())
                {
                    throw new ArgumentException("At least one order item is required to finalize order.");
                }
                if ((request.Fulfillment == FulfillmentType.Delivery || request.Fulfillment == FulfillmentType.Lalamove) && string.IsNullOrWhiteSpace(sanitizedDeliveryAddress))
                {
                    throw new ArgumentException("Delivery address is required to finalize delivery/courier order.");
                }

                order.IsDraft = false;
                order.IsOwnerConfirmed = isOwner;
                order.OwnerConfirmedAt = isOwner ? DateTime.UtcNow : null;
                order.OwnerConfirmedBy = isOwner ? CurrentUser : null;
                auditChanges.Add($"Draft inquiry finalized and locked into production by {CurrentUser}");
            }
            else if (staysDraft)
            {
                order.IsDraft = true;
            }
            else
            {
                order.IsDraft = requestedDraft;
            }

            var isPickupOrLalamove = request.Fulfillment == FulfillmentType.Pickup || request.Fulfillment == FulfillmentType.Lalamove;
            var effectiveRiderDepartureTime = timingUnchanged ? order.RiderDepartureTime
                : request.IsTimeTbd || isNonLechonOrder
                ? null
                : effectiveTargetDeliveryTime.HasValue
                ? ResolveDepartureTime(
                    effectiveTargetDeliveryTime.Value,
                    request.RiderDepartureTime ?? order.RiderDepartureTime,
                    request.Fulfillment)
                : (request.RiderDepartureTime ?? order.RiderDepartureTime);

            if (targetDeliveryTimeChanged &&
                effectiveTargetDeliveryTime.HasValue &&
                effectiveRiderDepartureTime.HasValue &&
                !isPickupOrLalamove)
            {
                var previousLeadTime = order.TargetDeliveryTime.HasValue &&
                                       order.RiderDepartureTime.HasValue &&
                                       order.RiderDepartureTime.Value <= order.TargetDeliveryTime.Value
                    ? order.TargetDeliveryTime.Value - order.RiderDepartureTime.Value
                    : TimeSpan.FromHours(1);

                // If user did not explicitly provide a changed rider departure time, shift by the same lead time
                if (!request.RiderDepartureTime.HasValue || request.RiderDepartureTime == order.RiderDepartureTime)
                {
                    effectiveRiderDepartureTime = effectiveTargetDeliveryTime.Value - previousLeadTime;
                }
            }

            if (!timingUnchanged && effectiveTargetDeliveryTime.HasValue)
            {
                effectiveTargetDeliveryTime = AsStoreLocal(effectiveTargetDeliveryTime.Value);
                effectiveRiderDepartureTime = request.IsTimeTbd || isNonLechonOrder
                    ? null
                    : ResolveDepartureTime(
                        effectiveTargetDeliveryTime.Value,
                        effectiveRiderDepartureTime,
                        request.Fulfillment);
            }

            if (!requestedDraft && !request.IsTimeTbd && !order.IsCancelled && effectiveTargetDeliveryTime.HasValue)
            {
                var branch = string.IsNullOrWhiteSpace(request.KitchenBranch) ? order.KitchenBranch : request.KitchenBranch;
                var sameSchedule = !wasDraft && order.TargetDeliveryTime == effectiveTargetDeliveryTime &&
                    order.RiderDepartureTime == effectiveRiderDepartureTime && order.Fulfillment == request.Fulfillment &&
                    order.IsTimeTbd == request.IsTimeTbd &&
                    string.Equals(order.KitchenBranch, branch.Trim(), StringComparison.OrdinalIgnoreCase);
                var batchCode = request.KitchenBatchCodeSpecified
                    ? request.KitchenBatchCode
                    : sameSchedule ? order.KitchenBatchCode : null;
                var bookingItems = request.Items.Select(item => new KitchenCapacityItem(
                    item.ItemCategoryId, item.Quantity, item.FulfilledItemCategoryId, item.Id)).ToList();
                var capacity = await _kitchenCapacity.EvaluateAsync(effectiveTargetDeliveryTime.Value, effectiveRiderDepartureTime,
                    request.Fulfillment, branch, batchCode, bookingItems, order.Id);
                var sameBatch = capacity.IsPeakWaveMode || string.Equals(order.KitchenBatchCode, capacity.BatchCode, StringComparison.OrdinalIgnoreCase) ||
                    (order.KitchenBatchCode is null && string.IsNullOrWhiteSpace(batchCode));
                var previousRoasts = order.OrderItems
                    .Where(item => (item.FulfilledItemCategory ?? item.ItemCategory)?.MinimumWeightKg > 0)
                    .Select(item => (item.Id, Category: item.FulfilledItemCategoryId ?? item.ItemCategoryId, item.Quantity))
                    .OrderBy(item => item.Id);
                var requestedRoasts = request.Items
                    .Where(item => requestedCategories.GetValueOrDefault(item.FulfilledItemCategoryId ?? item.ItemCategoryId)?.MinimumWeightKg > 0)
                    .Select(item => (item.Id, Category: item.FulfilledItemCategoryId ?? item.ItemCategoryId, item.Quantity))
                    .OrderBy(item => item.Id);
                var unchangedReservation = sameSchedule && sameBatch && previousRoasts.SequenceEqual(requestedRoasts);
                var explicitlyApproved = isOwner && request.CapacityOverrideApproved;
                RequireCapacityApproval(capacity, explicitlyApproved || (unchangedReservation && !capacity.ViolatesEarliestSalang));

                order.KitchenBranch = capacity.BranchCode;
                order.KitchenBatchCode = capacity.IncomingPits > 0 ? capacity.BatchCode : null;
                if (!capacity.RequiresOwnerOverride && !(capacity.IsPeakWaveMode && unchangedReservation))
                {
                    order.CapacityOverrideApproved = false;
                    order.CapacityOverrideReason = null;
                }
                else if (capacity.RequiresOwnerOverride && explicitlyApproved)
                {
                    order.CapacityOverrideApproved = true;
                    order.CapacityOverrideReason = NormalizeCapacityReason(request.CapacityOverrideReason);
                    RecordCapacityOverride(order, capacity);
                }
            }
            else if (!order.IsCancelled)
            {
                if (!string.IsNullOrWhiteSpace(request.KitchenBranch))
                    order.KitchenBranch = (await _kitchenCapacity.ResolveBranchAsync(request.KitchenBranch)).Code;
                order.KitchenBatchCode = null;
                order.CapacityOverrideApproved = false;
                order.CapacityOverrideReason = null;
            }

            // --- Tracking ALL Master Order Fields ---
            if (order.CustomerName != request.CustomerName)
                auditChanges.Add($"Customer Name changed from '{order.CustomerName}' to '{request.CustomerName}'");

            if ((order.FacebookName ?? string.Empty) != (request.FacebookName ?? string.Empty))
                auditChanges.Add($"FB Name changed from '{order.FacebookName}' to '{request.FacebookName}'");

            if (order.ContactNumber != request.ContactNumber)
                auditChanges.Add($"Contact changed from '{order.ContactNumber}' to '{request.ContactNumber}'");

            if (!string.IsNullOrWhiteSpace(request.Source) && order.Source != request.Source)
                auditChanges.Add($"Source changed from '{order.Source}' to '{request.Source}'");

            if ((order.EventType ?? string.Empty) != (request.EventType ?? string.Empty))
                auditChanges.Add($"Event Type changed from '{order.EventType}' to '{request.EventType}'");

            if (oldLandmark != newLandmark)
                auditChanges.Add($"Landmark changed from '{oldLandmark}' to '{newLandmark}'");

            if (oldAddOns != newAddOns)
                auditChanges.Add($"Add-Ons changed from '{oldAddOns}' to '{newAddOns}'");

            if (oldRemarks != newRemarks)
                auditChanges.Add($"Remarks changed from '{oldRemarks}' to '{newRemarks}'");

            var effectivePromoCode = request.PromoPackageCode == null
                ? order.PromoPackageCode
                : TruncatePromoCode(request.PromoPackageCode);
            var effectivePromoLabel = request.PromoPackageCode == null
                ? order.PromoPackageLabel
                : TruncatePromoLabel(request.PromoPackageLabel);
            string? resolvedFreebiesSummary = null;
            string? resolvedFreebiesConfigJson = null;

            if (!isNonLechonOrder)
            {
                var (wholePigCount, bellyItems) = ExtractCategoryCounts(
                    request.Items.Select(i => (i.ItemCategoryId, i.Quantity)),
                    requestedCategories);
                var (previousWholePigCount, previousBellyItems) = FreebiesHelper.ExtractOrderCategoryCounts(order.OrderItems);
                var oldSplits = FreebiesHelper.ParsePromoSplits(order.FreebiesConfigJson);
                var newSplits = FreebiesHelper.ParsePromoSplits(request.FreebiesConfigJson ?? order.FreebiesConfigJson);
                var oldSplitCodeSet = oldSplits
                    .Select(s => s.PromoPackageCode)
                    .Where(c => !string.IsNullOrWhiteSpace(c))
                    .ToHashSet(StringComparer.OrdinalIgnoreCase);
                var splitRowsChanged =
                    oldSplits.Count != newSplits.Count ||
                    newSplits.Any(s => string.IsNullOrWhiteSpace(s.PromoPackageCode) || !oldSplitCodeSet.Contains(s.PromoPackageCode));
                var promoCodeChanged = !string.Equals(effectivePromoCode, order.PromoPackageCode, StringComparison.OrdinalIgnoreCase);
                var needsSplitDateValidation = targetDeliveryTimeChanged && newSplits.Count > 0;
                var needsSingleDateValidation = targetDeliveryTimeChanged &&
                    request.PromoPackageCode != null &&
                    !string.IsNullOrWhiteSpace(effectivePromoCode) &&
                    !string.Equals(effectivePromoCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase);
                var needsPromoValidation = promoCodeChanged || splitRowsChanged || needsSplitDateValidation || needsSingleDateValidation;

                var freebiesEdited = (request.FreebiesConfigJson != null && request.FreebiesConfigJson != order.FreebiesConfigJson)
                    || (request.FreebiesSummary != null && request.FreebiesSummary != order.FreebiesSummary)
                    || effectivePromoCode != order.PromoPackageCode || effectivePromoLabel != order.PromoPackageLabel
                    || wholePigCount != previousWholePigCount || !bellyItems.SequenceEqual(previousBellyItems);

                if (freebiesEdited || needsPromoValidation)
                {
                    var (allPromos, promosByCode) = await LoadPromoCatalogAsync();
                    PromoPackage? effectivePromoPackage = null;
                    if (!string.IsNullOrWhiteSpace(effectivePromoCode) &&
                        !string.Equals(effectivePromoCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
                    {
                        promosByCode.TryGetValue(effectivePromoCode, out effectivePromoPackage);
                    }

                    if (needsPromoValidation)
                    {
                        ValidatePromoAndSplits(
                            effectivePromoCode,
                            newSplits,
                            effectiveTargetDeliveryTime,
                            allPromos,
                            promosByCode,
                            validateSinglePromo: promoCodeChanged || needsSingleDateValidation,
                            validateAllSplits: needsSplitDateValidation,
                            existingSplitCodes: oldSplitCodeSet);
                    }

                    if (freebiesEdited)
                    {
                        if (string.IsNullOrWhiteSpace(effectivePromoLabel))
                        {
                            if (newSplits.Count > 0)
                            {
                                effectivePromoLabel = BuildSplitPromoLabel(newSplits, promosByCode);
                            }
                            else if (effectivePromoPackage != null)
                            {
                                effectivePromoLabel = TruncatePromoLabel(effectivePromoPackage.Name);
                            }
                        }

                        var noFreebiesDiscount = await GetNoFreebiesDiscountPerPigAsync();
                        (resolvedFreebiesSummary, resolvedFreebiesConfigJson) = FreebiesHelper.NormalizeOrderFreebies(
                            request.FreebiesConfigJson ?? order.FreebiesConfigJson,
                            request.FreebiesSummary ?? order.FreebiesSummary,
                            effectivePromoCode,
                            effectivePromoLabel,
                            effectivePromoPackage,
                            wholePigCount,
                            bellyItems,
                            noFreebiesDiscount,
                            includeConfig: true,
                            promosByCode: promosByCode);
                    }
                }
            }

            var freebiesSummaryChanged = !isNonLechonOrder &&
                resolvedFreebiesSummary != null &&
                !string.Equals(order.FreebiesSummary, resolvedFreebiesSummary, StringComparison.Ordinal);
            var freebiesConfigChanged = !isNonLechonOrder &&
                resolvedFreebiesConfigJson != null &&
                !string.Equals(order.FreebiesConfigJson, resolvedFreebiesConfigJson, StringComparison.Ordinal);
            var promoPackageChanged = request.PromoPackageCode != null &&
                (!string.Equals(order.PromoPackageCode, effectivePromoCode, StringComparison.OrdinalIgnoreCase) ||
                 !string.Equals(order.PromoPackageLabel, effectivePromoLabel, StringComparison.Ordinal));

            if (freebiesSummaryChanged)
            {
                auditChanges.Add($"Freebies package changed from '{order.FreebiesSummary ?? "None"}' to '{resolvedFreebiesSummary ?? "None"}'");
            }
            else if (freebiesConfigChanged)
            {
                auditChanges.Add($"Freebies package customization changed for '{resolvedFreebiesSummary ?? order.FreebiesSummary ?? "Standard Freebies"}'");
            }

            if (promoPackageChanged)
            {
                auditChanges.Add($"Promo package changed from '{order.PromoPackageLabel ?? order.PromoPackageCode ?? "Legacy"}' to '{effectivePromoLabel ?? effectivePromoCode ?? "Legacy"}'");
            }

            if (order.Discount != request.Discount)
                auditChanges.Add($"Discount changed from ₱{order.Discount} to ₱{request.Discount}");

            if (order.TargetDeliveryTime != effectiveTargetDeliveryTime)
            {
                var oldTime = order.TargetDeliveryTime.HasValue ? order.TargetDeliveryTime.Value.ToString("MMM dd, yyyy h:mm tt") : "Unset";
                var newTime = effectiveTargetDeliveryTime.HasValue ? effectiveTargetDeliveryTime.Value.ToString("MMM dd, yyyy h:mm tt") : "Unset";
                auditChanges.Add($"Delivery Time changed from {oldTime} to {newTime}");
            }

            if (order.RiderDepartureTime != effectiveRiderDepartureTime)
            {
                var oldTime = order.RiderDepartureTime.HasValue ? order.RiderDepartureTime.Value.ToString("MMM dd, yyyy h:mm tt") : "None";
                var newTime = effectiveRiderDepartureTime.HasValue ? effectiveRiderDepartureTime.Value.ToString("MMM dd, yyyy h:mm tt") : "None";
                auditChanges.Add($"Rider Departure Time changed from {oldTime} to {newTime}");
            }

            if (order.Fulfillment != request.Fulfillment)
                auditChanges.Add($"Fulfillment changed from '{order.Fulfillment}' to '{request.Fulfillment}'");

            if (oldDeliveryAddress != newDeliveryAddress)
                auditChanges.Add($"Address changed from '{oldDeliveryAddress}' to '{newDeliveryAddress}'");

            var fulfillmentChanged = order.Fulfillment != request.Fulfillment;
            var effectiveDeliveryFee = fulfillmentChanged && request.Fulfillment == FulfillmentType.Pickup
                ? 0m
                : request.DeliveryFee;
            var effectiveGrandTotal = fulfillmentChanged && request.Fulfillment == FulfillmentType.Pickup && request.DeliveryFee > 0m
                ? Math.Max(0m, request.GrandTotal - request.DeliveryFee)
                : request.GrandTotal;
            var effectivePrice = request.Price;
            if (request.IsNonLechonOnly.HasValue && (wasNonLechonOrder != isNonLechonOrder || requiresRoastItemReview))
            {
                decimal roastSubtotal = 0, extrasSubtotal = 0;
                foreach (var item in request.Items)
                {
                    var category = requestedCategories[item.ItemCategoryId];
                    var existing = existingItems.GetValueOrDefault(item.Id);
                    var unitPrice = existing?.ItemCategoryId == category.Id ? existing.Price : category.BasePrice;
                    if (category.MinimumWeightKg > 0)
                        roastSubtotal += item.Quantity * unitPrice;
                    else
                        extrasSubtotal += item.Quantity * unitPrice;
                }
                effectivePrice = isNonLechonOrder ? extrasSubtotal : roastSubtotal;
                effectiveGrandTotal = Math.Max(0m, roastSubtotal + extrasSubtotal + effectiveDeliveryFee - request.Discount);
            }

            if (order.DeliveryFee != effectiveDeliveryFee)
                auditChanges.Add($"Delivery Fee changed from ₱{order.DeliveryFee} to ₱{effectiveDeliveryFee}");

            if (order.Price != effectivePrice)
                auditChanges.Add($"Lechon Subtotal changed from ₱{order.Price} to ₱{effectivePrice}");

            if (order.SupportRiderName is not null)
            {
                var wholeHeads = request.Items.Where(item => SplitRiderService.IsWholeLechon(
                    requestedCategories.GetValueOrDefault(item.FulfilledItemCategoryId ?? item.ItemCategoryId)))
                    .Sum(item => item.Quantity);
                if (request.Fulfillment != FulfillmentType.Delivery || requestedDraft || wholeHeads < SplitRiderService.MinimumSplitHeads)
                    _splitRiders.SetSupport(order, null, 0, 0, CurrentUser);
                else if (order.SupportRiderHeads >= wholeHeads)
                    _splitRiders.SetSupport(order, order.SupportRiderName, order.SupportRiderFee, wholeHeads - 1, CurrentUser);
            }

            if (request.AssignedRiderName != null || request.Fulfillment != FulfillmentType.Delivery || requestedDraft)
            {
                var rider = request.Fulfillment == FulfillmentType.Delivery && !requestedDraft
                    ? SplitRiderService.NormalizeName(request.AssignedRiderName)
                    : null;
                RiderRegistrationHelper.ValidateRiderNameOrThrow(rider);
                if (rider is not null && !SplitRiderService.SameName(rider, order.DeliveryTrip?.RiderName))
                {
                    await RiderRegistrationHelper.EnsureRiderRegisteredAsync(_context, rider);
                }
                _splitRiders.SetLead(order, rider, CurrentUser);
            }
            SplitRiderService.ReconcileHeadAssignments(order, order.DeliveryTrip?.RiderName);

            bool requiresRescheduling = false;
            if (!order.IsDraft && !isFinalizing)
            {
                if (order.TargetDeliveryTime != effectiveTargetDeliveryTime ||
                    order.RiderDepartureTime != effectiveRiderDepartureTime ||
                    order.IsTimeTbd != request.IsTimeTbd)
                {
                    requiresRescheduling = true;
                }
            }

            // Overwrite Master Order details
            order.CustomerName = request.CustomerName;
            order.FacebookName = request.FacebookName;
            order.ContactNumber = request.ContactNumber;
            if (!string.IsNullOrWhiteSpace(request.Source))
            {
                order.Source = request.Source;
            }
            order.EventType = isNonLechonOrder ? null : request.EventType;
            order.DeliveryAddress = sanitizedDeliveryAddress;
            order.Landmark = newLandmark;
            order.Remarks = newRemarks;
            if (request.AssistedByAdminSpecified)
            {
                var assistedByAdmin = await _salesAdmins.NormalizeForOrderAsync(request.AssistedByAdmin);
                var attributionChange = ApplyAssistedAdmin(order, assistedByAdmin);
                if (attributionChange is not null) auditChanges.Add(attributionChange);
            }
            order.TargetDeliveryTime = effectiveTargetDeliveryTime;
            order.RiderDepartureTime = effectiveRiderDepartureTime;
            order.IsTimeTbd = request.IsTimeTbd;
            order.Fulfillment = request.Fulfillment;
            order.Price = effectivePrice;
            order.AddOns = newAddOns;
            order.DeliveryFee = effectiveDeliveryFee;
            order.Downpayment = request.Downpayment;
            order.DownpaymentMethod = request.Downpayment > 0
                ? PaymentChannels.Normalize(request.DownpaymentMethod, "GCash")
                : "None";
            if (isNonLechonOrder && !wasNonLechonOrder)
            {
                order.FreebiesSummary = null;
                order.FreebiesConfigJson = null;
                order.PromoPackageCode = null;
                order.PromoPackageLabel = null;
            }
            else
            {
                if (!string.IsNullOrWhiteSpace(resolvedFreebiesSummary))
                {
                    order.FreebiesSummary = resolvedFreebiesSummary;
                }
                if (resolvedFreebiesConfigJson != null)
                {
                    order.FreebiesConfigJson = resolvedFreebiesConfigJson;
                }
                if (request.PromoPackageCode != null)
                {
                    order.PromoPackageCode = TruncatePromoCode(effectivePromoCode);
                    order.PromoPackageLabel = TruncatePromoLabel(effectivePromoLabel);
                }
            }
            order.Discount = request.Discount;
            order.GrandTotal = effectiveGrandTotal;
            order.UpdatedAt = DateTime.UtcNow;

            // --- Highly Detailed Item Tracking ---

            foreach (var requestedItem in request.Items)
            {
                var existingItem = requestedItem.Id == 0 ? null : existingItems[requestedItem.Id];

                if (existingItem != null)
                {
                    var requestedFulfilledCategoryId = requestedItem.FulfilledItemCategoryId == requestedItem.ItemCategoryId
                        ? null
                        : requestedItem.FulfilledItemCategoryId;
                    var oldQuantity = existingItem.Quantity;
                    var oldEffectiveCategoryId = existingItem.FulfilledItemCategoryId ?? existingItem.ItemCategoryId;
                    var oldEffectiveCategoryName = existingItem.FulfilledItemCategory?.Name
                        ?? existingItem.ItemCategory?.Name
                        ?? "Unknown Size";
                    var newEffectiveCategoryId = requestedFulfilledCategoryId ?? requestedItem.ItemCategoryId;
                    var effectiveCategoryChanged = oldEffectiveCategoryId != newEffectiveCategoryId;
                    var substitutionChanged = existingItem.FulfilledItemCategoryId != requestedFulfilledCategoryId;
                    var bookedCategoryChanged = existingItem.ItemCategoryId != requestedItem.ItemCategoryId;

                    if (substitutionChanged && !isOwner)
                    {
                        throw new UnauthorizedAccessException("Only an Owner can substitute freezer stock for an order item.");
                    }

                    if (bookedCategoryChanged ||
                        existingItem.Quantity != requestedItem.Quantity ||
                        effectiveCategoryChanged)
                    {
                        if (!order.IsDraft) requiresRescheduling = true;

                        var newCat = requestedCategories[requestedItem.ItemCategoryId];
                        requestedCategories.TryGetValue(newEffectiveCategoryId, out var fulfilledCat);
                        string oldName = existingItem.ItemCategory?.Name ?? "Unknown Size";
                        string newName = newCat.Name;

                        if (existingItem.ItemCategoryId != requestedItem.ItemCategoryId)
                            auditChanges.Add($"Item changed from {oldName} to {newName}");

                        if (existingItem.Quantity != requestedItem.Quantity)
                        {
                            string itemName = existingItem.ItemCategory?.Name ?? "Item";
                            auditChanges.Add($"{itemName} quantity changed from {existingItem.Quantity} to {requestedItem.Quantity}");
                        }

                        existingItem.ItemCategoryId = requestedItem.ItemCategoryId;
                        existingItem.FulfilledItemCategoryId = requestedFulfilledCategoryId;
                        existingItem.Quantity = requestedItem.Quantity;

                        if (bookedCategoryChanged)
                        {
                            existingItem.Price = newCat.BasePrice;
                        }
                        existingItem.TotalPrice = existingItem.Price * requestedItem.Quantity;

                        if (effectiveCategoryChanged)
                        {
                            var activeReservation = await _context.InventoryReservations
                                .FirstOrDefaultAsync(reservation =>
                                    reservation.OrderId == order.Id &&
                                    reservation.ItemCategoryId == oldEffectiveCategoryId &&
                                    !reservation.IsCancelled &&
                                    reservation.Status != ReservationStatus.Cancelled &&
                                    reservation.ReservationStatus != ReservationStatus.Cancelled);
                            if (activeReservation != null && substitutionChanged && fulfilledCat?.MinimumWeightKg > 0)
                            {
                                var isStockCommitted =
                                    activeReservation.Status == ReservationStatus.Committed ||
                                    activeReservation.ReservationStatus == ReservationStatus.Committed;
                                activeReservation.ItemCategoryId = newEffectiveCategoryId;
                                if (isStockCommitted && substitutionChanged)
                                {
                                    var reasonPrefix = "[Reservation Swap Audit]";
                                    _context.InventoryTransactions.AddRange(
                                        new InventoryTransaction
                                        {
                                            ItemCategoryId = oldEffectiveCategoryId,
                                            Quantity = oldQuantity,
                                            Type = TransactionType.Adjustment,
                                            ReferenceId = order.Id,
                                            Reason = $"{reasonPrefix} Stock released: Order #{order.OrderReference} upgraded from {oldEffectiveCategoryName} to {fulfilledCat?.Name ?? newName}"
                                        },
                                        new InventoryTransaction
                                        {
                                            ItemCategoryId = newEffectiveCategoryId,
                                            Quantity = -existingItem.Quantity,
                                            Type = TransactionType.Adjustment,
                                            ReferenceId = order.Id,
                                            Reason = $"{reasonPrefix} Stock deducted: Order #{order.OrderReference} complimentary upgrade (booked {newName}, fulfilled with {fulfilledCat?.Name ?? newName})"
                                        });
                                }
                            }

                            if (substitutionChanged)
                            {
                                auditChanges.Add(requestedFulfilledCategoryId.HasValue
                                    ? $"Complimentary Stock Upgrade: Booked '{existingItem.Quantity}x {newName}' fulfilled using '{fulfilledCat?.Name ?? newName}' stock (Price locked at ₱{existingItem.Price:N0})"
                                    : $"Stock Substitution Cleared: '{existingItem.Quantity}x {newName}' restored to booked freezer stock (Price remains ₱{existingItem.Price:N0})");
                            }
                        }
                    }
                }
                else if (requestedItem.Id == 0)
                {
                    requiresRescheduling = true;

                    var requestedFulfilledCategoryId = requestedItem.FulfilledItemCategoryId == requestedItem.ItemCategoryId
                        ? null
                        : requestedItem.FulfilledItemCategoryId;
                    if (requestedFulfilledCategoryId.HasValue && !isOwner)
                    {
                        throw new UnauthorizedAccessException("Only an Owner can substitute freezer stock for an order item.");
                    }

                    var newCat = requestedCategories[requestedItem.ItemCategoryId];
                    string newName = newCat.Name;

                    auditChanges.Add($"Added {requestedItem.Quantity}x {newName} to the order");

                    var newItem = new OrderItem
                    {
                        ItemCategoryId = requestedItem.ItemCategoryId,
                        FulfilledItemCategoryId = requestedFulfilledCategoryId,
                        Quantity = requestedItem.Quantity,
                        Price = newCat.BasePrice,
                        TotalPrice = newCat.BasePrice * requestedItem.Quantity
                    };
                    order.OrderItems.Add(newItem);
                }
            }

            // SCENARIO C: Handle Deletions with Detail
            var itemsToRemove = order.OrderItems
                .Where(i => i.Id != 0 && !submittedIds.Contains(i.Id))
                .ToList();

            if (itemsToRemove.Any())
            {
                if (!order.IsDraft) requiresRescheduling = true;

                foreach (var removedItem in itemsToRemove)
                {
                    string itemName = removedItem.ItemCategory?.Name ?? "Item";
                    auditChanges.Add($"Removed {removedItem.Quantity}x {itemName} from the order");
                }

                var schedulesToDelete = await _context.OrderItemSchedules
                    .Where(s => itemsToRemove.Select(item => item.Id).Contains(s.OrderItemId))
                    .ToListAsync();
                _context.OrderItemSchedules.RemoveRange(schedulesToDelete);
                _context.OrderItems.RemoveRange(itemsToRemove);
            }

            await _context.SaveChangesAsync();

            if (order.IsDraft || order.IsTimeTbd || isNonLechonOrder)
            {
                var orderItemIds = order.OrderItems.Select(item => item.Id).ToList();
                var obsoleteSchedules = await _context.OrderItemSchedules
                    .Where(schedule => orderItemIds.Contains(schedule.OrderItemId))
                    .ToListAsync();
                _context.OrderItemSchedules.RemoveRange(obsoleteSchedules);
            }

            if (request.Downpayment > previousDownpayment)
            {
                var additionalAmount = request.Downpayment - previousDownpayment;
                _context.PaymentLogs.Add(new PaymentLog
                {
                    OrderId = order.Id,
                    GatewayReferenceId = $"ORDER_EDIT_DP_{order.Id}_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}",
                    Provider = PaymentChannels.ToProvider(order.DownpaymentMethod),
                    PaymentMethod = order.DownpaymentMethod,
                    Amount = additionalAmount,
                    Status = PaymentStatus.Success,
                    RecordedBy = CurrentUser,
                    RecordedByRole = CurrentRole
                });
            }

            if (!order.IsCancelled &&
                string.Equals(order.SettlementCustodyStatus, "Settled", StringComparison.OrdinalIgnoreCase))
            {
                var existingActivePayments = await _context.PaymentLogs
                    .AsNoTracking()
                    .Where(p => p.OrderId == order.Id && p.Status == PaymentStatus.Success && !p.IsVoided)
                    .Select(p => new { p.Amount, p.GatewayReferenceId })
                    .ToListAsync();
                var additionalEditPayment = Math.Max(0m, request.Downpayment - previousDownpayment);
                var effectiveTotalPaid = Math.Max(
                    existingActivePayments.Sum(p => p.Amount) + additionalEditPayment,
                    order.Downpayment);
                var hasHop2PaymentLog = existingActivePayments.Any(p => IsHop2SettlementReference(p.GatewayReferenceId));
                var hasActiveDrawerCustody =
                    (order.HeldByStaffAmount ?? 0m) > 0m || (order.DigitalTransferAmount ?? 0m) > 0m;
                var reopenedBalance = CalculateOperationalBalanceDue(order, effectiveTotalPaid, hasHop2PaymentLog);

                if (!hasActiveDrawerCustody && reopenedBalance > 0m)
                {
                    order.SettlementCustodyStatus = "Uncollected";
                    order.HeldByStaffAmount = null;
                    order.HeldByStaffMethod = null;
                    order.DigitalTransferAmount = null;
                    order.DigitalTransferMethod = null;
                    order.DigitalReferenceNote = null;
                    auditChanges.Add(
                        $"Unpaid balance re-opened after order edit: Grand Total ₱{order.GrandTotal:N2} exceeds Total Paid ₱{effectiveTotalPaid:N2}. Settlement custody returned from Settled to Uncollected (Balance Due: ₱{reopenedBalance:N2}).");
                }
            }

            var missingSchedules = !order.IsDraft && !isNonLechonOrder && !order.IsTimeTbd &&
                order.OrderItems.Any(item => requestedCategories.GetValueOrDefault(item.FulfilledItemCategoryId ??
                    item.ItemCategoryId)?.MinimumWeightKg > 0 && item.OrderItemSchedules.Count != item.Quantity);
            if (!order.IsDraft && !isNonLechonOrder && !order.IsTimeTbd && order.TargetDeliveryTime.HasValue &&
                (isFinalizing || requiresRescheduling || missingSchedules))
            {
                await _schedulingService.PrepareOrderSchedulesForRescheduleAsync(order);
                foreach (var item in order.OrderItems)
                {
                    var category = requestedCategories[item.FulfilledItemCategoryId ?? item.ItemCategoryId];
                    await _schedulingService.SynchronizeItemSchedulesAsync(item, order, category);
                }
                SplitRiderService.ReconcileHeadAssignments(order, order.DeliveryTrip?.RiderName, fillSupport: true);
            }

            if (!order.IsCancelled && order.RoutingStatus != DeliveryStatus.Delivered &&
                order.SettlementCustodyStatus != "Settled" &&
                (requiresRescheduling || isFinalizing || missingSchedules || wasDraft != order.IsDraft || wasNonLechonOrder != isNonLechonOrder))
                await ReconcileOrderReservationsAsync(order, requestedCategories);

            // Save the highly-detailed Black Box record!
            if (auditChanges.Any())
            {
                string actionType = isFinalizing ? "Draft Finalized" : (order.IsDraft ? "Draft Edited" : "Order Edited");
                var auditLog = new OrderAuditLog
                {
                    OrderId = order.Id,
                    ActionType = actionType,
                    Changes = string.Join(" | ", auditChanges),
                    ChangedBy = CurrentUser,
                    Timestamp = DateTime.UtcNow
                };
                _context.OrderAuditLogs.Add(auditLog);
            }

            await _context.SaveChangesAsync();
            if (!order.IsDraft && !order.IsTimeTbd && order.TargetDeliveryTime.HasValue)
            {
                await _schedulingService.RealignOrderScheduleDatesAsync(order.Id);
            }
            await _schedulingService.ReconcileOrderPiggybackLinksAsync(order.Id);
            await transaction.CommitAsync();
        }

        private async Task ReconcileOrderReservationsAsync(Order order, IReadOnlyDictionary<int, ItemCategory> categories)
        {
            var active = await _context.InventoryReservations.Where(reservation =>
                reservation.OrderId == order.Id && !reservation.IsCancelled &&
                reservation.Status != ReservationStatus.Cancelled &&
                reservation.ReservationStatus != ReservationStatus.Cancelled &&
                reservation.Status != ReservationStatus.Fulfilled &&
                reservation.ReservationStatus != ReservationStatus.Fulfilled)
                .OrderBy(reservation => reservation.Id).ToListAsync();
            var remaining = active.ToLookup(reservation => reservation.ItemCategoryId)
                .ToDictionary(group => group.Key, group => new Queue<InventoryReservation>(group));
            if (!order.IsDraft && !order.IsTimeTbd && order.TargetDeliveryTime is DateTime date)
            {
                foreach (var item in order.OrderItems)
                {
                    var categoryId = item.FulfilledItemCategoryId ?? item.ItemCategoryId;
                    if (!categories.TryGetValue(categoryId, out var category) || category.MinimumWeightKg <= 0)
                        continue;
                    var missing = item.Quantity;
                    if (remaining.TryGetValue(categoryId, out var reservations))
                    {
                        while (missing > 0 && reservations.TryDequeue(out var reservation))
                        {
                            reservation.ReservationDate = date;
                            missing--;
                        }
                    }
                    if (missing > 0)
                        await _inventoryService.CreatePendingReservationAsync(
                            order.Id, categoryId, date, order.IsTrustedCustomer, order.Downpayment, missing);
                }
            }

            foreach (var reservation in remaining.Values.SelectMany(reservations => reservations))
            {
                reservation.IsCancelled = true;
                reservation.Status = ReservationStatus.Cancelled;
                reservation.ReservationStatus = ReservationStatus.Cancelled;
            }
        }

        internal static bool RequiresRoastItemReview(Order order) =>
            order.OrderItems.Any(item => item.ItemCategory is null) ||
            (order.Price > 0 && !order.OrderItems.Any(item => item.ItemCategory?.MinimumWeightKg > 0) &&
             (order.GrandTotal > Math.Max(0m, order.Price + order.DeliveryFee - order.Discount) ||
              (!order.IsDraft && order.OrderItems.Count == 0) ||
              (order.PromoPackageCode is not null && order.Price > order.OrderItems.Sum(item => item.TotalPrice))));

        public async Task<string?> UpdateAssistedAdminAsync(int id, string? assistedByAdmin)
        {
            var normalized = await _salesAdmins.NormalizeForOrderAsync(assistedByAdmin);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, id);

            var order = await _context.Orders.FindAsync(id)
                ?? throw new KeyNotFoundException($"Order with ID {id} not found.");
            var attributionChange = ApplyAssistedAdmin(order, normalized);
            if (attributionChange is not null)
            {
                var timestamp = DateTime.UtcNow;
                order.UpdatedAt = timestamp;
                _context.OrderAuditLogs.Add(new OrderAuditLog
                {
                    OrderId = id,
                    ActionType = "Assisted Admin Updated",
                    Changes = attributionChange,
                    ChangedBy = CurrentUser,
                    Timestamp = timestamp
                });
            }

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return normalized;
        }

        private static string? ApplyAssistedAdmin(Order order, string? name)
        {
            var previous = order.AssistedByAdmin;
            order.AssistedByAdmin = name;
            if (string.IsNullOrWhiteSpace(previous)) previous = null;
            return string.Equals(previous, name, StringComparison.Ordinal)
                ? null
                : $"Assisted by admin changed from '{previous ?? "Unassigned"}' to '{name ?? "Unassigned"}'";
        }

        public async Task<List<OrderAuditLog>> GetOrderAuditLogsAsync(int orderId)
        {
            var logs = await _context.OrderAuditLogs
                .AsNoTracking()
                .Where(log => log.OrderId == orderId)
                .OrderByDescending(log => log.Timestamp)
                .ToListAsync();

            foreach (var log in logs)
            {
                log.Timestamp = AsUtc(log.Timestamp);
                log.CreatedAt = AsUtc(log.CreatedAt);
                log.UpdatedAt = AsUtc(log.UpdatedAt);
            }

            return logs;
        }

        public async Task<Order?> GetOrderByIdAsync(int orderId)
        {
            var order = await _context.Orders
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.ItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.FulfilledItemCategory)
                .Include(o => o.DeliveryTrip)
                .AsNoTracking()
                .FirstOrDefaultAsync(o => o.Id == orderId);

            return order;
        }

        public async Task<OrderDetailsDto?> GetOrderDetailsAsync(int orderId)
        {
            var order = await _context.Orders
                .AsNoTracking()
                .AsSplitQuery()
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.ItemCategory)
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.FulfilledItemCategory)
                .FirstOrDefaultAsync(o => o.Id == orderId);

            if (order == null) return null;

            var grossTotalForExpected = order.GrandTotal > 0m
                ? order.GrandTotal
                : (order.Price + order.DeliveryFee - order.Discount);
            var expectedNetRemittance = order.Fulfillment != FulfillmentType.Delivery ? 0m
                : order.RemittanceVariance != 0m && order.RiderRemittedAmount.HasValue
                    ? order.RiderRemittedAmount.Value - order.RemittanceVariance
                    : Math.Max(0m, grossTotalForExpected - order.Downpayment - order.DeliveryFee);

            var detailCodes = FreebiesHelper.ExtractPromoSplitCodes(order.FreebiesConfigJson);
            if (!string.IsNullOrWhiteSpace(order.PromoPackageCode) &&
                !string.Equals(order.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
            {
                detailCodes.Add(order.PromoPackageCode.Trim());
            }
            var detailPromosByCode = await LoadPromosForCodesAsync(detailCodes);
            PromoPackage? detailPromoPackage = null;
            if (!string.IsNullOrWhiteSpace(order.PromoPackageCode) &&
                !string.Equals(order.PromoPackageCode, "MIXED_SPLIT", StringComparison.OrdinalIgnoreCase))
            {
                detailPromosByCode.TryGetValue(order.PromoPackageCode.Trim(), out detailPromoPackage);
            }
            var (detailWholePigCount, detailBellyItems) = FreebiesHelper.ExtractOrderCategoryCounts(order.OrderItems);
            var detailNoFreebiesDiscount = await GetNoFreebiesDiscountPerPigAsync();
            var (detailSummary, detailConfigJson) = FreebiesHelper.NormalizeOrderFreebies(
                order.FreebiesConfigJson,
                order.FreebiesSummary,
                order.PromoPackageCode,
                order.PromoPackageLabel,
                detailPromoPackage,
                detailWholePigCount,
                detailBellyItems,
                detailNoFreebiesDiscount,
                includeConfig: true,
                promosByCode: detailPromosByCode);

            var dto = new OrderDetailsDto
            {
                Id = order.Id,
                OrderReference = order.OrderReference,
                IsDraft = order.IsDraft && (order.TargetDeliveryTime == null || !order.IsTimeTbd),
                IsTimeTbd = order.IsTimeTbd,
                CustomerName = order.CustomerName,
                FacebookName = order.FacebookName,
                ContactNumber = order.ContactNumber ?? string.Empty,
                Source = order.Source ?? string.Empty,
                EventType = order.EventType,
                DeliveryAddress = order.DeliveryAddress,
                Landmark = order.Landmark,
                Remarks = order.Remarks,
                Price = order.Price,
                AddOns = order.AddOns,
                DeliveryFee = order.DeliveryFee,
                Downpayment = order.Downpayment,
                DownpaymentMethod = order.DownpaymentMethod,
                FreebiesSummary = detailSummary ?? order.FreebiesSummary,
                FreebiesConfigJson = detailConfigJson ?? order.FreebiesConfigJson,
                PromoPackageCode = order.PromoPackageCode,
                PromoPackageLabel = order.PromoPackageLabel ?? detailPromoPackage?.Name,
                RequiresRoastItemReview = RequiresRoastItemReview(order),
                EditSnapshot = new OrderEditSnapshotDto(
                    order.IsDraft, order.FreebiesSummary, order.FreebiesConfigJson, order.PromoPackageLabel),
                Discount = order.Discount,
                GrandTotal = order.GrandTotal,
                BalanceDue = CalculateOperationalBalanceDue(order, order.Downpayment),
                IsTrustedCustomer = order.IsTrustedCustomer,
                TargetDeliveryTime = order.TargetDeliveryTime,
                RiderDepartureTime = order.RiderDepartureTime,
                KitchenBranch = order.KitchenBranch,
                KitchenBatchCode = order.KitchenBatchCode,
                CapacityOverrideApproved = order.CapacityOverrideApproved,
                CapacityOverrideReason = order.CapacityOverrideReason,
                IsDeliveryDetailsConfirmed = order.IsDeliveryDetailsConfirmed,
                IsCancelled = order.IsCancelled,
                CancellationReason = order.CancellationReason,
                IsPriceWaived = order.IsPriceWaived,
                CreatedBy = order.CreatedBy,
                AssistedByAdmin = order.AssistedByAdmin,
                CreatedAt = AsUtc(order.CreatedAt),
                UpdatedAt = AsUtc(order.UpdatedAt),
                Fulfillment = (int)order.Fulfillment,
                RoutingStatus = order.RoutingStatus.ToString(),
                DeliveryTripId = order.DeliveryTripId,
                AssignedRiderName = order.DeliveryTrip?.RiderName ?? order.RiderSignedBy,
                SupportRiderName = order.SupportRiderName,
                SupportRiderFee = order.SupportRiderFee,
                SupportRiderHeads = order.SupportRiderHeads,
                SupportRiderExpenseLogged = order.SupportRiderExpenseId.HasValue,
                SettlementCustodyStatus = order.SettlementCustodyStatus ?? "Uncollected",
                HeldByStaffAmount = order.HeldByStaffAmount,
                HeldPaymentMethod = order.HeldByStaffMethod,
                DigitalTransferMethod = order.DigitalTransferMethod,
                DigitalTransferAmount = order.DigitalTransferAmount,
                DigitalReferenceNote = order.DigitalReferenceNote,
                ExpectedNetRemittance = expectedNetRemittance,
                RiderSignedBy = order.RiderSignedBy,
                RiderRemittedAmount = order.RiderRemittedAmount,
                RemittanceVariance = order.RemittanceVariance,
                RemittanceVarianceNote = order.RemittanceVarianceNote,
                RiderShortageCollected = order.RiderShortageCollected,
                RiderShortageCollectedAt = AsUtc(order.RiderShortageCollectedAt),
                RiderShortageCollectedBy = order.RiderShortageCollectedBy,
                IsOwnerConfirmed = order.IsOwnerConfirmed,
                OwnerConfirmedAt = AsUtc(order.OwnerConfirmedAt),
                OwnerConfirmedBy = order.OwnerConfirmedBy,
                OrderItems = order.OrderItems.Select(i => new OrderDetailItemDto
                {
                    Id = i.Id,
                    OrderId = i.OrderId,
                    ItemCategoryId = i.ItemCategoryId,
                    FulfilledItemCategoryId = i.FulfilledItemCategoryId,
                    FulfilledCategoryName = i.FulfilledItemCategory?.Name,
                    FulfilledMinimumWeightKg = i.FulfilledItemCategory?.MinimumWeightKg,
                    FulfilledMaximumWeightKg = i.FulfilledItemCategory?.MaximumWeightKg,
                    Quantity = i.Quantity,
                    Price = i.Price,
                    TotalPrice = i.TotalPrice,
                    ItemCategory = i.ItemCategory == null ? null : new OrderDetailCategoryDto
                    {
                        Id = i.ItemCategory.Id,
                        Name = i.ItemCategory.Name,
                        BasePrice = i.ItemCategory.BasePrice,
                        MinimumWeightKg = i.ItemCategory.MinimumWeightKg,
                        MaximumWeightKg = i.ItemCategory.MaximumWeightKg
                    },
                    FulfilledItemCategory = i.FulfilledItemCategory == null ? null : new OrderDetailCategoryDto
                    {
                        Id = i.FulfilledItemCategory.Id,
                        Name = i.FulfilledItemCategory.Name,
                        BasePrice = i.FulfilledItemCategory.BasePrice,
                        MinimumWeightKg = i.FulfilledItemCategory.MinimumWeightKg,
                        MaximumWeightKg = i.FulfilledItemCategory.MaximumWeightKg
                    }
                }).ToList()
            };

            dto.PaymentLogs = await _context.PaymentLogs
                .AsNoTracking()
                .Where(p => p.OrderId == orderId && p.Status == PaymentStatus.Success)
                .OrderBy(p => p.CreatedAt)
                .Select(p => new PaymentLogDto
                {
                    Id = p.Id,
                    Amount = p.Amount,
                    PaymentMethod = p.PaymentMethod,
                    Status = p.Status.ToString(),
                    GatewayReferenceId = p.GatewayReferenceId,
                    ReferenceNumber = p.GatewayReferenceId,
                    CreatedAt = p.CreatedAt,
                    RecordedBy = p.RecordedBy,
                    IsVoided = p.IsVoided,
                    VoidedAt = p.VoidedAt,
                    VoidedBy = p.VoidedBy,
                    VoidReason = p.VoidReason
                })
                .ToListAsync();

            foreach (var payment in dto.PaymentLogs)
            {
                payment.PaymentMethod = PaymentChannels.Normalize(payment.PaymentMethod);
                payment.CreatedAt = AsUtc(payment.CreatedAt);
                payment.VoidedAt = AsUtc(payment.VoidedAt);
            }

            var activePayments = dto.PaymentLogs.Where(p => !p.IsVoided && p.Amount > 0).ToList();
            if (dto.PaymentLogs.Count > 0)
            {
                dto.Downpayment = activePayments.Sum(p => p.Amount);
                var distinctChannels = activePayments
                    .Select(p => PaymentChannels.Normalize(p.PaymentMethod, "GCash"))
                    .Where(m => !string.IsNullOrWhiteSpace(m) && !m.Equals("None", StringComparison.OrdinalIgnoreCase))
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .ToList();

                if (distinctChannels.Count > 1)
                {
                    dto.DownpaymentMethod = $"Split ({string.Join(" + ", distinctChannels)})";
                }
                else if (distinctChannels.Count == 1)
                {
                    dto.DownpaymentMethod = distinctChannels[0];
                }
                else
                {
                    dto.DownpaymentMethod = "None";
                }
            }

            var hasHop2PaymentLog = activePayments.Any(p => IsHop2SettlementReference(p.GatewayReferenceId));
            dto.BalanceDue = CalculateOperationalBalanceDue(order, dto.Downpayment, hasHop2PaymentLog);
            dto.RiderFeeSettledAtDoor = CalculateRiderFeeSettledAtDoor(
                order,
                dto.Downpayment,
                dto.BalanceDue);

            dto.PaymentChannelsSummary = activePayments
                .GroupBy(p => p.PaymentMethod)
                .Select(g => new PaymentChannelTotalDto
                {
                    PaymentMethod = g.Key,
                    Amount = g.Sum(p => p.Amount)
                })
                .OrderBy(p => Array.IndexOf(PaymentChannels.Supported, p.PaymentMethod))
                .ToList();

            if (dto.PaymentLogs.Count == 0 && order.Downpayment > 0)
            {
                dto.PaymentChannelsSummary.Add(new PaymentChannelTotalDto
                {
                    PaymentMethod = PaymentChannels.Normalize(order.DownpaymentMethod, "GCash"),
                    Amount = order.Downpayment
                });
            }

            var trip = order.DeliveryTripId.HasValue
                ? await _context.DeliveryTrips.AsNoTracking().FirstOrDefaultAsync(t => t.Id == order.DeliveryTripId.Value)
                : await _context.DeliveryTrips.AsNoTracking().FirstOrDefaultAsync(t => t.Orders.Any(o => o.Id == orderId));

            if (trip != null)
            {
                dto.AssignedRiderName = trip.RiderName;
                var rider = await _context.Riders
                    .AsNoTracking()
                    .FirstOrDefaultAsync(r => r.FullName == trip.RiderName);
                dto.AssignedRiderPhone = rider?.PhoneNumber;
            }

            var normalizedOrderPhone = CustomerService.NormalizePhoneNumber(order.ContactNumber);
            if (!string.IsNullOrWhiteSpace(normalizedOrderPhone))
            {
                var customerProfile = await _context.CustomerProfiles
                    .AsNoTracking()
                    .FirstOrDefaultAsync(c => c.ContactNumber == normalizedOrderPhone || c.ContactNumber == order.ContactNumber);

                if (customerProfile != null)
                {
                    dto.CustomerProfileId = customerProfile.Id;
                    dto.CustomerTotalOrdersCount = Math.Max(1, customerProfile.TotalOrdersCount);
                    dto.CustomerPreferences = customerProfile.Preferences;
                    dto.CustomerComplaintHistory = customerProfile.ComplaintHistory;
                }
                else
                {
                    var count = await _context.Orders
                        .AsNoTracking()
                        .CountAsync(o => !o.IsCancelled && (o.ContactNumber == normalizedOrderPhone || o.ContactNumber == order.ContactNumber));
                    dto.CustomerTotalOrdersCount = Math.Max(1, count);
                }
            }
            else
            {
                dto.CustomerTotalOrdersCount = 1;
            }

            return dto;
        }

        public async Task<OrderDetailsDto> VoidPaymentAsync(
            int orderId,
            int paymentLogId,
            VoidPaymentRequest request)
        {
            if (string.IsNullOrWhiteSpace(request.Reason))
            {
                throw new ArgumentException("A reason is required to void a payment.");
            }

            var reason = request.Reason.Trim();
            var voidedBy = string.IsNullOrWhiteSpace(request.VoidedBy)
                ? CurrentUser
                : request.VoidedBy.Trim();
            var voidedAt = DateTime.UtcNow;

            await using var transaction = await _context.Database.BeginTransactionAsync(
                IsolationLevel.Serializable);

            var order = await _context.Orders.FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null)
            {
                throw new KeyNotFoundException($"Order {orderId} was not found.");
            }

            var payment = await _context.PaymentLogs
                .AsNoTracking()
                .FirstOrDefaultAsync(p =>
                    p.Id == paymentLogId &&
                    p.OrderId == orderId &&
                    p.Status == PaymentStatus.Success);

            if (payment == null)
            {
                throw new KeyNotFoundException(
                    $"Payment {paymentLogId} was not found for order {orderId}.");
            }

            if (payment.IsVoided)
            {
                throw new InvalidOperationException("This payment has already been voided.");
            }

            var affectedRows = await _context.PaymentLogs
                .Where(p =>
                    p.Id == paymentLogId &&
                    p.OrderId == orderId &&
                    p.Status == PaymentStatus.Success &&
                    !p.IsVoided)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(p => p.IsVoided, true)
                    .SetProperty(p => p.VoidedAt, voidedAt)
                    .SetProperty(p => p.VoidedBy, voidedBy)
                    .SetProperty(p => p.VoidReason, reason));

            if (affectedRows != 1)
            {
                throw new InvalidOperationException("This payment has already been voided.");
            }

            var activePayments = await _context.PaymentLogs
                .AsNoTracking()
                .Where(p =>
                    p.OrderId == orderId &&
                    p.Status == PaymentStatus.Success &&
                    !p.IsVoided)
                .OrderBy(p => p.CreatedAt)
                .Select(p => new { p.Amount, p.PaymentMethod })
                .ToListAsync();

            order.Downpayment = activePayments.Sum(p => p.Amount);
            var distinctChannels = activePayments
                .Select(p => PaymentChannels.Normalize(p.PaymentMethod, "GCash"))
                .Where(m => !string.IsNullOrWhiteSpace(m) && !m.Equals("None", StringComparison.OrdinalIgnoreCase))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            order.DownpaymentMethod = distinctChannels.Count > 1
                ? $"Split ({string.Join(" + ", distinctChannels)})"
                : distinctChannels.Count == 1
                    ? distinctChannels[0]
                    : "None";
            order.UpdatedAt = voidedAt;

            var financialOutstandingAfterVoid = Math.Max(0m, order.GrandTotal - order.Downpayment);
            var hasActiveDrawerHolding =
                string.Equals(order.SettlementCustodyStatus, "InStaffDrawer", StringComparison.OrdinalIgnoreCase) &&
                (order.HeldByStaffAmount ?? 0m) > 0m;
            var restoredToUncollected = financialOutstandingAfterVoid > 0m &&
                (!hasActiveDrawerHolding ||
                 string.Equals(order.SettlementCustodyStatus, "Settled", StringComparison.OrdinalIgnoreCase));

            if (restoredToUncollected)
            {
                order.SettlementCustodyStatus = "Uncollected";
                order.StaffValidatedBy = null;
                order.StaffValidatedAt = null;
                order.HeldByStaffMethod = null;
                order.HeldByStaffAmount = null;
                order.DigitalTransferMethod = null;
                order.DigitalTransferAmount = null;
                order.DigitalReferenceNote = null;
                order.RiderSignedBy = null;
                order.RiderRemittedAmount = null;
                order.RiderSignedAt = null;
                order.RemittanceVariance = 0m;
                order.RemittanceVarianceNote = null;
                order.RiderShortageCollected = false;
                order.RiderShortageCollectedAt = null;
                order.RiderShortageCollectedBy = null;
            }
            var newBalance = restoredToUncollected
                ? CalculateOperationalBalanceDue(order, order.Downpayment)
                : financialOutstandingAfterVoid;

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ChangedBy = voidedBy,
                ActionType = "Payment Voided",
                Changes = restoredToUncollected
                    ? $"Payment of ₱{payment.Amount:N2} ({PaymentChannels.Normalize(payment.PaymentMethod)}) voided. Order restored to Uncollected queue (Balance Due: ₱{newBalance:N2}). Reason: {reason}"
                    : $"Voided payment of ₱{payment.Amount:N2} ({PaymentChannels.Normalize(payment.PaymentMethod)}) recorded on {payment.CreatedAt:g}. Reason: {reason}",
                Timestamp = voidedAt
            });

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return await GetOrderDetailsAsync(orderId)
                ?? throw new KeyNotFoundException($"Order {orderId} was not found.");
        }

        // Action 1: Customer Agreed
        public async Task<bool> ApplyNewMenuPricesAsync(int orderId)
        {
            var order = await _context.Orders
                .Include(o => o.OrderItems)
                    .ThenInclude(oi => oi.ItemCategory)
                .FirstOrDefaultAsync(o => o.Id == orderId);

            if (order == null) return false;

            decimal totalIncrease = 0;

            foreach (var item in order.OrderItems)
            {
                var newLivePrice = item.ItemCategory?.BasePrice ?? 0;
                var newLiveTotal = newLivePrice * item.Quantity;

                if (item.TotalPrice < newLiveTotal)
                {
                    totalIncrease += (newLiveTotal - item.TotalPrice);

                    item.TotalPrice = newLiveTotal; 
                    item.Price = newLivePrice;
                }
            }

            if (totalIncrease > 0)
            {
                order.Price += totalIncrease;
                order.GrandTotal += totalIncrease;
            }

            order.IsPriceWaived = true; 

            await _context.SaveChangesAsync();
            return true;
        }

        // Action 2: Waive Hike
        public async Task<bool> WaivePriceHikeAsync(int orderId)
        {
            var order = await _context.Orders.FindAsync(orderId);
            if (order == null) return false;

            order.IsPriceWaived = true;
            await _context.SaveChangesAsync();
            return true;
        }
    }
}
