using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using LechonSystem.Api.Services;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace LechonSystem.Api.Tests;

public class ZeroPitBellyMaximizerTests
{
    private static readonly DateOnly Dec31 = new(2026, 12, 31);
    private static readonly DateOnly Weekday = new(2026, 12, 16);

    private static readonly ItemCategory Small = new() { Id = 3, Name = "S", MinimumWeightKg = 18m, IsActive = true };
    private static readonly ItemCategory Medium = new() { Id = 4, Name = "M", MinimumWeightKg = 22m, IsActive = true };
    private static readonly ItemCategory Large = new() { Id = 5, Name = "L", MinimumWeightKg = 26m, IsActive = true };
    private static readonly ItemCategory Belly3Kg = new() { Id = 11, Name = "Belly 3kg", MinimumWeightKg = 3m, IsActive = true };
    private static readonly ItemCategory Belly5Kg = new() { Id = 13, Name = "Belly 5kg", MinimumWeightKg = 5m, IsActive = true };

    private static readonly ProductCookingProfile[] Profiles =
    [
        new() { ItemCategoryId = Small.Id, SalangDurationMinutes = 180 },
        new() { ItemCategoryId = Medium.Id, SalangDurationMinutes = 180 },
        new() { ItemCategoryId = Large.Id, SalangDurationMinutes = 210 },
        new() { ItemCategoryId = Belly3Kg.Id, SalangDurationMinutes = 120 },
        new() { ItemCategoryId = Belly5Kg.Id, SalangDurationMinutes = 135 }
    ];

    private static DateTime At(DateOnly date, int hour, int minute = 0) =>
        date.ToDateTime(new TimeOnly(hour, minute));

    private static Order MakeOrder(
        int id,
        ItemCategory category,
        DateTime salang,
        DateTime departure,
        string customerName = "Customer",
        int quantity = 1,
        bool capacityOverrideApproved = false)
    {
        var schedules = Enumerable.Range(1, quantity).Select(idx => new OrderItemSchedule
        {
            Id = id * 100 + idx,
            UnitIndex = idx,
            UnitTotal = quantity,
            SalangStartTime = salang,
            TahiStartTime = salang.AddHours(-1),
            PackagingStartTime = departure.AddMinutes(-30),
            IsManualOverride = false
        }).ToList();

        return new Order
        {
            Id = id,
            OrderReference = $"123126-{id:D3}",
            CustomerName = customerName,
            KitchenBranch = "CARMONA",
            TargetDeliveryTime = departure,
            RiderDepartureTime = departure,
            CapacityOverrideApproved = capacityOverrideApproved,
            OrderItems =
            [
                new OrderItem
                {
                    Id = id * 10,
                    ItemCategoryId = category.Id,
                    ItemCategory = category,
                    Quantity = quantity,
                    OrderItemSchedules = schedules
                }
            ]
        };
    }

    private static KitchenCapacityDay Project(
        DateOnly date,
        Order[] orders,
        int pits = 14,
        bool allowPiggyback = true,
        PiggybackPoleLink[]? links = null,
        BellyPoleGroup[]? bellyGroups = null,
        BellyAutoGroupOptOut[]? optOuts = null,
        PiggybackStandaloneBelly[]? standalones = null)
    {
        var branch = new KitchenBranch
        {
            Id = 1,
            Code = "CARMONA",
            Name = "Carmona Main",
            TotalPits = pits,
            SafeBelliesPerPit = 3,
            MaxSqueezeBelliesPerPit = 4,
            EarliestSalangTime = "03:00",
            AllowBellyPiggybackOnSmallMedium = allowPiggyback,
            IsActive = true,
            IsDefault = true
        };

        return KitchenCapacityService.ProjectDayFromMemory(
            date,
            branch,
            orders,
            [Small, Medium, Large, Belly3Kg, Belly5Kg],
            Profiles,
            [
                new KitchenBatchPreset
                {
                    Id = 1,
                    BranchCode = "CARMONA",
                    BatchCode = "PEAK_B3",
                    ScheduleType = date == Dec31 ? "PeakHoliday" : "Weekend",
                    Label = "Batch 3 (4 PM)",
                    StartTime = TimeSpan.FromHours(13),
                    EndTime = TimeSpan.FromHours(18),
                    AnchorTime = TimeSpan.FromHours(16),
                    MaxPits = pits,
                    IsActive = true
                }
            ],
            links: links,
            standalones: standalones,
            bellyGroups: bellyGroups,
            optOuts: optOuts);
    }

