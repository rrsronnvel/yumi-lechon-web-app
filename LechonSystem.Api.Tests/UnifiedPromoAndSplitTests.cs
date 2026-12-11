using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using LechonSystem.Api.Common;
using LechonSystem.Api.Controllers;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using LechonSystem.Api.Models.DTOs;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace LechonSystem.Api.Tests;

public class UnifiedPromoAndSplitTests
{
    [Fact]
    public async Task PromosController_DateRangeValidation_RejectsInvalidAndClearsNonDateRangeDates()
    {
        await using var fixture = await TestFixture.OpenAsync();
        var controller = fixture.CreatePromosController("Owner");

        var missingDates = await controller.Create(new PromoPackage
        {
            Code = "JAN_NO_DATES",
            GroupName = "Jan Promo",
            Name = "Jan Promo",
            SeasonScope = "DateRange",
            IncludedItemsJson = "{\"Sarsa\":1}"
        }, default);
        Assert.IsType<BadRequestObjectResult>(missingDates.Result);

        var invertedDates = await controller.Create(new PromoPackage
        {
            Code = "JAN_INVERTED",
            GroupName = "Jan Promo",
            Name = "Jan Promo",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 1, 31),
            EndDate = new DateOnly(2027, 1, 1),
            IncludedItemsJson = "{\"Sarsa\":1}"
        }, default);
        Assert.IsType<BadRequestObjectResult>(invertedDates.Result);

