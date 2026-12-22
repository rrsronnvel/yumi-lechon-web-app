using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using LechonSystem.Api.Common;
using LechonSystem.Api.Controllers;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Interfaces;
using LechonSystem.Api.Models;
using LechonSystem.Api.Models.DTOs;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.Tokens;
using Xunit;

namespace LechonSystem.Api.Tests;

public class FinanceOperationsTests
{
    private static readonly DateOnly Cutoff = new(2026, 12, 12);
    private static readonly DateTime BeforeCutoff = new(2026, 12, 12, 15, 59, 59, DateTimeKind.Utc);
    private static readonly DateTime AfterCutoff = BeforeCutoff.AddSeconds(1);
    private const string BulkRoute = "/api/logistics/downpayments/bulk-remit";
    private const string DigitalStatusRoute = "/api/logistics/downpayments/unverified-digital-status";

    [Fact]
    public async Task OwnerPosAndManualDigitalPaymentsIncreaseTheBannerWithoutAdvancingTheStaffAlert()
    {
        await using var api = await TestApi.StartAsync();
        await using var db = api.OpenDb();
        db.KitchenBranches.Add(new() { Code = "CARMONA", Name = "Main", TotalPits = 14, IsActive = true, IsDefault = true });
        await db.SaveChangesAsync();
        var orderRequest = new CreateOrderRequest
        {
            CustomerName = "Payment alert customer",
            TargetDeliveryTime = PhilippineTime.Tomorrow.AddHours(14),
            Fulfillment = FulfillmentType.Pickup,
            Price = 2000m,
            GrandTotal = 2000m,
            Items = [new() { ItemCategoryId = 14, Quantity = 1, Price = 2000m }],
            Downpayment = 500m,
            DownpaymentMethod = "GCash"
        };

        api.Authenticate("Owner");
        using var booked = await api.Client.PostAsJsonAsync("/api/orders", orderRequest);
        Assert.True(booked.IsSuccessStatusCode, await booked.Content.ReadAsStringAsync());
        var ownerStatus = (await api.Client.GetFromJsonAsync<UnverifiedDigitalDpStatusDto>(DigitalStatusRoute))!;
        Assert.Equal(1, ownerStatus.UnverifiedDigitalDpCount);
        Assert.NotNull(ownerStatus.LatestPaymentLogId);
        Assert.Null(ownerStatus.LatestUnverifiedStaffPaymentLogId);
        Assert.Equal("Owner", (await db.PaymentLogs.AsNoTracking().SingleAsync(p => p.Id == ownerStatus.LatestPaymentLogId)).RecordedByRole);

        api.Authenticate("Cashier");
        orderRequest.CustomerName = "Staff booking";
        using var staffBooked = await api.Client.PostAsJsonAsync("/api/orders", orderRequest);
        Assert.True(staffBooked.IsSuccessStatusCode, await staffBooked.Content.ReadAsStringAsync());
        var staffOrder = (await staffBooked.Content.ReadFromJsonAsync<Order>())!;
        api.Authenticate("Owner");
        var staffStatus = (await api.Client.GetFromJsonAsync<UnverifiedDigitalDpStatusDto>(DigitalStatusRoute))!;
        Assert.Equal(2, staffStatus.UnverifiedDigitalDpCount);
        Assert.Equal(staffStatus.LatestPaymentLogId, staffStatus.LatestUnverifiedStaffPaymentLogId);
        Assert.NotNull(staffStatus.LatestStaffPaymentLogId);

        using var manual = await api.Client.PostAsJsonAsync($"/api/orders/{staffOrder.Id}/payments", new
        {
            amount = 100,
            paymentMethod = "Maya",
            referenceNumber = "PAYMENT_ALERT_OWNER"
        });
        Assert.True(manual.IsSuccessStatusCode, await manual.Content.ReadAsStringAsync());
        var afterManual = (await api.Client.GetFromJsonAsync<UnverifiedDigitalDpStatusDto>(DigitalStatusRoute))!;
        Assert.Equal(3, afterManual.UnverifiedDigitalDpCount);
        Assert.Equal(staffStatus.LatestStaffPaymentLogId, afterManual.LatestStaffPaymentLogId);
        Assert.Equal(staffStatus.LatestUnverifiedStaffPaymentLogId, afterManual.LatestUnverifiedStaffPaymentLogId);
        Assert.Equal("Owner", (await db.PaymentLogs.AsNoTracking().SingleAsync(p => p.Id == afterManual.LatestPaymentLogId)).RecordedByRole);
    }