    [Fact]
    public void UnusedSmallMediumHostTipEmitsExact2To4KgAnd5KgDepartureWindows()
    {
        var day = Project(Dec31, [
            MakeOrder(1, Medium, At(Dec31, 13, 30), At(Dec31, 16, 45), "Junalyn A Vallina"),
            MakeOrder(2, Large, At(Dec31, 13, 30), At(Dec31, 17, 30), "Big Pig Host")
        ]);

        Assert.Equal(1, day.TotalZeroPitBellySlots);
        var opening = Assert.Single(day.ZeroPitBellyOpenings!);
        Assert.Equal("WholeHostTip", opening.SourceType);
        Assert.Equal(1, opening.AvailableCount);
        Assert.Equal("M", opening.SizeLabel);
        Assert.Equal("Junalyn A Vallina", opening.CustomerName);
        Assert.Equal(At(Dec31, 13, 30), opening.HostSalangTime);
        Assert.Equal(At(Dec31, 16, 0), opening.DepartureStart2To4Kg);
        Assert.Equal(At(Dec31, 16, 30), opening.DepartureEnd2To4Kg);
        Assert.Equal(At(Dec31, 16, 15), opening.DepartureStart5Kg);
        Assert.Equal(At(Dec31, 16, 45), opening.DepartureEnd5Kg);
        Assert.True(opening.Supports5Kg);
        Assert.Equal(13, opening.ActiveHourStart);
        Assert.Equal([13, 14, 15], opening.OverlappingHours);

        var disabledDay = Project(Dec31, [
            MakeOrder(1, Medium, At(Dec31, 13, 30), At(Dec31, 16, 45), "Junalyn A Vallina")
        ], allowPiggyback: false);
        Assert.Equal(0, disabledDay.TotalZeroPitBellySlots);
        Assert.Empty(disabledDay.ZeroPitBellyOpenings!);
    }

