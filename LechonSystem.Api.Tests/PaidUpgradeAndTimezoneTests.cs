using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using LechonSystem.Api.Common;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using LechonSystem.Api.Models.DTOs;
using LechonSystem.Api.Services;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace LechonSystem.Api.Tests;

public class PaidUpgradeAndTimezoneTests
{
    [Fact]
    public async Task PaidInFullOrder_UpgradedToLargerSize_ReopensBalanceAndAllowsRemainingPayment()
    {
        await using var api = await FinanceOperationsTests.TestApi.StartAsync();
        await using var db = api.OpenDb();
        db.KitchenBranches.Add(new KitchenBranch
        {
            Code = "CARMONA",
            Name = "Carmona Main",
            TotalPits = 14,
            IsActive = true,
            IsDefault = true
        });
        db.ItemCategories.AddRange(
            new ItemCategory { Id = 101, Name = "Medium (22-24kg)", BasePrice = 12700m, MinimumWeightKg = 22m, MaximumWeightKg = 24m, IsActive = true },
            new ItemCategory { Id = 102, Name = "Large (25-27kg)", BasePrice = 13500m, MinimumWeightKg = 25m, MaximumWeightKg = 27m, IsActive = true });
        await db.SaveChangesAsync();

        api.Authenticate("Owner");

        var targetDate = PhilippineTime.Tomorrow.AddHours(12);
        using var createRes = await api.Client.PostAsJsonAsync("/api/orders", new CreateOrderRequest
        {
            CustomerName = "Mary Ann Bernardino",
            ContactNumber = "09171234567",
            Source = "FB Page",
            Fulfillment = FulfillmentType.Delivery,
            DeliveryAddress = "Carmona, Cavite",
            TargetDeliveryTime = targetDate,
            Price = 12700m,
            Discount = 2000m,
            DeliveryFee = 865m,
            GrandTotal = 11565m,
            Downpayment = 0m,
            DownpaymentMethod = "None",
            Items = [new() { ItemCategoryId = 101, Quantity = 1, Price = 12700m }]
        });
        Assert.True(createRes.IsSuccessStatusCode, await createRes.Content.ReadAsStringAsync());
        var created = (await createRes.Content.ReadFromJsonAsync<Order>())!;

        // Pay the full ₱11,565 via GCash — this marks SettlementCustodyStatus = "Settled".
        using var payFullRes = await api.Client.PostAsJsonAsync($"/api/orders/{created.Id}/payments", new
        {
            amount = 11565m,
            paymentMethod = "GCash",
            referenceNumber = "GCASH_FULL_032"
        });
        Assert.True(payFullRes.IsSuccessStatusCode, await payFullRes.Content.ReadAsStringAsync());

        // Mark initial DP as remitted to owner to prove upgrade NEVER touches prior PaymentLog remittance flags.
        var initialLog = await db.PaymentLogs.SingleAsync(p => p.OrderId == created.Id);
        initialLog.IsRemittedToOwner = true;
        initialLog.RemittedBy = "owner-user";
        initialLog.RemittedAt = DateTime.UtcNow;
        var orderBeforeUpgrade = await db.Orders.SingleAsync(o => o.Id == created.Id);
        Assert.Equal("Settled", orderBeforeUpgrade.SettlementCustodyStatus);
        orderBeforeUpgrade.IsDpRemittedToOwner = true;
        await db.SaveChangesAsync();

        var existingItemId = (await db.OrderItems.AsNoTracking().SingleAsync(i => i.OrderId == created.Id)).Id;

        // Upgrade Medium -> Large (+₱800, GrandTotal = ₱12,365)
        using var updateRes = await api.Client.PutAsJsonAsync($"/api/orders/{created.Id}", new UpdateOrderDto
        {
            Id = created.Id,
            CustomerName = "Mary Ann Bernardino",
            ContactNumber = "09171234567",
            Source = "FB Page",
            Fulfillment = FulfillmentType.Delivery,
            DeliveryAddress = "Carmona, Cavite",
            TargetDeliveryTime = targetDate,
            Price = 13500m,
            Discount = 2000m,
            DeliveryFee = 865m,
            GrandTotal = 12365m,
            Downpayment = 11565m,
            DownpaymentMethod = "GCash",
            Items = [new() { Id = existingItemId, ItemCategoryId = 102, Quantity = 1 }]
        });
        Assert.True(updateRes.IsSuccessStatusCode, await updateRes.Content.ReadAsStringAsync());

        // Dossier must show BalanceDue = ₱800 and SettlementCustodyStatus = Uncollected.
        var details = (await api.Client.GetFromJsonAsync<OrderDetailsDto>($"/api/orders/{created.Id}"))!;
        Assert.Equal(12365m, details.GrandTotal);
        Assert.Equal(11565m, details.Downpayment);
        Assert.Equal(800m, details.BalanceDue);
        Assert.Equal("Uncollected", details.SettlementCustodyStatus);

        // Directory must also show BalanceDue = ₱800 (never masked to 0).
        var directory = (await api.Client.GetFromJsonAsync<List<OrderDirectoryDto>>("/api/orders/directory?filterTab=all"))!;
        var dirRow = directory.Single(r => r.Id == created.Id);
        Assert.Equal(800m, dirRow.BalanceDue);
        Assert.Equal("Uncollected", dirRow.SettlementCustodyStatus);
        Assert.False(dirRow.IsRemittedToOwner);

        // Prior payment log and its DP remittance flag must remain untouched.
        await using var verifyDb = api.OpenDb();
        var preservedLog = await verifyDb.PaymentLogs.AsNoTracking().SingleAsync(p => p.Id == initialLog.Id);
        Assert.False(preservedLog.IsVoided);
        Assert.True(preservedLog.IsRemittedToOwner);

        // Audit log must mention the reopened balance and serialize timestamps with trailing Z (UTC).
        using var auditResp = await api.Client.GetAsync($"/api/orders/{created.Id}/audit-logs");
        auditResp.EnsureSuccessStatusCode();
        var auditJson = await auditResp.Content.ReadAsStringAsync();
        using var auditDoc = JsonDocument.Parse(auditJson);
        Assert.Contains(auditDoc.RootElement.EnumerateArray(), entry =>
            entry.GetProperty("changes").GetString()!.Contains("Unpaid balance re-opened", StringComparison.OrdinalIgnoreCase));
        foreach (var entry in auditDoc.RootElement.EnumerateArray())
        {
            var ts = entry.GetProperty("timestamp").GetString()!;
            Assert.EndsWith("Z", ts, StringComparison.Ordinal);
        }

        // Staff can now log the remaining ₱800 payment and cleanly re-settle to ₱0.
        using var payRemainderRes = await api.Client.PostAsJsonAsync($"/api/orders/{created.Id}/payments", new
        {
            amount = 800m,
            paymentMethod = "GCash",
            referenceNumber = "GCASH_UPGRADE_800"
        });
        Assert.True(payRemainderRes.IsSuccessStatusCode, await payRemainderRes.Content.ReadAsStringAsync());
        var afterFinalPay = (await payRemainderRes.Content.ReadFromJsonAsync<OrderDetailsDto>())!;
        Assert.Equal(12365m, afterFinalPay.Downpayment);
        Assert.Equal(0m, afterFinalPay.BalanceDue);
        Assert.Equal("Settled", afterFinalPay.SettlementCustodyStatus);

        // Verify paymentLogs createdAt timestamps serialize with trailing Z (UTC).
        using var detailsRawResp = await api.Client.GetAsync($"/api/orders/{created.Id}");
        using var detailsDoc = JsonDocument.Parse(await detailsRawResp.Content.ReadAsStringAsync());
        foreach (var paymentEl in detailsDoc.RootElement.GetProperty("paymentLogs").EnumerateArray())
        {
            var createdAtStr = paymentEl.GetProperty("createdAt").GetString()!;
            Assert.EndsWith("Z", createdAtStr, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task StartupRepair_ReopensStuckUpgradedSettledOrder_AndPreservesGenuinelySettledCodOrder()
    {
        await using var api = await FinanceOperationsTests.TestApi.StartAsync();
        await using var db = api.OpenDb();

        // 1. Stuck upgraded order (#121626-032): paid ₱11,565 GCash upfront, then upgraded to ₱12,365 while stuck in Settled.
        var stuckOrder = new Order
        {
            Id = 501,
            OrderReference = "121626-032",
            CustomerName = "Mary Ann Bernardino",
            ContactNumber = "09170000001",
            Source = "FB Page",
            Fulfillment = FulfillmentType.Delivery,
            DeliveryFee = 865m,
            Price = 13500m,
            Discount = 2000m,
            GrandTotal = 12365m,
            Downpayment = 11565m,
            DownpaymentMethod = "GCash",
            SettlementCustodyStatus = "Settled",
            IsDpRemittedToOwner = true,
            TargetDeliveryTime = PhilippineTime.Tomorrow.AddHours(12),
            CreatedAt = DateTime.UtcNow
        };
        var stuckPayment = new PaymentLog
        {
            OrderId = 501,
            GatewayReferenceId = "ORDER_DP_501_ABC",
            Provider = PaymentProvider.ManualGCash,
            PaymentMethod = "GCash",
            Amount = 11565m,
            Status = PaymentStatus.Success,
            IsRemittedToOwner = true
        };

        // 2. Genuinely settled COD Delivery order: GrandTotal = 1000, DeliveryFee = 100, DP = 200 + QR_SETTLE = 700 (rider kept 100 fee).
        var codOrder = new Order
        {
            Id = 502,
            OrderReference = "121626-099",
            CustomerName = "Settled COD Customer",
            ContactNumber = "09170000002",
            Source = "FB Page",
            Fulfillment = FulfillmentType.Delivery,
            DeliveryFee = 100m,
            Price = 900m,
            GrandTotal = 1000m,
            Downpayment = 200m,
            DownpaymentMethod = "GCash",
            SettlementCustodyStatus = "Settled",
            OwnerApprovedBy = "Owner",
            OwnerApprovedAt = DateTime.UtcNow,
            TargetDeliveryTime = PhilippineTime.Today.AddHours(12),
            CreatedAt = DateTime.UtcNow
        };
        var codDp = new PaymentLog
        {
            OrderId = 502,
            GatewayReferenceId = "ORDER_DP_502_ABC",
            Provider = PaymentProvider.ManualGCash,
            PaymentMethod = "GCash",
            Amount = 200m,
            Status = PaymentStatus.Success
        };
        var codHop2 = new PaymentLog
        {
            OrderId = 502,
            GatewayReferenceId = "QR_SETTLE_502",
            Provider = PaymentProvider.Cash,
            PaymentMethod = "Cash",
            Amount = 700m,
            Status = PaymentStatus.Success
        };

        db.Orders.AddRange(stuckOrder, codOrder);
        db.PaymentLogs.AddRange(stuckPayment, codDp, codHop2);
        await db.SaveChangesAsync();

        var firstRepairCount = await OrderService.ReopenStaleSettledOrdersAsync(db);
        Assert.Equal(1, firstRepairCount);

        // Idempotent second run must make 0 changes.
        var secondRepairCount = await OrderService.ReopenStaleSettledOrdersAsync(db);
        Assert.Equal(0, secondRepairCount);

        db.ChangeTracker.Clear();
        var reloadedStuck = await db.Orders.AsNoTracking().SingleAsync(o => o.Id == 501);
        var reloadedCod = await db.Orders.AsNoTracking().SingleAsync(o => o.Id == 502);
        var reloadedPayment = await db.PaymentLogs.AsNoTracking().SingleAsync(p => p.OrderId == 501);

        Assert.Equal("Uncollected", reloadedStuck.SettlementCustodyStatus);
        Assert.True(reloadedStuck.IsDpRemittedToOwner);
        Assert.True(reloadedPayment.IsRemittedToOwner);
        Assert.Equal("Settled", reloadedCod.SettlementCustodyStatus);

        api.Authenticate("Owner");
        var codDetails = (await api.Client.GetFromJsonAsync<OrderDetailsDto>("/api/orders/502"))!;
        Assert.Equal(0m, codDetails.BalanceDue);
        Assert.Equal(100m, codDetails.RiderFeeSettledAtDoor);

        var stuckDetails = (await api.Client.GetFromJsonAsync<OrderDetailsDto>("/api/orders/501"))!;
        Assert.Equal(800m, stuckDetails.BalanceDue);
        Assert.Equal("Uncollected", stuckDetails.SettlementCustodyStatus);
    }
}