    [Fact]
    public async Task DigitalAlertUsesStaffAttributionAndKeepsItsWatermarkAfterBulkRemittance()
    {
        await using var api = await TestApi.StartAsync();
        await using var db = api.OpenDb();
        var order = Order(1, 1000, 500);
        order.CreatedBy = "Staff Cashier (@cashier-user)";
        db.Add(order);
        db.Users.Add(new User { Username = "cashier-user", Role = "Cashier" });
        var legacyBooking = Payment(1, "ORDER_DP_1_OLD", "GCash", 100);
        var unknownEdit = Payment(1, "ORDER_EDIT_DP_1_OLD", "GCash", 100);
        var manager = Payment(1, "MGR_PAYMENT", "Maya", 100);
        manager.RecordedByRole = "Manager";
        var admin = Payment(1, "ADMIN_PAYMENT", "Bank Transfer", 100);
        admin.RecordedByRole = "Admin";
        var owner = Payment(1, "MANUAL_OWNER_PAYMENT", "GCash", 100);
        owner.RecordedByRole = "Owner";
        owner.RecordedBy = "Staff Cashier (@cashier-user)"; // A saved role takes precedence over legacy identity matching.
        var voided = Payment(1, "VOIDED_STAFF", "GCash", 500, voided: true);
        voided.RecordedByRole = "Cashier";
        PaymentLog[] logs = [legacyBooking, unknownEdit, manager, admin, owner, voided];
        for (var index = 0; index < logs.Length; index++) logs[index].Id = index + 1;
        db.AddRange(logs);
        await db.SaveChangesAsync();
        api.Authenticate("Owner");

        var status = (await api.Client.GetFromJsonAsync<UnverifiedDigitalDpStatusDto>(DigitalStatusRoute))!;
        Assert.Equal(new UnverifiedDigitalDpStatusDto(5, owner.Id)
        {
            LatestUnverifiedStaffPaymentLogId = admin.Id,
            LatestStaffPaymentLogId = voided.Id
        }, status);
        Assert.Equal(5, (await PostBulk(api.Client, "", "Digital")).MatchedInstallmentCount);
        var cleared = (await api.Client.GetFromJsonAsync<UnverifiedDigitalDpStatusDto>(DigitalStatusRoute))!;
        Assert.Equal(0, cleared.UnverifiedDigitalDpCount);
        Assert.Null(cleared.LatestUnverifiedStaffPaymentLogId);
        Assert.Equal(voided.Id, cleared.LatestStaffPaymentLogId);

        using var undo = await api.Client.PostAsync($"/api/logistics/downpayments/logs/{legacyBooking.Id}/toggle-remittance", content: null);
        Assert.True(undo.IsSuccessStatusCode);
        var restored = (await api.Client.GetFromJsonAsync<UnverifiedDigitalDpStatusDto>(DigitalStatusRoute))!;
        Assert.Equal(1, restored.UnverifiedDigitalDpCount);
        Assert.Equal(legacyBooking.Id, restored.LatestUnverifiedStaffPaymentLogId);
        Assert.Equal(voided.Id, restored.LatestStaffPaymentLogId);
    }