    [Fact]
    public void BellyPoleRoomExposesSafe2Of3AndSingleUngroupedButNever4Of4Squeeze()
    {
        var lockedGroup = new BellyPoleGroup
        {
            Id = 1,
            BranchId = 1,
            ScheduleDate = Dec31,
            PoleLabel = "POLE G",
            SyncedTahiTime = At(Dec31, 13, 45),
            SyncedSalangTime = At(Dec31, 14, 45),
            IsSqueeze = false,
            Members =
            [
                new BellyPoleGroupMember { ScheduleDate = Dec31, BellyOrderId = 1, BellyUnitIndex = 1, BellyScheduleId = 101 },
                new BellyPoleGroupMember { ScheduleDate = Dec31, BellyOrderId = 2, BellyUnitIndex = 1, BellyScheduleId = 201 }
            ]
        };

        var fullSafeGroup = new BellyPoleGroup
        {
            Id = 2,
            BranchId = 1,
            ScheduleDate = Dec31,
            PoleLabel = "POLE H",
            SyncedTahiTime = At(Dec31, 9, 0),
            SyncedSalangTime = At(Dec31, 10, 0),
            IsSqueeze = false,
            Members =
            [
                new BellyPoleGroupMember { ScheduleDate = Dec31, BellyOrderId = 3, BellyUnitIndex = 1, BellyScheduleId = 301 },
                new BellyPoleGroupMember { ScheduleDate = Dec31, BellyOrderId = 4, BellyUnitIndex = 1, BellyScheduleId = 401 },
                new BellyPoleGroupMember { ScheduleDate = Dec31, BellyOrderId = 5, BellyUnitIndex = 1, BellyScheduleId = 501 }
            ]
        };

        var day = Project(Dec31, [
            MakeOrder(1, Belly3Kg, At(Dec31, 14, 45), At(Dec31, 17, 15), "Belly One"),
            MakeOrder(2, Belly3Kg, At(Dec31, 15, 0), At(Dec31, 17, 30), "Belly Two"),
            MakeOrder(3, Belly3Kg, At(Dec31, 10, 0), At(Dec31, 12, 30), "Full A"),
            MakeOrder(4, Belly3Kg, At(Dec31, 10, 0), At(Dec31, 12, 30), "Full B"),
            MakeOrder(5, Belly3Kg, At(Dec31, 10, 15), At(Dec31, 12, 45), "Full C"),
            MakeOrder(6, Belly3Kg, At(Dec31, 17, 0), At(Dec31, 19, 30), "Solo Eligible"),
            MakeOrder(7, Belly3Kg, At(Dec31, 18, 0), At(Dec31, 20, 30), "Solo Opted Out")
        ], bellyGroups: [lockedGroup, fullSafeGroup], optOuts: [
            new BellyAutoGroupOptOut { BranchId = 1, ScheduleDate = Dec31, BellyOrderId = 7, BellyUnitIndex = 1, BellyScheduleId = 701 }
        ]);

        // The later 2/3 pole is POLE B; the earlier full pole has no opening.
        Assert.Equal(3, day.TotalZeroPitBellySlots);
        Assert.Equal(2, day.ZeroPitBellyOpenings!.Count);

        var laterPole = day.ZeroPitBellyOpenings[0];
        Assert.Equal("BellyPoleRoom", laterPole.SourceType);
        Assert.Equal("POLE B", laterPole.PoleLabel);
        Assert.Equal(1, laterPole.AvailableCount);
        Assert.Equal(2, laterPole.MemberCount);
        Assert.Equal(3, laterPole.SafeCapacity);
        Assert.Equal(At(Dec31, 17, 15), laterPole.DepartureStart2To4Kg);
        Assert.Equal(At(Dec31, 17, 45), laterPole.DepartureEnd2To4Kg);

        var solo = day.ZeroPitBellyOpenings[1];
        Assert.Equal("BellyPoleRoom", solo.SourceType);
        Assert.Null(solo.PoleLabel);
        Assert.Equal(2, solo.AvailableCount);
        Assert.Equal(1, solo.MemberCount);
        Assert.Equal(3, solo.SafeCapacity);
        Assert.Equal("Solo Eligible", solo.CustomerName);
    }

    [Fact]
    public void AlreadyLockedSmallMediumHostAndUnapprovedPre3AmHostAreExcluded()
    {
        var link = new PiggybackPoleLink
        {
            Id = 1,
            BranchId = 1,
            ScheduleDate = Dec31,
            PoleLabel = "POLE A",
            HostOrderId = 1,
            HostHeadIndex = 1,
            HostScheduleId = 101,
            BellyOrderId = 2,
            BellyUnitIndex = 1,
            BellyScheduleId = 201,
            SyncedTahiTime = At(Dec31, 12, 30),
            SyncedSalangTime = At(Dec31, 13, 30),
            BellyPullOffTime = At(Dec31, 15, 30),
            MatchType = "HostExact"
        };

        var day = Project(Dec31, [
            MakeOrder(1, Medium, At(Dec31, 13, 30), At(Dec31, 17, 0), "Locked Host"),
            MakeOrder(2, Belly3Kg, At(Dec31, 13, 30), At(Dec31, 16, 0), "Locked Belly"),
            MakeOrder(3, Small, At(Dec31, 2, 30), At(Dec31, 6, 0), "Unapproved Early Host"),
            MakeOrder(4, Small, At(Dec31, 14, 0), At(Dec31, 17, 30), "Free Host")
        ], links: [link]);

        Assert.Equal(1, day.TotalZeroPitBellySlots);
        var opening = Assert.Single(day.ZeroPitBellyOpenings!);
        Assert.Equal("Free Host", opening.CustomerName);
    }

