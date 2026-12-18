using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using LechonSystem.Api.Data;
using LechonSystem.Api.Models;
using LechonSystem.Api.Interfaces;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Common;

namespace LechonSystem.Api.Services
{
    public class LogisticsService : ILogisticsService
    {
        private const string BulkRemitAuditAction = "DP Bulk Remitted";
        private readonly LechonDbContext _context;
        private readonly INotificationSender _notificationSender;
        private readonly IHttpContextAccessor _httpContextAccessor;
        private readonly IInventoryService _inventoryService;
        private readonly SplitRiderService _splitRiders;

        public LogisticsService(
            LechonDbContext context,
            INotificationSender notificationSender,
            IHttpContextAccessor httpContextAccessor,
            IInventoryService inventoryService,
            SplitRiderService splitRiders)
        {
            _context = context;
            _notificationSender = notificationSender;
            _httpContextAccessor = httpContextAccessor;
            _inventoryService = inventoryService;
            _splitRiders = splitRiders;
        }

        private string CurrentUser => UserIdentityHelper.ResolveDisplayName(_httpContextAccessor?.HttpContext?.User, "Owner");

        private static bool IsOwnerDigitalPayment(string? paymentMethod)
        {
            var normalized = (paymentMethod ?? string.Empty)
                .Replace(" ", string.Empty, StringComparison.Ordinal)
                .ToLowerInvariant();
            return normalized is "banktransfer" or "directgcash" or "gcash" or "manualgcash" or "maya";
        }

        // 1. Fetching unassigned orders (Returns all tomorrow orders so UI can flag non-delivery with badges)
        public async Task<IEnumerable<Order>> GetUnassignedDeliveryOrdersAsync()
        {
            return await _context.Orders
                .AsNoTracking()
                .AsSplitQuery()
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.OrderItemSchedules)
                .Where(o => !o.IsDraft && o.RoutingStatus == DeliveryStatus.Unassigned
                         && !o.IsCancelled
                         && o.TargetDeliveryTime != null && o.TargetDeliveryTime.Value.Date == PhilippineTime.Tomorrow)
                .OrderBy(o => o.TargetDeliveryTime)
                .ToListAsync();
        }

        // 2. The Batch Assignment with Security Validation Checks and Automated Dispatch Notifications
        public async Task<DeliveryTrip> AssignRiderAsync(string riderName, string vehicleType, List<int> orderIds)
        {
            if (orderIds == null || !orderIds.Any())
            {
                throw new ArgumentException("You must provide at least one order ID to assign a rider.");
            }

            await using var transaction = await _context.Database.BeginTransactionAsync();
            foreach (var orderId in orderIds.Distinct().Order())
                await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var ordersToAssign = await _context.Orders
                .Include(o => o.OrderItems)
                    .ThenInclude(i => i.OrderItemSchedules)
                .Include(o => o.DeliveryTrip)
                .Where(o => orderIds.Contains(o.Id))
                .ToListAsync();

            if (ordersToAssign.Count != orderIds.Count)
            {
                throw new ArgumentException("One or more provided Order IDs were not found in the system database.");
            }

            foreach (var order in ordersToAssign)
            {
                if (order.Fulfillment != FulfillmentType.Delivery)
                {
                    throw new InvalidOperationException("Only Delivery orders can be assigned to freelance riders.");
                }
            }

            var cleanRiderName = string.IsNullOrWhiteSpace(riderName) ? "" : riderName.Trim();
            RiderRegistrationHelper.ValidateRiderNameOrThrow(cleanRiderName);
            if (ordersToAssign.Any(order => order.SupportRiderName is not null &&
                (SplitRiderService.NormalizeName(cleanRiderName) is null ||
                 SplitRiderService.SameName(order.SupportRiderName, cleanRiderName) ||
                 !SplitRiderService.IsMotorcycle(vehicleType))))
                throw new ArgumentException("A split delivery needs a motorcycle lead who is different from the support rider.");
            await RiderRegistrationHelper.EnsureRiderRegisteredAsync(_context, cleanRiderName);

            var newTrip = new DeliveryTrip
            {
                RiderName = cleanRiderName,
                VehicleType = vehicleType,
                Status = DeliveryStatus.Assigned,
                DispatchTime = DateTime.UtcNow
            };

            foreach (var order in ordersToAssign)
            {
                var oldRider = order.DeliveryTrip?.RiderName?.Trim() ?? "";
                order.RoutingStatus = DeliveryStatus.Assigned;
                if (string.IsNullOrEmpty(order.SettlementCustodyStatus) ||
                    string.Equals(order.SettlementCustodyStatus, "Uncollected", StringComparison.OrdinalIgnoreCase))
                {
                    order.HeldByStaffAmount = null;
                    order.RiderRemittedAmount = null;
                    order.RiderSignedBy = null;
                }
                newTrip.Orders.Add(order);
                SplitRiderService.ReconcileHeadAssignments(order, cleanRiderName);

                string message = $"Internal Log: Rider {cleanRiderName} assigned for tomorrow's delivery route.";
                bool dispatchSuccess = true;

                var log = new NotificationLog
                {
                    OrderId = order.Id,
                    RecipientPhone = order.ContactNumber,
                    MessageBody = message,
                    SentAt = DateTime.UtcNow,
                    IsSuccess = dispatchSuccess
                };

                _context.NotificationLogs.Add(log);

                // Rider Assignment Audit Log
                if (!string.Equals(oldRider, cleanRiderName, StringComparison.OrdinalIgnoreCase))
                {
                    string auditMsg = string.IsNullOrEmpty(oldRider)
                        ? $"Rider assigned: '{cleanRiderName}'"
                        : (string.IsNullOrEmpty(cleanRiderName)
                            ? $"Rider unassigned (previously '{oldRider}')"
                            : $"Rider changed from '{oldRider}' to '{cleanRiderName}'");

                    _context.OrderAuditLogs.Add(new OrderAuditLog
                    {
                        OrderId = order.Id,
                        ActionType = "Rider Updated",
                        Changes = auditMsg,
                        ChangedBy = CurrentUser,
                        Timestamp = DateTime.UtcNow
                    });
                }
            }

            _context.DeliveryTrips.Add(newTrip);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return newTrip;
        }

        public Task<DeliveryTrip> AssignRiderToOrdersAsync(string riderName, string vehicleType, List<int> orderIds)
            => AssignRiderAsync(riderName, vehicleType, orderIds);

        public async Task<bool> UnassignRiderAsync(int orderId)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var order = await _context.Orders
                .Include(o => o.DeliveryTrip)
                .Include(o => o.OrderItems).ThenInclude(item => item.OrderItemSchedules)
                .FirstOrDefaultAsync(o => o.Id == orderId);

            if (order == null)
            {
                throw new ArgumentException($"Order #{orderId} not found.");
            }