    [Fact]
    public async Task OwnerBulkRemitsEligibleInstallmentsAndLegacyRowsAtTheManilaCutoff()
    {
        await using var api = await TestApi.StartAsync();
        await using var db = api.OpenDb();
        var mixed = Order(1, 1000, 670);
        var legacy = Order(2, 500, 150);
        legacy.DownpaymentMethod = "CounterCash";
        var cancelled = Order(3, 800, 300);
        cancelled.IsCancelled = true;
        var draft = Order(4, 500, 100);
        draft.IsDraft = true;
        var lateLegacy = Order(5, 500, 90);
        lateLegacy.CreatedAt = AfterCutoff;
        db.AddRange(mixed, legacy, cancelled, draft, lateLegacy);
        db.PaymentLogs.AddRange(
            Payment(1, "DP_FIRST", "ManualGCash", 250),
            Payment(1, "DP_CASH", "Physical Cash", 100),
            Payment(1, "DP_LATER", "Bank Transfer", 200, AfterCutoff),
            Payment(1, "DP_ALREADY", "Maya", 120, remitted: true),
            Payment(1, "OWNER_CASH_1", "Cash", 500),
            Payment(1, "QR_SETTLE_1", "Maya", 99),
            Payment(1, "SETTLE_1", "Cash", 99),
            Payment(1, "reference_ORDER_1", "GCash", 99),
            Payment(1, "DP_VOIDED", "Cash", 500, voided: true),
            Payment(2, "QR_SETTLE_LEGACY", "Cash", 350),
            Payment(3, "DP_CANCELLED", "GCash", 300),
            Payment(4, "DP_DRAFT", "GCash", 100));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        api.Authenticate("Owner");

        var all = await PostBulk(api.Client, "/preview", "All");
        Assert.Equal(new BulkDownpaymentRemitResult(3, 2, 500, 250, 250, Cutoff, "All"), all);
        var digital = await PostBulk(api.Client, "/preview", "Digital");
        Assert.Equal(new BulkDownpaymentRemitResult(1, 1, 250, 0, 250, Cutoff, "Digital"), digital);
        Assert.Equal(new BulkDownpaymentRemitResult(2, 2, 250, 250, 0, Cutoff, "Cash"),
            await PostBulk(api.Client, "/preview", "Cash"));
        Assert.Empty(await db.OrderAuditLogs.ToListAsync());

        var started = DateTime.UtcNow;
        Assert.Equal(digital, await PostBulk(api.Client, "", "Digital"));
        var first = await db.PaymentLogs.AsNoTracking().SingleAsync(payment => payment.GatewayReferenceId == "DP_FIRST");
        Assert.True(first.IsRemittedToOwner);
        Assert.Equal("owner-user", first.RemittedBy);
        Assert.InRange(first.RemittedAt!.Value, started, DateTime.UtcNow);
        Assert.False((await db.Orders.AsNoTracking().SingleAsync(order => order.Id == 1)).IsDpRemittedToOwner);
        var alerts = await api.Client.GetFromJsonAsync<UnverifiedDigitalDpStatusDto>("/api/logistics/downpayments/unverified-digital-status");
        Assert.Equal(2, alerts!.UnverifiedDigitalDpCount); // The later booking payment and the existing draft tracker alert.

        var firstCash = await PostBulk(api.Client, "", "Cash");
        Assert.Equal(2, firstCash.MatchedInstallmentCount);
        Assert.Equal(0, (await PostBulk(api.Client, "", "All")).MatchedInstallmentCount);
        Assert.Equal(1, (await PostBulk(api.Client, "", "Digital", Cutoff.AddDays(1))).MatchedInstallmentCount);
        var orders = await db.Orders.AsNoTracking().OrderBy(order => order.Id).ToListAsync();
        Assert.True(orders[0].IsDpRemittedToOwner);
        Assert.True(orders[1].IsDpRemittedToOwner);
        Assert.False(orders[2].IsDpRemittedToOwner);
        Assert.False(orders[3].IsDpRemittedToOwner);
        Assert.False(orders[4].IsDpRemittedToOwner);
        Assert.Equal("owner-user", orders[0].DpRemittedBy);
        Assert.NotNull(orders[0].DpRemittedAt);
        Assert.Equal(670m, orders[0].Downpayment);
        Assert.Equal("Uncollected", orders[0].SettlementCustodyStatus);
        Assert.Equal(250m, first.Amount);
        var tracker = (await api.Client.GetFromJsonAsync<List<DownpaymentTrackerItemDto>>("/api/logistics/downpayments"))!;
        var taggedPayment = tracker.Single(item => item.ReferenceNumber == "DP_FIRST");
        Assert.Equal(BeforeCutoff, taggedPayment.PaidAt);
        Assert.Equal(DateTimeKind.Utc, taggedPayment.PaidAt!.Value.Kind);
        Assert.Equal(DateTimeKind.Utc, taggedPayment.RemittedAt!.Value.Kind);
        var taggedLegacy = tracker.Single(item => item.OrderId == 2);
        Assert.Equal(DateTimeKind.Utc, taggedLegacy.RemittedAt!.Value.Kind);
        Assert.Equal(DateTimeKind.Unspecified, tracker.Single(item => item.ReferenceNumber == "DP_ALREADY").RemittedAt!.Value.Kind);
        var audits = await db.OrderAuditLogs.AsNoTracking().OrderBy(audit => audit.Id).ToListAsync();
        Assert.Equal(4, audits.Count);
        Assert.All(audits, audit =>
        {
            Assert.Equal("DP Bulk Remitted", audit.ActionType);
            Assert.Equal("owner-user", audit.ChangedBy);
        });
        Assert.Contains("2026-12-12, channel Digital", audits[0].Changes);
        Assert.Contains("250.00", audits[0].Changes);
        Assert.Contains(audits, audit => audit.OrderId == 2 && audit.Changes.Contains("channel Cash"));
        Assert.False(await db.PaymentLogs.AnyAsync(payment => payment.GatewayReferenceId.StartsWith("OWNER_") && payment.IsRemittedToOwner));
    }

