using System.Security.Claims;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using LechonSystem.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace LechonSystem.Api.Tests;

public class PoleScheduleEditingTests
{
    private static readonly DateTime Dec31 = new(2026, 12, 31, 0, 0, 0, DateTimeKind.Unspecified);

    private static DateTime At(int hour, int minute = 0) => Dec31.AddHours(hour).AddMinutes(minute);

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
        public SchedulingService Service { get; }

        private TestFixture(SqliteConnection connection, LechonDbContext context, SchedulingService service)
        {
            _connection = connection;
            Context = context;
            Service = service;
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
                    Name = "Carmona Main",
                    TotalPits = 14,
                    SafeBelliesPerPit = 3,
                    MaxSqueezeBelliesPerPit = 4,
                    EarliestSalangTime = "03:00",
                    AllowBellyPiggybackOnSmallMedium = true,
                    IsActive = true,
                    IsDefault = true
                });
                await context.SaveChangesAsync();
            }

            var httpAccessor = new HttpContextAccessor
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([
                        new Claim(ClaimTypes.Name, "Owner"),
                        new Claim(ClaimTypes.Role, "Owner")
                    ], "Test"))
                }
            };

            var service = new SchedulingService(
                context,
                httpAccessor,
                new StubInventoryService(),
                new SplitRiderService(context),
                new KitchenCapacityService(context));

            return new TestFixture(connection, context, service);
        }

        public async ValueTask DisposeAsync()
        {
            await Context.DisposeAsync();
            await _connection.DisposeAsync();
        }
    }

    [Fact]
    public void EvaluateBellyPoleGroupSyncProjectsUnifiedSyncedTahiAcrossMembersWithDifferentOffsets()
    {
        var members = new List<KitchenPiggybackMatcher.BellyPoleWindow>
        {
            new(At(12, 30), At(13, 0), At(15, 30), SortPriority: 0), // 30m Tahi->Salang
            new(At(12, 15), At(13, 15), At(15, 45), SortPriority: 1), // 60m Tahi->Salang
            new(At(13, 0), At(13, 30), At(16, 0), SortPriority: 2), // 30m Tahi->Salang
        };

        var sync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(members, TimeSpan.FromHours(3), 3);

        Assert.True(sync.IsValid);
        Assert.Equal(At(12, 30), sync.SyncedTahiTime);
        Assert.Equal(At(13, 0), sync.SyncedSalangTime);
        Assert.All(sync.Members, member =>
        {
            Assert.Equal(At(12, 30), member.SyncedTahiTime);
            Assert.Equal(At(13, 0), member.SyncedSalangTime);
        });
    }

    [Fact]
    public async Task WholePoleShiftOnAuto3BellyPoleKeepsAllThreeMembersIntactWithUnifiedTahiAndPreservesRemarks()
    {
        await using var fx = await TestFixture.CreateAsync();

        // Update Belly 3kg & 4kg cooking profile to 60m tahi for exact Dec 31 scenario reproduction (12:30 -> 1:30 / 12:45 -> 1:45)
        var profiles = await fx.Context.ProductCookingProfiles
            .Where(p => p.ItemCategoryId == 11 || p.ItemCategoryId == 12)
            .ToListAsync();
        foreach (var profile in profiles)
        {
            profile.TahiDurationMinutes = 60;
            profile.SalangDurationMinutes = 120;
            profile.PackagingDurationMinutes = 30;
        }
        await fx.Context.SaveChangesAsync();

        var order1 = new Order
        {
            OrderReference = "120326-001",
            CustomerName = "Angel Vallescas",
            ContactNumber = "09170000001",
            KitchenBranch = "CARMONA",
            TargetDeliveryTime = At(16, 0),
            RiderDepartureTime = At(16, 0),
            Remarks = "Angel remarks untouched",
            OrderItems =
            [
                new OrderItem
                {
                    ItemCategoryId = 11,
                    Quantity = 2,
                    Price = 2500m,
                    TotalPrice = 5000m,
                    OrderItemSchedules =
                    [
                        new OrderItemSchedule
                        {
                            UnitIndex = 1, UnitTotal = 2,
                            TargetDeliveryTime = At(16, 0),
                            PackagingStartTime = At(15, 30),
                            SalangStartTime = At(13, 30),
                            TahiStartTime = At(12, 30)
                        },
                        new OrderItemSchedule
                        {
                            UnitIndex = 2, UnitTotal = 2,
                            TargetDeliveryTime = At(16, 0),
                            PackagingStartTime = At(15, 30),
                            SalangStartTime = At(13, 30),
                            TahiStartTime = At(12, 30)
                        }
                    ]
                }
            ]
        };

        var order2 = new Order
        {
            OrderReference = "111426-001",
            CustomerName = "Mary Grace Macam",
            ContactNumber = "09170000002",
            KitchenBranch = "CARMONA",
            TargetDeliveryTime = At(16, 15),
            RiderDepartureTime = At(16, 15),
            Remarks = "Macam remarks untouched",
            OrderItems =
            [
                new OrderItem
                {
                    ItemCategoryId = 12,
                    Quantity = 1,
                    Price = 3300m,
                    TotalPrice = 3300m,
                    OrderItemSchedules =
                    [
                        new OrderItemSchedule
                        {
                            UnitIndex = 1, UnitTotal = 1,
                            TargetDeliveryTime = At(16, 15),
                            PackagingStartTime = At(15, 45),
                            SalangStartTime = At(13, 45),
                            TahiStartTime = At(12, 45)
                        }
                    ]
                }
            ]
        };

        fx.Context.Orders.AddRange(order1, order2);
        await fx.Context.SaveChangesAsync();

        var initialSheet = await fx.Service.GetDailySheetsAsync(Dec31);
        Assert.Equal(3, initialSheet.Items.Count);
        Assert.All(initialSheet.Items, row => Assert.Equal("POLE A", row.BellyPoleGroup?.PoleLabel));
        Assert.All(initialSheet.Items, row => Assert.Equal(3, row.BellyPoleGroup?.MemberCount));

        var angelItemId = order1.OrderItems.First().Id;
        var scheduleIds = initialSheet.Items.Select(r => r.Id).ToList();

        // Shift entire POLE A from 1:30 PM -> 1:00 PM (Tahi 12:30 PM -> 12:00 PM)
        await fx.Service.OverrideScheduleItemAsync(angelItemId, new OverrideScheduleRequest
        {
            UnitIndex = 1,
            TahiStartTime = At(12, 0),
            SalangStartTime = At(13, 0),
            RiderDepartureTime = At(16, 0),
            Remarks = "Angel updated remark",
            ShiftEntirePole = true,
            PoleScheduleIds = scheduleIds
        });

        var shiftedSheet = await fx.Service.GetDailySheetsAsync(Dec31);
        Assert.Equal(3, shiftedSheet.Items.Count);
        // Macam stayed on the exact same 3/3 pole (did not break off)
        Assert.All(shiftedSheet.Items, row =>
        {
            Assert.NotNull(row.BellyPoleGroup);
            Assert.Equal("POLE A", row.BellyPoleGroup!.PoleLabel);
            Assert.Equal(3, row.BellyPoleGroup.MemberCount);
            Assert.Equal(At(12, 0), row.TahiStartTime);
            Assert.Equal(At(13, 0), row.SalangStartTime);
            Assert.True(row.IsManualOverride);
        });

        // Macam's remarks and departure were NOT overwritten by Angel's edit
        var macamRow = Assert.Single(shiftedSheet.Items, r => r.OrderReference == "111426-001");
        Assert.Equal("Macam remarks untouched", macamRow.Remarks);
        Assert.Equal(At(16, 15), macamRow.RiderDepartureTime);

        var angelRows = shiftedSheet.Items.Where(r => r.OrderReference == "120326-001").ToList();
        Assert.All(angelRows, r => Assert.Equal("Angel updated remark", r.Remarks));

        // EarliestSalangTime guard (03:00 AM) rejects shifting whole pole earlier than 3:00 AM
        await Assert.ThrowsAsync<ArgumentException>(() =>
            fx.Service.OverrideScheduleItemAsync(angelItemId, new OverrideScheduleRequest
            {
                UnitIndex = 1,
                TahiStartTime = At(1, 30),
                SalangStartTime = At(2, 30),
                ShiftEntirePole = true,
                PoleScheduleIds = scheduleIds
            }));

        // Reset whole pole back to deterministic auto clocks (Departure - 30m - CookTime)
        var resetResult = await fx.Service.ResetSchedulesToAutoAsync(new ResetScheduleAutoRequest(
            OrderItemId: angelItemId,
            UnitIndex: 1,
            ResetEntirePole: true,
            Targets: shiftedSheet.Items.Select(r => new ResetScheduleTargetDto(r.OrderItemId, r.UnitIndex, r.Id)).ToList()));

        Assert.Equal(3, resetResult.ResetCount);

        var resetSheet = await fx.Service.GetDailySheetsAsync(Dec31);
        Assert.All(resetSheet.Items, row =>
        {
            Assert.False(row.IsManualOverride);
            Assert.Equal(At(12, 30), row.TahiStartTime);
            Assert.Equal(At(13, 30), row.SalangStartTime);
            Assert.Equal(3, row.BellyPoleGroup?.MemberCount);
        });
        var resetMacamDb = await fx.Context.OrderItemSchedules.AsNoTracking()
            .FirstAsync(s => s.OrderItemId == order2.OrderItems.First().Id);
        Assert.Equal(At(13, 45), resetMacamDb.SalangStartTime);
        Assert.Equal(At(12, 45), resetMacamDb.TahiStartTime);
        Assert.False(resetMacamDb.IsManualOverride);
    }

    [Fact]
    public async Task LockedWholeAndBellyPoleShiftResetAndUndoKeepPairingIntact()
    {
        await using var fx = await TestFixture.CreateAsync();

        var hostOrder = new Order
        {
            OrderReference = "123126-101",
            CustomerName = "Host Customer",
            ContactNumber = "09170000010",
            KitchenBranch = "CARMONA",
            TargetDeliveryTime = At(15, 30),
            RiderDepartureTime = At(15, 30),
            Remarks = "Host remark",
            OrderItems =
            [
                new OrderItem
                {
                    ItemCategoryId = 4, // M: Tahi 60m, Salang 180m, Pkg 30m -> Salang 12:00, Tahi 11:00
                    Quantity = 1,
                    Price = 12700m,
                    TotalPrice = 12700m,
                    OrderItemSchedules =
                    [
                        new OrderItemSchedule
                        {
                            UnitIndex = 1, UnitTotal = 1,
                            TargetDeliveryTime = At(15, 30),
                            PackagingStartTime = At(15, 0),
                            SalangStartTime = At(12, 0),
                            TahiStartTime = At(11, 0)
                        }
                    ]
                }
            ]
        };

        var bellyOrder = new Order
        {
            OrderReference = "123126-102",
            CustomerName = "Belly Customer",
            ContactNumber = "09170000011",
            KitchenBranch = "CARMONA",
            TargetDeliveryTime = At(14, 45),
            RiderDepartureTime = At(14, 45),
            Remarks = "Belly remark",
            OrderItems =
            [
                new OrderItem
                {
                    ItemCategoryId = 11, // Belly 3kg: Tahi 30m, Salang 120m, Pkg 30m -> Salang 12:15, Tahi 11:45
                    Quantity = 1,
                    Price = 2500m,
                    TotalPrice = 2500m,
                    OrderItemSchedules =
                    [
                        new OrderItemSchedule
                        {
                            UnitIndex = 1, UnitTotal = 1,
                            TargetDeliveryTime = At(14, 45),
                            PackagingStartTime = At(14, 15),
                            SalangStartTime = At(12, 15),
                            TahiStartTime = At(11, 45)
                        }
                    ]
                }
            ]
        };

        fx.Context.Orders.AddRange(hostOrder, bellyOrder);
        await fx.Context.SaveChangesAsync();

        var hostItem = hostOrder.OrderItems.First();
        var bellyItem = bellyOrder.OrderItems.First();
        var hostSched = hostItem.OrderItemSchedules.First();
        var bellySched = bellyItem.OrderItemSchedules.First();

        var link = await fx.Service.CreatePiggybackPoleLinkAsync(new CreatePiggybackPoleLinkRequest(
            DateOnly.FromDateTime(Dec31),
            hostOrder.Id,
            1,
            bellyOrder.Id,
            1,
            hostSched.Id,
            bellySched.Id));

        Assert.Equal(At(11, 0), link.SyncedTahiTime);
        Assert.Equal(At(12, 0), link.SyncedSalangTime);

        // Shift entire locked POLE A 30 minutes earlier (11:00/12:00 -> 10:30/11:30)
        await fx.Service.OverrideScheduleItemAsync(hostItem.Id, new OverrideScheduleRequest
        {
            UnitIndex = 1,
            TahiStartTime = At(10, 30),
            SalangStartTime = At(11, 30),
            ShiftEntirePole = true,
            PoleScheduleIds = [hostSched.Id, bellySched.Id]
        });

        var afterShift = await fx.Service.GetDailySheetsAsync(Dec31);
        Assert.Equal(2, afterShift.Items.Count);
        Assert.All(afterShift.Items, row =>
        {
            Assert.NotNull(row.PiggybackLink);
            Assert.Equal("POLE A", row.PiggybackLink!.PoleLabel);
            Assert.Equal(At(10, 30), row.TahiStartTime);
            Assert.Equal(At(11, 30), row.SalangStartTime);
            Assert.Equal(At(13, 30), row.PiggybackLink.BellyPullOffTime);
            Assert.True(row.IsManualOverride);
        });

        // Undo back via RestoreSnapshots
        await fx.Service.OverrideScheduleItemAsync(hostItem.Id, new OverrideScheduleRequest
        {
            RestoreSnapshots =
            [
                new ScheduleSnapshotRestoreDto
                {
                    OrderItemId = hostItem.Id,
                    UnitIndex = 1,
                    ScheduleId = hostSched.Id,
                    TahiStartTime = At(11, 0),
                    SalangStartTime = At(12, 0),
                    PackagingStartTime = At(15, 0),
                    RiderDepartureTime = At(15, 30),
                    IsManualOverride = false
                },
                new ScheduleSnapshotRestoreDto
                {
                    OrderItemId = bellyItem.Id,
                    UnitIndex = 1,
                    ScheduleId = bellySched.Id,
                    TahiStartTime = At(11, 45),
                    SalangStartTime = At(12, 15),
                    PackagingStartTime = At(14, 15),
                    RiderDepartureTime = At(14, 45),
                    IsManualOverride = false
                }
            ]
        });

        var afterUndo = await fx.Service.GetDailySheetsAsync(Dec31);
        Assert.All(afterUndo.Items, row =>
        {
            Assert.NotNull(row.PiggybackLink);
            Assert.Equal(At(11, 0), row.TahiStartTime);
            Assert.Equal(At(12, 0), row.SalangStartTime);
            Assert.Equal(At(14, 0), row.PiggybackLink!.BellyPullOffTime);
            Assert.False(row.IsManualOverride);
        });
    }

    [Fact]
    public async Task LockedBellyPoleGroupWholeShiftAndSingleVsPoleResetPreserveAuditAndTimes()
    {
        await using var fx = await TestFixture.CreateAsync();

        var b1 = new Order
        {
            OrderReference = "123126-201",
            CustomerName = "Belly One",
            ContactNumber = "09170000021",
            KitchenBranch = "CARMONA",
            TargetDeliveryTime = At(15, 0),
            RiderDepartureTime = At(15, 0),
            Remarks = "First belly remark",
            OrderItems =
            [
                new OrderItem
                {
                    ItemCategoryId = 11, // Tahi 30m, Salang 120m, Pkg 30m -> Salang 12:30, Tahi 12:00
                    Quantity = 1,
                    Price = 2500m,
                    TotalPrice = 2500m,
                    OrderItemSchedules =
                    [
                        new OrderItemSchedule
                        {
                            UnitIndex = 1, UnitTotal = 1,
                            TargetDeliveryTime = At(15, 0),
                            PackagingStartTime = At(14, 30),
                            SalangStartTime = At(12, 30),
                            TahiStartTime = At(12, 0),
                            AssignedRiderName = "Adrianne"
                        }
                    ]
                }
            ]
        };

        var b2 = new Order
        {
            OrderReference = "123126-202",
            CustomerName = "Belly Two",
            ContactNumber = "09170000022",
            KitchenBranch = "CARMONA",
            TargetDeliveryTime = At(15, 15),
            RiderDepartureTime = At(15, 15),
            Remarks = "Second belly remark",
            OrderItems =
            [
                new OrderItem
                {
                    ItemCategoryId = 12,
                    Quantity = 1,
                    Price = 3300m,
                    TotalPrice = 3300m,
                    OrderItemSchedules =
                    [
                        new OrderItemSchedule
                        {
                            UnitIndex = 1, UnitTotal = 1,
                            TargetDeliveryTime = At(15, 15),
                            PackagingStartTime = At(14, 45),
                            SalangStartTime = At(12, 45),
                            TahiStartTime = At(12, 15)
                        }
                    ]
                }
            ]
        };

        fx.Context.Orders.AddRange(b1, b2);
        await fx.Context.SaveChangesAsync();

        var s1 = b1.OrderItems.First().OrderItemSchedules.First();
        var s2 = b2.OrderItems.First().OrderItemSchedules.First();
        var group = await fx.Service.UpsertBellyPoleGroupAsync(new UpsertBellyPoleGroupRequest(
            DateOnly.FromDateTime(Dec31),
            Members:
            [
                new BellyUnitRef(b1.Id, 1, s1.Id),
                new BellyUnitRef(b2.Id, 1, s2.Id)
            ]), isOwner: true);

        Assert.Equal(At(12, 0), group.SyncedTahiTime);
        Assert.Equal(At(12, 30), group.SyncedSalangTime);

        // Shift entire locked BellyPoleGroup 30m earlier (12:00/12:30 -> 11:30/12:00)
        await fx.Service.OverrideScheduleItemAsync(b1.OrderItems.First().Id, new OverrideScheduleRequest
        {
            UnitIndex = 1,
            TahiStartTime = At(11, 30),
            SalangStartTime = At(12, 0),
            ShiftEntirePole = true,
            PoleScheduleIds = [s1.Id, s2.Id]
        });

        var shifted = await fx.Service.GetDailySheetsAsync(Dec31);
        Assert.All(shifted.Items, row =>
        {
            Assert.NotNull(row.BellyPoleGroup);
            Assert.True(row.BellyPoleGroup!.IsLocked);
            Assert.Equal(At(11, 30), row.TahiStartTime);
            Assert.Equal(At(12, 0), row.SalangStartTime);
            Assert.True(row.IsManualOverride);
        });

        // Single-row reset on b1 alone (ResetEntirePole = false) restores b1 auto clock (12:00/12:30),
        // while keeping b2's shifted baseline (11:45/12:15) -> spread 15m <= 30m -> group stays locked & re-syncs to 12:15!
        var singleReset = await fx.Service.ResetSchedulesToAutoAsync(new ResetScheduleAutoRequest(
            OrderItemId: b1.OrderItems.First().Id,
            UnitIndex: 1,
            ScheduleId: s1.Id,
            ResetEntirePole: false));
        Assert.Equal(1, singleReset.ResetCount);

        var afterSingleReset = await fx.Context.OrderItemSchedules.AsNoTracking().FirstAsync(x => x.Id == s1.Id);
        Assert.False(afterSingleReset.IsManualOverride);
        Assert.Equal("Adrianne", afterSingleReset.AssignedRiderName);
        Assert.Equal(At(15, 0), (await fx.Context.Orders.AsNoTracking().FirstAsync(o => o.Id == b1.Id)).RiderDepartureTime);

        // Full pole reset clears remaining manual overrides across both members
        var fullReset = await fx.Service.ResetSchedulesToAutoAsync(new ResetScheduleAutoRequest(
            OrderItemId: b1.OrderItems.First().Id,
            UnitIndex: 1,
            ScheduleId: s1.Id,
            ResetEntirePole: true));
        Assert.Equal(2, fullReset.ResetCount);

        var finalSheet = await fx.Service.GetDailySheetsAsync(Dec31);
        Assert.All(finalSheet.Items, row =>
        {
            Assert.NotNull(row.BellyPoleGroup);
            Assert.Equal(At(12, 0), row.TahiStartTime);
            Assert.Equal(At(12, 30), row.SalangStartTime);
            Assert.False(row.IsManualOverride);
        });
        Assert.Contains(await fx.Context.OrderAuditLogs.AsNoTracking().ToListAsync(), log =>
            log.OrderId == b1.Id && log.ActionType == "Schedule Reset to Auto");
    }
}
