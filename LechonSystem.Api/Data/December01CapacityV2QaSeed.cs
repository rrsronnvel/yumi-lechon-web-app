using LechonSystem.Api.Models;
using LechonSystem.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Data;

internal static class December01CapacityV2QaSeed
{
    private static readonly Fixture[] Fixtures =
    [
        new("120326-920", "Capacity V2 QA – Piggyback", new DateTime(2026, 12, 3, 11, 0, 0), null,
            [new("M", 2), new("Belly 3kg", 2)]),
        new("123126-920", "Capacity V2 QA – S. Jumbo Spillover", new DateTime(2026, 12, 31, 10, 0, 0),
            "PEAK_B2", [new("S. Jumbo", 1)])
    ];

    public static async Task SeedAsync(LechonDbContext context, ISchedulingService scheduling)
    {
        await using var transaction = await context.Database.BeginTransactionAsync();
        await KitchenCapacitySchema.LockAsync(context);
        var references = Fixtures.Select(fixture => fixture.Reference).ToArray();
        var existing = await context.Orders
            .Where(order => references.Contains(order.OrderReference))
            .Select(order => order.OrderReference)
            .ToHashSetAsync();
        var missing = Fixtures.Where(fixture => !existing.Contains(fixture.Reference)).ToArray();
        var categoryNames = missing.SelectMany(fixture => fixture.Items).Select(item => item.Category).Distinct().ToArray();
        var categories = await context.ItemCategories
            .Where(category => categoryNames.Contains(category.Name))
            .ToDictionaryAsync(category => category.Name);

        foreach (var fixture in missing)
        {
            var order = new Order
            {
                OrderReference = fixture.Reference,
                CustomerName = fixture.Customer,
                Source = "Development QA",
                EventType = "Kitchen capacity QA",
                CreatedBy = "System QA Seed Dec 01 Capacity V2",
                Fulfillment = FulfillmentType.Pickup,
                TargetDeliveryTime = fixture.Departure,
                RiderDepartureTime = fixture.Departure,
                KitchenBranch = "CARMONA",
                KitchenBatchCode = fixture.BatchCode,
                DownpaymentMethod = "None"
            };

            foreach (var definition in fixture.Items)
            {
                var category = categories[definition.Category];
                var item = new OrderItem
                {
                    Order = order,
                    ItemCategoryId = category.Id,
                    Quantity = definition.Quantity,
                    Price = category.BasePrice,
                    TotalPrice = category.BasePrice * definition.Quantity
                };
                order.Price += item.TotalPrice;
                order.OrderItems.Add(item);
                await scheduling.SynchronizeItemSchedulesAsync(item, order, category);
            }

            order.GrandTotal = order.Price;
            context.Orders.Add(order);
        }

        await context.SaveChangesAsync();
        await transaction.CommitAsync();
    }

    private sealed record Fixture(string Reference, string Customer, DateTime Departure,
        string? BatchCode, FixtureItem[] Items);

    private sealed record FixtureItem(string Category, int Quantity);
}