    [Theory]
    [InlineData("Admin")]
    [InlineData("Manager")]
    [InlineData("Cashier")]
    [InlineData("Accountant")]
    public async Task BulkRemittanceRoutesReturnForbiddenForNonOwners(string role)
    {
        await using var api = await TestApi.StartAsync();
        api.Authenticate(role);
        var request = new BulkDownpaymentRemitRequest(Cutoff, "All");
        using var preview = await api.Client.PostAsJsonAsync(BulkRoute + "/preview", request);
        using var execute = await api.Client.PostAsJsonAsync(BulkRoute, request);
        Assert.Equal(HttpStatusCode.Forbidden, preview.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, execute.StatusCode);
    }

    [Theory]
    [InlineData("Owner")]
    [InlineData("Accountant")]
    public async Task ExpenseBatchSavesAllRowsWithDerivedCostTypesAndRejectsInvalidBatches(string role)
    {
        await using var api = await TestApi.StartAsync();
        api.Authenticate(role);
        await using var db = api.OpenDb();
        var garlic = Expense("Bawang", 100);
        var packaging = Expense("Personal supplies", 210);
        packaging.Category = " packaging ";
        using var valid = await api.Client.PostAsJsonAsync("/api/expenses/batch",
            new CreateExpenseBatchRequest([garlic, packaging]));
        Assert.Equal(HttpStatusCode.Created, valid.StatusCode);
        var result = (await valid.Content.ReadFromJsonAsync<CreateExpenseBatchResult>())!;
        Assert.Equal(2, result.CreatedCount);
        Assert.Equal(310m, result.TotalAmount);
        Assert.Equal("Ingredients & Freebies", result.Items[0].Category);
        Assert.Equal("COGS", result.Items[0].CostType);
        Assert.Equal("Packaging", result.Items[1].Category);
        Assert.Equal("OPEX", result.Items[1].CostType);
        Assert.All(result.Items, item =>
        {
            Assert.Equal(role.ToLowerInvariant() + "-user", item.EncodedBy);
            Assert.NotEqual(default, item.CreatedAt);
        });
        Assert.Equal(2, await db.Expenses.CountAsync());
        var invalid = new[] { Expense(" ", 50), Expense("Invalid cost", 0), Expense("No quantity", 50), Expense("Invalid date", 50), Expense("Invalid category", 50) };
        invalid[2].Quantity = null;
        invalid[3].ExpenseDate = default;
        invalid[4].Category = "UNKNOWN";
        foreach (var item in invalid)
        {
            using var rejected = await api.Client.PostAsJsonAsync("/api/expenses/batch",
                new CreateExpenseBatchRequest([Expense("Should not be saved", 50), item]));
            Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
            Assert.Contains("Row 2", await rejected.Content.ReadAsStringAsync());
        }
        Assert.Equal(2, await db.Expenses.CountAsync());
    }

