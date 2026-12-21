using LechonSystem.Api.Common;
using System.Net;
using System.Data.Common;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using LechonSystem.Api.Controllers;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using LechonSystem.Api.Models.DTOs;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Xunit;

namespace LechonSystem.Api.Tests;

public class PeakOrderOperationsTests
{
    [Fact]
    public async Task DefrostRosterIncludesDraftsAndNoDepositUsingTheFulfilledCategory()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var tomorrow = PhilippineTime.Tomorrow;
        var timed = PrepareOrder("TIMED", isDraft: true);
        var noDeposit = PrepareOrder("NO-DP", isDraft: false);
        var cancelled = PrepareOrder("CANCELLED", isDraft: true);
        cancelled.IsCancelled = true;
        var tbd = new Order
        {
            OrderReference = "TBD", IsDraft = true, IsTimeTbd = true, TargetDeliveryTime = tomorrow.AddHours(12),
            OrderItems = [new() { ItemCategoryId = 11, Quantity = 2 }]
        };
        timed.OrderItems.Single().FulfilledItemCategoryId = 11;
        timed.OrderItems.Single().OrderItemSchedules.Single().CustomWeightDisplay = "3.25";
        fixture.Db.Orders.AddRange(timed, noDeposit, cancelled, tbd);
        await fixture.Db.SaveChangesAsync();

        var rows = await new DashboardService(fixture.Db, fixture.Capacity).GetDefrostingRosterAsync();
        Assert.Equal(3, rows.Count);
        var draftRow = Assert.Single(rows, row => row.OrderId == timed.Id);
        Assert.True(draftRow.IsDraft);
        Assert.True(draftRow.HasNoDownpayment);
        Assert.True(draftRow.HasScheduledTahi);
        Assert.Equal(11, draftRow.ItemCategoryId);
        Assert.Contains("Belly", draftRow.CategoryName);
        Assert.Equal("3.25", draftRow.WeightRange);
        Assert.Equal("3.25", draftRow.CustomWeightDisplay);
        var confirmed = Assert.Single(rows, row => row.OrderId == noDeposit.Id);
        Assert.False(confirmed.IsDraft);
        Assert.True(confirmed.HasNoDownpayment);
        var unscheduled = Assert.Single(rows, row => row.OrderId == tbd.Id);
        Assert.True(unscheduled.IsDraft);
        Assert.True(unscheduled.IsTimeTbd);
        Assert.False(unscheduled.HasScheduledTahi);
        Assert.Equal(2, unscheduled.Quantity);