    [Theory]
    [InlineData(16, false)]
    [InlineData(31, true)]
    public void FiveKgExtensionUsesContinuousCapacityOnStandardDaysAndWaveBudgetOnPeakDays(int dayOfMonth, bool supports5Kg)
    {
        // Pit limit = 2.
        // 8:00 AM - 10:00 AM: POLE A (2/3, 3kg bellies) = 1 pit; Order 3 (Large) = 1 pit -> 2/2 pits.
        // 10:00 AM - 13:30 PM: Order 4 (Large) = 1 pit, Order 5 (Large) = 1 pit -> 2/2 pits immediately at 10:00 AM!
        // Extending POLE A by 15m (10:00 - 10:15 AM) for a 5kg belly would push 10:00-10:15 AM to 3/2 pits -> supports5Kg = false.
        var date = new DateOnly(2026, 12, dayOfMonth);
        var pole = new BellyPoleGroup
        {
            Id = 1,
            BranchId = 1,
            ScheduleDate = date,
            PoleLabel = "POLE A",
            SyncedTahiTime = At(date, 7, 0),
            SyncedSalangTime = At(date, 8, 0),
            Members =
            [
                new BellyPoleGroupMember { ScheduleDate = date, BellyOrderId = 1, BellyUnitIndex = 1, BellyScheduleId = 101 },
                new BellyPoleGroupMember { ScheduleDate = date, BellyOrderId = 2, BellyUnitIndex = 1, BellyScheduleId = 201 }
            ]
        };

        var day = Project(date, [
            MakeOrder(1, Belly3Kg, At(date, 8, 0), At(date, 10, 30), "B1"),
            MakeOrder(2, Belly3Kg, At(date, 8, 15), At(date, 10, 45), "B2"),
            MakeOrder(3, Large, At(date, 6, 30), At(date, 10, 30), "Morning L"),
            MakeOrder(4, Large, At(date, 10, 0), At(date, 14, 0), "Next L1"),
            MakeOrder(5, Large, At(date, 10, 0), At(date, 14, 0), "Next L2")
        ], pits: 2, bellyGroups: [pole]);

        var opening = Assert.Single(day.ZeroPitBellyOpenings!);
        Assert.Equal("BellyPoleRoom", opening.SourceType);
        Assert.Equal(1, opening.AvailableCount);
        Assert.Equal(supports5Kg, opening.Supports5Kg);
    }

    internal sealed class TestSqliteDbContext(DbContextOptions<LechonDbContext> options) : LechonDbContext(options)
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