    [Theory]
    [InlineData("Admin")]
    [InlineData("Manager")]
    [InlineData("Cashier")]
    public async Task ExpenseBatchReturnsForbiddenForOtherRoles(string role)
    {
        await using var api = await TestApi.StartAsync();
        api.Authenticate(role);
        using var response = await api.Client.PostAsJsonAsync("/api/expenses/batch",
            new CreateExpenseBatchRequest([Expense("Carrots", 100)]));
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task AccountantSummarySerializesAllRevenueAndProfitFieldsAsNull()
    {
        await using var api = await TestApi.StartAsync();
        await using var db = api.OpenDb();
        db.Orders.Add(Order(1, 1000, 100));
        await db.SaveChangesAsync();
        api.Authenticate("Accountant");
        using var summary = await api.Client.GetFromJsonAsync<JsonDocument>("/api/expenses/summary?year=2026&month=12");
        foreach (var field in new[] {
            "grossRevenue", "netFoodRevenue", "deliveryFeeRevenue", "discountTotal",
            "grossProfit", "operatingNetProfit", "netCashFlowAfterOwnerOutflows" })
        {
            Assert.Equal(JsonValueKind.Null, summary!.RootElement.GetProperty(field).ValueKind);
        }
        using var forbidden = await api.Client.GetAsync("/api/reports/analytics");
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
    }

    [Fact]
    public async Task ReportUsesOneOrderCohortAndReconcilesNetChannelsWithGrossCustomerPayments()
    {
        await using var api = await TestApi.StartAsync();
        await using var db = api.OpenDb();
        var delivery = Order(1, 1000, 200);
        delivery.Fulfillment = FulfillmentType.Delivery;
        delivery.DeliveryFee = 100;
        delivery.SettlementCustodyStatus = "Settled";
        var drawer = Order(4, 350, 0);
        drawer.SettlementCustodyStatus = "AwaitingOwnerDigitalVerification";
        drawer.HeldByStaffAmount = 80;
        drawer.DigitalTransferAmount = 70;
        var cancelled = Order(6, 900, 0);
        cancelled.IsCancelled = true;
        var outside = Order(7, 900, 0);
        outside.TargetDeliveryTime = new DateTime(2027, 1, 1);
        db.AddRange(delivery, Order(2, 500, 550), Order(3, 400, 120), drawer, Order(5, 200, 100), cancelled, outside);
        db.PaymentLogs.AddRange(
            Payment(1, "BOOKING", "GCash", 200, AfterCutoff.AddDays(4)),
            Payment(1, "QR_SETTLE_1", "Cash", 700, BeforeCutoff.AddMinutes(-15)),
            Payment(1, "OWNER_CASH_VOIDED", "Cash", 110, voided: true),
            Payment(2, "BOOKING_2", "Bank Transfer", 550),
            Payment(5, "VOIDED_ADVANCE", "GCash", 100, voided: true),
            Payment(6, "CANCELLED_ORDER", "Cash", 900),
            Payment(7, "JANUARY_ORDER", "Cash", 900));
        await db.SaveChangesAsync();
        api.Authenticate("Owner");
        var analytics = (await api.Client.GetFromJsonAsync<ReportsAnalyticsDto>(
            "/api/reports/analytics?startDate=2026-12-01&endDate=2026-12-31"))!;
        var report = analytics.PaymentCollection;
        Assert.Equal(2450m, analytics.OrderSummary.TotalGrossRevenue);
        Assert.Equal(analytics.OrderSummary.TotalGrossRevenue, report.TotalGrossSales);
        Assert.Equal(870m, report.AdvancePaymentsCollected);
        Assert.Equal(780m, report.HandoverCollected);
        Assert.Equal(80m, report.CashInStaffDrawer);
        Assert.Equal(100m, report.RiderRetainedFees);
        Assert.Equal(1750m, report.TotalCollected);
        Assert.True(report.TotalCollected >= report.HandoverCollected);
        Assert.Equal(1650m, report.StoreCollected);
        Assert.Equal(report.StoreCollected, report.PaymentChannelsTotal);
        Assert.Equal(120m, report.PaymentChannels.LegacyUnspecified);
        Assert.Equal(50m, report.OverpaymentsTotal);
        Assert.Equal(750m, report.TotalOutstandingBalance);
        Assert.Equal(report.TotalGrossSales - report.TotalCollected + report.OverpaymentsTotal, report.TotalOutstandingBalance);
    }

    private static async Task<BulkDownpaymentRemitResult> PostBulk(HttpClient client, string suffix, string scope, DateOnly? cutoff = null)
    {
        using var response = await client.PostAsJsonAsync(BulkRoute + suffix, new BulkDownpaymentRemitRequest(cutoff ?? Cutoff, scope));
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<BulkDownpaymentRemitResult>())!;
    }

    private static Order Order(int id, decimal gross, decimal advance) => new()
    {
        Id = id, OrderReference = $"121226-{id:000}", GrandTotal = gross, Downpayment = advance,
        TargetDeliveryTime = new DateTime(2026, 12, 31, 23, 59, 59), CreatedAt = BeforeCutoff.AddDays(-1)
    };

    private static PaymentLog Payment(int orderId, string reference, string channel, decimal amount,
        DateTime? createdAt = null, bool remitted = false, bool voided = false) => new()
    {
        OrderId = orderId, GatewayReferenceId = reference, PaymentMethod = channel, Amount = amount,
        Status = PaymentStatus.Success, CreatedAt = createdAt ?? BeforeCutoff, IsVoided = voided, IsRemittedToOwner = remitted,
        RemittedAt = remitted ? new DateTime(2026, 12, 12, 17, 0, 0) : null,
    };

