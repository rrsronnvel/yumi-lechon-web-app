using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Security.Claims;
using System.Threading.Tasks;
using LechonSystem.Api.Common;
using LechonSystem.Api.Controllers;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Interfaces;
using LechonSystem.Api.Models;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace LechonSystem.Api.Tests;

public class LiveFloorTests
{
    private static readonly DateTime TestDate = new(2026, 12, 20, 0, 0, 0, DateTimeKind.Unspecified);

    private static DateTime At(int hour, int minute = 0) => TestDate.AddHours(hour).AddMinutes(minute);

    private sealed class StubNotificationSender : INotificationSender
    {
        public Task<bool> SendMessageAsync(string phoneNumber, string message) => Task.FromResult(true);
    }

    private sealed class StubInventoryService : IInventoryService
    {
        public Task ReleaseReservationAsync(int orderId) => Task.CompletedTask;
        public Task CreatePendingReservationAsync(int orderId, int itemCategoryId, DateTime reservationDate, bool isTrustedCustomer, decimal downpayment, int quantity = 1) => Task.CompletedTask;
        public Task LogTransactionAsync(int itemCategoryId, int quantity, TransactionType type, int? referenceId = null, string? reason = null) => Task.CompletedTask;
        public Task<int> GetAvailableStockAsync(int itemCategoryId, DateTime date) => Task.FromResult(10);
        public Task<List<InventoryTransactionDto>> GetTransactionLedgerAsync() => Task.FromResult(new List<InventoryTransactionDto>());
        public Task<IEnumerable<InventoryBalanceDto>> GetInventoryBalancesAsync() => Task.FromResult<IEnumerable<InventoryBalanceDto>>([]);
        public Task<IEnumerable<InventoryBalanceDto>> GetLiveBalancesAsync() => Task.FromResult<IEnumerable<InventoryBalanceDto>>([]);
        public Task<bool> DeductOrderStockIfCompletedAsync(int orderId, string actor) => Task.FromResult(false);
        public Task<ButcherPlanResponseDto> GetButcherPlanAsync(DateTime? startDate, DateTime? endDate) => throw new NotImplementedException();
        public Task<ReceiveStockResponseDto> ReceiveStockAsync(ReceiveStockRequest request) => throw new NotImplementedException();
    }