        var validCreate = await controller.Create(new PromoPackage
        {
            Code = "JAN_VALID",
            GroupName = "Jan Promo",
            Name = "Jan Promo",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 1, 1),
            EndDate = new DateOnly(2027, 1, 31),
            IncludedItemsJson = "{\"Sarsa\":1}"
        }, default);
        var created = Assert.IsType<CreatedResult>(validCreate.Result);
        var entity = Assert.IsType<PromoPackage>(created.Value);
        Assert.Equal(new DateOnly(2027, 1, 1), entity.StartDate);
        Assert.Equal(new DateOnly(2027, 1, 31), entity.EndDate);

        // Switching away from DateRange clears StartDate/EndDate
        var updatedRes = await controller.Update(entity.Id, new PromoPackage
        {
            Code = "JAN_VALID",
            GroupName = "Regular",
            Name = "Regular Promo",
            SeasonScope = "Regular",
            StartDate = new DateOnly(2027, 1, 1),
            EndDate = new DateOnly(2027, 1, 31),
            IncludedItemsJson = "{\"Sarsa\":1}"
        }, default);
        var okUpdate = Assert.IsType<OkObjectResult>(updatedRes.Result);
        var updated = Assert.IsType<PromoPackage>(okUpdate.Value);
        Assert.Null(updated.StartDate);
        Assert.Null(updated.EndDate);
    }

    [Fact]
    public async Task CloneCampaign_CreatesCollisionSafeCodes_LeavesSourceUntouched_AndValidatesDateRangeAmbiguity()
    {
        await using var fixture = await TestFixture.OpenAsync();
        await PromoPackageSeed.SeedAsync(fixture.Db);

        // Pre-seed one colliding target code so generator must append _2
        fixture.Db.PromoPackages.Add(new PromoPackage
        {
            Code = "JAN27_DEC_OPT1_PANCIT_DINUGUAN",
            GroupName = "Option 1",
            Name = "Pre-existing Collision",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 1, 1),
            EndDate = new DateOnly(2027, 1, 31),
            IncludedItemsJson = "{\"Sarsa\":1}",
            IsActive = true
        });
        await fixture.Db.SaveChangesAsync();

        var controller = fixture.CreatePromosController("Owner");

        var cloneAction = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DecemberRegular",
            TargetScope = "DateRange",
            TargetStartDate = new DateOnly(2027, 1, 1),
            TargetEndDate = new DateOnly(2027, 1, 31),
            CodePrefix = "JAN27_",
            OnlyActive = true
        }, default);

        var okResult = Assert.IsType<OkObjectResult>(cloneAction.Result);
        var response = Assert.IsType<ClonePromoCampaignResponse>(okResult.Value);
        Assert.Equal(9, response.ClonedCount);
        Assert.Equal("DateRange", response.TargetScope);
        Assert.Equal(new DateOnly(2027, 1, 1), response.StartDate);
        Assert.Equal(new DateOnly(2027, 1, 31), response.EndDate);
        Assert.Contains(response.Packages, p => p.Code == "JAN27_DEC_OPT1_PANCIT_DINUGUAN_2");
        Assert.Contains(response.Packages, p => p.Code == "JAN27_DEC_OPT3_LESS_2K" && p.DiscountAmount == 2000m);

        // Source packages untouched
        var sourceOpt2 = await fixture.Db.PromoPackages.AsNoTracking()
            .FirstAsync(p => p.Code == "DEC_OPT2_CHICKEN_DINUGUAN");
        Assert.Equal("DecemberRegular", sourceOpt2.SeasonScope);
        Assert.Null(sourceOpt2.StartDate);
        Assert.Null(sourceOpt2.EndDate);

        // Partial source date rejected
        var partialRes = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DateRange",
            SourceStartDate = new DateOnly(2027, 1, 1),
            TargetScope = "Regular"
        }, default);
        Assert.IsType<BadRequestObjectResult>(partialRes.Result);

        // Second distinct DateRange campaign causes ambiguous source without explicit dates
        fixture.Db.PromoPackages.Add(new PromoPackage
        {
            Code = "FEB27_OPT1",
            GroupName = "Feb",
            Name = "Feb Promo",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 2, 1),
            EndDate = new DateOnly(2027, 2, 28),
            IncludedItemsJson = "{\"Sarsa\":1}",
            IsActive = true
        });
        await fixture.Db.SaveChangesAsync();

        var ambiguousRes = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DateRange",
            TargetScope = "Regular"
        }, default);
        Assert.IsType<BadRequestObjectResult>(ambiguousRes.Result);

        // Explicit source dates resolve ambiguity cleanly
        var explicitRes = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DateRange",
            SourceStartDate = new DateOnly(2027, 2, 1),
            SourceEndDate = new DateOnly(2027, 2, 28),
            TargetScope = "Regular",
            CodePrefix = "REG_"
        }, default);
        var explicitOk = Assert.IsType<OkObjectResult>(explicitRes.Result);
        var explicitPayload = Assert.IsType<ClonePromoCampaignResponse>(explicitOk.Value);
        Assert.Equal(1, explicitPayload.ClonedCount);
        Assert.Equal("REG_FEB27_OPT1", explicitPayload.Packages[0].Code);
        Assert.Null(explicitPayload.Packages[0].StartDate);
    }

    [Fact]
    public async Task PromosController_MutationEndpointsRequireOwner_CashierForbidden()
    {
        var mutationMethods = new[]
        {
            nameof(PromosController.Create),
            nameof(PromosController.Update),
            nameof(PromosController.Delete),
            nameof(PromosController.CloneCampaign)
        };

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddAuthorization();
        await using var sp = services.BuildServiceProvider();
        var authService = sp.GetRequiredService<IAuthorizationService>();

        var owner = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Owner")], "test"));
        var cashier = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, "Cashier")], "test"));

        foreach (var methodName in mutationMethods)
        {
            var method = typeof(PromosController).GetMethod(methodName)!;
            var authAttr = method.GetCustomAttribute<AuthorizeAttribute>();
            Assert.NotNull(authAttr);
            Assert.Equal("Owner", authAttr!.Roles);

            var policy = new AuthorizationPolicyBuilder()
                .RequireRole(authAttr.Roles!.Split(','))
                .Build();
            Assert.True((await authService.AuthorizeAsync(owner, null, policy)).Succeeded);
            Assert.False((await authService.AuthorizeAsync(cashier, null, policy)).Succeeded);
        }
    }

    [Fact]
    public async Task GetForDate_ReturnsArrayByDefault_MetadataWithIncludeMeta_AndResponseHeaders()
    {
        await using var fixture = await TestFixture.OpenAsync();
        await PromoPackageSeed.SeedAsync(fixture.Db);
        fixture.Db.PromoPackages.Add(new PromoPackage
        {
            Code = "JAN27_OPT1",
            GroupName = "Jan 2027",
            Name = "Jan Option 1",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 1, 1),
            EndDate = new DateOnly(2027, 1, 31),
            IncludedItemsJson = "{\"Sarsa\":1,\"Pancit\":1}",
            IsActive = true
        });
        await fixture.Db.SaveChangesAsync();

        var controller = fixture.CreatePromosController("Cashier");
        var arrayResult = await controller.GetForDate(new DateOnly(2027, 1, 15), includeMeta: false, default);
        var okArray = Assert.IsType<OkObjectResult>(arrayResult);
        var packages = Assert.IsAssignableFrom<IReadOnlyList<PromoPackage>>(okArray.Value);
        Assert.Equal("JAN27_OPT1", Assert.Single(packages).Code);
        Assert.Equal("DateRange", controller.Response.Headers["X-Promo-Resolved-Scope"].ToString());
        Assert.Equal("false", controller.Response.Headers["X-Promo-Is-Peak-Date"].ToString());
        Assert.Equal("2000", controller.Response.Headers["X-Promo-Default-No-Freebies-Discount"].ToString());

        var metaResult = await controller.GetForDate(new DateOnly(2027, 1, 15), includeMeta: true, default);
        var okMeta = Assert.IsType<OkObjectResult>(metaResult);
        var meta = Assert.IsType<PromoResolutionResponse>(okMeta.Value);
        Assert.Equal("DateRange", meta.ResolvedScope);
        Assert.False(meta.IsPeakDate);
        Assert.Equal(2000m, meta.DefaultNoFreebiesDiscountPerPig);
        Assert.Single(meta.Packages);
    }

    [Fact]
    public async Task PrecyReyesSplitPromo_CreateEditHydrationPreservesManualDiscountAndZeroGhostAudits_AndAggregates8SideItems()
    {
        await using var fixture = await TestFixture.OpenAsync();
        await PromoPackageSeed.SeedAsync(fixture.Db);

        var splitConfigJson = JsonSerializer.Serialize(new
        {
            optOut = false,
            pigsWithFreebies = 1,
            rawInnards = false,
            rawInnardsCount = 0,
            customizationNote = "",
            promoCustomized = false,
            promoSplits = new object[]
            {
                new
                {
                    promoPackageCode = "DEC_OPT2_CHICKEN_DINUGUAN",
                    promoPackageLabel = "Option 2 – Chicken + Dinuguan",
                    group = "Option 2",
                    pigCount = 1,
                    discountAmount = 0m,
                    rawInnards = false,
                    isCustomized = false,
                    counts = new Dictionary<string, int>()
                },
                new
                {
                    promoPackageCode = "DEC_OPT3_LESS_2K",
                    promoPackageLabel = "Option 3 – ₱2,000 Cash Discount",
                    group = "Option 3",
                    pigCount = 1,
                    discountAmount = 2000m,
                    rawInnards = false,
                    isCustomized = false,
                    counts = new Dictionary<string, int>()
                }
            }
        });

        var dec26 = new DateTime(2026, 12, 26, 12, 0, 0);
        var created = await fixture.Orders.CreateOrderAsync(new CreateOrderRequest
        {
            CustomerName = "Precy Reyes",
            ContactNumber = "09171234567",
            DeliveryAddress = "Carmona, Cavite",
            Fulfillment = FulfillmentType.Delivery,
            TargetDeliveryTime = dec26,
            RiderDepartureTime = dec26.AddHours(-1),
            Price = 27000m,
            DeliveryFee = 325m,
            Downpayment = 1000m,
            DownpaymentMethod = "GCash",
            Discount = 2400m,
            GrandTotal = 24925m,
            PromoPackageCode = "MIXED_SPLIT",
            PromoPackageLabel = "1× Option 2 – Chicken + Dinuguan + 1× Option 3 – ₱2,000 Cash Discount",
            FreebiesConfigJson = splitConfigJson,
            Items = [new OrderItemRequest { ItemCategoryId = 5, Quantity = 2, Price = 13500m }]
        });

        Assert.Equal("MIXED_SPLIT", created.PromoPackageCode);
        Assert.Contains("8 items", created.FreebiesSummary);
        Assert.Contains("2x Sarsa", created.FreebiesSummary);
        Assert.Contains("1x Pancit", created.FreebiesSummary);
        Assert.Contains("1x Palabok", created.FreebiesSummary);
        Assert.Contains("1x Spaghetti", created.FreebiesSummary);
        Assert.Contains("1x Dinuguan", created.FreebiesSummary);
        Assert.Contains("1x Fried Chicken", created.FreebiesSummary);
        Assert.Contains("1x Puto", created.FreebiesSummary);
        Assert.Contains("Less ₱2,000 (1p)", created.FreebiesSummary);

        var details = await fixture.Orders.GetOrderDetailsAsync(created.Id);
        Assert.NotNull(details);
        Assert.Equal(2400m, details!.Discount);
        Assert.Equal(24925m, details.GrandTotal);
        Assert.Equal(23925m, details.BalanceDue);
        Assert.Equal("MIXED_SPLIT", details.PromoPackageCode);

        // Unchanged save preserves Discount=2400 and emits ZERO ghost audit entries
        var initialAuditCount = await fixture.Db.OrderAuditLogs.CountAsync(a => a.OrderId == created.Id);
        var item = Assert.Single(details.OrderItems);
        await fixture.Orders.UpdateOrderAsync(created.Id, new UpdateOrderDto
        {
            Id = created.Id,
            CustomerName = details.CustomerName,
            ContactNumber = details.ContactNumber,
            Source = details.Source,
            DeliveryAddress = details.DeliveryAddress,
            Fulfillment = (FulfillmentType)details.Fulfillment,
            TargetDeliveryTime = details.TargetDeliveryTime,
            RiderDepartureTime = details.RiderDepartureTime,
            Price = details.Price,
            DeliveryFee = details.DeliveryFee,
            Downpayment = details.Downpayment,
            DownpaymentMethod = details.DownpaymentMethod,
            Discount = 2400m,
            GrandTotal = details.GrandTotal,
            FreebiesConfigJson = details.EditSnapshot!.FreebiesConfigJson,
            FreebiesSummary = details.EditSnapshot.FreebiesSummary,
            PromoPackageCode = null,
            PromoPackageLabel = details.EditSnapshot.PromoPackageLabel,
            Items = [new UpdateOrderItemDto { Id = item.Id, ItemCategoryId = item.ItemCategoryId, Quantity = item.Quantity }]
        });

        var afterAuditCount = await fixture.Db.OrderAuditLogs.CountAsync(a => a.OrderId == created.Id);
        Assert.Equal(initialAuditCount, afterAuditCount);
        var reloaded = await fixture.Orders.GetOrderDetailsAsync(created.Id);
        Assert.Equal(2400m, reloaded!.Discount);

        // Prep Sheet aggregation for Dec 26: exact 2x Sarsa, 1x Pancit, 1x Palabok, 1x Spaghetti, 1x Puto, 1x Fried Chicken, 1x Dinuguan
        var prep = await fixture.Scheduling.GetFreebiesPrepSheetAsync(dec26);
        Assert.Equal(1, prep.Summary.Sarsa.WholeFreebies);
        Assert.Equal(1, prep.Summary.Sarsa.NoFreebiesSarsaGuaranteed);
        Assert.Equal(2, prep.Summary.Sarsa.Total);
        Assert.Equal(1, prep.Summary.Pancit.Total);
        Assert.Equal(1, prep.Summary.Palabok.Total);
        Assert.Equal(1, prep.Summary.Spaghetti.Total);
        Assert.Equal(1, prep.Summary.Puto.Total);
        Assert.Equal(1, prep.Summary.FriedChicken.Total);
        Assert.Equal(1, prep.Summary.Dinuguan.Total);
        Assert.Equal(0, prep.Summary.Bopis.Total);
        Assert.Equal(0, prep.Summary.Shanghai.Total);
        Assert.Equal(0, prep.Summary.Coke15L.Total);

        var row = Assert.Single(prep.Roster);
        Assert.False(string.IsNullOrWhiteSpace(row.FreebiesConfigJson));
        Assert.Equal(2, row.ChecklistPills.Where(p => p.ItemName == "Sarsa").Sum(p => p.Quantity));
        Assert.Contains(row.ChecklistPills, p => p.ItemName == "Sarsa" && p.BadgeType == "Freebie" && p.Quantity == 1);
        Assert.Contains(row.ChecklistPills, p => p.ItemName == "Sarsa" && p.BadgeType == "NoFreebies" && p.Quantity == 1);
    }

    [Fact]
    public async Task MixedRawAndCookedSplitOrder_PreservesCookedDinuguanAndRawInnardsBagsIndependently_AndValidatesEditedSplits()
    {
        await using var fixture = await TestFixture.OpenAsync();
        await PromoPackageSeed.SeedAsync(fixture.Db);
        var promos = fixture.CreatePromosController("Owner");
        await promos.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DecemberRegular",
            TargetScope = "DateRange",
            TargetStartDate = new DateOnly(2027, 1, 1),
            TargetEndDate = new DateOnly(2027, 1, 31),
            CodePrefix = "JAN27_"
        }, default);

        var splitConfig = JsonSerializer.Serialize(new
        {
            promoSplits = new object[]
            {
                new
                {
                    promoPackageCode = "JAN27_DEC_OPT2_CHICKEN_DINUGUAN",
                    pigCount = 1,
                    discountAmount = 0m,
                    rawInnards = true,
                    isCustomized = false
                },
                new
                {
                    promoPackageCode = "JAN27_DEC_OPT1_PANCIT_DINUGUAN",
                    pigCount = 1,
                    discountAmount = 0m,
                    rawInnards = false,
                    isCustomized = false
                },
                new
                {
                    promoPackageCode = "JAN27_DEC_OPT3_LESS_2K",
                    pigCount = 1,
                    discountAmount = 2000m,
                    rawInnards = false,
                    isCustomized = false
                }
            }
        });

        var jan15 = new DateTime(2027, 1, 15, 11, 0, 0);
        var created = await fixture.Orders.CreateOrderAsync(new CreateOrderRequest
        {
            CustomerName = "Mixed Raw Cooked Customer",
            ContactNumber = "09170001122",
            Fulfillment = FulfillmentType.Pickup,
            TargetDeliveryTime = jan15,
            Price = 40500m,
            Discount = 2000m,
            GrandTotal = 38500m,
            PromoPackageCode = "MIXED_SPLIT",
            FreebiesConfigJson = splitConfig,
            Items = [new OrderItemRequest { ItemCategoryId = 5, Quantity = 3, Price = 13500m }]
        });

        using (var doc = JsonDocument.Parse(created.FreebiesConfigJson!))
        {
            var root = doc.RootElement;
            Assert.Equal(1, root.GetProperty("rawInnardsCount").GetInt32());
            Assert.Equal(1, root.GetProperty("promoCounts").GetProperty("Dinuguan").GetInt32());
            Assert.Equal(3, root.GetProperty("promoCounts").GetProperty("Sarsa").GetInt32());
        }

        var prep = await fixture.Scheduling.GetFreebiesPrepSheetAsync(jan15);
        Assert.Equal(1, prep.Summary.RawInnardsHilaw.Bags);
        Assert.Equal(1, prep.Summary.Dinuguan.ExcludedRawInnardsOrders);
        Assert.Equal(1, prep.Summary.Dinuguan.Freebies);
        Assert.Equal(2, prep.Summary.Sarsa.WholeFreebies);
        Assert.Equal(1, prep.Summary.Sarsa.NoFreebiesSarsaGuaranteed);

        var row = Assert.Single(prep.Roster);
        Assert.Contains(row.ChecklistPills, p => p.ItemName == "Raw Innards" && p.Quantity == 1);
        Assert.Contains(row.ChecklistPills, p => p.ItemName == "Dinuguan" && p.Quantity == 1);

        // Editing split rows to include an out-of-scope Peak promo while keeping PromoPackageCode = "MIXED_SPLIT" must be rejected
        var invalidSplitEdit = JsonSerializer.Serialize(new
        {
            promoSplits = new object[]
            {
                new { promoPackageCode = "DEC_PEAK_BOPIS", pigCount = 2, discountAmount = 0m },
                new { promoPackageCode = "JAN27_DEC_OPT3_LESS_2K", pigCount = 1, discountAmount = 2000m }
            }
        });
        var item = Assert.Single(created.OrderItems);
        await Assert.ThrowsAsync<ArgumentException>(() => fixture.Orders.UpdateOrderAsync(created.Id, new UpdateOrderDto
        {
            Id = created.Id,
            CustomerName = created.CustomerName,
            ContactNumber = created.ContactNumber,
            Fulfillment = created.Fulfillment,
            TargetDeliveryTime = jan15,
            RiderDepartureTime = created.RiderDepartureTime,
            Price = created.Price,
            Discount = created.Discount,
            GrandTotal = created.GrandTotal,
            PromoPackageCode = "MIXED_SPLIT",
            FreebiesConfigJson = invalidSplitEdit,
            Items = [new UpdateOrderItemDto { Id = item.Id, ItemCategoryId = item.ItemCategoryId, Quantity = item.Quantity }]
        }));
    }

    [Fact]
    public async Task ClonedDiscountSarsaOnlySummary_AndLegacyRegularOrderCompatibility_AndLabelTruncation()
    {
        await using var fixture = await TestFixture.OpenAsync();
        await PromoPackageSeed.SeedAsync(fixture.Db);

        var clonedLess2k = new PromoPackage
        {
            Code = "JAN27_DEC_OPT3_LESS_2K",
            GroupName = "Option 3",
            Name = "Option 3 – ₱2,000 Cash Discount",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 1, 1),
            EndDate = new DateOnly(2027, 1, 31),
            DiscountAmount = 2000m,
            IncludedItemsJson = "{\"Sarsa\":1}",
            IsActive = true
        };
        var (clonedSummary, _) = FreebiesHelper.NormalizeOrderFreebies(
            null, null, clonedLess2k.Code, clonedLess2k.Name, clonedLess2k, 1, []);
        Assert.Equal("🚫 Option 3 – ₱2,000 Cash Discount • 1x Sarsa Only", clonedSummary);

        // Legacy non-December order (PromoPackageCode == null, 2 pigs, 1 with freebies, 1 opted out)
        var octDate = new DateTime(2026, 10, 15, 10, 0, 0);
        var legacyOrder = new Order
        {
            OrderReference = "101526-001",
            CustomerName = "Legacy Customer",
            ContactNumber = "09181112233",
            Fulfillment = FulfillmentType.Pickup,
            TargetDeliveryTime = octDate,
            RiderDepartureTime = octDate,
            Price = 27000m,
            Discount = 2000m,
            GrandTotal = 25000m,
            PromoPackageCode = null,
            PromoPackageLabel = null,
            FreebiesSummary = "🎁 7 Whole Lechon Freebies (1p) • 🚫 Less ₱2,000 (1p)",
            FreebiesConfigJson = JsonSerializer.Serialize(new
            {
                optOut = false,
                pigsWithFreebies = 1,
                rawInnards = false,
                counts = new Dictionary<string, int>
                {
                    ["Sarsa"] = 1, ["1.5L Coke"] = 1, ["Pancit"] = 1,
                    ["Palabok"] = 1, ["Spaghetti"] = 1, ["Dinuguan"] = 1, ["Puto"] = 1
                }
            }),
            OrderItems = [new OrderItem { ItemCategoryId = 5, Quantity = 2, Price = 13500m, TotalPrice = 27000m }]
        };
        fixture.Db.Orders.Add(legacyOrder);
        await fixture.Db.SaveChangesAsync();

        var legacyDetails = await fixture.Orders.GetOrderDetailsAsync(legacyOrder.Id);
        Assert.NotNull(legacyDetails);
        Assert.Null(legacyDetails!.PromoPackageCode);
        Assert.Contains("7 Whole Lechon Freebies (1p)", legacyDetails.FreebiesSummary);

        var octPrep = await fixture.Scheduling.GetFreebiesPrepSheetAsync(octDate);
        Assert.Equal(1, octPrep.Summary.Sarsa.WholeFreebies);
        Assert.Equal(1, octPrep.Summary.Pancit.Freebies);
        Assert.Equal(1, octPrep.Summary.Dinuguan.Freebies);
        Assert.Equal(1, octPrep.Summary.Coke15L.Freebies);

        // Long PromoPackageLabel (> 200 chars) on CreateOrderAsync is safely truncated
        var longLabel = new string('A', 240);
        var janOrder = await fixture.Orders.CreateOrderAsync(new CreateOrderRequest
        {
            CustomerName = "Long Label Customer",
            ContactNumber = "09182223344",
            Fulfillment = FulfillmentType.Pickup,
            TargetDeliveryTime = new DateTime(2027, 1, 15, 14, 0, 0),
            Price = 13500m,
            GrandTotal = 13500m,
            PromoPackageCode = "REGULAR_7",
            PromoPackageLabel = longLabel,
            Items = [new OrderItemRequest { ItemCategoryId = 5, Quantity = 1, Price = 13500m }]
        });
        Assert.NotNull(janOrder.PromoPackageLabel);
        Assert.Equal(200, janOrder.PromoPackageLabel!.Length);
        Assert.EndsWith("...", janOrder.PromoPackageLabel);
    }

    [Fact]
    public void ResolveForDate_PeakDatesWithMixedDateRange_Dec26Override_AndSingleDayDateRange()
    {
        var decRangeStart = new DateOnly(2026, 12, 24);
        var decRangeEnd = new DateOnly(2026, 12, 31);
        var singleDay = new DateOnly(2027, 3, 15);

        var catalog = new[]
        {
            new PromoPackage
            {
                Code = "REGULAR_7",
                GroupName = "Regular",
                Name = "Regular 7",
                SeasonScope = "Regular",
                IsActive = true,
                SortOrder = 10
            },
            new PromoPackage
            {
                Code = "DEC_OPT1",
                GroupName = "Option 1",
                Name = "Dec Option 1",
                SeasonScope = "DecemberRegular",
                AllowOnPeakDates = false,
                IsActive = true,
                SortOrder = 20
            },
            new PromoPackage
            {
                Code = "DEC_PEAK_BOPIS",
                GroupName = "Peak",
                Name = "Peak Bopis",
                SeasonScope = "DecemberPeak",
                IsActive = true,
                SortOrder = 30
            },
            new PromoPackage
            {
                Code = "ALL_DATES_KEEP",
                GroupName = "All",
                Name = "All Dates Keep",
                SeasonScope = "AllDates",
                AllowOnPeakDates = false,
                IsActive = true,
                SortOrder = 40
            },
            new PromoPackage
            {
                Code = "DEC_CAMPAIGN_PEAK_OK",
                GroupName = "Dec Campaign",
                Name = "Dec Campaign Peak OK",
                SeasonScope = "DateRange",
                StartDate = decRangeStart,
                EndDate = decRangeEnd,
                AllowOnPeakDates = true,
                IsActive = true,
                SortOrder = 50
            },
            new PromoPackage
            {
                Code = "DEC_CAMPAIGN_NO_PEAK",
                GroupName = "Dec Campaign",
                Name = "Dec Campaign No Peak",
                SeasonScope = "DateRange",
                StartDate = decRangeStart,
                EndDate = decRangeEnd,
                AllowOnPeakDates = false,
                IsActive = true,
                SortOrder = 60
            },
            new PromoPackage
            {
                Code = "ONE_DAY_FLASH",
                GroupName = "Flash",
                Name = "One Day Flash",
                SeasonScope = "DateRange",
                StartDate = singleDay,
                EndDate = singleDay,
                AllowOnPeakDates = false,
                IsActive = true,
                SortOrder = 70
            },
            new PromoPackage
            {
                Code = "INACTIVE_RANGE",
                GroupName = "Inactive",
                Name = "Inactive Range",
                SeasonScope = "DateRange",
                StartDate = new DateOnly(2026, 12, 1),
                EndDate = new DateOnly(2026, 12, 23),
                IsActive = false,
                SortOrder = 80
            }
        };

        // Dec 24, 25, 31 Peak dates: DateRange AllowOnPeakDates=true included; AllowOnPeakDates=false excluded
        foreach (var day in new[] { 24, 25, 31 })
        {
            var res = PromoDateRules.ResolveForDate(catalog, new DateOnly(2026, 12, day));
            Assert.Equal("DecemberPeak", res.ResolvedScope);
            Assert.True(res.IsPeakDate);
            Assert.Equal(["DEC_PEAK_BOPIS", "DEC_CAMPAIGN_PEAK_OK"], res.Packages.Select(p => p.Code));
        }

        // Dec 26 (non-peak): active DateRange supersedes DecemberRegular while keeping AllDates
        var dec26 = PromoDateRules.ResolveForDate(catalog, new DateOnly(2026, 12, 26));
        Assert.Equal("DateRange", dec26.ResolvedScope);
        Assert.False(dec26.IsPeakDate);
        Assert.Equal(
            ["ALL_DATES_KEEP", "DEC_CAMPAIGN_PEAK_OK", "DEC_CAMPAIGN_NO_PEAK"],
            dec26.Packages.Select(p => p.Code));
        Assert.DoesNotContain(dec26.Packages, p => p.Code == "DEC_OPT1");

        // Dec 10 (inactive DateRange must NOT supersede DecemberRegular)
        var dec10 = PromoDateRules.ResolveForDate(catalog, new DateOnly(2026, 12, 10));
        Assert.Equal("DecemberRegular", dec10.ResolvedScope);
        Assert.Equal(["DEC_OPT1", "ALL_DATES_KEEP"], dec10.Packages.Select(p => p.Code));

        // Single-day DateRange (StartDate == EndDate) matches exact day only
        var flashBefore = PromoDateRules.ResolveForDate(catalog, singleDay.AddDays(-1));
        Assert.Equal("Regular", flashBefore.ResolvedScope);
        Assert.DoesNotContain(flashBefore.Packages, p => p.Code == "ONE_DAY_FLASH");

        var flashExact = PromoDateRules.ResolveForDate(catalog, singleDay);
        Assert.Equal("DateRange", flashExact.ResolvedScope);
        Assert.Equal(["ALL_DATES_KEEP", "ONE_DAY_FLASH"], flashExact.Packages.Select(p => p.Code));

        var flashAfter = PromoDateRules.ResolveForDate(catalog, singleDay.AddDays(1));
        Assert.Equal("Regular", flashAfter.ResolvedScope);
        Assert.DoesNotContain(flashAfter.Packages, p => p.Code == "ONE_DAY_FLASH");
    }

    [Fact]
    public async Task CloneCampaign_HandlesLongCodeTruncationWithCollisionSuffixes_PrefixSanitization_OnlyActive_AndSingleDay()
    {
        await using var fixture = await TestFixture.OpenAsync();
        var controller = fixture.CreatePromosController("Owner");

        var longSourceCode = "LONG_SOURCE_" + new string('X', 85); // 97 chars
        fixture.Db.PromoPackages.AddRange(
            new PromoPackage
            {
                Code = longSourceCode,
                GroupName = "Long",
                Name = "Long Source Active",
                SeasonScope = "DecemberRegular",
                IncludedItemsJson = "{\"Sarsa\":1}",
                IsActive = true,
                SortOrder = 1
            },
            new PromoPackage
            {
                Code = "INACTIVE_SRC",
                GroupName = "Inactive",
                Name = "Inactive Source",
                SeasonScope = "DecemberRegular",
                IncludedItemsJson = "{\"Sarsa\":1}",
                IsActive = false,
                SortOrder = 2
            });
        await fixture.Db.SaveChangesAsync();

        // 1. Prefix sanitization ("Jan 27!") + OnlyActive=true skips INACTIVE_SRC + >100 char truncation
        var firstClone = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DecemberRegular",
            TargetScope = "DateRange",
            TargetStartDate = new DateOnly(2027, 1, 27),
            TargetEndDate = new DateOnly(2027, 1, 27), // Single-day campaign
            CodePrefix = "Jan 27!",
            OnlyActive = true
        }, default);
        var firstOk = Assert.IsType<OkObjectResult>(firstClone.Result);
        var firstPayload = Assert.IsType<ClonePromoCampaignResponse>(firstOk.Value);
        var firstCode = Assert.Single(firstPayload.Packages).Code;
        Assert.StartsWith("JAN_27_LONG_SOURCE_", firstCode);
        Assert.Equal(100, firstCode.Length);
        Assert.Matches("^[A-Z0-9_-]+$", firstCode);
        Assert.Equal(new DateOnly(2027, 1, 27), firstPayload.StartDate);
        Assert.Equal(new DateOnly(2027, 1, 27), firstPayload.EndDate);

        // 2. Second clone with same prefix collides on 100-char base -> appends _2 within 100 chars
        var secondClone = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DecemberRegular",
            TargetScope = "Regular",
            CodePrefix = "Jan 27!",
            OnlyActive = true
        }, default);
        var secondOk = Assert.IsType<OkObjectResult>(secondClone.Result);
        var secondCode = Assert.Single(Assert.IsType<ClonePromoCampaignResponse>(secondOk.Value).Packages).Code;
        Assert.Equal(100, secondCode.Length);
        Assert.EndsWith("_2", secondCode);

        // 3. Third clone collides on base and _2 -> appends _3 within 100 chars
        var thirdClone = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DecemberRegular",
            TargetScope = "Regular",
            CodePrefix = "Jan 27!",
            OnlyActive = true
        }, default);
        var thirdOk = Assert.IsType<OkObjectResult>(thirdClone.Result);
        var thirdCode = Assert.Single(Assert.IsType<ClonePromoCampaignResponse>(thirdOk.Value).Packages).Code;
        Assert.Equal(100, thirdCode.Length);
        Assert.EndsWith("_3", thirdCode);
        Assert.NotEqual(firstCode, secondCode);
        Assert.NotEqual(secondCode, thirdCode);

        // 4. Symbol-only prefix falls back cleanly to yyyyMMdd_ for DateRange
        var symbolPrefixClone = await controller.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DecemberRegular",
            TargetScope = "DateRange",
            TargetStartDate = new DateOnly(2027, 4, 5),
            TargetEndDate = new DateOnly(2027, 4, 5),
            CodePrefix = "!!!",
            OnlyActive = true
        }, default);
        var symbolOk = Assert.IsType<OkObjectResult>(symbolPrefixClone.Result);
        var symbolCode = Assert.Single(Assert.IsType<ClonePromoCampaignResponse>(symbolOk.Value).Packages).Code;
        Assert.StartsWith("20270405_LONG_SOURCE_", symbolCode);
        Assert.Equal(100, symbolCode.Length);
    }

    [Fact]
    public async Task ThreePlusSplitRows_TruncatesAutoBuiltLabelOver200Chars_AndNonDecPrepAggregatesClonedAndLegacyOrders()
    {
        await using var fixture = await TestFixture.OpenAsync();
        await PromoPackageSeed.SeedAsync(fixture.Db);
        var promosController = fixture.CreatePromosController("Owner");
        await promosController.CloneCampaign(new ClonePromoCampaignRequest
        {
            SourceScope = "DecemberRegular",
            TargetScope = "DateRange",
            TargetStartDate = new DateOnly(2027, 1, 1),
            TargetEndDate = new DateOnly(2027, 1, 31),
            CodePrefix = "JAN27_"
        }, default);

        var longPromoA = new PromoPackage
        {
            Code = "JAN27_LONG_SPLIT_A",
            GroupName = "Long A",
            Name = "Ultra Deluxe Fiesta Feast Package Alpha With Extra Crispy Sides And Celebration Platters",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 1, 1),
            EndDate = new DateOnly(2027, 1, 31),
            IncludedItemsJson = "{\"Sarsa\":1,\"Pancit\":1}",
            IsActive = true
        };
        var longPromoB = new PromoPackage
        {
            Code = "JAN27_LONG_SPLIT_B",
            GroupName = "Long B",
            Name = "Ultra Deluxe Fiesta Feast Package Beta With Special Palabok And Steamed Puto Trays",
            SeasonScope = "DateRange",
            StartDate = new DateOnly(2027, 1, 1),
            EndDate = new DateOnly(2027, 1, 31),
            IncludedItemsJson = "{\"Sarsa\":1,\"Palabok\":1}",
            IsActive = true
        };
        fixture.Db.PromoPackages.AddRange(longPromoA, longPromoB);
        await fixture.Db.SaveChangesAsync();

        var jan15 = new DateTime(2027, 1, 15, 11, 0, 0);

        // Order 1: 3-way split omitting PromoPackageLabel so BuildSplitPromoLabel generates >200 chars and truncates cleanly
        var threeWaySplitConfig = JsonSerializer.Serialize(new
        {
            promoSplits = new object[]
            {
                new { promoPackageCode = "JAN27_LONG_SPLIT_A", pigCount = 1, discountAmount = 0m },
                new { promoPackageCode = "JAN27_LONG_SPLIT_B", pigCount = 1, discountAmount = 0m },
                new { promoPackageCode = "JAN27_DEC_OPT2_CHICKEN_DINUGUAN", pigCount = 1, discountAmount = 0m }
            }
        });
        var splitOrder = await fixture.Orders.CreateOrderAsync(new CreateOrderRequest
        {
            CustomerName = "Three Way Split Customer",
            ContactNumber = "09173334455",
            Fulfillment = FulfillmentType.Pickup,
            TargetDeliveryTime = jan15,
            Price = 40500m,
            GrandTotal = 40500m,
            PromoPackageCode = "MIXED_SPLIT",
            PromoPackageLabel = null,
            FreebiesConfigJson = threeWaySplitConfig,
            Items = [new OrderItemRequest { ItemCategoryId = 5, Quantity = 3, Price = 13500m }]
        });
        Assert.NotNull(splitOrder.PromoPackageLabel);
        Assert.Equal(200, splitOrder.PromoPackageLabel!.Length);
        Assert.EndsWith("...", splitOrder.PromoPackageLabel);

        // Order 2: Single cloned Opt3 Less 2k on 2027-01-15
        await fixture.Orders.CreateOrderAsync(new CreateOrderRequest
        {
            CustomerName = "Jan Opt3 Customer",
            ContactNumber = "09173334456",
            Fulfillment = FulfillmentType.Pickup,
            TargetDeliveryTime = jan15.AddHours(1),
            Price = 13500m,
            Discount = 2000m,
            GrandTotal = 11500m,
            PromoPackageCode = "JAN27_DEC_OPT3_LESS_2K",
            Items = [new OrderItemRequest { ItemCategoryId = 5, Quantity = 1, Price = 13500m }]
        });

        // Order 3: Legacy regular order (PromoPackageCode == null) on the SAME 2027-01-15 date
        fixture.Db.Orders.Add(new Order
        {
            OrderReference = "011527-999",
            CustomerName = "Legacy Jan Customer",
            ContactNumber = "09173334457",
            Fulfillment = FulfillmentType.Pickup,
            TargetDeliveryTime = jan15.AddHours(2),
            RiderDepartureTime = jan15.AddHours(2),
            Price = 13500m,
            GrandTotal = 13500m,
            PromoPackageCode = null,
            PromoPackageLabel = null,
            FreebiesSummary = "🎁 7 Whole Lechon Freebies",
            FreebiesConfigJson = JsonSerializer.Serialize(new
            {
                optOut = false,
                pigsWithFreebies = 1,
                rawInnards = false,
                counts = new Dictionary<string, int>
                {
                    ["Sarsa"] = 1, ["1.5L Coke"] = 1, ["Pancit"] = 1,
                    ["Palabok"] = 1, ["Spaghetti"] = 1, ["Dinuguan"] = 1, ["Puto"] = 1
                }
            }),
            OrderItems = [new OrderItem { ItemCategoryId = 5, Quantity = 1, Price = 13500m, TotalPrice = 13500m }]
        });
        await fixture.Db.SaveChangesAsync();

        // Prep Sheet on 2027-01-15 aggregates all 3 orders cleanly
        var prep = await fixture.Scheduling.GetFreebiesPrepSheetAsync(jan15);
        Assert.Equal(3, prep.Roster.Count);
        // Sarsa: 3 (splitOrder) + 1 (legacy) = 4 WholeFreebies; + 1 (JAN27_DEC_OPT3_LESS_2K) NoFreebiesSarsaGuaranteed = 5 total
        Assert.Equal(4, prep.Summary.Sarsa.WholeFreebies);
        Assert.Equal(1, prep.Summary.Sarsa.NoFreebiesSarsaGuaranteed);
        Assert.Equal(5, prep.Summary.Sarsa.Total);
        // Pancit: 1 (LONG_SPLIT_A) + 1 (OPT2) + 1 (legacy) = 3
        Assert.Equal(3, prep.Summary.Pancit.Total);
        // Palabok: 1 (LONG_SPLIT_B) + 1 (OPT2) + 1 (legacy) = 3
        Assert.Equal(3, prep.Summary.Palabok.Total);
        // Spaghetti: 1 (OPT2) + 1 (legacy) = 2
        Assert.Equal(2, prep.Summary.Spaghetti.Total);
        // Dinuguan: 1 (OPT2) + 1 (legacy) = 2
        Assert.Equal(2, prep.Summary.Dinuguan.Total);
        // Puto: 1 (OPT2) + 1 (legacy) = 2
        Assert.Equal(2, prep.Summary.Puto.Total);
        // Fried Chicken: 1 (OPT2) = 1
        Assert.Equal(1, prep.Summary.FriedChicken.Total);
        // 1.5L Coke: 1 (legacy) = 1
        Assert.Equal(1, prep.Summary.Coke15L.Total);
    }

    private sealed class TestFixture : IAsyncDisposable
    {
        private readonly SqliteConnection _connection;
        private readonly HttpContextAccessor _http = new();
        public LechonDbContext Db { get; }
        public KitchenCapacityService Capacity { get; }
        public SchedulingService Scheduling { get; }
        public OrderService Orders { get; }

        private TestFixture(SqliteConnection connection)
        {
            _connection = connection;
            Db = new ZeroPitBellyMaximizerTests.TestSqliteDbContext(
                new DbContextOptionsBuilder<LechonDbContext>().UseSqlite(connection).Options);
            SetRole("Cashier");
            Capacity = new(Db);
            var riders = new SplitRiderService(Db);
            var inventory = new InventoryService(Db);
            Scheduling = new(Db, _http, inventory, riders, Capacity);
            Orders = new(Db, Scheduling, Capacity, riders, inventory, new SmsNotificationService(), _http, new(Db));
        }

        public void SetRole(string role) => _http.HttpContext = new DefaultHttpContext
        {
            User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, role)], "test"))
        };

        public PromosController CreatePromosController(string role)
        {
            return new PromosController(Db)
            {
                ControllerContext = new ControllerContext
                {
                    HttpContext = new DefaultHttpContext
                    {
                        User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, role)], "test"))
                    }
                }
            };
        }

        public static async Task<TestFixture> OpenAsync()
        {
            var connection = new SqliteConnection("Data Source=:memory:");
            await connection.OpenAsync();
            var fixture = new TestFixture(connection);
            await fixture.Db.Database.EnsureCreatedAsync();
            fixture.Db.KitchenBranches.Add(new()
            {
                Code = "CARMONA",
                Name = "Carmona Main",
                TotalPits = 14,
                IsActive = true,
                IsDefault = true
            });
            await fixture.Db.SaveChangesAsync();
            return fixture;
        }

        public async ValueTask DisposeAsync()
        {
            await Db.DisposeAsync();
            await _connection.DisposeAsync();
        }
    }
}