        Order PrepareOrder(string reference, bool isDraft) => new()
        {
            OrderReference = reference, IsDraft = isDraft, TargetDeliveryTime = tomorrow.AddHours(12),
            OrderItems = [new() { ItemCategoryId = 4, Quantity = 1, OrderItemSchedules = [new()
            {
                TahiStartTime = tomorrow.AddHours(8), SalangStartTime = tomorrow.AddHours(9),
                PackagingStartTime = tomorrow.AddHours(11.5), TargetDeliveryTime = tomorrow.AddHours(12),
                UnitIndex = 1, UnitTotal = 1
            }] }]
        };
    }

    [Fact]
    public async Task TimedDraftSchedulesReservePitsAndAppearInPlanningOnly()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var date = new DateOnly(2099, 12, 24);
        var firstTarget = date.ToDateTime(new TimeOnly(10, 30));
        var branch = await fixture.Db.KitchenBranches.SingleAsync();
        branch.PeakOvenEnabled = true;
        branch.PeakOvenBellyCapacity = 10;
        await fixture.Db.SaveChangesAsync();
        var draft = await fixture.Orders.CreateOrderAsync(new CreateOrderRequest
        {
            CustomerName = "Timed draft", TargetDeliveryTime = firstTarget, Fulfillment = FulfillmentType.Pickup,
            IsDraft = true, Price = 12000m, GrandTotal = 12000m,
            Items = [new() { ItemCategoryId = 4, Quantity = 1, Price = 12000m }]
        });
        var item = Assert.Single(draft.OrderItems);
        var schedule = Assert.Single(item.OrderItemSchedules);
        Assert.True(schedule.TahiStartTime < schedule.SalangStartTime);
        Assert.True(schedule.SalangStartTime < schedule.PackagingStartTime);
        Assert.True(schedule.PackagingStartTime < firstTarget);
        Assert.Equal(firstTarget, schedule.TargetDeliveryTime);
        Assert.False(await fixture.Db.InventoryReservations.AnyAsync(row => row.OrderId == draft.Id));

        var tbd = new Order
        {
            OrderReference = "TIME-TBD", TargetDeliveryTime = firstTarget.Date.AddHours(12), IsDraft = true, IsTimeTbd = true,
            OrderItems = [new() { ItemCategoryId = 11, Quantity = 2 }]
        };
        fixture.Db.Orders.Add(tbd);
        await fixture.Db.SaveChangesAsync();
        var dashboard = new DashboardService(fixture.Db, fixture.Capacity);
        var calendar = await dashboard.GetOrderCalendarAsync(new DateOnly(date.Year, 12, 1), default);
        var day = Assert.Single(calendar.Days, entry => entry.Date == date);
        Assert.Equal(1, day.WholeHeadsCount);
        Assert.Equal(2, day.BellyCount);
        Assert.Equal(2, day.DraftCount);
        Assert.Equal(1, day.TimeTbdCount);
        Assert.Equal(2, day.OrderCount);
        Assert.Equal(1, Assert.Single(day.WholeSizeBreakdown!).Count);
        Assert.Equal(2, Assert.Single(day.BellySizeBreakdown!).Count);
        Assert.Equal(5, day.SlotStatuses.Count);
        Assert.All(day.SlotStatuses, slot =>
        {
            Assert.Equal(Math.Max(0, slot.TotalPits - slot.UsedPits), slot.RemainingPits);
            Assert.Equal(Math.Max(0, slot.OvenTotal!.Value - slot.OvenUsed!.Value), slot.OvenRemaining);
        });
        var loaded = Assert.Single(day.SlotStatuses, slot => slot.UsedPits > 0);
        Assert.Equal("10 AM", loaded.Label);
        Assert.Equal(13, loaded.RemainingPits);
        var capacity = await fixture.Capacity.GetDayAsync(date, branch.Code, default);
        Assert.Equal(1, capacity.Batches.Sum(batch => batch.UsedPits));
        Assert.Contains(capacity.HourlyLoads, hour => hour.PeakPitsUsed == 1);

        var sheets = await fixture.Scheduling.GetDailySheetsAsync(firstTarget.Date);
        var planned = Assert.Single(sheets.Items);
        Assert.True(planned.IsDraft);
        Assert.True(planned.NeedsDownpayment);
        Assert.Equal(schedule.Id, planned.Id);
        Assert.Equal(tbd.Id, Assert.Single(sheets.NeedsAttentionDrafts).OrderId);
        var floor = new LiveFloorService(fixture.Db, fixture.Scheduling);
        Assert.Empty((await floor.GetDayAsync(firstTarget.Date)).Items);
        Assert.Empty((await floor.LockTagsAsync(date, branch.Code, "tester")).Items);
        Assert.Null(schedule.FloorTagCode);
        await Assert.ThrowsAsync<KeyNotFoundException>(() =>
            floor.UpdateStageAsync(schedule.Id, new UpdateFloorStageRequest { FloorStage = "Tahi" }, "tester"));

        var edit = new UpdateOrderDto
        {
            CustomerName = draft.CustomerName, Fulfillment = FulfillmentType.Pickup,
            IsDraft = true, TargetDeliveryTime = firstTarget.Date.AddHours(14.5), Price = draft.Price,
            RiderDepartureTime = firstTarget.Date.AddHours(14.5),
            GrandTotal = draft.GrandTotal, Items = [new() { Id = item.Id, ItemCategoryId = 4, Quantity = 2 }]
        };
        fixture.Db.ChangeTracker.Clear();
        await fixture.Orders.UpdateOrderAsync(draft.Id, edit);
        var changed = await fixture.Db.OrderItemSchedules.AsNoTracking().Where(row => row.OrderItemId == item.Id).ToListAsync();
        Assert.Equal(2, changed.Count);
        Assert.All(changed, row => Assert.Equal(edit.TargetDeliveryTime, row.TargetDeliveryTime));
        var changedLoad = await fixture.Capacity.GetDayAsync(date, branch.Code, default);
        Assert.Equal(0, changedLoad.Batches[1].UsedPits);
        Assert.Equal(2, changedLoad.Batches[2].UsedPits);

        edit.IsTimeTbd = true;
        fixture.Db.ChangeTracker.Clear();
        await fixture.Orders.UpdateOrderAsync(draft.Id, edit);
        Assert.False(await fixture.Db.OrderItemSchedules.AnyAsync(row => row.OrderItemId == item.Id));
        Assert.Equal(0, (await fixture.Capacity.GetDayAsync(date, branch.Code, default)).Batches.Sum(batch => batch.UsedPits));
        Assert.Equal(2, (await fixture.Scheduling.GetDailySheetsAsync(firstTarget.Date)).NeedsAttentionDrafts.Count);
    }

    [Fact]
    public async Task StartupScheduleRepairBackfillsOnlyDatedTimedDraftsAndIsIdempotent()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var target = new DateTime(2099, 12, 31, 20, 30, 0);
        var timed = NewDraft("TIMED", target);
        var cancelled = NewDraft("CANCELLED", target);
        cancelled.IsCancelled = true;
        var tbd = NewDraft("TIME-TBD", target);
        tbd.IsTimeTbd = true;
        var dateless = NewDraft("DATELESS", null);
        fixture.Db.Orders.AddRange(timed, cancelled, tbd, dateless);
        await fixture.Db.SaveChangesAsync();

        await OrderScheduleStartupRepair.BackfillWholeHeadsAsync(fixture.Db, fixture.Scheduling);
        await OrderScheduleStartupRepair.BackfillWholeHeadsAsync(fixture.Db, fixture.Scheduling);
        var schedules = await fixture.Db.OrderItemSchedules.OrderBy(row => row.UnitIndex).ToListAsync();
        Assert.Equal(new[] { 1, 2 }, schedules.Select(row => row.UnitIndex));
        Assert.All(schedules, row =>
        {
            Assert.Equal(timed.OrderItems.Single().Id, row.OrderItemId);
            Assert.Equal(2, row.UnitTotal);
            Assert.True(row.TahiStartTime < target);
        });
        var roster = await fixture.Scheduling.GetDailySheetsAsync(target.Date);
        Assert.Equal(2, roster.Items.Count);
        Assert.All(roster.Items, row => Assert.True(row.IsDraft));
        Assert.Equal(tbd.Id, Assert.Single(roster.NeedsAttentionDrafts).OrderId);
        var load = await fixture.Capacity.GetDayAsync(DateOnly.FromDateTime(target), "CARMONA", default);
        Assert.Equal(2, load.Batches.Last().UsedPits);

        static Order NewDraft(string reference, DateTime? date) => new()
        {
            OrderReference = reference, TargetDeliveryTime = date, Fulfillment = FulfillmentType.Pickup, IsDraft = true,
            OrderItems = [new() { ItemCategoryId = 4, Quantity = 2 }]
        };
    }

    [Fact]
    public async Task PrepAttentionAndShortageRowsExposeTheBookingSource()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        const string source = "Personal FB Account";
        var day = new DateTime(2026, 12, 17);
        var booking = new Order
        {
            OrderReference = "PERSONAL-FB", Source = source, TargetDeliveryTime = day.AddHours(12),
            Fulfillment = FulfillmentType.Delivery, DeliveryAddress = "Carmona",
            RemittanceVariance = -50m, Downpayment = 100m, GrandTotal = 500m,
            OrderItems = [new() { ItemCategoryId = 14, Quantity = 2 }]
        };
        var draft = new Order
        {
            OrderReference = "PERSONAL-DRAFT", Source = source, TargetDeliveryTime = day.AddHours(14),
            IsDraft = true
        };
        fixture.Db.Orders.AddRange(booking, draft);
        fixture.Db.KitchenPrepRequests.Add(new()
        {
            TargetDate = day, TargetTime = day.AddHours(9), Category = "Store Buffer", ItemsJson = """{"Sarsa":1}"""
        });
        await fixture.Db.SaveChangesAsync();

        var prep = await fixture.Scheduling.GetFreebiesPrepSheetAsync(day);
        var customerRow = Assert.Single(prep.Roster, row => row.OrderId == booking.Id);
        Assert.Equal(source, customerRow.Source);
        Assert.Equal("Delivery", customerRow.FulfillmentType);
        Assert.Null(Assert.Single(prep.Roster, row => row.IsPrepRequest).Source);

        var sheets = await fixture.Scheduling.GetDailySheetsAsync(day);
        Assert.Equal(source, Assert.Single(sheets.NeedsAttentionDrafts, row => row.OrderId == draft.Id).Source);
        Assert.Equal(source, Assert.Single(sheets.Items, row => row.OrderId == booking.Id).Source);
        var logistics = new LogisticsService(fixture.Db, new SmsNotificationService(), new HttpContextAccessor(),
            new InventoryService(fixture.Db), new SplitRiderService(fixture.Db));
        Assert.Equal(source, Assert.Single(await logistics.GetOpenRiderShortagesAsync()).Source);
        Assert.Equal(source, Assert.Single(await logistics.GetDownpaymentsAsync()).BookingSource);
    }

    [Theory]
    [InlineData(14)]
    [InlineData(19)]
    [InlineData(24)]
    public async Task PrepBatchesUseDepartureAndPalutoTimeOnEveryScheduleType(int dayOfMonth)
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var day = new DateTime(2026, 12, dayOfMonth);
        TimeSpan[] times =
        [
            new(6, 59, 0), new(9, 0, 59), new(9, 1, 0), new(11, 0, 59), new(11, 1, 0),
            new(12, 0, 59), new(12, 1, 0), new(14, 0, 59), new(14, 1, 0), new(16, 0, 59),
            new(16, 1, 0), new(22, 0, 0)
        ];
        var quantities = new[] { "Sarsa", "Pancit", "Palabok", "Spaghetti", "Dinuguan", "Puto",
            "1.5L Coke", "Raw Innards", "Fried Chicken", "Shanghai", "Bopis" }
            .ToDictionary(name => name, _ => 1);
        fixture.Db.KitchenPrepRequests.AddRange(times.Select(time => new KitchenPrepRequest
        {
            TargetDate = day,
            TargetTime = day.Add(time),
            Category = "Store Buffer",
            ItemsJson = JsonSerializer.Serialize(quantities)
        }));
        fixture.Db.Orders.AddRange(
            new Order
            {
                OrderReference = "DEPARTURE", TargetDeliveryTime = day.AddDays(1).AddHours(10),
                RiderDepartureTime = day.AddHours(9), Fulfillment = FulfillmentType.Delivery,
                OrderItems = [new() { ItemCategoryId = 14, Quantity = 3 }]
            },
            new Order
            {
                OrderReference = "PICKUP", TargetDeliveryTime = day.Add(new TimeSpan(11, 1, 0)),
                OrderItems = [new() { ItemCategoryId = 14, Quantity = 5 }]
            },
            new Order
            {
                OrderReference = "TBD", TargetDeliveryTime = day.AddHours(12), IsTimeTbd = true,
                OrderItems = [new() { ItemCategoryId = 14, Quantity = 4 }]
            });
        await fixture.Db.SaveChangesAsync();

        var response = await fixture.Scheduling.GetFreebiesPrepSheetAsync(day);
        var prep = response.Summary;
        Assert.Equal(new[] { 5, 2, 7, 2, 2, 6 }, prep.Sarsa.Batches.Select(batch => batch.Count));
        Assert.Equal(19, prep.Sarsa.MorningCount);
        Assert.Equal(5, prep.Sarsa.AfternoonCount);
        FreebieItemSummaryDto[] items = [prep.Sarsa, prep.Pancit, prep.Palabok, prep.Spaghetti,
            prep.Dinuguan, prep.Puto, prep.Coke15L, prep.FriedChicken, prep.Shanghai, prep.Bopis];
        foreach (var item in items)
        {
            Assert.Equal(new[] { "B1", "B2", "B3", "B4", "B5", "B6" }, item.Batches.Select(batch => batch.Key));
            Assert.Equal(item.TotalCount, item.Batches.Sum(batch => batch.Count));
            if (item != prep.Sarsa)
                Assert.All(item.Batches, batch => Assert.Equal(2, batch.Count));
        }
        Assert.Equal(6, prep.RawInnardsHilaw.Batches.Count);
        Assert.All(prep.RawInnardsHilaw.Batches, batch => Assert.Equal(2, batch.Count));
        Assert.Equal(prep.RawInnardsHilaw.TotalCount, prep.RawInnardsHilaw.Batches.Sum(batch => batch.Count));
        Assert.DoesNotContain((await fixture.Scheduling.GetFreebiesPrepSheetAsync(day.AddDays(1))).Roster,
            row => row.OrderReference == "#DEPARTURE");
    }

    [Fact]
    public async Task CalendarUsesBatchedReadsAndMatchesLiveCapacityOnRegularAndPeakDays()
    {
        var reads = new CalendarReadCounter();
        await using var fixture = await TestDatabase.OpenAsync(reads);
        var branch = await fixture.Db.KitchenBranches.SingleAsync();
        branch.TotalPits = 1;
        branch.PeakOvenEnabled = true;
        branch.PeakOvenBellyCapacity = 1;

        foreach (var hour in new[] { 10, 17 })
            fixture.Db.KitchenBatchPresets.Add(new()
            {
                BranchCode = "CARMONA", ScheduleType = "Weekend", BatchCode = $"TEST{hour}",
                Label = $"Anchor {hour}", StartTime = TimeSpan.FromHours(hour),
                AnchorTime = TimeSpan.FromHours(hour), EndTime = TimeSpan.FromHours(hour + 1), MaxPits = 1
            });

        var regular = new DateTime(2026, 12, 14);
        var partialPeak = new DateTime(2026, 12, 24);
        var fullPeak = new DateTime(2026, 12, 25);
        fixture.Db.Orders.Add(PeakRoast(regular.AddHours(10), 7, 1, regular.AddHours(6)));
        foreach (var departure in new[] { partialPeak.AddHours(14), fullPeak.AddHours(7),
                     fullPeak.AddHours(10), fullPeak.AddHours(14), fullPeak.AddHours(17) })
        {
            fixture.Db.Orders.Add(PeakRoast(departure, 7, 1, departure.AddHours(-4)));
            fixture.Db.Orders.Add(PeakRoast(departure, 13, 1, departure.AddMinutes(-165)));
        }
        await fixture.Db.SaveChangesAsync();
        reads.Count = 0;

        var service = new DashboardService(fixture.Db, fixture.Capacity);
        var month = await service.GetOrderCalendarAsync(new DateOnly(2026, 12, 1), default);
        Assert.Equal(31, month.Days.Count);
        Assert.InRange(reads.Count, 1, 13);
        var regularDay = month.Days[13];
        var partialPeakDay = month.Days[23];
        var fullPeakDay = month.Days[24];
        Assert.True(regularDay.HasFullSlot);
        Assert.False(regularDay.IsFullyBooked);
        Assert.Equal(2, regularDay.TotalSlotCount);
        Assert.Equal(1, regularDay.FullSlotCount);
        Assert.True(partialPeakDay.HasFullSlot);
        Assert.False(partialPeakDay.IsFullyBooked);
        Assert.Equal(5, partialPeakDay.TotalSlotCount);
        Assert.Equal(1, partialPeakDay.FullSlotCount);
        Assert.True(fullPeakDay.IsFullyBooked);
        Assert.True(fullPeakDay.HasFullSlot);
        Assert.Equal(4, fullPeakDay.TotalSlotCount);
        Assert.Equal(4, fullPeakDay.FullSlotCount);
        Assert.All(fullPeakDay.SlotStatuses, slot =>
        {
            Assert.Equal("full", slot.Status);
            Assert.True(slot.PeakOvenEnabled);
            Assert.Equal(1, slot.OvenUsedBellies);
        });
        Assert.False(month.Days[18].HasFullSlot);
        Assert.All(regularDay.SlotStatuses, slot => Assert.False(slot.PeakOvenEnabled));
        foreach (var day in new[] { regularDay, partialPeakDay, fullPeakDay })
        {
            var capacity = await fixture.Capacity.GetDayAsync(day.Date, "CARMONA", default);
            Assert.Equal(capacity.Batches.Select(slot => slot.BookingStatus.ToLowerInvariant()),
                day.SlotStatuses.Select(slot => slot.Status));
            Assert.Equal(capacity.Batches.Select(slot => slot.PeakPitsDuringSlot),
                day.SlotStatuses.Select(slot => slot.UsedPits));
        }
    }

    [Fact]
    public async Task PendingOwnerConfirmationIncludesSchedulePaymentAndPromoDetails()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var departure = new DateTime(2026, 12, 14, 9, 0, 0);
        var order = new Order
        {
            OrderReference = "121426-012", CustomerName = "Test Buyer", FacebookName = "Buyer FB",
            ContactNumber = "09170000000", Fulfillment = FulfillmentType.Delivery, DeliveryAddress = "Carmona",
            RiderDepartureTime = departure, TargetDeliveryTime = departure.AddHours(1),
            GrandTotal = 14465, Downpayment = 1000, DownpaymentMethod = "GCash",
            FreebiesSummary = "🎁 Belly Freebies: 1x Sarsa", PromoPackageLabel = "Belly Bundle",
            CreatedBy = "Cashier", AssistedByAdmin = "Admin", IsOwnerConfirmed = false,
            OrderItems = [new() { ItemCategoryId = 11, Quantity = 1 }]
        };
        fixture.Db.Orders.Add(order);
        await fixture.Db.SaveChangesAsync();

        var service = new DashboardService(fixture.Db, fixture.Capacity);
        var confirmation = Assert.Single(await service.GetPendingOwnerConfirmationsAsync());
        Assert.Equal(order.Id, confirmation.OrderId);
        Assert.Equal(order.ContactNumber, confirmation.ContactNumber);
        Assert.Equal(departure, confirmation.RiderDepartureTime);
        Assert.Equal(departure.AddHours(1), confirmation.TargetDeliveryTime);
        Assert.Equal(13465, confirmation.BalanceDue);
        Assert.Equal("GCash", confirmation.DownpaymentMethod);
        Assert.Contains("Sarsa", confirmation.FreebiesSummary);
        Assert.Equal("Belly Bundle", confirmation.PromoPackageLabel);
        Assert.Equal("Admin", confirmation.AssistedByAdmin);
        Assert.Equal("1x Belly 3kg", confirmation.ItemsSummary);
    }

    [Fact]
    public async Task OwnerDigitalDpStatusTracksOnlyActiveUnverifiedDepositInstallments()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var order = new Order { OrderReference = "ACTIVE" };
        var cancelled = new Order { OrderReference = "CANCELLED", IsCancelled = true };
        fixture.Db.Orders.AddRange(order, cancelled);
        await fixture.Db.SaveChangesAsync();

        PaymentLog NewPayment(Order booking, string channel, string reference) => new()
        {
            OrderId = booking.Id, Amount = 1000, PaymentMethod = channel, GatewayReferenceId = reference,
            Status = PaymentStatus.Success, RecordedBy = "Cashier"
        };
        var gcash = NewPayment(order, "GCash", "GCASH-001");
        var bank = NewPayment(order, "Bank Transfer", "BANK-001");
        var maya = NewPayment(order, "Maya", "MAYA-001");
        var voided = NewPayment(order, "GCash", "VOIDED");
        voided.IsVoided = true;
        var verified = NewPayment(order, "Maya", "VERIFIED");
        verified.IsRemittedToOwner = true;
        fixture.Db.PaymentLogs.AddRange(gcash, bank, maya, voided, verified,
            NewPayment(order, "Cash", "CASH-001"), NewPayment(order, "GCash", "QR_SETTLE_001"),
            NewPayment(cancelled, "Bank Transfer", "CANCELLED-001"));
        await fixture.Db.SaveChangesAsync();

        var logistics = new LogisticsService(fixture.Db, new SmsNotificationService(), new HttpContextAccessor(),
            new InventoryService(fixture.Db), new SplitRiderService(fixture.Db));
        var status = await logistics.GetUnverifiedDigitalDpStatusAsync(default);
        Assert.Equal(3, status.UnverifiedDigitalDpCount);
        Assert.Equal(maya.Id, status.LatestPaymentLogId);

        maya.IsRemittedToOwner = true;
        await fixture.Db.SaveChangesAsync();
        status = await logistics.GetUnverifiedDigitalDpStatusAsync(default);
        Assert.Equal(2, status.UnverifiedDigitalDpCount);
        Assert.Equal(bank.Id, status.LatestPaymentLogId);
    }

    private sealed class CalendarReadCounter : DbCommandInterceptor
    {
        public int Count { get; set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Count++;
            return ValueTask.FromResult(result);
        }
    }

    [Theory]
    [InlineData(24)]
    [InlineData(25)]
    [InlineData(31)]
    public async Task ExactDepartureBoundariesAgreeBetweenTheDayAndPOS(int dayOfMonth)
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var day = new DateTime(2099, 12, dayOfMonth);
        var ranges = new[] { "3:00–9:59 AM", "10:00–1:59 PM", "2:00–4:59 PM",
            dayOfMonth == 25 ? "5:00 PM+" : "5:00–7:59 PM", "8:00 PM+" };
        var cases = new (TimeSpan Time, int Batch)[]
        {
            (TimeSpan.FromHours(2), 1), (new(9, 59, 59), 1), (new(10, 0, 0), 2), (new(13, 59, 0), 2),
            (new(14, 0, 0), 3), (new(16, 59, 0), 3), (new(17, 0, 0), 4), (new(19, 59, 0), 4),
            (new(20, 0, 0), dayOfMonth == 25 ? 4 : 5), (new(23, 59, 0), dayOfMonth == 25 ? 4 : 5)
        };
        foreach (var (time, _) in cases)
        {
            fixture.Db.Orders.Add(new()
            {
                TargetDeliveryTime = day.Add(time).AddMinutes(30), RiderDepartureTime = day.Add(time),
                KitchenBatchCode = "PEAK_B2", Fulfillment = FulfillmentType.Delivery,
                OrderItems = [new() { ItemCategoryId = 7, Quantity = 1 }]
            });
        }
        fixture.Db.Orders.Add(new()
        {
            TargetDeliveryTime = day.AddHours(10), Fulfillment = FulfillmentType.Delivery,
            OrderItems = [new() { ItemCategoryId = 7, Quantity = 1 }]
        });
        await fixture.Db.SaveChangesAsync();

        var summary = await fixture.Capacity.GetDayAsync(DateOnly.FromDateTime(day), "CARMONA", default);
        Assert.Equal(ranges.Take(dayOfMonth == 25 ? 4 : 5), summary.Batches.Select(batch => batch.DepartureRangeLabel));
        foreach (var (time, batchNumber) in cases)
        {
            var batch = summary.Batches[batchNumber - 1];
            var evaluation = await fixture.Capacity.EvaluateAsync(day.Add(time), day.Add(time), FulfillmentType.Pickup,
                "CARMONA", "PEAK_B2", [new(7, 1)], null);
            Assert.Equal($"PEAK_B{batchNumber}", evaluation.BatchCode);
            Assert.Equal(batch.UsedPits, evaluation.CurrentPits);
            Assert.Equal(batch.DepartureRangeLabel, evaluation.DepartureRangeLabel);
            Assert.Equal(cases.Count(item => item.Batch == batchNumber) + (batchNumber == 2 ? 1 : 0), batch.UsedPits);
        }

        var targetFallback = await fixture.Capacity.EvaluateAsync(day.AddHours(10), null, FulfillmentType.Delivery,
            "CARMONA", null, [new(7, 1)], null);
        Assert.Equal("PEAK_B2", targetFallback.BatchCode);
        Assert.Equal(3, targetFallback.CurrentPits);
        Assert.Equal(day.AddHours(4.75), targetFallback.ComputedSalangTime);
    }

    [Fact]
    public async Task ExistingManualPolesSpanBoundariesWhileAutomaticPairingStaysInItsBucket()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var day = new DateTime(2099, 12, 31);
        var date = DateOnly.FromDateTime(day);
        var beforeCutoff = day.AddHours(10).AddMinutes(-1);
        var cutoff = day.AddHours(10);
        var salang = day.AddHours(7.25);
        var whole = PeakRoast(beforeCutoff, 4, 1, salang);
        var linkedBelly = PeakRoast(cutoff, 11, 1, salang);
        var lockedBellyA = PeakRoast(beforeCutoff, 11, 1, salang.AddMinutes(10));
        var lockedBellyB = PeakRoast(cutoff, 11, 1, salang.AddMinutes(10));
        var unlinkedA = PeakRoast(beforeCutoff, 11, 1, salang.AddMinutes(15));
        var unlinkedB = PeakRoast(cutoff, 11, 1, salang.AddMinutes(15));
        fixture.Db.Orders.AddRange(whole, linkedBelly, lockedBellyA, lockedBellyB, unlinkedA, unlinkedB);
        await fixture.Db.SaveChangesAsync();
        fixture.Db.PiggybackPoleLinks.Add(new()
        {
            ScheduleDate = date, HostOrderId = whole.Id, BellyOrderId = linkedBelly.Id,
            SyncedSalangTime = salang, SyncedTahiTime = salang.AddHours(-1), BellyPullOffTime = salang.AddHours(2)
        });
        fixture.Db.BellyPoleGroups.Add(new()
        {
            ScheduleDate = date, SyncedSalangTime = salang.AddMinutes(10), SyncedTahiTime = salang.AddMinutes(-20),
            Members = [new() { ScheduleDate = date, BellyOrderId = lockedBellyA.Id },
                new() { ScheduleDate = date, BellyOrderId = lockedBellyB.Id }]
        });
        await fixture.Db.SaveChangesAsync();

        var summary = await fixture.Capacity.GetDayAsync(date, "CARMONA", default);
        var sheet = await fixture.Scheduling.GetDailySheetsAsync(day);
        var lockedKey = Assert.Single(summary.Batches[0].LockedPoleItems!).GroupKey;
        var bellyKey = Assert.Single(summary.Batches[0].BellyPoleItems!).GroupKey;
        Assert.NotNull(lockedKey);
        Assert.NotNull(bellyKey);
        Assert.Equal(lockedKey, Assert.Single(summary.Batches[1].LockedPoleItems!).GroupKey);
        Assert.Equal(bellyKey, Assert.Single(summary.Batches[1].BellyPoleItems!).GroupKey);
        Assert.Equal(2, sheet.Items.Count(row => row.PiggybackLink?.GroupKey == lockedKey));
        Assert.Equal(2, sheet.Items.Count(row => row.BellyPoleGroup?.GroupKey == bellyKey));
        Assert.Equal(3, summary.Batches[0].UsedPits);
        Assert.Equal(1, summary.Batches[1].UsedPits);
        Assert.Equal(4, summary.PeakConcurrentPits);
        var evaluation = await fixture.Capacity.EvaluateAsync(cutoff, cutoff, FulfillmentType.Pickup,
            "CARMONA", null, [new(7, 1)], null);
        Assert.Equal(1, evaluation.CurrentPits);
        Assert.Equal(2, evaluation.ProjectedPits);
    }

    [Fact]
    public async Task PeakCrossWaveManualPairingPairsBatch3BellyOntoBatch4HostWithoutDoubleCounting()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var day = new DateTime(2026, 12, 31);
        var date = DateOnly.FromDateTime(day);
        var salang = day.AddHours(13.5); // 01:30 PM
        var batch3Belly = PeakRoast(day.AddHours(16), 12, 1, salang); // 4:00 PM Dep (Batch 3), Belly 4kg
        batch3Belly.OrderReference = "120326-001";
        batch3Belly.CustomerName = "Angel Vallescas";
        var batch4Host = PeakRoast(day.AddHours(17), 4, 1, salang); // 5:00 PM Dep (Batch 4), M Whole
        batch4Host.OrderReference = "110526-011";
        batch4Host.CustomerName = "Jeffrey Silvela";
        fixture.Db.Orders.AddRange(batch3Belly, batch4Host);
        await fixture.Db.SaveChangesAsync();

        var beforeSheet = await fixture.Scheduling.GetDailySheetsAsync(day);
        var bellyRow = Assert.Single(beforeSheet.Items, row => row.IsBelly && row.OrderId == batch3Belly.Id);
        var hostRow = Assert.Single(beforeSheet.Items, row => !row.IsBelly && row.OrderId == batch4Host.Id);
        var candidate = Assert.Single(bellyRow.PiggybackCandidates!);
        Assert.Equal(batch4Host.Id, candidate.HostOrderId);
        Assert.Equal("HostExact", candidate.MatchType);
        Assert.Equal(0, candidate.HostShiftMinutes);
        Assert.Equal(0, candidate.BellyShiftMinutes);

        var created = await fixture.Scheduling.CreatePiggybackPoleLinkAsync(new CreatePiggybackPoleLinkRequest(
            date,
            batch4Host.Id,
            1,
            batch3Belly.Id,
            1,
            hostRow.Id,
            bellyRow.Id));
        Assert.Equal("HostExact", created.MatchType);
        Assert.Equal(0, created.HostShiftMinutes);
        Assert.Equal(0, created.BellyShiftMinutes);
        Assert.Equal(salang, created.SyncedSalangTime);

        var summary = await fixture.Capacity.GetDayAsync(date, "CARMONA", default);
        var afterSheet = await fixture.Scheduling.GetDailySheetsAsync(day);
        var lockedBatch3 = Assert.Single(summary.Batches[2].LockedPoleItems!);
        var lockedBatch4 = Assert.Single(summary.Batches[3].LockedPoleItems!);
        Assert.NotNull(lockedBatch3.GroupKey);
        Assert.Equal(lockedBatch3.GroupKey, lockedBatch4.GroupKey);
        Assert.Equal("POLE A", lockedBatch3.PoleLabel);
        Assert.Equal(lockedBatch3.PoleLabel, lockedBatch4.PoleLabel);
        Assert.Equal(2, afterSheet.Items.Count(row => row.PiggybackLink?.GroupKey == lockedBatch3.GroupKey));
        Assert.All(afterSheet.Items, row => Assert.Equal("POLE A", row.PiggybackLink?.PoleLabel));

        // 0 extra pits in Batch 3 (Belly's wave), 1 shared pit in Batch 4 (Host's wave)
        Assert.Equal(0, summary.Batches[2].UsedPits);
        Assert.Equal(1, summary.Batches[2].PiggybackedBellies);
        Assert.Equal(1, summary.Batches[3].UsedPits);
        Assert.Equal(summary.TotalZeroPitBellySlots, summary.Batches.Sum(wave => wave.ZeroPitBellySlots));

        var evalBatch3 = await fixture.Capacity.EvaluateAsync(day.AddHours(16), day.AddHours(16),
            FulfillmentType.Pickup, "CARMONA", null, [new(4, 1)], null);
        Assert.Equal("PEAK_B3", evalBatch3.BatchCode);
        Assert.Equal(0, evalBatch3.CurrentPits);
        Assert.Equal(1, evalBatch3.ProjectedPits);

        var evalBatch4 = await fixture.Capacity.EvaluateAsync(day.AddHours(17), day.AddHours(17),
            FulfillmentType.Pickup, "CARMONA", null, [new(4, 1)], null);
        Assert.Equal("PEAK_B4", evalBatch4.BatchCode);
        Assert.Equal(1, evalBatch4.CurrentPits);
        Assert.Equal(2, evalBatch4.ProjectedPits);
    }

    [Fact]
    public async Task PeakMultiBellySameOrderKeepsSecondBellyPairableWhenFirstIsLockedOrOptedOut()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var day = new DateTime(2026, 12, 31);
        var date = DateOnly.FromDateTime(day);
        var multiBelly = PeakRoast(day.AddHours(16), 12, 2, day.AddHours(13.5)); // 2x Belly 4kg, 4:00 PM Dep (Batch 3)
        multiBelly.OrderReference = "120326-001";
        multiBelly.CustomerName = "Angel Vallescas";
        var batch3Host = PeakRoast(day.AddHours(16.75), 4, 1, day.AddHours(13.25)); // 4:45 PM Dep (Batch 3), 1:15 PM Salang
        batch3Host.OrderReference = "112526-004";
        batch3Host.CustomerName = "Junalyn A Vallina";
        var batch4Host = PeakRoast(day.AddHours(17), 4, 1, day.AddHours(13.5)); // 5:00 PM Dep (Batch 4), 1:30 PM Salang
        batch4Host.OrderReference = "110526-011";
        batch4Host.CustomerName = "Jeffrey Silvela";
        fixture.Db.Orders.AddRange(multiBelly, batch3Host, batch4Host);
        await fixture.Db.SaveChangesAsync();

        var initialSheet = await fixture.Scheduling.GetDailySheetsAsync(day);
        var belly1 = initialSheet.Items.Single(row => row.OrderId == multiBelly.Id && row.OrderUnitIndex == 1);
        var belly2 = initialSheet.Items.Single(row => row.OrderId == multiBelly.Id && row.OrderUnitIndex == 2);
        var host3 = initialSheet.Items.Single(row => row.OrderId == batch3Host.Id);
        var host4 = initialSheet.Items.Single(row => row.OrderId == batch4Host.Id);

        // Lock Belly 1/2 onto Batch 3 Host
        await fixture.Scheduling.CreatePiggybackPoleLinkAsync(new CreatePiggybackPoleLinkRequest(
            date,
            batch3Host.Id,
            1,
            multiBelly.Id,
            1,
            host3.Id,
            belly1.Id));

        // Opt Belly 2/2 out of auto-grouping too — it must still expose Batch 4 Host
        await fixture.Scheduling.SetBellyAutoGroupOptOutAsync(new SetBellyAutoGroupOptOutRequest(
            date,
            multiBelly.Id,
            2,
            true,
            belly2.Id));

        var midSheet = await fixture.Scheduling.GetDailySheetsAsync(day);
        var belly1After = midSheet.Items.Single(row => row.OrderId == multiBelly.Id && row.OrderUnitIndex == 1);
        var belly2After = midSheet.Items.Single(row => row.OrderId == multiBelly.Id && row.OrderUnitIndex == 2);
        Assert.NotNull(belly1After.PiggybackLink);
        Assert.Null(belly2After.PiggybackLink);
        Assert.True(belly2After.IsBellyAutoGroupOptedOut);
        var host4Candidate = Assert.Single(belly2After.PiggybackCandidates!);
        Assert.Equal(batch4Host.Id, host4Candidate.HostOrderId);
        Assert.Equal("HostExact", host4Candidate.MatchType);

        // Lock Belly 2/2 onto Batch 4 Host
        await fixture.Scheduling.CreatePiggybackPoleLinkAsync(new CreatePiggybackPoleLinkRequest(
            date,
            batch4Host.Id,
            1,
            multiBelly.Id,
            2,
            host4.Id,
            belly2.Id));

        var finalSummary = await fixture.Capacity.GetDayAsync(date, "CARMONA", default);
        var finalSheet = await fixture.Scheduling.GetDailySheetsAsync(day);
        var poleLabels = finalSheet.Items.Select(row => row.PiggybackLink?.PoleLabel).Where(label => label != null).Distinct().Order().ToList();
        Assert.Equal(new[] { "POLE A", "POLE B" }, poleLabels);
        Assert.Equal(1, finalSummary.Batches[2].UsedPits);
        Assert.Equal(1, finalSummary.Batches[3].UsedPits);
    }

    [Fact]
    public async Task PeakKitchenAndCapacityUseTheSameChronologicalPoleIdentitiesAcrossFiveWaves()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var day = new DateTime(2099, 12, 31);
        foreach (var (hour, index) in new[] { 7, 10, 14, 17, 20 }.Select((hour, index) => (hour, index)))
        {
            var departure = day.AddHours(hour);
            var salang = index == 0 ? day.AddHours(6) : departure.AddMinutes(-150);
            fixture.Db.Orders.Add(PeakRoast(departure, 11, 2, salang));
        }
        var earlyWhole = PeakRoast(day.AddHours(10), 7, 1, day.AddHours(5.75));
        fixture.Db.Orders.Add(earlyWhole);
        await fixture.Db.SaveChangesAsync();
        var summary = await fixture.Capacity.GetDayAsync(DateOnly.FromDateTime(day), "CARMONA", default);
        var sheet = await fixture.Scheduling.GetDailySheetsAsync(day);
        var poles = summary.Batches.SelectMany(wave => wave.BellyPoleItems!).OrderBy(pole => pole.SalangTime).ToList();
        Assert.Equal(new[] { "POLE A", "POLE B", "POLE C", "POLE D", "POLE E" }, poles.Select(pole => pole.PoleLabel));
        Assert.Equal(5, poles.Select(pole => pole.GroupKey).Distinct().Count());
        Assert.All(poles, pole => Assert.NotNull(pole.GroupKey));
        foreach (var pole in poles)
        {
            var rows = sheet.Items.Where(row => row.BellyPoleGroup?.GroupKey == pole.GroupKey).ToList();
            Assert.Equal(2, rows.Count);
            Assert.All(rows, row =>
            {
                Assert.Equal(pole.PoleLabel, row.BellyPoleGroup!.PoleLabel);
                Assert.Equal(pole.SalangTime, row.SalangStartTime);
            });
        }
        Assert.Equal(earlyWhole.Id, sheet.Items[0].OrderId);
        Assert.Equal(sheet.Items.Select(row => row.SalangStartTime).Order(), sheet.Items.Select(row => row.SalangStartTime));
        Assert.Equal(Enumerable.Range(1, sheet.Items.Count), sheet.Items.Select(row => row.Priority!.Value));
    }

    [Fact]
    public async Task PeakZeroPitTotalsOnlyCountBookableOpeningsAndStillAllowAFullWaveToShare()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var day = new DateTime(2099, 12, 31);
        fixture.Db.Orders.AddRange(
            PeakRoast(day.AddHours(11), 4, 14, day.AddHours(7.5)),
            PeakRoast(day.AddHours(14), 11, 2, day.AddHours(11.5)),
            PeakRoast(day.AddHours(17), 5, 14, day.AddHours(13.5)),
            PeakRoast(day.AddHours(17), 4, 1, day.AddHours(13.5)));
        await fixture.Db.SaveChangesAsync();
        var summary = await fixture.Capacity.GetDayAsync(DateOnly.FromDateTime(day), "CARMONA", default);
        var openings = summary.ZeroPitBellyOpenings!;
        Assert.Equal(summary.TotalZeroPitBellySlots, summary.Batches.Sum(wave => wave.ZeroPitBellySlots));
        Assert.Equal(summary.TotalZeroPitBellySlots, openings.Sum(opening => opening.AvailableCount));
        Assert.Equal(15, summary.Batches[3].UsedPits);
        Assert.Equal(0, summary.Batches[3].ZeroPitBellySlots);
        Assert.DoesNotContain(openings, opening => opening.WaveBatchCode == "PEAK_B4");
        Assert.Equal(14, summary.Batches[1].UsedPits);
        Assert.True(summary.Batches[1].ZeroPitBellySlots > 0);
        Assert.True(summary.Batches[2].ZeroPitBellySlots > 0);
        foreach (var departure in openings.Where(opening => opening.Supports2To4Kg)
                     .SelectMany(opening => new[] { opening.DepartureStart2To4Kg, opening.DepartureEnd2To4Kg }).Distinct())
        {
            var evaluation = await fixture.Capacity.EvaluateAsync(departure, departure, FulfillmentType.Pickup,
                "CARMONA", null, [new(11, 1)], null);
            Assert.True(evaluation.IsZeroPitBellyFit);
            Assert.False(evaluation.RequiresOwnerOverride);
        }
        var overcap = await fixture.Capacity.EvaluateAsync(day.AddHours(17), day.AddHours(17), FulfillmentType.Pickup,
            "CARMONA", null, [new(11, 1)], null);
        Assert.False(overcap.IsZeroPitBellyFit);
        Assert.True(overcap.RequiresOwnerOverride);
    }

    private static Order PeakRoast(DateTime departure, int categoryId, int quantity, DateTime salang) => new()
    {
        TargetDeliveryTime = departure,
        RiderDepartureTime = departure,
        OrderItems = [new()
        {
            ItemCategoryId = categoryId,
            Quantity = quantity,
            OrderItemSchedules = Enumerable.Range(1, quantity).Select(index => new OrderItemSchedule
            {
                UnitIndex = index, UnitTotal = quantity, TargetDeliveryTime = departure,
                SalangStartTime = salang, TahiStartTime = salang.AddMinutes(-30),
                PackagingStartTime = departure.AddMinutes(-30), IsManualOverride = true
            }).ToList()
        }]
    };

    [Fact]
    public async Task RestoringMissingRoastWithMultipleNewExtrasCreatesSeparateLinesSchedulesAndReservation()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var date = new DateTime(2099, 12, 11, 18, 0, 0);
        var order = new Order
        {
            CustomerName = "Company", OrderReference = "test-restore", Price = 12700, GrandTotal = 12950,
            AddOns = "1x Bopis, 1x Shanghai", Discount = 520, DeliveryFee = 250, Downpayment = 1000,
            TargetDeliveryTime = date, RiderDepartureTime = date.AddHours(-1), Fulfillment = FulfillmentType.Delivery,
            DeliveryAddress = "Carmona", OrderItems = [new() { ItemCategoryId = 23, Quantity = 1, Price = 400, TotalPrice = 400 }]
        };
        fixture.Db.Orders.Add(order);
        await fixture.Db.SaveChangesAsync();
        var shanghai = Assert.Single(order.OrderItems);
        fixture.Db.InventoryReservations.Add(new()
        {
            OrderId = order.Id, ItemCategoryId = 20, ReservationDate = date, Status = ReservationStatus.Committed
        });
        await fixture.Db.SaveChangesAsync();
        fixture.Db.ChangeTracker.Clear();

        Assert.True((await fixture.Orders.GetOrderDetailsAsync(order.Id))!.RequiresRoastItemReview);
        var request = new UpdateOrderDto
        {
            CustomerName = order.CustomerName, TargetDeliveryTime = date, RiderDepartureTime = date.AddHours(-1),
            Fulfillment = order.Fulfillment, DeliveryAddress = order.DeliveryAddress,
            Price = 0, GrandTotal = 250, Discount = 520, DeliveryFee = 250, Downpayment = 1000,
            AddOns = order.AddOns, IsNonLechonOnly = false,
            Items = [new() { ItemCategoryId = 4, Quantity = 1 }, new() { ItemCategoryId = 22, Quantity = 1 },
                new() { Id = shanghai.Id, ItemCategoryId = 23, Quantity = 1 }]
        };
        await fixture.Orders.UpdateOrderAsync(order.Id, request);
        fixture.Db.ChangeTracker.Clear();
        var restored = (await fixture.Orders.GetOrderDetailsAsync(order.Id))!;
        Assert.Equal(new[] { 4, 22, 23 }, restored.OrderItems.Select(item => item.ItemCategoryId).Order());
        Assert.False(restored.RequiresRoastItemReview);
        Assert.Equal(12700m, restored.Price);
        Assert.Equal(12950m, restored.GrandTotal);
        Assert.Equal(11950m, restored.BalanceDue);
        Assert.Equal(4, (await fixture.Db.InventoryReservations.SingleAsync(r => !r.IsCancelled)).ItemCategoryId);
        Assert.Equal(date.AddHours(-4.5), (await fixture.Db.OrderItemSchedules.SingleAsync()).SalangStartTime);
        var row = Assert.Single((await fixture.Scheduling.GetDailySheetsAsync(date)).Items);
        Assert.False(row.IsNonLechon);
        Assert.Equal("M", row.Size);

        var roast = restored.OrderItems.Single(item => item.ItemCategoryId == 4);
        request.Items = [new() { Id = roast.Id, ItemCategoryId = 4, Quantity = 2 },
            new() { Id = shanghai.Id, ItemCategoryId = 23, Quantity = 1 }];
        request.Price = 25400;
        request.GrandTotal = 25650;
        await fixture.Orders.UpdateOrderAsync(order.Id, request);
        Assert.Equal(2, await fixture.Db.InventoryReservations.CountAsync(r => !r.IsCancelled));
        Assert.Equal(2, await fixture.Db.OrderItemSchedules.CountAsync());

        request.Items = [new() { Id = shanghai.Id, ItemCategoryId = 23, Quantity = 1 }];
        request.IsNonLechonOnly = true;
        request.Price = 400;
        request.Discount = 0;
        request.GrandTotal = 650;
        request.AddOns = "1x Shanghai";
        await fixture.Orders.UpdateOrderAsync(order.Id, request);
        Assert.Empty(await fixture.Db.OrderItemSchedules.ToListAsync());
        Assert.Empty(await fixture.Db.InventoryReservations.Where(r => !r.IsCancelled).ToListAsync());
        Assert.True(Assert.Single((await fixture.Scheduling.GetDailySheetsAsync(date)).Items).IsNonLechon);
    }

    [Theory]
    [InlineData(24, 5)]
    [InlineData(25, 4)]
    [InlineData(31, 5)]
    public async Task PeakWaveBucketsIgnorePhysicalOverlap(int day, int waveCount)
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var date = new DateTime(2099, 12, day);
        fixture.Db.Orders.Add(new Order
        {
            TargetDeliveryTime = date.AddHours(9), RiderDepartureTime = date.AddHours(8.5),
            KitchenBatchCode = "PEAK_B2", OrderItems = [new() { ItemCategoryId = 4, Quantity = 14 }]
        });
        await fixture.Db.SaveChangesAsync();
        var result = await fixture.Capacity.EvaluateAsync(date.AddHours(10), date.AddHours(10), FulfillmentType.Pickup,
            "CARMONA", "PEAK_B1", [new(7, 14)], null);
        Assert.True(result.IsPeakWaveMode);
        Assert.Equal("PEAK_B2", result.BatchCode);
        Assert.Equal(14, result.MaxPits);
        Assert.Equal(14, result.ProjectedPits);
        Assert.Equal(0, result.CurrentPits);
        Assert.Equal(date.AddHours(5.75), result.ComputedSalangTime);
        Assert.False(result.RequiresOwnerOverride);
        Assert.Empty(result.CrossBatchCollisions);
        var fullWave = await fixture.Capacity.EvaluateAsync(date.AddHours(8.5), date.AddHours(8.5),
            FulfillmentType.Pickup, "CARMONA", null, [new(4, 1)], null);
        Assert.Equal(15, fullWave.ProjectedPits);
        Assert.True(fullWave.RequiresOwnerOverride);
        var early = await fixture.Capacity.EvaluateAsync(date.AddHours(5), date.AddHours(5),
            FulfillmentType.Pickup, "CARMONA", null, [new(7, 1)], null);
        Assert.True(early.ViolatesEarliestSalang);
        Assert.True(early.RequiresOwnerOverride);
        fixture.Db.Orders.AddRange(
            new Order { TargetDeliveryTime = date.AddHours(10), OrderItems = [new() { ItemCategoryId = 7, Quantity = 14 }] },
            new Order { TargetDeliveryTime = date.AddHours(10), IsDraft = true, OrderItems = [new() { ItemCategoryId = 4, Quantity = 5 }] });
        await fixture.Db.SaveChangesAsync();
        var summary = await fixture.Capacity.GetDayAsync(DateOnly.FromDateTime(date), "CARMONA", default);
        Assert.Equal(waveCount, summary.Batches.Count);
        Assert.Equal(14, summary.Batches[0].UsedPits);
        Assert.Equal(19, summary.Batches[1].UsedPits);
        Assert.Equal(0, summary.Batches[1].RemainingPits);
        Assert.Equal(33, summary.PeakConcurrentPits);
        Assert.All(summary.Batches, wave => Assert.Equal(14, wave.MaxPits));
    }

    [Theory]
    [InlineData(8, "Jumbo")]
    [InlineData(9, "S. Jumbo")]
    public async Task PeakSizeOverrideRequiresOwnerAndPreservesAnExistingBooking(int categoryId, string size)
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var target = new DateTime(2099, 12, 25, 14, 0, 0);
        var category = await fixture.Db.ItemCategories.FindAsync(categoryId);
        var request = new CreateOrderRequest
        {
            CustomerName = "Holiday pickup", TargetDeliveryTime = target, Fulfillment = FulfillmentType.Pickup,
            Price = category!.BasePrice, GrandTotal = category.BasePrice,
            CapacityOverrideApproved = true, CapacityOverrideReason = "Approved for customer",
            Items = [new() { ItemCategoryId = categoryId, Quantity = 1, Price = category.BasePrice }]
        };
        var denied = await Assert.ThrowsAsync<KitchenCapacityExceededException>(() => fixture.Orders.CreateOrderAsync(request));
        Assert.True(denied.Capacity.SizeCapBlocked);
        Assert.Equal("XXL", denied.Capacity.MaxAllowedPeakSize);
        Assert.Equal(size, Assert.Single(denied.Capacity.BlockedHeavyweightSizes!));
        fixture.SetRole("Owner");
        request.CapacityOverrideApproved = false;
        await Assert.ThrowsAsync<KitchenCapacityExceededException>(() => fixture.Orders.CreateOrderAsync(request));
        request.CapacityOverrideApproved = true;
        var booked = await fixture.Orders.CreateOrderAsync(request);
        Assert.Contains(await fixture.Db.OrderAuditLogs.ToListAsync(), entry =>
            entry.ActionType == "Owner Peak Size Cap Override" && entry.Changes.Contains(size));
        fixture.SetRole("Cashier");
        fixture.Db.ChangeTracker.Clear();
        var item = Assert.Single(booked.OrderItems);
        var edit = new UpdateOrderDto
        {
            TargetDeliveryTime = target, RiderDepartureTime = booked.RiderDepartureTime,
            Fulfillment = booked.Fulfillment, CustomerName = booked.CustomerName, Remarks = "New remarks",
            Price = booked.Price, GrandTotal = booked.GrandTotal,
            Items = [new() { Id = item.Id, ItemCategoryId = categoryId, Quantity = 1 }]
        };
        await fixture.Orders.UpdateOrderAsync(booked.Id, edit);
        edit.Items[0].Quantity++;
        await Assert.ThrowsAsync<KitchenCapacityExceededException>(() => fixture.Orders.UpdateOrderAsync(booked.Id, edit));
    }

    [Fact]
    public async Task CreatedDirectoryFiltersByManilaMidnightAndReturnsDraftsNewestFirst()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var utcStart = new DateTime(2026, 12, 9, 16, 0, 0, DateTimeKind.Utc);
        fixture.Db.Orders.AddRange(
            new Order { CustomerName = "Before", CreatedAt = utcStart.AddSeconds(-1) },
            new Order { CustomerName = "Tomorrow", CreatedAt = utcStart.AddDays(1) },
            new Order { CustomerName = "Booked future", CreatedAt = utcStart, AssistedByAdmin = "Cristel",
                CreatedBy = "cashier", TargetDeliveryTime = new DateTime(2026, 12, 31) },
            new Order { CustomerName = "Draft", CreatedAt = utcStart.AddHours(1), IsDraft = true },
            new Order { CustomerName = "Cancelled", CreatedAt = utcStart.AddHours(2), IsCancelled = true });
        await fixture.Db.SaveChangesAsync();
        var rows = await fixture.Orders.GetOrderDirectoryAsync(null, "created-date", new DateTime(2026, 12, 1), new(2026, 12, 10));
        Assert.Equal(new[] { "Draft", "Booked future" }, rows.Select(row => row.CustomerName));
        Assert.True(rows[0].IsDraft);
        Assert.Equal("Cristel", rows[1].AssistedByAdmin);
        Assert.Equal("cashier", rows[1].CreatedBy);
        Assert.Equal(DateTimeKind.Utc, rows[1].CreatedAt.Kind);
        Assert.Equal(utcStart, rows[1].CreatedAt);
    }

    [Fact]
    public async Task PeakOvenBranchSettingsRequireOwnerAndPreserveOmittedFields()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddSingleton(fixture.Db);
        builder.Services.AddSingleton(fixture.Capacity);
        builder.Services.AddSingleton<ISchedulingService>(fixture.Scheduling);
        builder.Services.AddSingleton(new SplitRiderService(fixture.Db));
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestRoleAuthentication>("Test", _ => { });
        builder.Services.AddStaffAuthorization();
        builder.Services.AddControllers().AddApplicationPart(typeof(KitchenCapacityController).Assembly);
        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var branch = await fixture.Db.KitchenBranches.SingleAsync();
        var url = $"/api/kitchen-capacity/branches/{branch.Id}";

        client.DefaultRequestHeaders.Add("Test-Role", "Cashier");
        var enabled = new KitchenBranchSettingsRequest
        {
            Code = branch.Code, Name = "Carmona", IsActive = true, IsDefault = true, PeakOvenEnabled = true, PeakOvenBellyCapacity = 12
        };
        Assert.Equal(HttpStatusCode.Forbidden, (await client.PutAsJsonAsync(url, enabled)).StatusCode);
        Assert.False(branch.PeakOvenEnabled);

        client.DefaultRequestHeaders.Remove("Test-Role");
        client.DefaultRequestHeaders.Add("Test-Role", "Owner");
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync(url, enabled)).StatusCode);
        Assert.True(branch.PeakOvenEnabled);
        Assert.Equal(12, branch.PeakOvenBellyCapacity);
        enabled.PeakOvenBellyCapacity = 51;
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PutAsJsonAsync(url, enabled)).StatusCode);
        enabled.PeakOvenEnabled = null;
        enabled.PeakOvenBellyCapacity = null;
        Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync(url, enabled)).StatusCode);
        Assert.True(branch.PeakOvenEnabled);
        Assert.Equal(12, branch.PeakOvenBellyCapacity);

        var date = new DateTime(2026, 12, 31, 14, 0, 0);
        var whole = PeakRoast(date, 7, 1, date.AddHours(-4));
        var regular = PeakRoast(date.AddDays(-1), 10, 1, date.AddDays(-1).AddMinutes(-150));
        fixture.Db.Orders.AddRange(whole, regular);
        await fixture.Db.SaveChangesAsync();
        foreach (var order in new[] { whole, regular })
        {
            var scheduleId = order.OrderItems[0].OrderItemSchedules[0].Id;
            var response = await client.PostAsJsonAsync($"/api/schedules/items/{scheduleId}/cooking-station", new CookingStationRequest("Oven"));
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        await app.StopAsync();
    }

    [Fact]
    public async Task Dec31OvenFillsOnlyAfterCharcoalAndPosBlocksWhenBothAreFull()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var branch = await fixture.Db.KitchenBranches.SingleAsync();
        branch.PeakOvenEnabled = true;
        var departure = new DateTime(2026, 12, 31, 14, 0, 0);
        var day = DateOnly.FromDateTime(departure);
        var whole = PeakRoast(departure, 7, 13, departure.AddHours(-4));
        fixture.Db.Orders.Add(whole);
        await fixture.Db.SaveChangesAsync();

        Task<KitchenCapacityEvaluation> Evaluate(int categoryId) => fixture.Capacity.EvaluateAsync(departure, departure,
            FulfillmentType.Pickup, "CARMONA", null, [new(categoryId, 1)], null);
        var charcoalFit = await Evaluate(10);
        Assert.Equal(14, charcoalFit.ProjectedPits);
        Assert.False(charcoalFit.IsPeakOvenFit);
        Assert.False(charcoalFit.RequiresOwnerOverride);

        whole.OrderItems[0].Quantity++;
        whole.OrderItems[0].OrderItemSchedules.Add(new OrderItemSchedule
        {
            UnitIndex = 14, UnitTotal = 14, TargetDeliveryTime = departure, SalangStartTime = departure.AddHours(-4),
            TahiStartTime = departure.AddHours(-5), PackagingStartTime = departure.AddMinutes(-30)
        });
        await fixture.Db.SaveChangesAsync();
        var wholeBlocked = await Evaluate(7);
        Assert.True(wholeBlocked.RequiresOwnerOverride);
        Assert.False(wholeBlocked.IsPeakOvenFit);

        for (var filled = 0; filled < 10; filled++)
        {
            var fit = await Evaluate(13);
            Assert.True(fit.IsPeakOvenFit);
            Assert.False(fit.RequiresOwnerOverride);
            Assert.Equal("2 PM", fit.PeakOvenWaveLabel);
            Assert.Equal(filled + 1, fit.PeakOvenUsedBellies);
            Assert.Equal(9 - filled, fit.PeakOvenRemainingBellies);
            Assert.Equal(14, fit.ProjectedPits);

            var belly = PeakRoast(departure, 13, 1, departure.AddMinutes(-165));
            belly.OrderItems[0].OrderItemSchedules[0].IsManualOverride = false;
            fixture.Db.Orders.Add(belly);
            await fixture.Db.SaveChangesAsync();
            var wave = (await fixture.Capacity.GetDayAsync(day, "CARMONA", default)).Batches[2];
            Assert.Equal(14, wave.UsedPits);
            Assert.Equal(filled + 1, wave.OvenUsedBellies);
            Assert.All(wave.OvenItems!, item => Assert.Equal("Belly 5kg", item.Size));
        }
        var overbook = await Evaluate(10);
        Assert.True(overbook.RequiresOwnerOverride);
        Assert.False(overbook.IsPeakOvenFit);
        var sheet = await fixture.Scheduling.GetDailySheetsAsync(departure);
        Assert.Equal(10, sheet.OvenItems.Count);
        Assert.All(sheet.OvenItems, row =>
        {
            Assert.Equal(departure.AddMinutes(-165), row.SalangStartTime);
            Assert.Equal(departure.AddMinutes(-225), row.TahiStartTime);
        });
        Assert.Equal(Enumerable.Range(1, 14), sheet.Items.Where(row => row.EffectiveCookingStation == "Charcoal")
            .Select(row => row.Priority!.Value));
        Assert.Equal(24, sheet.Items.Select(row => row.Id).Distinct().Count());
    }

    [Fact]
    public async Task StationSwapRestoresLockedHostAndKeepsUnifiedPrepAndRiderData()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        fixture.SetRole("Owner");
        (await fixture.Db.KitchenBranches.SingleAsync()).PeakOvenEnabled = true;
        var date = new DateTime(2026, 12, 31);
        var host = PeakRoast(date.AddHours(17), 4, 1, date.AddHours(14));
        var belly = PeakRoast(date.AddHours(16), 12, 1, date.AddHours(13.5));
        var regular = PeakRoast(date.AddDays(-1).AddHours(16), 12, 1, date.AddDays(-1).AddHours(13.5));
        fixture.Db.Orders.AddRange(host, belly, regular);
        await fixture.Db.SaveChangesAsync();
        var hostId = host.OrderItems[0].OrderItemSchedules[0].Id;
        var bellyId = belly.OrderItems[0].OrderItemSchedules[0].Id;
        var regularId = regular.OrderItems[0].OrderItemSchedules[0].Id;
        var link = await fixture.Scheduling.CreatePiggybackPoleLinkAsync(new(
            DateOnly.FromDateTime(date), host.Id, 1, belly.Id, 1, hostId, bellyId));
        var invalid = await Assert.ThrowsAsync<ArgumentException>(() => fixture.Scheduling.SetCookingStationAsync(hostId, new("Oven")));
        Assert.Equal("Only Lechon Belly items can be assigned to the Peak Oven.", invalid.Message);
        await Assert.ThrowsAsync<ArgumentException>(() => fixture.Scheduling.SetCookingStationAsync(regularId, new("Oven")));
        var prepBefore = await fixture.Scheduling.GetFreebiesPrepSheetAsync(date);

        await fixture.Scheduling.SetCookingStationAsync(bellyId, new("Oven"));
        Assert.False(await fixture.Db.PiggybackPoleLinks.AnyAsync());
        var roster = await fixture.Scheduling.GetDailySheetsAsync(date);
        Assert.Equal(bellyId, Assert.Single(roster.OvenItems).Id);
        Assert.Equal(link.OriginalHostSalangTime, Assert.Single(roster.Items, row => row.EffectiveCookingStation == "Charcoal").SalangStartTime);
        Assert.Equal(new[] { hostId, bellyId }.Order(), roster.Items.Select(row => row.Id).Order());
        Assert.Contains(await fixture.Db.OrderAuditLogs.ToListAsync(), entry =>
            entry.OrderId == belly.Id && entry.ActionType == "Cooking Station Updated");
        var prepAfter = await fixture.Scheduling.GetFreebiesPrepSheetAsync(date);
        Assert.Equal(prepBefore.Roster.Count, prepAfter.Roster.Count);
        Assert.Equal(prepBefore.Summary.Sarsa.Total, prepAfter.Summary.Sarsa.Total);

        await fixture.Scheduling.SetCookingStationAsync(bellyId, new("Charcoal"));
        Assert.Empty((await fixture.Scheduling.GetDailySheetsAsync(date)).OvenItems);
        Assert.Equal("Charcoal", (await fixture.Db.OrderItemSchedules.FindAsync(bellyId))!.CookingStationOverride);
        await fixture.Scheduling.SetCookingStationAsync(bellyId, new(null));
        Assert.Null((await fixture.Db.OrderItemSchedules.FindAsync(bellyId))!.CookingStationOverride);
    }

    [Fact]
    public async Task UnchangedPosBookingKeepsItsCrossWaveCharcoalLock()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        fixture.SetRole("Owner");
        (await fixture.Db.KitchenBranches.SingleAsync()).PeakOvenEnabled = true;
        var date = new DateTime(2026, 12, 31);
        var departure = date.AddHours(16);
        var salang = departure.AddMinutes(-150);
        var host = PeakRoast(date.AddHours(17), 4, 1, salang);
        var belly = PeakRoast(departure, 12, 1, salang);
        fixture.Db.Orders.AddRange(host, belly, PeakRoast(departure, 7, 14, departure.AddHours(-4)));
        await fixture.Db.SaveChangesAsync();
        var slot = belly.OrderItems[0];
        await fixture.Scheduling.CreatePiggybackPoleLinkAsync(new(DateOnly.FromDateTime(date),
            host.Id, 1, belly.Id, 1, host.OrderItems[0].OrderItemSchedules[0].Id, slot.OrderItemSchedules[0].Id));

        var projected = await fixture.Capacity.EvaluateAsync(departure, departure, FulfillmentType.Pickup,
            "CARMONA", null, [new(12, 1, OrderItemId: slot.Id)], belly.Id);
        Assert.Equal(14, projected.ProjectedPits);
        Assert.False(projected.IsPeakOvenFit);
        Assert.Equal(0, projected.PeakOvenUsedBellies);
        Assert.False(projected.RequiresOwnerOverride);
    }

    [Fact]
    public async Task NewYearsDayDeliveryAppearsInTheDec31OvenAndItsOwnRiderDate()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        fixture.SetRole("Owner");
        (await fixture.Db.KitchenBranches.SingleAsync()).PeakOvenEnabled = true;
        var date = new DateTime(2026, 12, 31);
        var departure = date.AddHours(22);
        var order = PeakRoast(departure, 10, 1, departure.AddMinutes(-150));
        order.TargetDeliveryTime = date.AddDays(1).AddHours(2);
        order.Fulfillment = FulfillmentType.Lalamove;
        order.OrderItems[0].OrderItemSchedules[0].TargetDeliveryTime = order.TargetDeliveryTime.Value;
        fixture.Db.Orders.Add(order);
        await fixture.Db.SaveChangesAsync();
        var scheduleId = order.OrderItems[0].OrderItemSchedules[0].Id;
        await fixture.Scheduling.SetCookingStationAsync(scheduleId, new("Oven"));

        var kitchenDate = await fixture.Scheduling.GetDailySheetsAsync(date);
        var targetDate = await fixture.Scheduling.GetDailySheetsAsync(date.AddDays(1));
        Assert.Equal(scheduleId, Assert.Single(kitchenDate.OvenItems).Id);
        Assert.Empty(kitchenDate.Items);
        Assert.Empty(targetDate.OvenItems);
        Assert.Equal(scheduleId, Assert.Single(targetDate.Items).Id);
    }

    [Fact]
    public async Task ConfirmedDepartureBeforeSalangIsIntentionalAndDoesNotSilentlyShiftTheCookDate()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        fixture.SetRole("Owner");
        var date = new DateTime(2026, 12, 31);
        var order = PeakRoast(date.AddHours(23), 12, 1, date.AddHours(21));
        fixture.Db.Orders.Add(order);
        await fixture.Db.SaveChangesAsync();

        var request = new OverrideScheduleRequest
        {
            UnitIndex = 1, DepartureTime = date.AddHours(2), SalangStartTime = date.AddHours(21),
            ConfirmDepartureBeforeSalang = false
        };
        var itemId = order.OrderItems[0].Id;
        await Assert.ThrowsAsync<ArgumentException>(() => fixture.Scheduling.OverrideScheduleItemAsync(itemId, request));
        request.ConfirmDepartureBeforeSalang = true;
        var updated = await fixture.Scheduling.OverrideScheduleItemAsync(itemId, request);
        Assert.Equal(date.AddHours(21), updated.SalangStartTime);
        Assert.Equal(date.AddHours(2), updated.OrderItem!.Order!.RiderDepartureTime);
    }

    [Theory]
    [InlineData(28, "Standard")]
    [InlineData(26, "Weekend")]
    public async Task OvenSettingsHaveNoEffectOutsidePeakWaves(int day, string mode)
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var branch = await fixture.Db.KitchenBranches.SingleAsync();
        branch.PeakOvenEnabled = true;
        var departure = new DateTime(2026, 12, day, 14, 0, 0);
        var belly = PeakRoast(departure, 10, 1, departure.AddMinutes(-150));
        belly.OrderItems[0].OrderItemSchedules[0].CookingStationOverride = "Oven";
        fixture.Db.Orders.Add(belly);
        await fixture.Db.SaveChangesAsync();

        var summary = await fixture.Capacity.GetDayAsync(DateOnly.FromDateTime(departure), "CARMONA", default);
        Assert.Equal(mode, summary.Mode);
        Assert.False(summary.IsPeakWaveMode);
        Assert.All(summary.Batches, wave => Assert.False(wave.PeakOvenEnabled));
        var roster = await fixture.Scheduling.GetDailySheetsAsync(departure);
        Assert.Empty(roster.OvenItems);
        Assert.Equal(1, Assert.Single(roster.Items).Priority);
    }

    [Theory]
    [InlineData(8, 8)]
    [InlineData(9, 9)]
    [InlineData(8, 9)]
    [InlineData(7, 7)]
    public async Task TwoWholeHeadsSupportOneBackupAcrossOrderAssignmentAndKitchenRows(int firstCategory, int secondCategory)
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var order = new Order
        {
            OrderReference = "TWO-HEADS", Fulfillment = FulfillmentType.Delivery, DeliveryFee = 500m,
            OrderItems = firstCategory == secondCategory
                ? [new() { ItemCategoryId = firstCategory, Quantity = 2, OrderItemSchedules = [new() { UnitIndex = 1, UnitTotal = 2 }, new() { UnitIndex = 2, UnitTotal = 2 }] }]
                : [new() { ItemCategoryId = firstCategory, Quantity = 1, OrderItemSchedules = [new() { UnitIndex = 1, UnitTotal = 1 }] },
                   new() { ItemCategoryId = secondCategory, Quantity = 1, OrderItemSchedules = [new() { UnitIndex = 1, UnitTotal = 1 }] }]
        };
        fixture.Db.Orders.Add(order);
        await fixture.Db.SaveChangesAsync();
        var riders = new SplitRiderService(fixture.Db);
        var heads = order.OrderItems.SelectMany(item => item.OrderItemSchedules).OrderBy(row => row.Id).ToArray();

        await riders.AssignOrderRidersAsync(order.Id, new() { RiderName = "Lead Rider" }, "Manager");
        Assert.Null(order.SupportRiderName);
        Assert.All(heads, head => Assert.Null(head.AssignedRiderName));
        await Assert.ThrowsAsync<ArgumentException>(() => riders.AssignOrderRidersAsync(order.Id,
            new() { SupportRiderName = "Backup Rider", SupportRiderHeads = 2 }, "Manager"));

        await riders.AssignHeadAsync(heads[1].Id, "Backup Rider", "Manager");
        Assert.Equal("Lead Rider", order.DeliveryTrip?.RiderName);
        Assert.Equal("Backup Rider", order.SupportRiderName);
        Assert.Equal(1, order.SupportRiderHeads);
        Assert.Equal(500m, order.SupportRiderFee);
        Assert.Null(heads[0].AssignedRiderName);
        Assert.Equal("Backup Rider", heads[1].AssignedRiderName);

        await riders.AssignHeadAsync(heads[1].Id, "Lead Rider", "Manager");
        Assert.Equal("Backup Rider", heads[0].AssignedRiderName);
        Assert.Null(heads[1].AssignedRiderName);
        await riders.AssignOrderRidersAsync(order.Id,
            new() { SupportRiderName = "Reserve Rider", SupportRiderHeads = 1, SupportRiderFee = 300m }, "Manager");
        Assert.Equal("Reserve Rider", order.SupportRiderName);
        Assert.Equal(1, order.SupportRiderHeads);
        Assert.Equal(300m, order.SupportRiderFee);
        Assert.Null(heads[0].AssignedRiderName);
        Assert.Equal("Reserve Rider", heads[1].AssignedRiderName);
    }

    [Fact]
    public async Task OrderEditsKeepSplitOnTwoWholeHeadsAndClearItOnOne()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var target = new DateTime(2099, 11, 26, 14, 0, 0);
        var order = await fixture.Orders.CreateOrderAsync(new CreateOrderRequest
        {
            CustomerName = "Two roast delivery", TargetDeliveryTime = target, Fulfillment = FulfillmentType.Delivery,
            DeliveryAddress = "Carmona", Price = 40000m, GrandTotal = 40500m, DeliveryFee = 500m,
            Items = [new() { ItemCategoryId = 8, Quantity = 2, Price = 20000m }]
        });
        var riders = new SplitRiderService(fixture.Db);
        await riders.AssignOrderRidersAsync(order.Id,
            new() { RiderName = "Lead Rider", SupportRiderName = "Backup Rider", SupportRiderHeads = 1 }, "Manager");
        var item = Assert.Single(order.OrderItems);
        var edit = new UpdateOrderDto
        {
            TargetDeliveryTime = target, RiderDepartureTime = order.RiderDepartureTime,
            Fulfillment = order.Fulfillment, CustomerName = order.CustomerName, DeliveryAddress = order.DeliveryAddress,
            Price = order.Price, GrandTotal = order.GrandTotal, DeliveryFee = order.DeliveryFee,
            Items = [new() { Id = item.Id, ItemCategoryId = 8, Quantity = 2 }]
        };
        fixture.Db.ChangeTracker.Clear();
        await fixture.Orders.UpdateOrderAsync(order.Id, edit);
        var latest = await fixture.Orders.GetOrderDetailsAsync(order.Id);
        Assert.Equal("Backup Rider", latest!.SupportRiderName);
        Assert.Equal(1, latest.SupportRiderHeads);

        edit.Items[0].Quantity = 1;
        await fixture.Orders.UpdateOrderAsync(order.Id, edit);
        Assert.Null((await fixture.Orders.GetOrderDetailsAsync(order.Id))!.SupportRiderName);
        await Assert.ThrowsAsync<ArgumentException>(() => riders.AssignOrderRidersAsync(order.Id,
            new() { SupportRiderName = "Backup Rider" }, "Manager"));
        var remainingHead = await fixture.Db.OrderItemSchedules.SingleAsync(row => row.OrderItem!.OrderId == order.Id);
        await Assert.ThrowsAsync<ArgumentException>(() => riders.AssignHeadAsync(remainingHead.Id, "Backup Rider", "Manager"));
    }

    [Fact]
    public async Task TwoHeadHopOneUsesOneCollectionAndKeepsOneLaborExpenseAcrossCustodyReversal()
    {
        await using var fixture = await TestDatabase.OpenAsync();
        var order = new Order
        {
            OrderReference = "TWO-HEAD-SPLIT", CustomerName = "Two roast delivery", Fulfillment = FulfillmentType.Delivery,
            TargetDeliveryTime = PhilippineTime.Today.AddHours(10), Price = 40000m, GrandTotal = 40500m,
            DeliveryFee = 500m, Downpayment = 1000m, OrderItems = [new() { ItemCategoryId = 9, Quantity = 2 }]
        };
        fixture.Db.Orders.Add(order);
        await fixture.Db.SaveChangesAsync();
        var riders = new SplitRiderService(fixture.Db);
        var logistics = new LogisticsService(fixture.Db, new SmsNotificationService(), new HttpContextAccessor(),
            new InventoryService(fixture.Db), riders);
        await riders.AssignOrderRidersAsync(order.Id, new()
        {
            RiderName = "Lead Rider", SupportRiderName = "Backup Rider", SupportRiderHeads = 1, SupportRiderFee = 450m
        }, "Manager");
        var drop = Assert.Single(await logistics.GetPendingSettlementDropsAsync());
        Assert.Equal(39500m, drop.TotalCollected);
        Assert.Equal(39000m, drop.ExpectedNetRemittance);
        Assert.Equal("Lead Rider", drop.RiderName);
        Assert.Equal("Backup Rider", drop.SupportRiderName);

        await CollectAsync(logExpense: false);
        Assert.Null(order.SupportRiderExpenseId);
        Assert.True(await logistics.RevertCustodyAsync(order.Id, "Counter Staff", false));
        await CollectAsync(logExpense: true);
        var expense = Assert.Single(await fixture.Db.Expenses.ToListAsync());
        Assert.Equal(order.SupportRiderExpenseId, expense.Id);
        Assert.Equal("Labor", expense.Category);
        Assert.Equal(450m, expense.TotalCost);

        Assert.True(await logistics.RevertCustodyAsync(order.Id, "Counter Staff", false));
        Assert.Null(order.HeldByStaffAmount);
        await CollectAsync(logExpense: true);
        Assert.Equal(expense.Id, Assert.Single(await fixture.Db.Expenses.ToListAsync()).Id);

        async Task CollectAsync(bool logExpense)
        {
            var session = await logistics.CreateQrSessionAsync(new() { OrderId = order.Id });
            Assert.Equal(39000m, session.ExpectedAmount);
            await Assert.ThrowsAsync<InvalidOperationException>(() => logistics.RiderSignQrSessionAsync(session.Token,
                new() { RiderName = "Backup Rider", RemittedAmount = 0m }));
            await logistics.RiderSignQrSessionAsync(session.Token, new() { RiderName = "Lead Rider", RemittedAmount = 39000m });
            await logistics.StaffValidateQrSessionAsync(session.Token, new() { LogSupportRiderExpense = logExpense }, "Counter Staff");
            Assert.Equal(39000m, order.HeldByStaffAmount);
            Assert.Equal("Lead Rider", order.RiderSignedBy);
        }
    }

    [Theory]
    [InlineData(AppRoles.Owner, true, true, true, true)]
    [InlineData(AppRoles.Admin, true, true, true, false)]
    [InlineData(AppRoles.Manager, true, true, false, false)]
    [InlineData(AppRoles.Cashier, true, false, false, false)]
    [InlineData(AppRoles.Accountant, false, false, false, true)]
    public async Task RoleMatrixEnforcesModulesAndPreservesPosLookups(
        string role, bool operations, bool dispatch, bool settings, bool expenses)
    {
        await using var fixture = await TestDatabase.OpenAsync();
        fixture.Db.Orders.Add(new Order
        {
            OrderReference = "ROLE-MATRIX-DP", Downpayment = 1000, DownpaymentMethod = "GCash"
        });
        await fixture.Db.SaveChangesAsync();
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddSingleton(fixture.Db);
        builder.Services.AddSingleton(fixture.Capacity);
        builder.Services.AddSingleton<ISchedulingService>(fixture.Scheduling);
        builder.Services.AddSingleton<IOrderService>(fixture.Orders);
        builder.Services.AddSingleton<IInventoryService, InventoryService>();
        builder.Services.AddSingleton<IDashboardService, DashboardService>();
        builder.Services.AddSingleton<ILogisticsService, LogisticsService>();
        builder.Services.AddSingleton<IUserService, UserService>();
        builder.Services.AddSingleton<ICmsService, CmsService>();
        builder.Services.AddSingleton<ICustomerService, CustomerService>();
        builder.Services.AddSingleton<IExpenseService, ExpenseService>();
        builder.Services.AddSingleton<IReportService, ReportService>();
        builder.Services.AddHttpClient();
        builder.Services.AddSingleton<IAiIntakeParserService, AiIntakeParserService>();
        builder.Services.AddSingleton<SalesAdminService>();
        builder.Services.AddSingleton<PaymentService>();
        builder.Services.AddSingleton<SplitRiderService>();
        builder.Services.AddSingleton<LechonSystem.Api.Interfaces.INotificationSender, SmsNotificationService>();
        builder.Services.AddHttpContextAccessor();
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestRoleAuthentication>("Test", _ => { });
        builder.Services.AddStaffAuthorization();
        builder.Services.AddControllers().AddApplicationPart(typeof(UsersController).Assembly);
        await using var app = builder.Build();
        app.UseAuthentication();
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();

        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        client.DefaultRequestHeaders.Add("Test-Role", role);
        async Task CheckGet(string path, bool allowed, HttpStatusCode allowedStatus = HttpStatusCode.OK)
        {
            using var response = await client.GetAsync(path);
            Assert.True(response.StatusCode == (allowed ? allowedStatus : HttpStatusCode.Forbidden),
                $"{role} GET {path} returned {response.StatusCode}");
        }

        foreach (var path in new[] { "/api/dashboard/order-calendar?year=2026&month=12",
            "/api/orders", "/api/cms/delivery-pricing", "/api/cms/sales-admins", "/api/promos",
            "/api/promos/for-date?date=2026-12-14", "/api/riders", "/api/inventory/categories",
            "/api/inventory/balances", "/api/kitchen-capacity/day?date=2026-12-14",
            "/api/kitchen-capacity/config",
            "/api/logistics/trips/pending-settlement", "/api/logistics/settlements/pickups",
            "/api/logistics/settlements/lalamove", "/api/logistics/downpayments" })
            await CheckGet(path, operations);
        await CheckGet("/api/customers/lookup?phone=09170000001", operations, HttpStatusCode.NoContent);

        foreach (var path in new[] { "/api/logistics/unassigned", "/api/logistics/today",
            "/api/schedules/daily-sheets?date=2026-12-14", "/api/inventory/transactions", "/api/inventory/butcher-plan" })
            await CheckGet(path, dispatch);
        var expectedMissing = dispatch ? HttpStatusCode.NotFound : HttpStatusCode.Forbidden;
        Assert.Equal(expectedMissing, (await client.PutAsJsonAsync("/api/orders/999999/riders", new { riderName = "Lead Rider" })).StatusCode);
        Assert.Equal(expectedMissing, (await client.PatchAsJsonAsync("/api/schedules/999999", new { assignedRiderName = "Backup Rider" })).StatusCode);

        if (!dispatch)
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/inventory/transactions", new { })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/logistics/assign-rider", new { })).StatusCode);
        }
        if (!settings)
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PutAsJsonAsync("/api/cms/delivery-pricing", new { })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PutAsJsonAsync("/api/kitchen-capacity/branches/1", new { })).StatusCode);
        }

        await CheckGet("/api/users", settings);
        await CheckGet("/api/reports/admin-performance?startDate=2026-12-01&endDate=2026-12-14", role == AppRoles.Owner);
        await CheckGet("/api/logistics/downpayments/unverified-digital-status", role == AppRoles.Owner);
        await CheckGet("/api/expenses/summary?year=2026&month=12", expenses);

        using var evaluation = await client.PostAsJsonAsync("/api/kitchen-capacity/evaluate", new
        {
            date = "2026-12-14", targetTime = "10:00", fulfillment = 0,
            branchCode = "CARMONA", items = new[] { new { itemCategoryId = 1, quantity = 1 } }
        });
        Assert.Equal(operations ? HttpStatusCode.OK : HttpStatusCode.Forbidden, evaluation.StatusCode);

        if (operations)
        {
            foreach (var path in new[] { "/api/logistics/trips/pending-settlement", "/api/logistics/settlements/pickups",
                "/api/logistics/settlements/lalamove" })
            {
                var entries = await client.GetFromJsonAsync<JsonElement>(path);
                Assert.Equal(JsonValueKind.Array, entries.ValueKind);
            }

            var deposits = await client.GetFromJsonAsync<JsonElement>("/api/logistics/downpayments");
            var deposit = Assert.Single(deposits.EnumerateArray());
            Assert.Equal("ROLE-MATRIX-DP", deposit.GetProperty("orderReference").GetString());
            Assert.Equal(1000m, deposit.GetProperty("downpaymentAmount").GetDecimal());
            foreach (var aggregate in new[] { "physicalCashInDrawer", "pendingDigitalTotal", "uncollectedBalanceTotal",
                "unremittedCashTotal", "unverifiedDigitalTotal", "remittedTotal" })
                Assert.False(deposit.TryGetProperty(aggregate, out _));
        }
        if (role == AppRoles.Accountant)
        {
            var summary = await client.GetFromJsonAsync<JsonElement>("/api/expenses/summary?year=2026&month=12");
            foreach (var key in new[] { "grossRevenue", "netFoodRevenue", "deliveryFeeRevenue", "grossProfit", "operatingNetProfit" })
                Assert.Equal(JsonValueKind.Null, summary.GetProperty(key).ValueKind);
        }

        if (role != AppRoles.Owner)
        {
            foreach (var path in new[] { "/api/orders/1/confirm-owner", "/api/orders/1/payments/1/void",
                "/api/logistics/settlements/orders/1/verify-digital", "/api/logistics/downpayments/1/toggle-remittance",
                "/api/logistics/settlements/qr-session/test-token/owner-approve" })
                Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync(path, new { })).StatusCode);

            Assert.Equal(HttpStatusCode.Forbidden,
                (await client.PostAsJsonAsync("/api/schedules/items/1/cooking-station", new CookingStationRequest("Oven", true))).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden,
                (await client.PatchAsJsonAsync("/api/orders/1/renegotiate/agree", new { })).StatusCode);
        }

        if (role == AppRoles.Admin)
        {
            var owner = await fixture.Db.Users.FirstAsync(user => user.Role == AppRoles.Owner);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/users", new
            {
                username = "newowner", fullName = "New Owner", password = "test-pass", role = AppRoles.Owner
            })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden,
                (await client.PutAsJsonAsync($"/api/users/{owner.Id}/password", new { newPassword = "test-pass" })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden,
                (await client.PutAsJsonAsync($"/api/users/{owner.Id}", new { fullName = "Other", role = AppRoles.Admin })).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden,
                (await client.PatchAsJsonAsync($"/api/users/{owner.Id}/status", new { isActive = false })).StatusCode);
            foreach (var staffRole in new[] { AppRoles.Cashier, AppRoles.Manager })
            {
                var created = await client.PostAsJsonAsync("/api/users", new
                {
                    username = "test" + staffRole.ToLowerInvariant(), fullName = "Test Staff", password = "test-pass", role = staffRole
                });
                Assert.Equal(HttpStatusCode.Created, created.StatusCode);
                var staff = (await created.Content.ReadFromJsonAsync<UserListItemDto>())!;
                Assert.Equal(staffRole, staff.Role);
                Assert.Equal(HttpStatusCode.OK,
                    (await client.PutAsJsonAsync($"/api/users/{staff.Id}/password", new { newPassword = "different-pass" })).StatusCode);
                Assert.Equal(HttpStatusCode.Forbidden,
                    (await client.PutAsJsonAsync($"/api/users/{staff.Id}", new { fullName = "Test Staff", role = AppRoles.Owner })).StatusCode);
            }
        }
    }

    private sealed class TestRoleAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger, UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var role = Request.Headers["Test-Role"].ToString();
            var principal = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Role, role)], Scheme.Name));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name)));
        }
    }

    private sealed class TestDatabase : IAsyncDisposable
    {
        private readonly SqliteConnection _connection;
        private readonly HttpContextAccessor _http = new();
        public LechonDbContext Db { get; }
        public KitchenCapacityService Capacity { get; }
        public SchedulingService Scheduling { get; }
        public OrderService Orders { get; }

        private TestDatabase(SqliteConnection connection, IInterceptor[] interceptors)
        {
            _connection = connection;
            Db = new ZeroPitBellyMaximizerTests.TestSqliteDbContext(new DbContextOptionsBuilder<LechonDbContext>()
                .UseSqlite(connection).AddInterceptors(interceptors).Options);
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

        public static async Task<TestDatabase> OpenAsync(params IInterceptor[] interceptors)
        {
            var connection = new SqliteConnection("Data Source=:memory:");
            await connection.OpenAsync();
            var fixture = new TestDatabase(connection, interceptors);
            await fixture.Db.Database.EnsureCreatedAsync();
            fixture.Db.KitchenBranches.Add(new() { Code = "CARMONA", TotalPits = 14, IsActive = true, IsDefault = true });
            fixture.Db.ItemCategories.AddRange(
                new ItemCategory { Id = 22, Name = "Bopis", BasePrice = 120, IsActive = true },
                new ItemCategory { Id = 23, Name = "Shanghai", BasePrice = 400, IsActive = true });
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