    private sealed class TestSqliteDbContext(DbContextOptions<LechonDbContext> options) : LechonDbContext(options)
    {
        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);
            foreach (var entity in modelBuilder.Model.GetEntityTypes())
            {
                foreach (var prop in entity.GetProperties())
                {
                    var columnType = prop.GetColumnType();
                    if (!string.IsNullOrEmpty(columnType) &&
                        columnType.Contains("max", StringComparison.OrdinalIgnoreCase))
                    {
                        prop.SetColumnType("TEXT");
                    }
                }
            }
        }
    }

    private sealed class TestFixture : IAsyncDisposable
    {
        private readonly SqliteConnection _connection;
        public LechonDbContext Context { get; }
        public SchedulingService Scheduling { get; }
        public LiveFloorService LiveFloor { get; }
        public LogisticsService Logistics { get; }

        private TestFixture(SqliteConnection connection, LechonDbContext context, SchedulingService scheduling, LiveFloorService liveFloor, LogisticsService logistics)
        {
            _connection = connection;
            Context = context;
            Scheduling = scheduling;
            LiveFloor = liveFloor;
            Logistics = logistics;
        }

        public static async Task<TestFixture> CreateAsync()
        {
            var connection = new SqliteConnection("DataSource=:memory:");
            await connection.OpenAsync();

            var options = new DbContextOptionsBuilder<LechonDbContext>()
                .UseSqlite(connection)
                .Options;
            var context = new TestSqliteDbContext(options);
            await context.Database.EnsureCreatedAsync();

            if (!await context.KitchenBranches.AnyAsync(b => b.Code == "CARMONA"))
            {
                context.KitchenBranches.Add(new KitchenBranch
                {
                    Code = "CARMONA",
                    Name = "Carmona Main Kitchen",
                    TotalPits = 14,
                    SafeBelliesPerPit = 3,
                    MaxSqueezeBelliesPerPit = 4,
                    AllowBellyPiggybackOnSmallMedium = true,
                    EarliestSalangTime = "03:00",
                    IsActive = true,
                    IsDefault = true,
                    PeakOvenEnabled = true,
                    PeakOvenBellyCapacity = 10
                });
                await context.SaveChangesAsync();
            }

            var httpContextAccessor = new HttpContextAccessor
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                    [
                        new Claim(ClaimTypes.Name, "owner"),
                        new Claim(ClaimTypes.Role, AppRoles.Owner)
                    ], "Test"))
                }
            };

            var capacity = new KitchenCapacityService(context);
            var inventory = new StubInventoryService();
            var splitRiders = new SplitRiderService(context);
            var scheduling = new SchedulingService(context, httpContextAccessor, inventory, splitRiders, capacity);
            var liveFloor = new LiveFloorService(context, scheduling);
            var logistics = new LogisticsService(context, new StubNotificationSender(), httpContextAccessor, inventory, splitRiders);
            return new TestFixture(connection, context, scheduling, liveFloor, logistics);
        }

        public async Task<(Order Order, OrderItemSchedule Schedule)> SeedRoastOrderAsync(
            string customerName,
            int categoryId,
            DateTime departureTime,
            int cookMinutes,
            FulfillmentType fulfillment = FulfillmentType.Delivery,
            decimal price = 12700m,
            decimal downpayment = 2000m)
        {
            var order = new Order
            {
                OrderReference = $"ORD-{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}",
                CustomerName = customerName,
                ContactNumber = "09170000000",
                DeliveryAddress = fulfillment == FulfillmentType.Pickup ? "Store Pickup" : "Carmona, Cavite",
                KitchenBranch = "CARMONA",
                Fulfillment = fulfillment,
                TargetDeliveryTime = departureTime.AddMinutes(30),
                RiderDepartureTime = departureTime,
                Price = price,
                GrandTotal = price,
                Downpayment = downpayment,
                IsDraft = false,
                IsCancelled = false,
                IsTimeTbd = false,
                Source = "FB Page"
            };
            Context.Orders.Add(order);
            await Context.SaveChangesAsync();

            var item = new OrderItem
            {
                OrderId = order.Id,
                ItemCategoryId = categoryId,
                Quantity = 1,
                TotalPrice = price
            };
            Context.OrderItems.Add(item);
            await Context.SaveChangesAsync();

            var packaging = departureTime.AddMinutes(-30);
            var salang = packaging.AddMinutes(-cookMinutes);
            var tahi = salang.AddMinutes(categoryId >= 10 ? -30 : -60);

            var schedule = new OrderItemSchedule
            {
                OrderItemId = item.Id,
                UnitIndex = 1,
                UnitTotal = 1,
                TargetDeliveryTime = departureTime,
                PackagingStartTime = packaging,
                SalangStartTime = salang,
                TahiStartTime = tahi,
                FloorStage = LiveFloorStages.Queued
            };
            Context.OrderItemSchedules.Add(schedule);
            await Context.SaveChangesAsync();

            return (order, schedule);
        }

        public async ValueTask DisposeAsync()
        {
            await Context.DisposeAsync();
            await _connection.DisposeAsync();
        }
    }

    [Fact]
    public async Task LockTags_FreezesPNumbersAcrossScheduleEdits_AndAssignsR1ToNewRushOrder()
    {
        await using var fx = await TestFixture.CreateAsync();
        var (_, s1) = await fx.SeedRoastOrderAsync("Juan Dela Cruz", 4, At(11, 0), 180);
        var (_, s2) = await fx.SeedRoastOrderAsync("Maria Santos", 4, At(12, 0), 180);

        // Lock P1, P2
        var locked = await fx.LiveFloor.LockTagsAsync(DateOnly.FromDateTime(TestDate), "CARMONA", "owner");
        Assert.True(locked.IsTagLocked);
        Assert.Equal("P1", locked.Items.Single(i => i.ScheduleId == s1.Id).TagCode);
        Assert.Equal("P2", locked.Items.Single(i => i.ScheduleId == s2.Id).TagCode);

        // Shift s2 earlier than s1 — P# tags must remain frozen!
        s2.SalangStartTime = At(6, 0);
        s2.TahiStartTime = At(5, 0);
        await fx.Context.SaveChangesAsync();

        // Insert a new rush order after locking -> must receive R1 without shifting P1/P2
        var (_, rush) = await fx.SeedRoastOrderAsync("Pedro Rush", 4, At(10, 0), 180);

        var afterRush = await fx.LiveFloor.GetDayAsync(TestDate, "CARMONA");
        Assert.Equal("P1", afterRush.Items.Single(i => i.ScheduleId == s1.Id).TagCode);
        Assert.Equal("P2", afterRush.Items.Single(i => i.ScheduleId == s2.Id).TagCode);
        var rushDto = afterRush.Items.Single(i => i.ScheduleId == rush.Id);
        Assert.Equal("R1", rushDto.TagCode);
        Assert.True(rushDto.IsRushTag);
    }

    [Fact]
    public async Task StageProgression_FullSixStagesAndOut_PlusStepBackUndo()
    {
        await using var fx = await TestFixture.CreateAsync();
        var (order, sched) = await fx.SeedRoastOrderAsync("Ana Reyes", 4, At(12, 0), 180);

        var r1 = await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.Tahi }, "owner");
        Assert.Equal(LiveFloorStages.Tahi, r1.Items.Single().FloorStage);
        Assert.NotNull(r1.Items.Single().TahiActualStartedAt);

        var r2 = await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.WaitingForSalang }, "owner");
        Assert.Equal(LiveFloorStages.WaitingForSalang, r2.Items.Single().FloorStage);
        Assert.NotNull(r2.Items.Single().WaitingForSalangAt);

        var r3 = await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.Salang, AssignedPitNumber = 5 }, "owner");
        Assert.Equal(LiveFloorStages.Salang, r3.Items.Single().FloorStage);
        Assert.Equal(5, r3.Items.Single().AssignedPitNumber);
        Assert.NotNull(r3.Items.Single().SalangActualStartedAt);

        // Step-back undo from Salang -> WaitingForSalang clears pit occupancy
        var undo = await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.WaitingForSalang }, "owner");
        Assert.Equal(LiveFloorStages.WaitingForSalang, undo.Items.Single().FloorStage);
        Assert.Null(undo.Items.Single().AssignedPitNumber);

        // Back onto Pit 5 -> Packing -> Finished -> Out
        await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.Salang, AssignedPitNumber = 5 }, "owner");
        var r4 = await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.Packing }, "owner");
        Assert.Equal(LiveFloorStages.Packing, r4.Items.Single().FloorStage);
        Assert.Null(r4.Items.Single().AssignedPitNumber);

        var r5 = await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.Finished }, "owner");
        Assert.Equal(LiveFloorStages.Finished, r5.Items.Single().FloorStage);

        var r6 = await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest { FloorStage = LiveFloorStages.Out }, "owner");
        Assert.Equal(LiveFloorStages.Out, r6.Items.Single().FloorStage);

        // Kitchen-side 'Out' MUST NEVER alter Order.RoutingStatus or custody/cash fields!
        var reloadedOrder = await fx.Context.Orders.AsNoTracking().SingleAsync(o => o.Id == order.Id);
        Assert.Equal(DeliveryStatus.Unassigned, reloadedOrder.RoutingStatus);
        Assert.Equal(2000m, reloadedOrder.Downpayment);
    }

    [Fact]
    public async Task PitConflictGuard_RejectsCollision_AndWholePoleLoadsTogether_ThenBellyPullsIndependently()
    {
        await using var fx = await TestFixture.CreateAsync();
        var (hostOrder, hostSched) = await fx.SeedRoastOrderAsync("Host Customer", 4, At(12, 0), 180);
        var (bellyOrder, bellySched) = await fx.SeedRoastOrderAsync("Belly Customer", 11, At(11, 0), 120);
        var (_, unrelatedSched) = await fx.SeedRoastOrderAsync("Other Customer", 5, At(12, 30), 180);

        // Lock a PiggybackPoleLink between Host and Belly
        fx.Context.PiggybackPoleLinks.Add(new PiggybackPoleLink
        {
            BranchId = 1,
            ScheduleDate = DateOnly.FromDateTime(TestDate),
            HostOrderId = hostOrder.Id,
            HostHeadIndex = 1,
            HostOrderItemId = hostSched.OrderItemId,
            HostScheduleId = hostSched.Id,
            BellyOrderId = bellyOrder.Id,
            BellyUnitIndex = 1,
            BellyOrderItemId = bellySched.OrderItemId,
            BellyScheduleId = bellySched.Id,
            PoleLabel = "POLE A",
            MatchType = "HostExact",
            SyncedTahiTime = hostSched.TahiStartTime,
            SyncedSalangTime = hostSched.SalangStartTime,
            HostShiftMinutes = 0,
            BellyShiftMinutes = 0,
            BellyPullOffTime = hostSched.SalangStartTime.AddMinutes(120),
            CreatedBy = "owner"
        });
        await fx.Context.SaveChangesAsync();

        // 1-Tap Whole Pole Loading puts both Host and Belly onto Pit 3 together
        var loaded = await fx.LiveFloor.UpdateStageAsync(hostSched.Id, new UpdateFloorStageRequest
        {
            FloorStage = LiveFloorStages.Salang,
            AssignedPitNumber = 3,
            ApplyToWholePole = true
        }, "owner");

        Assert.Equal(3, loaded.Items.Single(i => i.ScheduleId == hostSched.Id).AssignedPitNumber);
        Assert.Equal(3, loaded.Items.Single(i => i.ScheduleId == bellySched.Id).AssignedPitNumber);

        // Unrelated roast attempting Pit 3 must fail with InvalidOperationException (-> 409 Conflict in controller)
        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            fx.LiveFloor.UpdateStageAsync(unrelatedSched.Id, new UpdateFloorStageRequest
            {
                FloorStage = LiveFloorStages.Salang,
                AssignedPitNumber = 3
            }, "owner"));
        Assert.Contains("Pit 3 is currently occupied", ex.Message);

        // Belly pulls off early to Packing — Host must remain safely roasting on Pit 3!
        var afterBellyPull = await fx.LiveFloor.UpdateStageAsync(bellySched.Id, new UpdateFloorStageRequest
        {
            FloorStage = LiveFloorStages.Packing
        }, "owner");

        var bellyAfter = afterBellyPull.Items.Single(i => i.ScheduleId == bellySched.Id);
        var hostAfter = afterBellyPull.Items.Single(i => i.ScheduleId == hostSched.Id);
        Assert.Equal(LiveFloorStages.Packing, bellyAfter.FloorStage);
        Assert.Null(bellyAfter.AssignedPitNumber);
        Assert.Equal(LiveFloorStages.Salang, hostAfter.FloorStage);
        Assert.Equal(3, hostAfter.AssignedPitNumber);
    }

    [Fact]
    public void LiveFloorDtos_ExposeZeroFinancialFields_AndControllerRestrictsToDispatchRoles()
    {
        var forbiddenNames = new[]
        {
            "Price", "GrandTotal", "Downpayment", "BalanceDue", "DeliveryFee", "AddOnsTotal", "Discount", "TotalToCollect"
        };

        var dtoProps = typeof(LiveFloorItemDto).GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Concat(typeof(LiveFloorDayResponseDto).GetProperties(BindingFlags.Public | BindingFlags.Instance))
            .Select(p => p.Name)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        foreach (var forbidden in forbiddenNames)
        {
            Assert.DoesNotContain(forbidden, dtoProps);
        }

        var authorize = typeof(LiveFloorController).GetCustomAttribute<AuthorizeAttribute>();
        Assert.NotNull(authorize);
        Assert.Equal(AppRoles.Dispatch, authorize!.Roles);
        Assert.DoesNotContain(AppRoles.Cashier, authorize.Roles!);
        Assert.DoesNotContain(AppRoles.Accountant, authorize.Roles!);
    }

    [Fact]
    public async Task LogisticsDelivered_AutoAdvancesFloorSchedulesToOut()
    {
        await using var fx = await TestFixture.CreateAsync();
        // Paid-in-full Lalamove order currently staged at Finished on the Live Floor
        var (order, sched) = await fx.SeedRoastOrderAsync(
            "Lalamove Buyer",
            4,
            At(12, 0),
            180,
            fulfillment: FulfillmentType.Lalamove,
            price: 12700m,
            downpayment: 12700m);

        await fx.LiveFloor.UpdateStageAsync(sched.Id, new UpdateFloorStageRequest
        {
            FloorStage = LiveFloorStages.Finished
        }, "owner");

        var released = await fx.Logistics.ConfirmLalamoveReleaseAsync(order.Id);
        Assert.True(released);

        var reloaded = await fx.Context.OrderItemSchedules.AsNoTracking().SingleAsync(s => s.Id == sched.Id);
        Assert.Equal(LiveFloorStages.Out, reloaded.FloorStage);
        Assert.Null(reloaded.AssignedPitNumber);
        Assert.NotNull(reloaded.DispatchedOutAt);
    }

    [Fact]
    public async Task SalangStage_HonorsExplicitSalangActualStartedAtUtc_IncludingWholePole_AndValidatesWindow()
    {
        await using var fx = await TestFixture.CreateAsync();
        var (hostOrder, hostSched) = await fx.SeedRoastOrderAsync("Host Customer", 4, At(11, 30), 180);
        var (bellyOrder, bellySched) = await fx.SeedRoastOrderAsync("Belly Customer", 11, At(11, 0), 120);

        fx.Context.PiggybackPoleLinks.Add(new PiggybackPoleLink
        {
            BranchId = 1,
            ScheduleDate = DateOnly.FromDateTime(TestDate),
            HostOrderId = hostOrder.Id,
            HostHeadIndex = 1,
            HostOrderItemId = hostSched.OrderItemId,
            HostScheduleId = hostSched.Id,
            BellyOrderId = bellyOrder.Id,
            BellyUnitIndex = 1,
            BellyOrderItemId = bellySched.OrderItemId,
            BellyScheduleId = bellySched.Id,
            PoleLabel = "POLE B",
            MatchType = "HostExact",
            SyncedTahiTime = hostSched.TahiStartTime,
            SyncedSalangTime = hostSched.SalangStartTime,
            HostShiftMinutes = 0,
            BellyShiftMinutes = 0,
            BellyPullOffTime = hostSched.SalangStartTime.AddMinutes(120),
            CreatedBy = "owner"
        });
        await fx.Context.SaveChangesAsync();

        // Put whole POLE B on Pit 4 with a manual start time 15 minutes before scheduled Salang (in UTC)
        var manualStartUtc = new DateTime(2026, 12, 20, 0, 15, 0, DateTimeKind.Utc);
        var loaded = await fx.LiveFloor.UpdateStageAsync(hostSched.Id, new UpdateFloorStageRequest
        {
            FloorStage = LiveFloorStages.Salang,
            AssignedPitNumber = 4,
            ApplyToWholePole = true,
            SalangActualStartedAtUtc = manualStartUtc
        }, "owner");

        var hostItem = loaded.Items.Single(i => i.ScheduleId == hostSched.Id);
        var bellyItem = loaded.Items.Single(i => i.ScheduleId == bellySched.Id);

        Assert.Equal(manualStartUtc, hostItem.SalangActualStartedAt);
        Assert.Equal(DateTimeKind.Utc, hostItem.SalangActualStartedAt!.Value.Kind);
        Assert.Equal(manualStartUtc.AddMinutes(180), hostItem.EstimatedPullTime);
        Assert.Equal(DateTimeKind.Utc, hostItem.EstimatedPullTime!.Value.Kind);

        Assert.Equal(manualStartUtc, bellyItem.SalangActualStartedAt);
        Assert.Equal(manualStartUtc.AddMinutes(120), bellyItem.EstimatedPullTime);
        Assert.Equal(DateTimeKind.Utc, bellyItem.EstimatedPullTime!.Value.Kind);

        // Out-of-window timestamp (e.g. 5 days away) must be rejected with ArgumentException
        await Assert.ThrowsAsync<ArgumentException>(() =>
            fx.LiveFloor.UpdateStageAsync(hostSched.Id, new UpdateFloorStageRequest
            {
                FloorStage = LiveFloorStages.Salang,
                AssignedPitNumber = 4,
                SalangActualStartedAtUtc = manualStartUtc.AddDays(-5)
            }, "owner"));
    }
}