            _splitRiders.SetLead(order, null, CurrentUser);

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return true;
        }

        public async Task<IEnumerable<object>> GetTodayDispatchesAsync()
        {
            var today = PhilippineTime.Today;

            return await _context.Orders
                .AsNoTracking()
                .Where(o => o.Fulfillment == FulfillmentType.Delivery
                         && !o.IsCancelled
                         && !o.IsDraft
                         && o.TargetDeliveryTime.HasValue
                         && o.TargetDeliveryTime.Value.Date == today)
                .OrderBy(o => o.RiderDepartureTime ?? o.TargetDeliveryTime)
                .Select(o => new
                {
                    id = o.Id,
                    customerName = o.CustomerName,
                    facebookName = o.FacebookName,
                    source = o.Source,
                    deliveryAddress = o.DeliveryAddress,
                    targetDeliveryTime = o.TargetDeliveryTime,
                    riderDepartureTime = o.RiderDepartureTime,
                    riderName = o.DeliveryTrip != null ? o.DeliveryTrip.RiderName : null,
                    supportRiderName = o.SupportRiderName,
                    supportRiderFee = o.SupportRiderFee,
                    supportRiderHeads = o.SupportRiderHeads,
                    supportRiderExpenseLogged = o.SupportRiderExpenseId.HasValue,
                    vehicleType = o.DeliveryTrip != null ? o.DeliveryTrip.VehicleType : null,
                    isDeliveryDetailsConfirmed = o.IsDeliveryDetailsConfirmed,
                    routingStatus = o.RoutingStatus.ToString(),
                    fulfillment = (int)o.Fulfillment
                })
                .ToListAsync();
        }

        // Tab 1: Freelance Rider Settlements (Remains visible while SettlementCustodyStatus != "Settled")
        public async Task<IEnumerable<PendingSettlementDropDto>> GetPendingSettlementDropsAsync()
        {
            var tomorrow = PhilippineTime.Today.AddDays(1);
            return await _context.Orders
                .AsNoTracking()
                .Where(o => o.Fulfillment == FulfillmentType.Delivery
                         && !o.IsDraft && !o.IsCancelled
                         && o.SettlementCustodyStatus != "Settled"
                         && o.TargetDeliveryTime.HasValue && o.TargetDeliveryTime.Value < tomorrow
                         && (((o.GrandTotal > 0
                                  ? o.GrandTotal
                                  : (o.Price + o.DeliveryFee - o.Discount)) - o.Downpayment) > 0
                             || o.SettlementCustodyStatus == "InStaffDrawer"
                             || o.SettlementCustodyStatus == "PendingOwnerVerification"
                             || o.SettlementCustodyStatus == "AwaitingOwnerDigitalVerification"
                             || (o.DigitalTransferAmount ?? 0m) > 0m))
                .OrderBy(o => o.TargetDeliveryTime)
                .ThenBy(o => o.Id)
                .Select(o => new PendingSettlementDropDto
                {
                    Id = o.Id,
                    OrderId = o.Id,
                    OrderReference = o.OrderReference,
                    RiderName = o.DeliveryTrip != null
                        && !string.IsNullOrWhiteSpace(o.DeliveryTrip.RiderName)
                        && o.DeliveryTrip.RiderName != "Unassigned"
                            ? o.DeliveryTrip.RiderName
                            : (o.RiderSignedBy ?? "Unassigned"),
                    SupportRiderName = o.SupportRiderName,
                    SupportRiderFee = o.SupportRiderFee,
                    SupportRiderHeads = o.SupportRiderHeads,
                    SupportRiderExpenseLogged = o.SupportRiderExpenseId.HasValue,
                    CustomerName = o.CustomerName,
                    FacebookName = o.FacebookName,
                    Source = o.Source,
                    IsTrustedCustomer = o.IsTrustedCustomer,
                    DeliveryAddress = o.DeliveryAddress ?? string.Empty,
                    TargetDeliveryTime = o.TargetDeliveryTime,
                    RiderDepartureTime = o.RiderDepartureTime,
                    TotalCollected = (o.GrandTotal > 0
                        ? o.GrandTotal
                        : (o.Price + o.DeliveryFee - o.Discount)) - o.Downpayment,
                    RiderDeliveryFee = o.DeliveryFee,
                    ExpectedNetRemittance = o.RemittanceVariance != 0m && o.RiderRemittedAmount.HasValue
                        ? o.RiderRemittedAmount.Value - o.RemittanceVariance
                        : Math.Max(0m, (o.GrandTotal > 0m ? o.GrandTotal - o.DeliveryFee : o.Price - o.Discount) - o.Downpayment),
                    CustodyStatus = string.IsNullOrEmpty(o.SettlementCustodyStatus) ? "Uncollected" : o.SettlementCustodyStatus,
                    NetRemittance = (string.IsNullOrEmpty(o.SettlementCustodyStatus) || o.SettlementCustodyStatus == "Uncollected")
                        ? Math.Max(0m, (o.GrandTotal > 0m ? o.GrandTotal - o.DeliveryFee : o.Price - o.Discount) - o.Downpayment)
                        : o.HeldByStaffAmount ?? o.RiderRemittedAmount
                            ?? Math.Max(0m, (o.GrandTotal > 0m ? o.GrandTotal - o.DeliveryFee : o.Price - o.Discount) - o.Downpayment),
                    RemittanceVariance = o.RemittanceVariance,
                    RemittanceVarianceNote = o.RemittanceVarianceNote,
                    RiderShortageCollected = o.RiderShortageCollected,
                    RiderShortageCollectedAt = o.RiderShortageCollectedAt,
                    RiderShortageCollectedBy = o.RiderShortageCollectedBy,
                    RiderSignedBy = o.RiderSignedBy,
                    HeldByStaffName = o.StaffValidatedBy,
                    HeldPaymentMethod = o.HeldByStaffMethod,
                    HeldByStaffAmount = o.HeldByStaffAmount,
                    DigitalTransferMethod = o.DigitalTransferMethod,
                    DigitalTransferAmount = o.DigitalTransferAmount,
                    DigitalReferenceNote = o.DigitalReferenceNote
                })
                .ToListAsync();
        }

        // Tab 2: Walk-in Store Pickup Handovers (Counter Settlement)
        // Remains visible while SettlementCustodyStatus != "Settled" and balance > 0
        public async Task<IEnumerable<PendingPickupSettlementDto>> GetPendingPickupSettlementsAsync()
        {
            var today = PhilippineTime.Today;
            return await _context.Orders
                .AsNoTracking()
                .Where(o => o.Fulfillment == FulfillmentType.Pickup
                         && !o.IsDraft && !o.IsCancelled
                         && o.SettlementCustodyStatus != "Settled"
                         && o.TargetDeliveryTime.HasValue && o.TargetDeliveryTime.Value.Date <= today
                         && (((o.GrandTotal > 0 ? o.GrandTotal : (o.Price + o.DeliveryFee - o.Discount)) - o.Downpayment) > 0
                             || o.SettlementCustodyStatus == "InStaffDrawer"
                             || o.SettlementCustodyStatus == "AwaitingOwnerDigitalVerification"
                             || (o.DigitalTransferAmount ?? 0m) > 0m))
                .OrderBy(o => o.TargetDeliveryTime)
                .ThenBy(o => o.Id)
                .Select(o => new PendingPickupSettlementDto
                {
                    OrderId = o.Id,
                    OrderReference = o.OrderReference,
                    CustomerName = o.CustomerName,
                    FacebookName = o.FacebookName,
                    Source = o.Source,
                    ContactNumber = o.ContactNumber ?? string.Empty,
                    TargetDeliveryTime = o.TargetDeliveryTime,
                    RiderDepartureTime = o.RiderDepartureTime,
                    GrandTotal = o.GrandTotal > 0 ? o.GrandTotal : (o.Price + o.DeliveryFee - o.Discount),
                    Downpayment = o.Downpayment,
                    IsTrustedCustomer = o.IsTrustedCustomer,
                    Address = o.DeliveryAddress,
                    Landmark = o.Landmark,
                    Remarks = o.Remarks,
                    CustodyStatus = string.IsNullOrEmpty(o.SettlementCustodyStatus) ? "Uncollected" : o.SettlementCustodyStatus,
                    RiderSignedBy = o.RiderSignedBy,
                    HeldByStaffName = o.StaffValidatedBy,
                    HeldPaymentMethod = o.HeldByStaffMethod,
                    HeldByStaffAmount = o.HeldByStaffAmount,
                    DigitalTransferMethod = o.DigitalTransferMethod,
                    DigitalTransferAmount = o.DigitalTransferAmount,
                    DigitalReferenceNote = o.DigitalReferenceNote
                })
                .ToListAsync();
        }

        // Tab 3: Lalamove Pre-Release Gate (Anti-Loss Courier Verification)
        public async Task<IEnumerable<PendingLalamoveSettlementDto>> GetPendingLalamoveSettlementsAsync()
        {
            var today = PhilippineTime.Today;
            return await _context.Orders
                .AsNoTracking()
                .Where(o => o.Fulfillment == FulfillmentType.Lalamove
                         && !o.IsDraft && !o.IsCancelled
                         && o.TargetDeliveryTime.HasValue && o.TargetDeliveryTime.Value.Date <= today
                         && o.RoutingStatus != DeliveryStatus.Delivered)
                .OrderBy(o => o.TargetDeliveryTime)
                .ThenBy(o => o.Id)
                .Select(o => new PendingLalamoveSettlementDto
                {
                    OrderId = o.Id,
                    OrderReference = o.OrderReference,
                    CustomerName = o.CustomerName,
                    FacebookName = o.FacebookName,
                    Source = o.Source,
                    IsTrustedCustomer = o.IsTrustedCustomer,
                    ContactNumber = o.ContactNumber ?? string.Empty,
                    DeliveryAddress = o.DeliveryAddress ?? string.Empty,
                    TargetDeliveryTime = o.TargetDeliveryTime,
                    RiderDepartureTime = o.RiderDepartureTime,
                    GrandTotal = o.GrandTotal > 0 ? o.GrandTotal : (o.Price + o.DeliveryFee - o.Discount),
                    Downpayment = o.Downpayment,
                    IsReleased = o.RoutingStatus == DeliveryStatus.Delivered,
                    Remarks = o.Remarks
                })
                .ToListAsync();
        }

        public async Task<bool> ConfirmLalamoveReleaseAsync(int orderId)
        {
            var order = await _context.Orders.FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null)
            {
                throw new ArgumentException($"Order #{orderId} was not found.");
            }

            if (order.Fulfillment != FulfillmentType.Lalamove)
            {
                throw new InvalidOperationException($"Order #{orderId} is not a Lalamove order.");
            }

            var balance = (order.GrandTotal > 0 ? order.GrandTotal : (order.Price + order.DeliveryFee - order.Discount)) - order.Downpayment;
            if (balance > 0)
            {
                throw new InvalidOperationException($"Cannot release Order #{orderId}: Unpaid balance of ₱{balance:N2}. Lalamove courier orders must be paid in full prior to physical release.");
            }

            order.RoutingStatus = DeliveryStatus.Delivered;
            order.UpdatedAt = DateTime.UtcNow;
            await MarkOrderSchedulesFloorOutAsync(order.Id, "Lalamove Dispatcher");

            var auditLog = new OrderAuditLog
            {
                OrderId = orderId,
                ActionType = "Lalamove Release Confirmed",
                Changes = "Handover confirmed to third-party courier. Order marked Delivered / Dispatched.",
                ChangedBy = "Dispatcher",
                Timestamp = DateTime.UtcNow
            };
            _context.OrderAuditLogs.Add(auditLog);

            await _context.SaveChangesAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(order.Id, "Lalamove Dispatcher");
            return true;
        }

        private IQueryable<PaymentLog> SuccessfulAdvancePayments() => _context.PaymentLogs
            .Where(payment => payment.Amount > 0m && payment.Status == PaymentStatus.Success)
            .Where(AdvanceBookingLedger.HasAdvanceReference);

        private IQueryable<PaymentLog> ActiveAdvancePayments() =>
            SuccessfulAdvancePayments().Where(payment => !payment.IsVoided);

        private IQueryable<Order> LegacyDownpaymentOrders()
        {
            var activeAdvancePayments = ActiveAdvancePayments();
            return _context.Orders.Where(order => !order.IsDraft && !order.IsCancelled && order.Downpayment > 0m
                && !activeAdvancePayments.Any(payment => payment.OrderId == order.Id));
        }

        public async Task<UnverifiedDigitalDpStatusDto> GetUnverifiedDigitalDpStatusAsync(CancellationToken cancellationToken)
        {
            var digitalPayments = SuccessfulAdvancePayments().AsNoTracking()
                .Where(payment => payment.Order != null)
                .Where(payment => payment.PaymentMethod.ToUpper().Contains("GCASH")
                    || payment.PaymentMethod.ToUpper().Contains("MAYA")
                    || payment.PaymentMethod.ToUpper().Contains("BANK"));
            var status = await digitalPayments
                .Where(payment => !payment.IsVoided && !payment.IsRemittedToOwner && !payment.Order!.IsCancelled)
                .GroupBy(_ => 1)
                .Select(payments => new UnverifiedDigitalDpStatusDto(payments.Count(), payments.Max(payment => payment.Id)))
                .SingleOrDefaultAsync(cancellationToken);

            string[] staffRoles = [AppRoles.Admin, AppRoles.Manager, AppRoles.Cashier];
            var staffUsers = _context.Users.Where(user => staffRoles.Contains(user.Role));
            var staffWatermarks = await digitalPayments
                .Select(payment => new
                {
                    Payment = payment,
                    // Old initial POS logs inherit the booking's actor. Other logs
                    // only qualify if they identify the actual payment recorder.
                    Actor = payment.RecordedBy ?? (payment.GatewayReferenceId.ToUpper().StartsWith("ORDER_DP_")
                        ? payment.Order!.CreatedBy
                        : null)
                })
                .Where(row => (row.Payment.RecordedByRole != null && staffRoles.Contains(row.Payment.RecordedByRole))
                    || (row.Payment.RecordedByRole == null && row.Actor != null
                        && staffUsers.Any(user => row.Actor.ToUpper() == user.Username.ToUpper()
                            || row.Actor.ToUpper().EndsWith("(@" + user.Username.ToUpper() + ")"))))
                .GroupBy(_ => 1)
                .Select(rows => new
                {
                    Latest = rows.Max(row => (int?)row.Payment.Id),
                    LatestUnverified = rows.Max(row =>
                        !row.Payment.IsVoided && !row.Payment.IsRemittedToOwner && !row.Payment.Order!.IsCancelled
                            ? (int?)row.Payment.Id
                            : null)
                })
                .SingleOrDefaultAsync(cancellationToken);

            return (status ?? new(0, null)) with
            {
                LatestUnverifiedStaffPaymentLogId = staffWatermarks?.LatestUnverified,
                LatestStaffPaymentLogId = staffWatermarks?.Latest
            };
        }

        public async Task<IEnumerable<DownpaymentTrackerItemDto>> GetDownpaymentsAsync()
        {
            var activeAdvancePayments = ActiveAdvancePayments();
            // Historical manual remittance stamps without a matching UTC audit log are PH wall time.
            // Match UTC remittance audit timestamps (bulk or updated manual actions) to tag UTC kind.
            var utcRemitAudits = _context.OrderAuditLogs.Where(audit =>
                audit.ActionType == BulkRemitAuditAction ||
                audit.ActionType == "DP Installment Verified" ||
                audit.ActionType == "DP Verified");
            var advanceLogs = await activeAdvancePayments
                .AsNoTracking()
                .Where(p => p.Order != null && !p.Order.IsCancelled)
                .Select(p => new
                {
                    p.Id,
                    p.OrderId,
                    p.Amount,
                    p.PaymentMethod,
                    p.CreatedAt,
                    p.GatewayReferenceId,
                    p.RecordedBy,
                    p.IsRemittedToOwner,
                    p.RemittedAt,
                    p.RemittedBy,
                    UtcRemitted = utcRemitAudits.Any(audit => audit.OrderId == p.OrderId
                        && audit.Timestamp == p.RemittedAt && audit.ChangedBy == p.RemittedBy),
                    OrderReference = p.Order!.OrderReference,
                    CustomerName = p.Order.CustomerName,
                    ContactNumber = p.Order.ContactNumber,
                    Source = p.Order.Source,
                    TargetDeliveryTime = p.Order.TargetDeliveryTime,
                    IsTimeTbd = p.Order.IsTimeTbd,
                    IsDraft = p.Order.IsDraft,
                    OrderCreatedAt = p.Order.CreatedAt,
                    OrderCreatedBy = p.Order.CreatedBy
                })
                .ToListAsync();

            var logsByOrder = advanceLogs
                .GroupBy(p => p.OrderId)
                .ToDictionary(
                    g => g.Key,
                    g => g.OrderBy(p => p.CreatedAt).ThenBy(p => p.Id).ToList()
                );

            var items = new List<DownpaymentTrackerItemDto>();

            foreach (var kvp in logsByOrder)
            {
                var orderLogs = kvp.Value;
                var totalInstallments = orderLogs.Count;

                for (int i = 0; i < totalInstallments; i++)
                {
                    var log = orderLogs[i];

                    items.Add(new DownpaymentTrackerItemDto
                    {
                        PaymentLogId = log.Id,
                        OrderId = log.OrderId,
                        OrderReference = log.OrderReference,
                        CustomerName = log.CustomerName,
                        PhoneNumber = log.ContactNumber ?? string.Empty,
                        BookingSource = log.Source ?? string.Empty,
                        DownpaymentAmount = log.Amount,
                        DownpaymentMethod = PaymentChannels.Normalize(log.PaymentMethod, "Cash"),
                        TargetDeliveryTime = log.TargetDeliveryTime,
                        IsDateTbd = log.IsTimeTbd || !log.TargetDeliveryTime.HasValue,
                        IsDraft = log.IsDraft,
                        CreatedAt = DateTime.SpecifyKind(log.OrderCreatedAt, DateTimeKind.Utc),
                        PaidAt = DateTime.SpecifyKind(log.CreatedAt, DateTimeKind.Utc),
                        ReferenceNumber = log.GatewayReferenceId,
                        EncodedBy = log.RecordedBy ?? log.OrderCreatedBy,
                        InstallmentIndex = i + 1,
                        InstallmentCount = totalInstallments,
                        IsDpRemittedToOwner = log.IsRemittedToOwner,
                        DpRemittedAt = TrackerRemittedAt(log.RemittedAt, log.UtcRemitted),
                        DpRemittedBy = log.RemittedBy
                    });
                }
            }

            // Legacy fallback: for active orders with Downpayment > 0 but no matching advance PaymentLog
            var legacyOrders = await LegacyDownpaymentOrders()
                .AsNoTracking()
                .Select(o => new
                {
                    o.Id,
                    o.OrderReference,
                    o.CustomerName,
                    o.ContactNumber,
                    o.Source,
                    o.Downpayment,
                    o.DownpaymentMethod,
                    o.TargetDeliveryTime,
                    o.IsTimeTbd,
                    o.CreatedAt,
                    o.CreatedBy,
                    o.IsDpRemittedToOwner,
                    o.DpRemittedAt,
                    o.DpRemittedBy,
                    UtcRemitted = utcRemitAudits.Any(audit => audit.OrderId == o.Id
                        && audit.Timestamp == o.DpRemittedAt && audit.ChangedBy == o.DpRemittedBy)
                })
                .ToListAsync();

            foreach (var order in legacyOrders)
            {
                items.Add(new DownpaymentTrackerItemDto
                {
                    PaymentLogId = null,
                    OrderId = order.Id,
                    OrderReference = order.OrderReference,
                    CustomerName = order.CustomerName,
                    PhoneNumber = order.ContactNumber ?? string.Empty,
                    BookingSource = order.Source ?? string.Empty,
                    DownpaymentAmount = order.Downpayment,
                    DownpaymentMethod = PaymentChannels.Normalize(order.DownpaymentMethod, "Cash"),
                    TargetDeliveryTime = order.TargetDeliveryTime,
                    IsDateTbd = order.IsTimeTbd || !order.TargetDeliveryTime.HasValue,
                    CreatedAt = DateTime.SpecifyKind(order.CreatedAt, DateTimeKind.Utc),
                    PaidAt = DateTime.SpecifyKind(order.CreatedAt, DateTimeKind.Utc),
                    ReferenceNumber = null,
                    EncodedBy = order.CreatedBy,
                    InstallmentIndex = 1,
                    InstallmentCount = 1,
                    IsDpRemittedToOwner = order.IsDpRemittedToOwner,
                    DpRemittedAt = TrackerRemittedAt(order.DpRemittedAt, order.UtcRemitted),
                    DpRemittedBy = order.DpRemittedBy
                });
            }

            return items
                .OrderBy(item => item.IsDraft || item.IsDateTbd)
                .ThenBy(item => item.TargetDeliveryTime)
                .ThenBy(item => item.PaidAt ?? item.CreatedAt)
                .ThenBy(item => item.PaymentLogId ?? 0)
                .ThenBy(item => item.OrderId)
                .ToList();
        }

        private static DateTime? TrackerRemittedAt(DateTime? timestamp, bool isBulk) =>
            timestamp is { } value && isBulk ? DateTime.SpecifyKind(value, DateTimeKind.Utc) : timestamp;

        public async Task<BulkDownpaymentRemitResult> PreviewBulkDownpaymentRemitAsync(
            BulkDownpaymentRemitRequest request, CancellationToken cancellationToken)
        {
            var matches = await FindBulkRemittanceMatchesAsync(request, track: false, cancellationToken);
            return SummarizeBulkRemittance(request, matches);
        }

        public async Task<BulkDownpaymentRemitResult> BulkRemitDownpaymentsAsync(
            BulkDownpaymentRemitRequest request, string ownerUsername, CancellationToken cancellationToken)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            var matches = await FindBulkRemittanceMatchesAsync(request, track: true, cancellationToken);
            var now = DateTime.UtcNow;
            var groups = matches.ToLookup(match => match.Order.Id);
            var orderIds = groups.Select(group => group.Key).ToList();
            var advanceLogs = await ActiveAdvancePayments()
                .Where(payment => orderIds.Contains(payment.OrderId))
                .ToListAsync(cancellationToken);
            var advanceLogsByOrder = advanceLogs.ToLookup(payment => payment.OrderId);

            foreach (var group in groups)
            {
                var order = group.First().Order;
                foreach (var match in group)
                {
                    if (match.Payment is not { } payment) continue;
                    payment.IsRemittedToOwner = true;
                    payment.RemittedAt = now;
                    payment.RemittedBy = ownerUsername;
                }

                var allRemitted = advanceLogsByOrder[order.Id].All(payment => payment.IsRemittedToOwner);
                order.IsDpRemittedToOwner = allRemitted;
                order.DpRemittedAt = allRemitted ? now : null;
                order.DpRemittedBy = allRemitted ? ownerUsername : null;
                _context.OrderAuditLogs.Add(new OrderAuditLog
                {
                    OrderId = order.Id,
                    ActionType = BulkRemitAuditAction,
                    Changes = $"{ownerUsername} marked {group.Count()} payment(s) totaling ₱{group.Sum(match => match.Amount):N2} remitted. Philippine cutoff {request.CutoffDate:yyyy-MM-dd}, channel {request.ChannelScope}.",
                    ChangedBy = ownerUsername,
                    Timestamp = now
                });
            }

            await _context.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return SummarizeBulkRemittance(request, matches);
        }

        private async Task<List<BulkRemitMatch>> FindBulkRemittanceMatchesAsync(
            BulkDownpaymentRemitRequest request, bool track, CancellationToken cancellationToken)
        {
            if (request.CutoffDate == default || request.CutoffDate == DateOnly.MaxValue)
                throw new ArgumentException("A valid cutoff date is required.");
            if (request.ChannelScope is not ("All" or "Digital" or "Cash"))
                throw new ArgumentException("Channel scope must be All, Digital, or Cash.");

            // PaidAt in the tracker is the payment log's UTC CreatedAt. The exclusive
            // bound is midnight Manila time on the day after the inclusive cutoff.
            var cutoffUtc = PhilippineTime.DayStartUtc(request.CutoffDate.AddDays(1));
            var payments = ActiveAdvancePayments()
                .Where(payment => !payment.IsRemittedToOwner && payment.CreatedAt < cutoffUtc
                    && payment.Order != null && !payment.Order.IsCancelled && !payment.Order.IsDraft)
                .Include(payment => payment.Order);
            var legacy = LegacyDownpaymentOrders()
                .Where(order => !order.IsDpRemittedToOwner && order.CreatedAt < cutoffUtc);

            var paymentRows = await (track ? payments : payments.AsNoTracking()).ToListAsync(cancellationToken);
            var legacyRows = await (track ? legacy : legacy.AsNoTracking()).ToListAsync(cancellationToken);
            return paymentRows.Select(payment => new BulkRemitMatch(payment.Order!, payment, payment.Amount,
                    PaymentChannels.Normalize(payment.PaymentMethod, PaymentChannels.FromProvider(payment.Provider)) == "Cash"))
                .Concat(legacyRows.Select(order => new BulkRemitMatch(order, null, order.Downpayment,
                    PaymentChannels.Normalize(order.DownpaymentMethod) == "Cash")))
                .Where(match => request.ChannelScope == "All" || match.IsCash == (request.ChannelScope == "Cash"))
                .ToList();
        }

        private static BulkDownpaymentRemitResult SummarizeBulkRemittance(
            BulkDownpaymentRemitRequest request, List<BulkRemitMatch> matches)
        {
            var total = matches.Sum(match => match.Amount);
            var cash = matches.Where(match => match.IsCash).Sum(match => match.Amount);
            return new(matches.Count, matches.Select(match => match.Order.Id).Distinct().Count(),
                total, cash, total - cash, request.CutoffDate, request.ChannelScope);
        }

        private sealed record BulkRemitMatch(Order Order, PaymentLog? Payment, decimal Amount, bool IsCash);

        public async Task<DownpaymentTrackerItemDto> TogglePaymentLogRemittanceAsync(int paymentLogId, string currentUser)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable);
            var payment = await _context.PaymentLogs
                .Include(p => p.Order)
                .FirstOrDefaultAsync(p => p.Id == paymentLogId);

            if (payment == null || payment.Order == null || payment.Order.IsCancelled)
            {
                throw new KeyNotFoundException($"Payment log #{paymentLogId} was not found.");
            }
            if (!await ActiveAdvancePayments().AnyAsync(log => log.Id == paymentLogId))
            {
                throw new InvalidOperationException($"Payment log #{paymentLogId} is not an active advance payment.");
            }

            var now = DateTime.UtcNow;
            payment.IsRemittedToOwner = !payment.IsRemittedToOwner;
            payment.RemittedAt = payment.IsRemittedToOwner ? now : null;
            payment.RemittedBy = payment.IsRemittedToOwner ? currentUser : null;
            payment.UpdatedAt = now;

            var order = payment.Order;
            var orderId = order.Id;

            // Check all active advance payment logs for this order to synchronize order-level flag
            var allAdvanceLogs = await ActiveAdvancePayments()
                .Where(p => p.OrderId == orderId)
                .OrderBy(p => p.CreatedAt)
                .ThenBy(p => p.Id)
                .ToListAsync();

            var allRemitted = allAdvanceLogs.Count > 0 && allAdvanceLogs.All(p => p.Id == payment.Id ? payment.IsRemittedToOwner : p.IsRemittedToOwner);
            order.IsDpRemittedToOwner = allRemitted;
            order.DpRemittedAt = allRemitted ? now : null;
            order.DpRemittedBy = allRemitted ? currentUser : null;
            order.UpdatedAt = now;

            var action = payment.IsRemittedToOwner ? "DP Installment Verified" : "DP Installment Unverified";
            var changes = payment.IsRemittedToOwner
                ? $"[DP Verified] Installment #{payment.Id} of ₱{payment.Amount:N2} ({payment.PaymentMethod}) marked as remitted/verified by Owner."
                : $"[DP Unverified] Installment #{payment.Id} of ₱{payment.Amount:N2} ({payment.PaymentMethod}) returned to Unremitted by Owner.";

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = action,
                Changes = changes,
                ChangedBy = currentUser,
                Timestamp = now
            });

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            var index = allAdvanceLogs.FindIndex(p => p.Id == payment.Id) + 1;
            return new DownpaymentTrackerItemDto
            {
                PaymentLogId = payment.Id,
                OrderId = order.Id,
                OrderReference = order.OrderReference,
                CustomerName = order.CustomerName,
                PhoneNumber = order.ContactNumber ?? string.Empty,
                BookingSource = order.Source ?? string.Empty,
                DownpaymentAmount = payment.Amount,
                DownpaymentMethod = PaymentChannels.Normalize(payment.PaymentMethod, "Cash"),
                TargetDeliveryTime = order.TargetDeliveryTime,
                IsDateTbd = order.IsTimeTbd || !order.TargetDeliveryTime.HasValue,
                IsDraft = order.IsDraft,
                CreatedAt = DateTime.SpecifyKind(order.CreatedAt, DateTimeKind.Utc),
                PaidAt = DateTime.SpecifyKind(payment.CreatedAt, DateTimeKind.Utc),
                ReferenceNumber = payment.GatewayReferenceId,
                EncodedBy = payment.RecordedBy ?? order.CreatedBy,
                InstallmentIndex = index > 0 ? index : 1,
                InstallmentCount = allAdvanceLogs.Count > 0 ? allAdvanceLogs.Count : 1,
                IsDpRemittedToOwner = payment.IsRemittedToOwner,
                DpRemittedAt = payment.RemittedAt.HasValue ? DateTime.SpecifyKind(payment.RemittedAt.Value, DateTimeKind.Utc) : null,
                DpRemittedBy = payment.RemittedBy
            };
        }

        public async Task<DownpaymentTrackerItemDto> ToggleDownpaymentRemittanceAsync(int orderId, string currentUser)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync(IsolationLevel.Serializable);
            var order = await _context.Orders.FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null || order.IsDraft || order.IsCancelled)
            {
                throw new KeyNotFoundException($"Order #{orderId} was not found in the active downpayment tracker.");
            }
            if (order.Downpayment <= 0m)
            {
                throw new InvalidOperationException($"Order #{orderId} does not have a downpayment to remit.");
            }

            var now = DateTime.UtcNow;
            order.IsDpRemittedToOwner = !order.IsDpRemittedToOwner;
            order.DpRemittedAt = order.IsDpRemittedToOwner ? now : null;
            order.DpRemittedBy = order.IsDpRemittedToOwner ? currentUser : null;
            order.UpdatedAt = now;

            // Synchronize all advance payment logs
            var advanceLogs = await ActiveAdvancePayments()
                .Where(p => p.OrderId == order.Id)
                .ToListAsync();

            foreach (var log in advanceLogs)
            {
                log.IsRemittedToOwner = order.IsDpRemittedToOwner;
                log.RemittedAt = order.DpRemittedAt;
                log.RemittedBy = order.DpRemittedBy;
                log.UpdatedAt = now;
            }

            var firstPaymentMethod = advanceLogs
                .OrderBy(payment => payment.CreatedAt)
                .ThenBy(payment => payment.Id)
                .Select(payment => payment.PaymentMethod)
                .FirstOrDefault();
            var method = ResolveDownpaymentMethod(order.DownpaymentMethod, firstPaymentMethod);

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = order.IsDpRemittedToOwner ? "DP Verified" : "DP Verification Reverted",
                Changes = order.IsDpRemittedToOwner
                    ? $"[DP Verified] Downpayment of ₱{order.Downpayment:N2} ({method}) marked as remitted/verified by Owner."
                    : $"[DP Verification Reverted] Downpayment of ₱{order.Downpayment:N2} ({method}) returned to Unremitted by Owner.",
                ChangedBy = currentUser,
                Timestamp = now
            });

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return new DownpaymentTrackerItemDto
            {
                PaymentLogId = advanceLogs.Count == 1 ? advanceLogs[0].Id : null,
                OrderId = order.Id,
                OrderReference = order.OrderReference,
                CustomerName = order.CustomerName,
                PhoneNumber = order.ContactNumber ?? string.Empty,
                BookingSource = order.Source ?? string.Empty,
                DownpaymentAmount = order.Downpayment,
                DownpaymentMethod = method,
                TargetDeliveryTime = order.TargetDeliveryTime,
                IsDateTbd = order.IsTimeTbd || !order.TargetDeliveryTime.HasValue,
                CreatedAt = DateTime.SpecifyKind(order.CreatedAt, DateTimeKind.Utc),
                PaidAt = DateTime.SpecifyKind(order.CreatedAt, DateTimeKind.Utc),
                ReferenceNumber = null,
                EncodedBy = order.CreatedBy,
                InstallmentIndex = 1,
                InstallmentCount = advanceLogs.Count > 0 ? advanceLogs.Count : 1,
                IsDpRemittedToOwner = order.IsDpRemittedToOwner,
                DpRemittedAt = order.DpRemittedAt.HasValue ? DateTime.SpecifyKind(order.DpRemittedAt.Value, DateTimeKind.Utc) : null,
                DpRemittedBy = order.DpRemittedBy
            };
        }

        private static string ResolveDownpaymentMethod(string? orderMethod, string? firstPaymentMethod)
        {
            var rawMethod = !string.IsNullOrWhiteSpace(orderMethod)
                            && !string.Equals(orderMethod, "None", StringComparison.OrdinalIgnoreCase)
                ? orderMethod
                : firstPaymentMethod;
            return PaymentChannels.Normalize(rawMethod, "Cash");
        }

        // ==========================================
        // TWO-HOP QR CUSTODY CHAIN METHODS
        // ==========================================

        private static bool IsInStaffCustody(Order order) => order.SettlementCustodyStatus is
            "InStaffDrawer" or "PendingOwnerVerification" or "AwaitingOwnerDigitalVerification";

        private static bool CanRecordRiderHandover(Order order) => !order.IsCancelled &&
            (string.IsNullOrWhiteSpace(order.SettlementCustodyStatus) || order.SettlementCustodyStatus == "Uncollected");

        private static decimal GetExpectedRiderRemittance(Order order) => Math.Max(0m,
            (order.GrandTotal > 0m ? order.GrandTotal - order.DeliveryFee : order.Price - order.Discount) - order.Downpayment);

        // 1. Create QR Session (10-minute validity) or Resume Active
        public async Task<QrSessionStatusDto> CreateQrSessionAsync(CreateQrSessionRequest request)
        {
            var hopStage = request.HopStage.Trim().ToLowerInvariant() switch
            {
                "ridertostaff" => "RiderToStaff",
                "stafftoowner" => "StaffToOwner",
                _ => throw new InvalidOperationException("Invalid settlement hop stage.")
            };

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, request.OrderId);
            var order = await _context.Orders
                .Include(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(o => o.Id == request.OrderId);

            if (order == null)
            {
                throw new ArgumentException($"Order #{request.OrderId} does not exist.");
            }

            if (hopStage == "RiderToStaff" && order.Fulfillment == FulfillmentType.Delivery)
            {
                if (!CanRecordRiderHandover(order))
                    throw new InvalidOperationException("This order is no longer awaiting rider handover.");

                if (!IsOwnerDigitalPayment(request.PaymentMethod))
                    request.ExpectedAmount = GetExpectedRiderRemittance(order);
            }
            else if (hopStage == "StaffToOwner")
            {
                if (order.IsCancelled || !IsInStaffCustody(order))
                    throw new InvalidOperationException("This order is no longer awaiting Owner handover.");

                var heldCash = Math.Max(0m, order.HeldByStaffAmount ?? order.RiderRemittedAmount ?? 0m);
                var digitalAmount = Math.Max(0m, order.DigitalTransferAmount ?? 0m);
                var isFullyDigital = heldCash <= 0m && digitalAmount > 0m;
                request.ExpectedAmount = isFullyDigital ? digitalAmount
                    : order.HeldByStaffAmount ?? order.RiderRemittedAmount ?? request.ExpectedAmount;
                request.PaymentMethod = isFullyDigital
                    ? order.DigitalTransferMethod ?? order.HeldByStaffMethod ?? "DirectGCash"
                    : "Cash";
                request.ReferenceNumber = isFullyDigital
                    ? order.DigitalReferenceNote
                    : request.ReferenceNumber;
            }

            var existingSession = await _context.SettlementQrSessions
                .FirstOrDefaultAsync(s => s.OrderId == request.OrderId
                                       && s.HopStage == hopStage
                                       && !s.IsUsed
                                       && s.Status != "Expired"
                                       && s.ExpiresAt > DateTime.UtcNow);

            if (existingSession != null)
            {
                if (!string.IsNullOrWhiteSpace(request.PaymentMethod) && existingSession.PaymentMethod != request.PaymentMethod)
                {
                    existingSession.PaymentMethod = request.PaymentMethod;
                }
                existingSession.ExpectedAmount = request.ExpectedAmount;
                if (!string.IsNullOrWhiteSpace(request.ReferenceNumber))
                {
                    existingSession.ReferenceNumber = request.ReferenceNumber.Trim();
                }
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return MapToStatusDto(existingSession, order);
            }

            // Invalidate any previously unconsumed sessions for this order to ensure fresh single-session flow
            var previousActiveSessions = await _context.SettlementQrSessions
                .Where(s => s.OrderId == request.OrderId && !s.IsUsed && s.ExpiresAt > DateTime.UtcNow)
                .ToListAsync();

            foreach (var prev in previousActiveSessions)
            {
                prev.IsUsed = true;
            }

            var session = new SettlementQrSession
            {
                Token = Guid.NewGuid().ToString("N"),
                OrderId = request.OrderId,
                HopStage = hopStage,
                PaymentMethod = request.PaymentMethod,
                ExpectedAmount = request.ExpectedAmount,
                ReferenceNumber = request.ReferenceNumber,
                Status = "PendingScan",
                CreatedAt = DateTime.UtcNow,
                ExpiresAt = DateTime.UtcNow.AddMinutes(10),
                IsUsed = false,
                RiderSignedBy = order.RiderSignedBy,
                RiderRemittedAmount = order.RiderRemittedAmount,
                RiderSignedAt = order.RiderSignedAt,
                StaffValidatedBy = order.StaffValidatedBy,
                StaffValidatedAt = order.StaffValidatedAt
            };

            _context.SettlementQrSessions.Add(session);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return MapToStatusDto(session, order);
        }

        // 2. Query QR Session Status by Token
        public async Task<QrSessionStatusDto?> GetQrSessionByTokenAsync(string token)
        {
            var session = await _context.SettlementQrSessions
                .Include(s => s.Order)
                    .ThenInclude(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(s => s.Token == token);

            if (session == null)
            {
                return null;
            }

            if (DateTime.UtcNow > session.ExpiresAt && session.Status == "PendingScan")
            {
                session.Status = "Expired";
                await _context.SaveChangesAsync();
            }

            return MapToStatusDto(session, session.Order);
        }

        // 3. Rider Digital Signature
        public async Task<QrSessionStatusDto> RiderSignQrSessionAsync(string token, RiderSignRequest request)
        {
            var orderId = await GetQrOrderIdAsync(token);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var session = await _context.SettlementQrSessions
                .Include(s => s.Order)
                    .ThenInclude(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(s => s.Token == token);

            if (session == null)
            {
                throw new KeyNotFoundException("QR session not found or invalid.");
            }

            if (session.IsUsed)
            {
                throw new InvalidOperationException("This QR session has already been used and finalized.");
            }

            if (DateTime.UtcNow > session.ExpiresAt)
            {
                session.Status = "Expired";
                await _context.SaveChangesAsync();
                throw new InvalidOperationException("This QR session has expired (10-minute limit). Please ask counter staff to generate a new QR code.");
            }

            if (session.HopStage != "RiderToStaff")
            {
                throw new InvalidOperationException($"Invalid hop stage: {session.HopStage}. Rider signature is only valid for RiderToStaff stage.");
            }

            if (string.IsNullOrWhiteSpace(request.RiderName))
            {
                throw new ArgumentException("Rider name is required.");
            }
            RiderRegistrationHelper.ValidateRiderNameOrThrow(request.RiderName);
            SplitRiderService.RequireLeadCollector(session.Order, request.RiderName.Trim());

            if (request.RemittedAmount < 0)
            {
                throw new ArgumentException("Remitted amount cannot be negative.");
            }

            session.RiderSignedBy = request.RiderName.Trim();
            await RiderRegistrationHelper.EnsureRiderRegisteredAsync(_context, session.RiderSignedBy);
            session.RiderRemittedAmount = request.RemittedAmount;
            session.RiderSignedAt = DateTime.UtcNow;
            session.Status = "SignedByRider";

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return MapToStatusDto(session, session.Order);
        }

        // 3b. Safeguard 1 — Discrepancy Rejection
        public async Task<QrSessionStatusDto> RejectRiderSignatureAsync(string token)
        {
            var orderId = await GetQrOrderIdAsync(token);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var session = await _context.SettlementQrSessions
                .Include(s => s.Order)
                    .ThenInclude(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(s => s.Token == token);

            if (session == null)
            {
                throw new KeyNotFoundException("QR session not found or invalid.");
            }

            if (session.HopStage != "RiderToStaff" || session.IsUsed)
            {
                throw new InvalidOperationException($"Cannot reject signature: session HopStage is '{session.HopStage}' and IsUsed is '{session.IsUsed}'.");
            }

            session.Status = "PendingScan";
            session.RiderSignedBy = null;
            session.RiderRemittedAmount = null;
            session.RiderSignedAt = null;

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            var dto = MapToStatusDto(session, session.Order);
            dto.WasRejected = true;
            return dto;
        }

        // 4. Staff Validates Cash into Drawer
        public async Task<QrSessionStatusDto> StaffValidateQrSessionAsync(string token, StaffValidateRequest? request, string staffUsername)
        {
            var orderId = await GetQrOrderIdAsync(token);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var session = await _context.SettlementQrSessions
                .Include(s => s.Order)
                    .ThenInclude(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(s => s.Token == token);

            if (session == null)
            {
                throw new KeyNotFoundException("QR session not found.");
            }

            if (session.HopStage != "RiderToStaff")
            {
                throw new InvalidOperationException("Staff validation requires a rider-to-staff QR session.");
            }
            if (session.IsUsed)
            {
                if (session.Status == "ValidatedByStaff" && IsInStaffCustody(session.Order))
                    return MapToStatusDto(session, session.Order);
                throw new InvalidOperationException("This QR session has already been processed.");
            }

            var order = session.Order;
            if (!CanRecordRiderHandover(order))
            {
                throw new InvalidOperationException("This order is no longer awaiting rider handover.");
            }
            if (DateTime.UtcNow > session.ExpiresAt)
            {
                session.Status = "Expired";
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                throw new InvalidOperationException("This QR session has expired.");
            }

            if (request?.ActualAmountReceived is < 0m)
            {
                throw new ArgumentException("Actual amount received cannot be negative.");
            }
            if (request?.ManualOverrideAmount is < 0m)
            {
                throw new ArgumentException("Override amount cannot be negative.");
            }
            RiderRegistrationHelper.ValidateRiderNameOrThrow(request?.ManualOverrideRiderName);

            var grossTotal = order.GrandTotal > 0m
                ? order.GrandTotal
                : (order.Price + order.DeliveryFee - order.Discount);
            var totalCollected = Math.Max(0m, grossTotal - order.Downpayment);
            var expectedNetRemittance = order.Fulfillment == FulfillmentType.Delivery
                ? GetExpectedRiderRemittance(order)
                : totalCollected;

            var requestedCash = Math.Max(0m, request?.CashAmount ?? 0m);
            var requestedDigital = Math.Max(0m, request?.DigitalAmount ?? 0m);
            var isSplit = requestedCash > 0m && requestedDigital > 0m;
            if (string.Equals(session.PaymentMethod, "Split", StringComparison.OrdinalIgnoreCase) && !isSplit)
            {
                throw new ArgumentException("Split handover requires positive Cash and Digital amounts.");
            }
            var isFullOwnerDigital = !isSplit && IsOwnerDigitalPayment(session.PaymentMethod);

            // Direct-to-owner digital channels do not require a physical rider QR handshake.
            if (isFullOwnerDigital)
            {
                session.RiderSignedBy = session.Order.DeliveryTrip?.RiderName
                    ?? request?.ManualOverrideRiderName?.Trim()
                    ?? session.RiderSignedBy
                    ?? "Unassigned";
                // The rider physically collected/remitted ₱0; the customer paid the Owner account.
                session.RiderRemittedAmount = 0m;
                session.RiderSignedAt = DateTime.UtcNow;
            }
            // If rider's phone is dead, manual counter override supplies details.
            else if (!string.IsNullOrWhiteSpace(request?.ManualOverrideRiderName))
            {
                session.RiderSignedBy = request.ManualOverrideRiderName.Trim();
                session.RiderSignedAt = DateTime.UtcNow;
            }
            else if (session.Status != "SignedByRider")
            {
                throw new InvalidOperationException("Cannot validate: Rider has not yet submitted digital signature.");
            }

            RiderRegistrationHelper.ValidateRiderNameOrThrow(session.RiderSignedBy);
            SplitRiderService.RequireLeadCollector(session.Order, session.RiderSignedBy);
            session.StaffValidatedBy = staffUsername;
            session.StaffValidatedAt = DateTime.UtcNow;
            session.Status = "ValidatedByStaff";
            session.IsUsed = true;

            decimal cashAmount;
            decimal digitalAmount;
            decimal actualTotal;
            decimal variance;

            if (isFullOwnerDigital)
            {
                cashAmount = 0m;
                digitalAmount = requestedDigital > 0m ? requestedDigital : session.ExpectedAmount;
                if (cashAmount + digitalAmount != session.ExpectedAmount)
                {
                    throw new ArgumentException($"Cash and digital amounts must equal the expected remittance of ₱{session.ExpectedAmount:N2}.");
                }
                actualTotal = 0m;
                variance = 0m;
                session.RiderRemittedAmount = 0m;
            }
            else if (isSplit)
            {
                cashAmount = requestedCash;
                digitalAmount = requestedDigital;
                if (request?.ActualAmountReceived.HasValue == true)
                {
                    actualTotal = request.ActualAmountReceived.Value;
                    if (cashAmount + digitalAmount != actualTotal)
                    {
                        throw new ArgumentException($"Cash and digital amounts must equal the actual remittance of ₱{actualTotal:N2}.");
                    }
                }
                else
                {
                    if (cashAmount + digitalAmount != session.ExpectedAmount)
                    {
                        throw new ArgumentException($"Cash and digital amounts must equal the expected remittance of ₱{session.ExpectedAmount:N2}.");
                    }
                    actualTotal = cashAmount + digitalAmount;
                }
                session.RiderRemittedAmount = actualTotal;
                variance = actualTotal - expectedNetRemittance;
            }
            else
            {
                actualTotal = decimal.Round(request?.ActualAmountReceived
                    ?? request?.ManualOverrideAmount
                    ?? expectedNetRemittance, 2, MidpointRounding.AwayFromZero);
                cashAmount = actualTotal;
                digitalAmount = 0m;
                session.RiderRemittedAmount = actualTotal;
                variance = actualTotal - expectedNetRemittance;
            }

            var cleanVarianceNote = string.IsNullOrWhiteSpace(request?.VarianceNote)
                ? null
                : request.VarianceNote.Trim();
            if (cleanVarianceNote != null && cleanVarianceNote.Length > 300)
            {
                cleanVarianceNote = cleanVarianceNote[..300];
            }

            order.SettlementCustodyStatus = isFullOwnerDigital
                ? "AwaitingOwnerDigitalVerification"
                : "InStaffDrawer";
            order.HeldByStaffMethod = isSplit ? "Cash" : session.PaymentMethod;
            order.HeldByStaffAmount = cashAmount;
            order.RiderSignedBy = session.RiderSignedBy;
            if (!string.IsNullOrWhiteSpace(order.RiderSignedBy))
            {
                await RiderRegistrationHelper.EnsureRiderRegisteredAsync(_context, order.RiderSignedBy);
            }
            order.RiderRemittedAmount = session.RiderRemittedAmount;
            order.RiderSignedAt = session.RiderSignedAt;
            order.StaffValidatedBy = staffUsername;
            order.StaffValidatedAt = DateTime.UtcNow;
            order.RemittanceVariance = variance;
            order.RemittanceVarianceNote = cleanVarianceNote;
            order.RiderShortageCollected = false;
            order.RiderShortageCollectedAt = null;
            order.RiderShortageCollectedBy = null;

            if (digitalAmount > 0m)
            {
                var digitalMethod = isFullOwnerDigital
                    ? session.PaymentMethod
                    : request?.DigitalMethod ?? "DirectGCash";
                var digitalReference = !string.IsNullOrWhiteSpace(request?.DigitalReferenceNumber)
                    ? request.DigitalReferenceNumber.Trim()
                    : string.Empty;
                if (string.IsNullOrWhiteSpace(digitalReference))
                {
                    throw new ArgumentException("Bank Name / Reference Note is required for a digital transfer.");
                }

                order.DigitalTransferMethod = digitalMethod;
                order.DigitalTransferAmount = digitalAmount;
                order.DigitalReferenceNote = digitalReference;
                session.ReferenceNumber = digitalReference;
            }
            else
            {
                order.DigitalTransferMethod = null;
                order.DigitalTransferAmount = null;
                order.DigitalReferenceNote = null;
            }

            var noteSegment = string.IsNullOrWhiteSpace(cleanVarianceNote)
                ? string.Empty
                : $" {cleanVarianceNote.TrimEnd('.')}.";

            string auditChanges;
            if (isFullOwnerDigital)
            {
                auditChanges = $"Staff logged ₱{digitalAmount:N2} via {session.PaymentMethod} for Owner account verification. Ref: {order.DigitalReferenceNote}. Physical drawer received ₱0.00.";
            }
            else if (variance < 0m)
            {
                var methodDisplay = isSplit
                    ? $"Split (Cash ₱{cashAmount:N2} + {order.DigitalTransferMethod} ₱{digitalAmount:N2})"
                    : session.PaymentMethod;
                auditChanges = $"Rider {session.RiderSignedBy} remitted ₱{actualTotal:N2} via {methodDisplay} (Expected ₱{expectedNetRemittance:N2} • Rider Short by ₱{Math.Abs(variance):N2}).{noteSegment} Validated into drawer by {staffUsername}.";
            }
            else if (variance > 0m)
            {
                var methodDisplay = isSplit
                    ? $"Split (Cash ₱{cashAmount:N2} + {order.DigitalTransferMethod} ₱{digitalAmount:N2})"
                    : session.PaymentMethod;
                auditChanges = $"Rider {session.RiderSignedBy} remitted ₱{actualTotal:N2} via {methodDisplay} (Expected ₱{expectedNetRemittance:N2} • Rider Over by ₱{variance:N2}).{noteSegment} Validated into drawer by {staffUsername}.";
            }
            else if (isSplit)
            {
                auditChanges = $"Split handover validated: ₱{cashAmount:N2} Cash placed in drawer + ₱{digitalAmount:N2} via {request?.DigitalMethod}. Digital ref: {order.DigitalReferenceNote}. Validated by {staffUsername}.";
            }
            else
            {
                auditChanges = $"Rider {session.RiderSignedBy} remitted ₱{session.RiderRemittedAmount:N2} via {session.PaymentMethod}. Validated into drawer by {staffUsername}.";
            }

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = isFullOwnerDigital
                    ? "Digital Transfer: Awaiting Owner Verification"
                    : "Custody: In Staff Drawer",
                Changes = auditChanges,
                ChangedBy = staffUsername,
                Timestamp = DateTime.UtcNow
            });

            _splitRiders.AddSettlementExpense(order, staffUsername, request?.LogSupportRiderExpense);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(order.Id, staffUsername);
            return MapToStatusDto(session, order);
        }

        private async Task<int> GetQrOrderIdAsync(string token) => await _context.SettlementQrSessions
            .Where(session => session.Token == token).Select(session => (int?)session.OrderId).FirstOrDefaultAsync()
            ?? throw new KeyNotFoundException("QR session not found.");

        // 5. Store Counter Collection (Tab 2: Walk-in Store Pickups)
        public async Task<bool> CounterCollectPickupAsync(int orderId, string paymentMethod, string staffUsername, decimal? amount = null, string? referenceNumber = null, decimal? cashAmount = null, decimal? digitalAmount = null, string? digitalMethod = null, string? digitalReferenceNumber = null, bool? logSupportRiderExpense = null)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var order = await _context.Orders.FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null)
            {
                throw new ArgumentException($"Order #{orderId} not found.");
            }

            var balance = (order.GrandTotal > 0 ? order.GrandTotal : (order.Price + order.DeliveryFee - order.Discount)) - order.Downpayment;
            var collectedAmount = amount ?? balance;
            var isSplit = (cashAmount ?? 0m) > 0m || (digitalAmount ?? 0m) > 0m;
            var isFullOwnerDigital = !isSplit && IsOwnerDigitalPayment(paymentMethod);
            var physicalCash = isSplit
                ? Math.Max(0m, cashAmount ?? 0m)
                : isFullOwnerDigital ? 0m : collectedAmount;
            var digitalTransfer = isSplit
                ? Math.Max(0m, digitalAmount ?? 0m)
                : isFullOwnerDigital ? collectedAmount : 0m;
            if (isSplit && (physicalCash <= 0m || digitalTransfer <= 0m))
            {
                throw new ArgumentException("Split handover requires positive Cash and Digital amounts.");
            }
            if (isSplit && physicalCash + digitalTransfer != collectedAmount)
            {
                throw new ArgumentException($"Split amounts must equal the collection amount of ₱{collectedAmount:N2}.");
            }

            order.SettlementCustodyStatus = isFullOwnerDigital
                ? "AwaitingOwnerDigitalVerification"
                : "InStaffDrawer";
            order.HeldByStaffMethod = isSplit ? "Cash" : paymentMethod;
            order.HeldByStaffAmount = physicalCash;
            order.StaffValidatedBy = staffUsername;
            order.StaffValidatedAt = DateTime.UtcNow;
            if (order.Fulfillment == FulfillmentType.Pickup)
            {
                order.RoutingStatus = DeliveryStatus.Delivered;
                await MarkOrderSchedulesFloorOutAsync(order.Id, staffUsername);
            }

            if (digitalTransfer > 0m)
            {
                var normalizedDigitalMethod = isFullOwnerDigital
                    ? paymentMethod
                    : digitalMethod ?? "DirectGCash";
                var digitalRef = !string.IsNullOrWhiteSpace(digitalReferenceNumber)
                    ? digitalReferenceNumber.Trim()
                    : referenceNumber?.Trim() ?? string.Empty;
                if (string.IsNullOrWhiteSpace(digitalRef))
                {
                    throw new ArgumentException("Bank Name / Reference Note is required for a digital transfer.");
                }

                order.DigitalTransferMethod = normalizedDigitalMethod;
                order.DigitalTransferAmount = digitalTransfer;
                order.DigitalReferenceNote = digitalRef;
            }
            else
            {
                order.DigitalTransferMethod = null;
                order.DigitalTransferAmount = null;
                order.DigitalReferenceNote = null;
            }

            // When collecting payment for a Lalamove order:
            // Courier orders must be paid in full prior to release. Update Downpayment so BalanceDue evaluates to ₱0
            // and GateStatus evaluates to ClearToRelease (🟢 CLEAR TO RELEASE).
            if (order.Fulfillment == FulfillmentType.Lalamove && !isSplit && !isFullOwnerDigital)
            {
                order.Downpayment += collectedAmount;

                var normalizedPaymentMethod = PaymentChannels.Normalize(paymentMethod);
                var provider = PaymentChannels.ToProvider(normalizedPaymentMethod);

                var refId = !string.IsNullOrWhiteSpace(referenceNumber)
                    ? referenceNumber
                    : $"LALAMOVE_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}";

                _context.PaymentLogs.Add(new PaymentLog
                {
                    OrderId = order.Id,
                    GatewayReferenceId = refId,
                    Provider = provider,
                    PaymentMethod = normalizedPaymentMethod,
                    Amount = collectedAmount,
                    Status = PaymentStatus.Success
                });
            }

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = order.Fulfillment == FulfillmentType.Lalamove ? "Lalamove Payment Collected" : "Counter Pickup Collected",
                Changes = isFullOwnerDigital
                    ? $"Store counter logged ₱{digitalTransfer:N2} via {paymentMethod} for Owner verification. Ref: {order.DigitalReferenceNote}. Physical drawer received ₱0.00."
                    : isSplit
                        ? $"Split counter handover: ₱{physicalCash:N2} Cash held in drawer + ₱{digitalTransfer:N2} via {digitalMethod}. Digital ref: {order.DigitalReferenceNote}. Collected by {staffUsername}."
                        : $"Store counter collected ₱{collectedAmount:N2} via {paymentMethod}. Held in drawer by {staffUsername}.",
                ChangedBy = staffUsername,
                Timestamp = DateTime.UtcNow
            });

            _splitRiders.AddSettlementExpense(order, staffUsername, logSupportRiderExpense);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(order.Id, staffUsername);
            return true;
        }

        public async Task<QrSessionStatusDto> CounterCollectQrSessionAsync(string token, string staffUsername, bool? logSupportRiderExpense = null)
        {
            var orderId = await GetQrOrderIdAsync(token);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var session = await _context.SettlementQrSessions
                .Include(s => s.Order)
                    .ThenInclude(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(s => s.Token == token);

            if (session == null)
            {
                throw new KeyNotFoundException("QR session not found.");
            }

            session.StaffValidatedBy = staffUsername;
            session.StaffValidatedAt = DateTime.UtcNow;
            session.Status = "ValidatedByStaff";
            session.IsUsed = true;

            var order = session.Order;
            var isFullOwnerDigital = IsOwnerDigitalPayment(session.PaymentMethod);
            order.SettlementCustodyStatus = isFullOwnerDigital
                ? "AwaitingOwnerDigitalVerification"
                : "InStaffDrawer";
            order.HeldByStaffMethod = session.PaymentMethod;
            order.HeldByStaffAmount = isFullOwnerDigital ? 0m : session.ExpectedAmount;
            order.DigitalTransferMethod = isFullOwnerDigital ? session.PaymentMethod : null;
            order.DigitalTransferAmount = isFullOwnerDigital ? session.ExpectedAmount : null;
            order.DigitalReferenceNote = isFullOwnerDigital ? session.ReferenceNumber : null;
            order.StaffValidatedBy = staffUsername;
            order.StaffValidatedAt = DateTime.UtcNow;
            if (order.Fulfillment == FulfillmentType.Pickup)
            {
                order.RoutingStatus = DeliveryStatus.Delivered;
                await MarkOrderSchedulesFloorOutAsync(order.Id, staffUsername);
            }

            if (order.Fulfillment == FulfillmentType.Lalamove)
            {
                order.Downpayment += session.ExpectedAmount;

                var normalizedPaymentMethod = PaymentChannels.Normalize(session.PaymentMethod);
                var provider = PaymentChannels.ToProvider(normalizedPaymentMethod);

                var refId = !string.IsNullOrWhiteSpace(session.ReferenceNumber)
                    ? session.ReferenceNumber
                    : $"LALAMOVE_QR_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}";

                _context.PaymentLogs.Add(new PaymentLog
                {
                    OrderId = order.Id,
                    GatewayReferenceId = refId,
                    Provider = provider,
                    PaymentMethod = normalizedPaymentMethod,
                    Amount = session.ExpectedAmount,
                    Status = PaymentStatus.Success
                });
            }

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = order.Fulfillment == FulfillmentType.Lalamove ? "Lalamove Payment Collected" : "Counter Pickup Collected",
                Changes = $"Store counter collected ₱{session.ExpectedAmount:N2} via {session.PaymentMethod}. Held in drawer by {staffUsername}.",
                ChangedBy = staffUsername,
                Timestamp = DateTime.UtcNow
            });

            if (session.HopStage == "RiderToStaff")
                _splitRiders.AddSettlementExpense(order, staffUsername, logSupportRiderExpense);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(order.Id, staffUsername);
            return MapToStatusDto(session, order);
        }

        // 5b. Safeguard 3 — Staff Custody Undo
        public async Task<bool> RevertCustodyAsync(int orderId, string currentUser, bool isOwner)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var order = await _context.Orders.FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null)
            {
                throw new KeyNotFoundException($"Order #{orderId} not found.");
            }

            if (!IsInStaffCustody(order))
            {
                throw new InvalidOperationException($"Cannot revert custody: Order #{orderId} status is '{order.SettlementCustodyStatus}', expected an owner-verification state.");
            }

            // RBAC Guard: Ensure isOwner || string.Equals(order.StaffValidatedBy, currentUser, StringComparison.OrdinalIgnoreCase)
            if (!isOwner && !string.Equals(order.StaffValidatedBy, currentUser, StringComparison.OrdinalIgnoreCase))
            {
                throw new UnauthorizedAccessException("Only the holding staff member or the Owner can revert drawer custody.");
            }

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

            // Query any unclosed Hop 2 (HopStage == "StaffToOwner" && !IsUsed) SettlementQrSessions for this orderId and mark them Status = "Expired" and IsUsed = true
            var unclosedHop2Sessions = await _context.SettlementQrSessions
                .Where(s => s.OrderId == orderId && s.HopStage == "StaffToOwner" && !s.IsUsed)
                .ToListAsync();

            foreach (var s in unclosedHop2Sessions)
            {
                s.Status = "Expired";
                s.IsUsed = true;
            }

            // Write immutable record to OrderAuditLogs
            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = orderId,
                ActionType = "Custody Reverted",
                Changes = $"Custody for Order #{orderId} reverted from InStaffDrawer to Uncollected by {currentUser}",
                ChangedBy = currentUser,
                Timestamp = DateTime.UtcNow
            });

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            return true;
        }

        // 6. Owner Verification & Final Settlement
        public async Task<QrSessionStatusDto> OwnerApproveQrSessionAsync(
            string token,
            OwnerApproveRequest? request,
            string? authenticatedUsername,
            bool isOwnerRole)
        {
            if (!isOwnerRole || string.IsNullOrWhiteSpace(authenticatedUsername))
                throw new UnauthorizedAccessException("An authenticated Owner is required.");

            var verifiedOwnerUsername = authenticatedUsername;
            var orderId = await GetQrOrderIdAsync(token);
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var session = await _context.SettlementQrSessions
                .Include(s => s.Order)
                    .ThenInclude(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(s => s.Token == token);

            if (session == null)
            {
                throw new KeyNotFoundException("QR session not found.");
            }

            if (session.IsUsed && session.Status == "ApprovedByOwner")
            {
                return MapToStatusDto(session, session.Order);
            }

            var order = session.Order;
            if (session.HopStage != "StaffToOwner" || session.IsUsed || order.IsCancelled || !IsInStaffCustody(order))
            {
                throw new InvalidOperationException("This QR session is no longer awaiting Owner handover.");
            }

            // Safeguard 4 — Owner Counted-Amount Enforcement
            if (request == null || request.CountedAmount != session.ExpectedAmount)
            {
                var counted = request?.CountedAmount ?? 0m;
                var isDigitalDeposit = Math.Max(0m, session.Order.HeldByStaffAmount ?? 0m) <= 0m &&
                    Math.Max(0m, session.Order.DigitalTransferAmount ?? 0m) > 0m;
                throw new ArgumentException(isDigitalDeposit
                    ? $"Verified account credit (₱{counted:N2}) does not match the expected digital deposit (₱{session.ExpectedAmount:N2}). Recheck the bank or wallet credit before closing."
                    : $"Counted bills (₱{counted:N2}) do not match expected remittance (₱{session.ExpectedAmount:N2}). Recount envelope before closing.");
            }

            if (DateTime.UtcNow > session.ExpiresAt && session.Status != "SignedByRider" && session.Status != "ValidatedByStaff")
            {
                session.Status = "Expired";
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                throw new InvalidOperationException("This QR session has expired.");
            }

            session.Status = "ApprovedByOwner";
            session.OwnerApprovedBy = verifiedOwnerUsername;
            session.OwnerApprovedAt = DateTime.UtcNow;
            session.IsUsed = true;

            order.SettlementCustodyStatus = "Settled";
            order.OwnerApprovedBy = verifiedOwnerUsername;
            order.OwnerApprovedAt = DateTime.UtcNow;

            var heldCashAmount = Math.Max(0m, order.HeldByStaffAmount ?? 0m);
            var pendingDigitalAmount = Math.Max(0m, order.DigitalTransferAmount ?? 0m);
            var hasStructuredDigitalHandover = order.DigitalTransferAmount.HasValue;
            var requestedSettlementAmount = hasStructuredDigitalHandover
                ? heldCashAmount + pendingDigitalAmount
                : order.HeldByStaffAmount ??
                    (session.ExpectedAmount > 0
                        ? session.ExpectedAmount
                        : Math.Max(0, (order.GrandTotal > 0 ? order.GrandTotal : (order.Price + order.DeliveryFee - order.Discount)) - order.Downpayment));
            var grossTotal = order.GrandTotal > 0
                ? order.GrandTotal
                : order.Price + order.DeliveryFee - order.Discount;
            var isFullDigitalSettlement = heldCashAmount <= 0m && pendingDigitalAmount > 0m;
            var settlementTarget = order.Fulfillment == FulfillmentType.Delivery && !isFullDigitalSettlement
                ? Math.Max(0m, grossTotal - order.DeliveryFee)
                : Math.Max(0m, grossTotal);
            var activeLedgerTotal = await _context.PaymentLogs
                .Where(payment => payment.OrderId == order.Id
                                  && payment.Status == PaymentStatus.Success
                                  && !payment.IsVoided)
                .SumAsync(payment => (decimal?)payment.Amount) ?? 0m;
            var effectivePaid = Math.Max(order.Downpayment, activeLedgerTotal);
            var outstandingSettlement = Math.Max(0m, settlementTarget - effectivePaid);
            var cashAmountToCredit = hasStructuredDigitalHandover
                ? Math.Min(heldCashAmount, outstandingSettlement)
                : 0m;
            var digitalAmountToCredit = hasStructuredDigitalHandover
                ? Math.Min(pendingDigitalAmount, Math.Max(0m, outstandingSettlement - cashAmountToCredit))
                : 0m;
            var amountToSettle = hasStructuredDigitalHandover
                ? cashAmountToCredit + digitalAmountToCredit
                : Math.Min(Math.Max(0m, requestedSettlementAmount), outstandingSettlement);
            var ledgerRoom = Math.Max(0m, settlementTarget - activeLedgerTotal);
            var cashAmountToRecord = hasStructuredDigitalHandover
                ? Math.Min(heldCashAmount, ledgerRoom)
                : 0m;
            var digitalAmountToRecord = hasStructuredDigitalHandover
                ? Math.Min(pendingDigitalAmount, Math.Max(0m, ledgerRoom - cashAmountToRecord))
                : 0m;
            var legacyAmountToRecord = hasStructuredDigitalHandover
                ? 0m
                : Math.Min(Math.Max(0m, requestedSettlementAmount), ledgerRoom);

            // Final handover collections are credited to PaymentLogs and transition custody to Settled.
            // Order.Downpayment represents the original advance booking downpayment and must not be inflated.

            if (hasStructuredDigitalHandover)
            {
                if (cashAmountToRecord > 0m)
                {
                    _context.PaymentLogs.Add(new PaymentLog
                    {
                        OrderId = order.Id,
                        GatewayReferenceId = $"OWNER_CASH_{order.Id}_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}",
                        Provider = PaymentProvider.Cash,
                        PaymentMethod = "Cash",
                        Amount = cashAmountToRecord,
                        Status = PaymentStatus.Success,
                        RecordedBy = verifiedOwnerUsername
                    });
                }

                if (digitalAmountToRecord > 0m)
                {
                    var digitalMethod = order.DigitalTransferMethod ?? session.PaymentMethod;
                    var digitalRef = !string.IsNullOrWhiteSpace(order.DigitalReferenceNote)
                        ? order.DigitalReferenceNote
                        : !string.IsNullOrWhiteSpace(session.ReferenceNumber)
                            ? session.ReferenceNumber
                            : $"OWNER_DIGITAL_{order.Id}_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}";
                    var baseReference = $"{digitalRef}_ORDER_{order.Id}";
                    var referenceExists = await _context.PaymentLogs
                        .AnyAsync(payment => payment.GatewayReferenceId == baseReference);
                    _context.PaymentLogs.Add(new PaymentLog
                    {
                        OrderId = order.Id,
                        GatewayReferenceId = referenceExists
                            ? $"{baseReference}_VERIFY_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}"
                            : baseReference,
                        Provider = PaymentChannels.ToProvider(digitalMethod),
                        PaymentMethod = PaymentChannels.Normalize(digitalMethod),
                        Amount = digitalAmountToRecord,
                        Status = PaymentStatus.Success,
                        RecordedBy = verifiedOwnerUsername
                    });
                }
            }
            else if (legacyAmountToRecord > 0m)
            {
                var normalizedPaymentMethod = PaymentChannels.Normalize(session.PaymentMethod);
                var refId = session.ReferenceNumber;
                if (string.IsNullOrWhiteSpace(refId))
                {
                    refId = $"QR_SETTLE_{session.Token[..Math.Min(8, session.Token.Length)].ToUpperInvariant()}_{Guid.NewGuid().ToString()[..4]}";
                }
                else if (await _context.PaymentLogs.AnyAsync(payment => payment.GatewayReferenceId == refId))
                {
                    refId = $"{refId}_VERIFY_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}";
                }

                _context.PaymentLogs.Add(new PaymentLog
                {
                    OrderId = order.Id,
                    GatewayReferenceId = refId,
                    Provider = PaymentChannels.ToProvider(normalizedPaymentMethod),
                    PaymentMethod = normalizedPaymentMethod,
                    Amount = legacyAmountToRecord,
                    Status = PaymentStatus.Success,
                    RecordedBy = verifiedOwnerUsername
                });
            }

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = "Custody: Settled by Owner",
                Changes = hasStructuredDigitalHandover
                    ? $"Owner {verifiedOwnerUsername} verified settlement of ₱{heldCashAmount:N2} physical cash and ₱{pendingDigitalAmount:N2} digital transfer. Credited ₱{amountToSettle:N2} without exceeding the outstanding store balance. Ref: {order.DigitalReferenceNote}. Order marked Settled."
                    : $"Owner {verifiedOwnerUsername} received ₱{requestedSettlementAmount:N2} via {session.PaymentMethod}. Credited ₱{amountToSettle:N2}. Order marked Settled.",
                ChangedBy = verifiedOwnerUsername,
                Timestamp = DateTime.UtcNow
            });

            order.HeldByStaffAmount = 0m;
            order.HeldByStaffMethod = null;
            order.DigitalTransferAmount = 0m;
            order.DigitalTransferMethod = null;
            order.DigitalReferenceNote = null;

            var storeNetTotal = Math.Max(0, order.GrandTotal - order.DeliveryFee);
            if (order.Fulfillment == FulfillmentType.Delivery && (order.SettlementCustodyStatus == "Settled" || order.Downpayment >= storeNetTotal))
            {
                order.RoutingStatus = DeliveryStatus.Delivered;
                if (order.DeliveryTrip != null)
                {
                    order.DeliveryTrip.Status = DeliveryStatus.Delivered;
                    order.DeliveryTrip.ActualReturnTime = DateTime.UtcNow;
                }
                await MarkOrderSchedulesFloorOutAsync(order.Id, verifiedOwnerUsername);
            }

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(order.Id, verifiedOwnerUsername);
            return MapToStatusDto(session, order);
        }

        // 7. Legacy Direct Store GCash endpoint: log Hop 1 only; Owner still performs Hop 2.
        public async Task<bool> SettleDirectStoreGcashAsync(int orderId, decimal amount, string referenceNumber, string staffUsername,
            bool? logSupportRiderExpense = null)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var order = await _context.Orders
                .Include(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null)
            {
                throw new ArgumentException($"Order #{orderId} not found.");
            }

            if (string.IsNullOrWhiteSpace(referenceNumber))
            {
                throw new ArgumentException("Bank Name / Reference Note is required for Direct GCash.");
            }
            if (!CanRecordRiderHandover(order))
            {
                throw new InvalidOperationException("This order is no longer awaiting rider handover.");
            }

            order.SettlementCustodyStatus = "AwaitingOwnerDigitalVerification";
            order.HeldByStaffMethod = "DirectGCash";
            order.HeldByStaffAmount = 0m;
            order.DigitalTransferMethod = "DirectGCash";
            order.DigitalTransferAmount = amount;
            order.DigitalReferenceNote = referenceNumber.Trim();
            // Direct-to-Owner means the rider physically remitted nothing.
            order.RiderRemittedAmount = 0m;
            order.RiderSignedBy = order.DeliveryTrip?.RiderName ?? order.RiderSignedBy;
            order.StaffValidatedBy = staffUsername;
            order.StaffValidatedAt = DateTime.UtcNow;

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = "Digital Transfer: Awaiting Owner Verification",
                Changes = $"Direct Store GCash payment of ₱{amount:N2} logged with Ref: {referenceNumber.Trim()}. Physical drawer received ₱0.00. Awaiting Owner verification.",
                ChangedBy = staffUsername,
                Timestamp = DateTime.UtcNow
            });

            _splitRiders.AddSettlementExpense(order, staffUsername, logSupportRiderExpense);
            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(order.Id, staffUsername);
            return true;
        }

        public async Task<bool> VerifyDigitalSettlementAsync(int orderId, string ownerUsername)
        {
            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);
            var order = await _context.Orders
                .Include(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(o => o.Id == orderId);
            if (order == null)
            {
                throw new KeyNotFoundException($"Order #{orderId} not found.");
            }
            if (order.Fulfillment != FulfillmentType.Pickup && order.Fulfillment != FulfillmentType.Delivery)
            {
                throw new InvalidOperationException("Digital owner verification is available only for Store Pickup and freelance-rider Delivery orders.");
            }
            if (order.IsCancelled || !IsInStaffCustody(order))
            {
                throw new InvalidOperationException($"Order #{orderId} is not awaiting Owner settlement verification.");
            }

            var pendingDigitalAmount = Math.Max(0m, order.DigitalTransferAmount ?? 0m);
            var heldCashAmount = Math.Max(0m, order.HeldByStaffAmount ?? 0m);
            if (pendingDigitalAmount <= 0m)
            {
                throw new InvalidOperationException($"Order #{orderId} has no pending digital deposit to verify.");
            }

            var digitalMethod = PaymentChannels.Normalize(order.DigitalTransferMethod ?? order.HeldByStaffMethod, "GCash");
            var digitalReference = !string.IsNullOrWhiteSpace(order.DigitalReferenceNote)
                ? order.DigitalReferenceNote.Trim()
                : $"OWNER_DIGITAL_{order.Id}_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}";
            var grossTotal = order.GrandTotal > 0m
                ? order.GrandTotal
                : order.Price + order.DeliveryFee - order.Discount;
            var isFullDigitalSettlement = heldCashAmount <= 0m && pendingDigitalAmount > 0m;
            var settlementTarget = order.Fulfillment == FulfillmentType.Delivery && !isFullDigitalSettlement
                ? Math.Max(0m, grossTotal - order.DeliveryFee)
                : Math.Max(0m, grossTotal);

            var activeLedgerTotal = await _context.PaymentLogs
                .Where(payment => payment.OrderId == order.Id
                                  && payment.Status == PaymentStatus.Success
                                  && !payment.IsVoided)
                .SumAsync(payment => (decimal?)payment.Amount) ?? 0m;
            var effectivePaid = Math.Max(order.Downpayment, activeLedgerTotal);
            var outstandingSettlement = Math.Max(0m, settlementTarget - effectivePaid);
            var handoverTotal = heldCashAmount + pendingDigitalAmount;
            var approvedShortage = order.RemittanceVariance < 0m ? Math.Abs(order.RemittanceVariance) : 0m;
            if (handoverTotal + approvedShortage < outstandingSettlement)
            {
                throw new InvalidOperationException(
                    $"Pending custody of ₱{handoverTotal:N2} does not cover the outstanding store balance of ₱{outstandingSettlement:N2}.");
            }

            // Final digital deposit settlements are recorded in PaymentLogs and transition custody to Settled.
            // Advance booking downpayment (Order.Downpayment) is strictly preserved without inflation.

            // The ledger and cached total may differ for legacy records. Fill only the remaining
            // ledger room so verification never creates a duplicate or over-credit.
            var ledgerRoom = Math.Max(0m, settlementTarget - activeLedgerTotal);
            var digitalAmountToRecord = Math.Min(pendingDigitalAmount, ledgerRoom);
            var cashAmountToRecord = Math.Min(heldCashAmount, Math.Max(0m, ledgerRoom - digitalAmountToRecord));

            if (digitalAmountToRecord > 0m)
            {
                var baseReference = $"{digitalReference}_ORDER_{order.Id}";
                var referenceExists = await _context.PaymentLogs
                    .AnyAsync(payment => payment.GatewayReferenceId == baseReference);
                var ledgerReference = referenceExists
                    ? $"{baseReference}_VERIFY_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}"
                    : baseReference;
                _context.PaymentLogs.Add(new PaymentLog
                {
                    OrderId = order.Id,
                    GatewayReferenceId = ledgerReference,
                    Provider = PaymentChannels.ToProvider(digitalMethod),
                    PaymentMethod = digitalMethod,
                    Amount = digitalAmountToRecord,
                    Status = PaymentStatus.Success,
                    RecordedBy = ownerUsername
                });
            }
            if (cashAmountToRecord > 0m)
            {
                _context.PaymentLogs.Add(new PaymentLog
                {
                    OrderId = order.Id,
                    GatewayReferenceId = $"OWNER_CASH_{order.Id}_{Guid.NewGuid().ToString()[..8].ToUpperInvariant()}",
                    Provider = PaymentProvider.Cash,
                    PaymentMethod = "Cash",
                    Amount = cashAmountToRecord,
                    Status = PaymentStatus.Success,
                    RecordedBy = ownerUsername
                });
            }

            order.SettlementCustodyStatus = "Settled";
            order.OwnerApprovedBy = ownerUsername;
            order.OwnerApprovedAt = DateTime.UtcNow;
            order.HeldByStaffAmount = 0m;
            order.HeldByStaffMethod = null;
            order.DigitalTransferAmount = 0m;
            order.DigitalTransferMethod = null;
            order.DigitalReferenceNote = null;
            order.UpdatedAt = DateTime.UtcNow;

            if (order.Fulfillment == FulfillmentType.Delivery && (order.SettlementCustodyStatus == "Settled" || order.Downpayment >= settlementTarget))
            {
                order.RoutingStatus = DeliveryStatus.Delivered;
                if (order.DeliveryTrip != null)
                {
                    order.DeliveryTrip.Status = DeliveryStatus.Delivered;
                    order.DeliveryTrip.ActualReturnTime = DateTime.UtcNow;
                }
                await MarkOrderSchedulesFloorOutAsync(order.Id, ownerUsername);
            }

            var activeHopTwoSessions = await _context.SettlementQrSessions
                .Where(session => session.OrderId == order.Id
                                  && session.HopStage == "StaffToOwner"
                                  && !session.IsUsed)
                .ToListAsync();
            foreach (var session in activeHopTwoSessions)
            {
                session.Status = "ApprovedByOwner";
                session.OwnerApprovedBy = ownerUsername;
                session.OwnerApprovedAt = DateTime.UtcNow;
                session.IsUsed = true;
            }

            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = "Digital Deposit Verified by Owner",
                Changes = $"Owner {ownerUsername} verified ₱{pendingDigitalAmount:N2} via {digitalMethod}. Ref: {digitalReference}. Physical cash included: ₱{heldCashAmount:N2}. Order marked Settled; pending digital and drawer amounts cleared.",
                ChangedBy = ownerUsername,
                Timestamp = DateTime.UtcNow
            });

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
            await _inventoryService.DeductOrderStockIfCompletedAsync(order.Id, ownerUsername);
            return true;
        }

        public async Task<IEnumerable<RiderShortageDto>> GetOpenRiderShortagesAsync()
        {
            return await _context.Orders
                .AsNoTracking()
                .Where(o => !o.IsCancelled && o.RemittanceVariance < 0m && !o.RiderShortageCollected)
                .OrderBy(o => o.TargetDeliveryTime)
                .ThenBy(o => o.Id)
                .Select(o => new RiderShortageDto
                {
                    OrderId = o.Id,
                    OrderReference = o.OrderReference,
                    CustomerName = o.CustomerName,
                    Source = o.Source,
                    RiderName = !string.IsNullOrWhiteSpace(o.RiderSignedBy)
                        ? o.RiderSignedBy : o.DeliveryTrip != null ? o.DeliveryTrip.RiderName : "Unassigned",
                    ExpectedNetRemittance = (o.RiderRemittedAmount ?? o.HeldByStaffAmount ?? 0m) - o.RemittanceVariance,
                    ActualRemittedAmount = o.RiderRemittedAmount ?? o.HeldByStaffAmount ?? 0m,
                    ShortageAmount = -o.RemittanceVariance,
                    RemittanceVariance = o.RemittanceVariance,
                    RemittanceVarianceNote = o.RemittanceVarianceNote,
                    TargetDeliveryTime = o.TargetDeliveryTime,
                    CustodyStatus = string.IsNullOrEmpty(o.SettlementCustodyStatus) ? "Uncollected" : o.SettlementCustodyStatus,
                    StaffValidatedBy = o.StaffValidatedBy,
                    StaffValidatedAt = o.StaffValidatedAt.HasValue ? DateTime.SpecifyKind(o.StaffValidatedAt.Value, DateTimeKind.Utc) : null
                })
                .ToListAsync();
        }

        public async Task<CollectRiderShortageResultDto> CollectRiderShortageAsync(int orderId, CollectRiderShortageRequest request, string currentUser)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.PaymentMethod))
            {
                throw new ArgumentException("Payment method is required to collect rider shortage.");
            }

            var paymentMethod = PaymentChannels.Normalize(request.PaymentMethod.Trim(), request.PaymentMethod.Trim());
            var cleanNote = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
            if (cleanNote != null && cleanNote.Length > 300)
            {
                cleanNote = cleanNote[..300];
            }

            await using var transaction = await _context.Database.BeginTransactionAsync();
            await SplitRiderSchema.LockOrderAsync(_context, orderId);

            var order = await _context.Orders
                .Include(o => o.DeliveryTrip)
                .FirstOrDefaultAsync(o => o.Id == orderId);

            if (order == null)
            {
                throw new KeyNotFoundException($"Order #{orderId} not found.");
            }

            if (order.IsCancelled)
            {
                throw new InvalidOperationException($"Order #{orderId} is cancelled and cannot record shortage collection.");
            }

            if (order.RemittanceVariance >= 0m)
            {
                throw new InvalidOperationException($"Order #{orderId} does not have an open rider shortage.");
            }

            if (order.RiderShortageCollected)
            {
                throw new InvalidOperationException($"Rider shortage for Order #{orderId} has already been collected.");
            }

            var shortageAmount = Math.Abs(order.RemittanceVariance);
            var riderName = !string.IsNullOrWhiteSpace(order.RiderSignedBy)
                ? order.RiderSignedBy : order.DeliveryTrip?.RiderName ?? "Unassigned";

            var collectedAt = DateTime.UtcNow;
            order.RiderShortageCollected = true;
            order.RiderShortageCollectedAt = collectedAt;
            order.RiderShortageCollectedBy = currentUser;
            order.UpdatedAt = collectedAt;

            var noteSuffix = string.IsNullOrWhiteSpace(cleanNote) ? string.Empty : $" Note: {cleanNote}";
            _context.OrderAuditLogs.Add(new OrderAuditLog
            {
                OrderId = order.Id,
                ActionType = "Rider Shortage Collected",
                Changes = $"Collected ₱{shortageAmount:N2} rider shortage from {riderName} via {paymentMethod}.{noteSuffix}",
                ChangedBy = currentUser,
                Timestamp = collectedAt
            });

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();

            return new CollectRiderShortageResultDto
            {
                OrderId = order.Id,
                OrderReference = order.OrderReference,
                RiderName = riderName,
                CollectedAmount = shortageAmount,
                PaymentMethod = paymentMethod,
                Note = cleanNote,
                RiderShortageCollected = true,
                RiderShortageCollectedAt = collectedAt,
                RiderShortageCollectedBy = currentUser
            };
        }

        private static QrSessionStatusDto MapToStatusDto(SettlementQrSession session, Order order)
        {
            return new QrSessionStatusDto
            {
                Token = session.Token,
                OrderId = session.OrderId,
                CustomerName = order.CustomerName,
                AssignedRiderName = order.DeliveryTrip?.RiderName ?? session.RiderSignedBy ?? order.RiderSignedBy ?? "Unassigned",
                SupportRiderName = order.SupportRiderName,
                SupportRiderFee = order.SupportRiderFee,
                SupportRiderHeads = order.SupportRiderHeads,
                SupportRiderExpenseLogged = order.SupportRiderExpenseId.HasValue,
                HopStage = session.HopStage,
                PaymentMethod = session.PaymentMethod,
                ExpectedAmount = session.ExpectedAmount,
                Status = session.Status,
                RiderSignedBy = session.RiderSignedBy,
                RiderRemittedAmount = session.RiderRemittedAmount,
                RiderSignedAt = session.RiderSignedAt.HasValue ? DateTime.SpecifyKind(session.RiderSignedAt.Value, DateTimeKind.Utc) : null,
                StaffValidatedBy = session.StaffValidatedBy,
                StaffValidatedAt = session.StaffValidatedAt.HasValue ? DateTime.SpecifyKind(session.StaffValidatedAt.Value, DateTimeKind.Utc) : null,
                OwnerApprovedBy = session.OwnerApprovedBy,
                OwnerApprovedAt = session.OwnerApprovedAt.HasValue ? DateTime.SpecifyKind(session.OwnerApprovedAt.Value, DateTimeKind.Utc) : null,
                ExpiresAt = DateTime.SpecifyKind(session.ExpiresAt, DateTimeKind.Utc),
                IsUsed = session.IsUsed,
                WasRejected = false
            };
        }

        private async Task MarkOrderSchedulesFloorOutAsync(int orderId, string actor)
        {
            var schedules = await _context.OrderItemSchedules
                .Where(s => s.OrderItem != null && s.OrderItem.OrderId == orderId && s.FloorStage != LiveFloorStages.Out)
                .ToListAsync();
            if (schedules.Count == 0) return;

            var now = DateTime.UtcNow;
            foreach (var schedule in schedules)
            {
                schedule.FloorStage = LiveFloorStages.Out;
                schedule.AssignedPitNumber = null;
                schedule.IsPeakOvenFloor = false;
                schedule.DispatchedOutAt = now;
                schedule.FloorUpdatedAt = now;
                schedule.FloorUpdatedBy = actor;
                schedule.UpdatedAt = now;
            }
        }
    }
}