    [Fact]
    public async Task EvaluateAsyncReturnsZeroPitBellySuggestionsPreservingTravelAcrossAllDayModesAndMultiBellyCarts()
    {
        await using var connection = new SqliteConnection("DataSource=:memory:");
        await connection.OpenAsync();
        var options = new DbContextOptionsBuilder<LechonDbContext>().UseSqlite(connection).Options;
        await using var db = new TestSqliteDbContext(options);
        await db.Database.EnsureCreatedAsync();

        var branch = await db.KitchenBranches.FirstOrDefaultAsync(b => b.Code == "CARMONA");
        if (branch is null)
        {
            branch = new KitchenBranch
            {
                Code = "CARMONA",
                Name = "Carmona Main",
                TotalPits = 3,
                SafeBelliesPerPit = 3,
                MaxSqueezeBelliesPerPit = 4,
                EarliestSalangTime = "03:00",
                AllowBellyPiggybackOnSmallMedium = true,
                IsActive = true,
                IsDefault = true
            };
            db.KitchenBranches.Add(branch);
        }
        else
        {
            branch.TotalPits = 3;
            branch.SafeBelliesPerPit = 3;
            branch.AllowBellyPiggybackOnSmallMedium = true;
            branch.EarliestSalangTime = "03:00";
        }

        // Ensure categories and cooking profiles exist
        async Task<int> EnsureCategoryAsync(string name, decimal minWeight, int cookMinutes)
        {
            var cat = await db.ItemCategories.FirstOrDefaultAsync(c => c.Name == name);
            if (cat is null)
            {
                cat = new ItemCategory { Name = name, MinimumWeightKg = minWeight, BasePrice = 1000m, IsActive = true };
                db.ItemCategories.Add(cat);
                await db.SaveChangesAsync();
            }
            var profile = await db.ProductCookingProfiles.FirstOrDefaultAsync(p => p.ItemCategoryId == cat.Id);
            if (profile is null)
            {
                db.ProductCookingProfiles.Add(new ProductCookingProfile
                {
                    ItemCategoryId = cat.Id,
                    SalangDurationMinutes = cookMinutes
                });
                await db.SaveChangesAsync();
            }
            else
            {
                profile.SalangDurationMinutes = cookMinutes;
                await db.SaveChangesAsync();
            }
            return cat.Id;
        }

        var medId = await EnsureCategoryAsync("M", 22m, 180);
        var largeId = await EnsureCategoryAsync("L", 26m, 210);
        var belly3Id = await EnsureCategoryAsync("Belly 3kg", 3m, 120);
        var belly5Id = await EnsureCategoryAsync("Belly 5kg", 5m, 135);

        await db.SaveChangesAsync();

        // Standard Weekday (Dec 16, 2026): 3/3 pits full at 1:30 PM using 2x M tips (1:30 PM & 1:45 PM) + 1x Solo Belly 3kg (3:00 PM)
        void AddPersistedOrder(string reference, string customer, int catId, DateTime salang, DateTime departure)
        {
            var order = new Order
            {
                OrderReference = reference,
                CustomerName = customer,
                ContactNumber = "09170000000",
                DeliveryAddress = "Carmona",
                KitchenBranch = "CARMONA",
                Fulfillment = FulfillmentType.Delivery,
                TargetDeliveryTime = departure.AddHours(1),
                RiderDepartureTime = departure,
                OrderItems =
                [
                    new OrderItem
                    {
                        ItemCategoryId = catId,
                        Quantity = 1,
                        Price = 1000m,
                        TotalPrice = 1000m,
                        OrderItemSchedules =
                        [
                            new OrderItemSchedule
                            {
                                UnitIndex = 1,
                                UnitTotal = 1,
                                SalangStartTime = salang,
                                TahiStartTime = salang.AddHours(-1),
                                PackagingStartTime = departure.AddMinutes(-30)
                            }
                        ]
                    }
                ]
            };
            db.Orders.Add(order);
        }

        // Full 3/3 pits around 1:30 PM (two M tips + one L)
        AddPersistedOrder("121626-001", "Host M1", medId, At(Weekday, 13, 30), At(Weekday, 17, 0));
        AddPersistedOrder("121626-002", "Host M2", medId, At(Weekday, 13, 45), At(Weekday, 17, 15));
        AddPersistedOrder("121626-003", "Host L1", largeId, At(Weekday, 13, 0), At(Weekday, 17, 0));
        // Separate evening 1/3 standalone belly at 5:00 PM (so 2 safe slots available)
        AddPersistedOrder("121626-004", "Solo Belly", belly3Id, At(Weekday, 17, 0), At(Weekday, 19, 30));
        await db.SaveChangesAsync();

        var service = new KitchenCapacityService(db);

        // 1) Belly-Only 1x 3kg cart on Standard Weekday with 1h15m delivery travel offset (16:15 target, 15:00 departure)
        var singleEval = await service.EvaluateAsync(new KitchenCapacityRequest
        {
            Date = Weekday,
            TargetTime = "16:15",
            RiderDepartureTime = "15:00",
            Fulfillment = FulfillmentType.Delivery,
            BranchCode = "CARMONA",
            Items = [new KitchenCapacityItem(belly3Id, 1)]
        }, CancellationToken.None);

        Assert.NotNull(singleEval.ZeroPitBellySuggestions);
        Assert.Equal(3, singleEval.ZeroPitBellySuggestions!.Count);

        // First chip: 1:30 PM M Tip -> Dep 4:00 PM, Delivery 5:15 PM (preserves 1h15m travel!)
        var firstChip = singleEval.ZeroPitBellySuggestions[0];
        Assert.Equal("WholeHostTip", firstChip.SourceType);
        Assert.Equal(At(Weekday, 16, 0), firstChip.RecommendedDepartureTime);
        Assert.Equal(At(Weekday, 17, 15), firstChip.RecommendedDeliveryTime);
        Assert.Contains("w/ M Tip", firstChip.Label);

        // Third chip: 5:00 PM Solo Belly (1/3) -> Dep 7:30 PM, Delivery 8:45 PM
        var thirdChip = singleEval.ZeroPitBellySuggestions[2];
        Assert.Equal("BellyPoleRoom", thirdChip.SourceType);
        Assert.Equal(At(Weekday, 19, 30), thirdChip.RecommendedDepartureTime);
        Assert.Equal(At(Weekday, 20, 45), thirdChip.RecommendedDeliveryTime);

        // 2) Belly-Only 2x 3kg cart: fits BOTH at 1:45 PM (2 concurrent M tips within 15m!) AND at 5:00 PM (1/3 solo belly + 2 = 3/3!)
        var twoBellyEval = await service.EvaluateAsync(new KitchenCapacityRequest
        {
            Date = Weekday,
            TargetTime = "16:00",
            RiderDepartureTime = "15:00",
            Fulfillment = FulfillmentType.Delivery,
            BranchCode = "CARMONA",
            Items = [new KitchenCapacityItem(belly3Id, 2)]
        }, CancellationToken.None);

        Assert.NotNull(twoBellyEval.ZeroPitBellySuggestions);
        Assert.Equal(2, twoBellyEval.ZeroPitBellySuggestions!.Count);
        Assert.Equal(At(Weekday, 16, 15), twoBellyEval.ZeroPitBellySuggestions[0].RecommendedDepartureTime);
        Assert.Equal(At(Weekday, 17, 15), twoBellyEval.ZeroPitBellySuggestions[0].RecommendedDeliveryTime);
        Assert.Equal(At(Weekday, 19, 30), twoBellyEval.ZeroPitBellySuggestions[1].RecommendedDepartureTime);
        Assert.Equal(At(Weekday, 20, 30), twoBellyEval.ZeroPitBellySuggestions[1].RecommendedDeliveryTime);

        // 3) Belly-Only 1x 5kg cart uses 135m cook -> 1:30 PM M Tip -> Dep 4:15 PM, Delivery 5:15 PM (1h travel)
        var fiveKgEval = await service.EvaluateAsync(new KitchenCapacityRequest
        {
            Date = Weekday,
            TargetTime = "16:00",
            RiderDepartureTime = "15:00",
            Fulfillment = FulfillmentType.Delivery,
            BranchCode = "CARMONA",
            Items = [new KitchenCapacityItem(belly5Id, 1)]
        }, CancellationToken.None);

        Assert.NotNull(fiveKgEval.ZeroPitBellySuggestions);
        Assert.Equal(At(Weekday, 16, 15), fiveKgEval.ZeroPitBellySuggestions![0].RecommendedDepartureTime);
        Assert.Equal(At(Weekday, 17, 15), fiveKgEval.ZeroPitBellySuggestions[0].RecommendedDeliveryTime);

        // 4) Whole-Lechon cart must NOT return ZeroPitBellySuggestions
        var wholeEval = await service.EvaluateAsync(new KitchenCapacityRequest
        {
            Date = Weekday,
            TargetTime = "16:00",
            RiderDepartureTime = "15:00",
            Fulfillment = FulfillmentType.Delivery,
            BranchCode = "CARMONA",
            Items = [new KitchenCapacityItem(medId, 1)]
        }, CancellationToken.None);

        Assert.Empty(wholeEval.ZeroPitBellySuggestions!);
    }