    private static UpsertExpenseRequest Expense(string description, decimal cost) => new()
    {
        ExpenseDate = new DateTime(2026, 12, 12), ItemDescription = description, TotalCost = cost,
        PaymentMethod = "Cash", Quantity = 4.97m, Unit = "kg"
    };

    internal sealed class TestApi(WebApplication app, SqliteConnection connection, SymmetricSecurityKey key) : IAsyncDisposable
    {
        public HttpClient Client { get; } = new() { BaseAddress = new Uri(app.Urls.Single()) };
        public LechonDbContext OpenDb() => new ZeroPitBellyMaximizerTests.TestSqliteDbContext(
            new DbContextOptionsBuilder<LechonDbContext>().UseSqlite(connection).Options);

        public static async Task<TestApi> StartAsync(bool verifyStaffSessions = false)
        {
            var connection = new SqliteConnection("Data Source=:memory:");
            await connection.OpenAsync();
            var testSigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
            var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(testSigningKey));
            var builder = WebApplication.CreateBuilder();
            builder.Configuration["Jwt:Key"] = testSigningKey;
            builder.Logging.ClearProviders();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Services.AddControllers().AddApplicationPart(typeof(ExpensesController).Assembly)
                .AddJsonOptions(options => options.JsonSerializerOptions.ReferenceHandler = ReferenceHandler.IgnoreCycles);
            builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(options =>
            {
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    IssuerSigningKey = key, ValidateIssuerSigningKey = true, ValidateIssuer = false, ValidateAudience = false
                };
                if (verifyStaffSessions)
                    options.Events = new JwtBearerEvents { OnTokenValidated = StaffAuthorization.ValidateSessionAsync };
            });
            builder.Services.AddStaffAuthorization();
            builder.Services.AddHttpContextAccessor();
            builder.Services.AddScoped<LechonDbContext>(_ => new ZeroPitBellyMaximizerTests.TestSqliteDbContext(
                new DbContextOptionsBuilder<LechonDbContext>().UseSqlite(connection).Options));
            builder.Services.AddScoped<IExpenseService, ExpenseService>();
            builder.Services.AddScoped<SalesAdminService>();
            builder.Services.AddScoped<SplitRiderService>();
            builder.Services.AddScoped<KitchenCapacityService>();
            builder.Services.AddScoped<IInventoryService, InventoryService>();
            builder.Services.AddScoped<ISchedulingService, SchedulingService>();
            builder.Services.AddScoped<IShiftPlannerService, ShiftPlannerService>();
            builder.Services.AddScoped<IDashboardService, DashboardService>();
            builder.Services.AddScoped<IUserService, UserService>();
            builder.Services.AddScoped<IAuthService, AuthService>();
            builder.Services.AddScoped<INotificationSender, SmsNotificationService>();
            builder.Services.AddScoped<IOrderService, OrderService>();
            builder.Services.AddScoped<PaymentService>();
            builder.Services.AddHttpClient();
            builder.Services.AddScoped<IAiIntakeParserService, AiIntakeParserService>();
            builder.Services.AddScoped<IReportService, ReportService>();
            builder.Services.AddScoped<ILogisticsService>(services =>
            {
                var db = services.GetRequiredService<LechonDbContext>();
                return new LogisticsService(db, new SmsNotificationService(), services.GetRequiredService<IHttpContextAccessor>(),
                    new InventoryService(db), new SplitRiderService(db));
            });
            var app = builder.Build();
            app.UseAuthentication();
            app.UseAuthorization();
            app.MapControllers();
            await using (var scope = app.Services.CreateAsyncScope())
                await scope.ServiceProvider.GetRequiredService<LechonDbContext>().Database.EnsureCreatedAsync();
            await app.StartAsync();
            return new TestApi(app, connection, key);
        }

        public void Authenticate(string role)
        {
            var jwt = new JwtSecurityToken(
                claims: [new Claim(ClaimTypes.Name, role.ToLowerInvariant() + "-user"), new Claim(ClaimTypes.Role, role)],
                expires: DateTime.UtcNow.AddMinutes(5), signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
            Client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", new JwtSecurityTokenHandler().WriteToken(jwt));
        }

        public async ValueTask DisposeAsync()
        {
            Client.Dispose();
            await app.StopAsync();
            await app.DisposeAsync();
            await connection.DisposeAsync();
        }
    }
}