    [Fact]
    public async Task EvaluateAsyncConfirmsZeroPitFitSuppressesFalseCollisionAndReturnsUncappedFullDaySlots()
    {
        await using var connection = new SqliteConnection("DataSource=:memory:");
        await connection.OpenAsync();
        var options = new DbContextOptionsBuilder<LechonDbContext>().UseSqlite(connection).Options;
        await using var db = new TestSqliteDbContext(options);
        await db.Database.EnsureCreatedAsync();

        var branch = await db.KitchenBranches.FirstOrDefaultAsync(b => b.Code == "CARMONA");
        if (branch is null)
        {
            branch = new KitchenBranch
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
            };
            db.KitchenBranches.Add(branch);
        }
        else
        {
            branch.TotalPits = 14;
            branch.SafeBelliesPerPit = 3;
            branch.AllowBellyPiggybackOnSmallMedium = true;
            branch.EarliestSalangTime = "03:00";
        }

        // Seed PeakHoliday batches so Batch 2 (2 PM) precedes Batch 3 (4 PM) for cross-batch overlap testing
        var existingPresets = await db.KitchenBatchPresets
            .Where(p => p.BranchCode == "CARMONA" && p.ScheduleType == "PeakHoliday")
            .ToListAsync();
        if (existingPresets.Count == 0)
        {
            db.KitchenBatchPresets.AddRange(
                new KitchenBatchPreset
                {
                    BranchCode = "CARMONA", ScheduleType = "PeakHoliday", BatchCode = "PEAK_B2",
                    Label = "Batch 2 (2 PM)", StartTime = TimeSpan.FromHours(11), EndTime = TimeSpan.FromHours(14, 59),
                    AnchorTime = TimeSpan.FromHours(14), MaxPits = 14, IsActive = true, SortOrder = 2
                },
                new KitchenBatchPreset
                {
                    BranchCode = "CARMONA", ScheduleType = "PeakHoliday", BatchCode = "PEAK_B3",
                    Label = "Batch 3 (4 PM)", StartTime = TimeSpan.FromHours(15), EndTime = TimeSpan.FromHours(23),
                    AnchorTime = TimeSpan.FromHours(16), MaxPits = 14, IsActive = true, SortOrder = 3
                });
        }

        async Task<int> EnsureCategoryAsync(string name, decimal minWeight, int cookMinutes)
        {
            var cat = await db.ItemCategories.FirstOrDefaultAsync(c => c.Name == name);
            if (cat is null)
            {
                cat = new ItemCategory { Name = name, MinimumWeightKg = minWeight, BasePrice = 1000m, IsActive = true };
                db.ItemCategories.Add(cat);
                await db.SaveChangesAsync();
            }
            var profile = await db.ProductCookingProfiles.FirstOrDefaultAsync(p => p.ItemCategoryId == cat.Id);
            if (profile is null)
            {
                db.ProductCookingProfiles.Add(new ProductCookingProfile
                {
                    ItemCategoryId = cat.Id,
                    SalangDurationMinutes = cookMinutes
                });
            }
            else
            {
                profile.SalangDurationMinutes = cookMinutes;
            }
            await db.SaveChangesAsync();
            return cat.Id;
        }

        var xsId = await EnsureCategoryAsync("XS", 14m, 180);
        var medId = await EnsureCategoryAsync("M", 22m, 180);
        var largeId = await EnsureCategoryAsync("L", 26m, 210);
        var belly3Id = await EnsureCategoryAsync("Belly 3kg", 3m, 120);

        void AddPersistedOrder(string reference, string customer, int catId, DateTime salang, DateTime departure, string? batchCode = null)
        {
            db.Orders.Add(new Order
            {
                OrderReference = reference,
                CustomerName = customer,
                ContactNumber = "09170000000",
                DeliveryAddress = "Carmona",
                KitchenBranch = "CARMONA",
                KitchenBatchCode = batchCode,
                Fulfillment = FulfillmentType.Delivery,
                TargetDeliveryTime = departure.AddMinutes(15),
                RiderDepartureTime = departure,
                OrderItems =
                [
                    new OrderItem
                    {
                        ItemCategoryId = catId,
                        Quantity = 1,
                        Price = 1000m,
                        TotalPrice = 1000m,
                        OrderItemSchedules =
                        [
                            new OrderItemSchedule
                            {
                                UnitIndex = 1,
                                UnitTotal = 1,
                                SalangStartTime = salang,
                                TahiStartTime = salang.AddHours(-1),
                                PackagingStartTime = departure.AddMinutes(-30)
                            }
                        ]
                    }
                ]
            });
        }

        // Fill 14/14 pits across 1:30 PM - 3:30 PM (overlapping Batch 2 ending at 2:00 PM):
        // 2x unused M tips at 1:30 PM (yielding 4:00 PM dep) + 12x L hosts at 12:30 PM (ending 4:00 PM, Batch 2 @ 2 PM)
        AddPersistedOrder("123126-101", "Host M1", medId, At(Dec31, 13, 30), At(Dec31, 16, 50), "PEAK_B3");
        AddPersistedOrder("123126-102", "Host M2", medId, At(Dec31, 13, 30), At(Dec31, 16, 50), "PEAK_B3");
        for (var i = 0; i < 12; i++)
        {
            AddPersistedOrder($"123126-2{i:D2}", $"Big L {i}", largeId, At(Dec31, 12, 30), At(Dec31, 16, 30), "PEAK_B2");
        }

        // Add 6 more distinct <=M host times across the day so total unique zero-pit departure times = 7 (> 5!)
        // Start Afternoon XS at 4:00 PM (right when the 12x L hosts clear) so 1:30-3:30 PM stays at exact 14/14 cap!
        AddPersistedOrder("123126-301", "Morning XS", xsId, At(Dec31, 6, 30), At(Dec31, 9, 45), "PEAK_B2");
        AddPersistedOrder("123126-302", "Morning M", medId, At(Dec31, 7, 0), At(Dec31, 10, 30), "PEAK_B2");
        AddPersistedOrder("123126-303", "Midday XS", xsId, At(Dec31, 9, 0), At(Dec31, 12, 30), "PEAK_B2");
        AddPersistedOrder("123126-304", "Afternoon XS", xsId, At(Dec31, 16, 0), At(Dec31, 19, 30), "PEAK_B3");
        AddPersistedOrder("123126-305", "Evening M", medId, At(Dec31, 17, 0), At(Dec31, 20, 30), "PEAK_B3");
        AddPersistedOrder("123126-306", "Late M", medId, At(Dec31, 17, 30), At(Dec31, 21, 0), "PEAK_B3");

        await db.SaveChangesAsync();

        var service = new KitchenCapacityService(db);

        // 1) 1x Belly 3kg @ 4:00 PM dep (4:15 PM delivery) rides M Tip @ 1:30 PM Salang (14 -> 14/14, 0 extra pits)
        var bellyEval = await service.EvaluateAsync(new KitchenCapacityRequest
        {
            Date = Dec31,
            TargetTime = "16:15",
            RiderDepartureTime = "16:00",
            Fulfillment = FulfillmentType.Delivery,
            BranchCode = "CARMONA",
            BatchCode = "PEAK_B3",
            Items = [new KitchenCapacityItem(belly3Id, 1)]
        }, CancellationToken.None);

        Assert.True(bellyEval.IsZeroPitBellyFit);
        Assert.Equal("M Tip", bellyEval.ZeroPitFitSourceLabel);
        Assert.Equal(At(Dec31, 13, 30), bellyEval.ZeroPitFitSalangTime);
        Assert.Equal(At(Dec31, 16, 0), bellyEval.ZeroPitFitDepartureWindowStart);
        Assert.Equal(At(Dec31, 16, 30), bellyEval.ZeroPitFitDepartureWindowEnd);
        Assert.Equal(14, bellyEval.CurrentPits);
        Assert.Equal(14, bellyEval.ProjectedPits);
        Assert.False(bellyEval.RequiresOwnerOverride);
        // False 14 -> 14/14 cross-batch collision warning MUST be suppressed!
        Assert.Empty(bellyEval.CrossBatchCollisions);
        // Uncapped full-day suggestions (>5) including afternoon/evening slots with safe window & slot count
        Assert.NotNull(bellyEval.ZeroPitBellySuggestions);
        Assert.Equal(6, bellyEval.ZeroPitBellySuggestions!.Count);
        Assert.Contains(bellyEval.ZeroPitBellySuggestions, slot => slot.RecommendedDepartureTime == At(Dec31, 11, 30));
        var fourPmSlot = Assert.Single(bellyEval.ZeroPitBellySuggestions, s => s.RecommendedDepartureTime == At(Dec31, 16, 0));
        Assert.Equal(2, fourPmSlot.AvailableSlotCount);
        Assert.Equal(At(Dec31, 16, 30), fourPmSlot.SafeDepartureWindowEnd);
        Assert.Equal("M Tip", fourPmSlot.SourceSummary);
        Assert.Contains(bellyEval.ZeroPitBellySuggestions, s => s.RecommendedDepartureTime == At(Dec31, 20, 0));

        // A Whole-Lechon cart may exceed its own wave budget, independently of physical overlap.
        var wholeEval = await service.EvaluateAsync(new KitchenCapacityRequest
        {
            Date = Dec31,
            TargetTime = "16:45",
            RiderDepartureTime = "16:30",
            Fulfillment = FulfillmentType.Delivery,
            BranchCode = "CARMONA",
            BatchCode = "PEAK_B3",
            Items = [new KitchenCapacityItem(largeId, 1)]
        }, CancellationToken.None);

        Assert.False(wholeEval.IsZeroPitBellyFit);
        Assert.True(wholeEval.RequiresOwnerOverride);
        Assert.Empty(wholeEval.CrossBatchCollisions);
    }
}
