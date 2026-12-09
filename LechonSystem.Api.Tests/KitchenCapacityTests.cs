using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using LechonSystem.Api.Services;
using Xunit;

namespace LechonSystem.Api.Tests;

public class KitchenCapacityTests
{
    private static readonly DateOnly Day = new(2026, 12, 5);
    private static readonly ItemCategory Medium = new() { Id = 4, Name = "M", MinimumWeightKg = 22m, IsActive = true };
    private static readonly ItemCategory SmallBelly = new() { Id = 10, Name = "Belly 2kg", MinimumWeightKg = 2m, IsActive = true };
    private static readonly ItemCategory LargeBelly = new() { Id = 13, Name = "Belly 5kg", MinimumWeightKg = 5m, IsActive = true };
    private static readonly ProductCookingProfile[] Profiles =
    [
        new() { ItemCategoryId = Medium.Id, SalangDurationMinutes = 180 },
        new() { ItemCategoryId = SmallBelly.Id, SalangDurationMinutes = 120 },
        new() { ItemCategoryId = LargeBelly.Id, SalangDurationMinutes = 135 }
    ];

    [Fact]
    public void ANewRoastCanStartAtCookFinishWhileTheFirstIsBeingPacked()
    {
        var day = Project([
            MakeOrder(1, Medium, At(6), At(9, 30)),
            MakeOrder(2, Medium, At(9), At(12, 30))
        ], pits: 1);

        var hour = day.HourlyLoads.Single(load => load.Hour == 9);
        var cleared = Assert.Single(hour.ClearingPits);
        var roast = Assert.Single(cleared.Orders);
        Assert.Equal(At(9), roast.CookFinishTime);
        Assert.Equal(At(9, 30), roast.DepartureTime);
        Assert.Equal(1, cleared.PitsCleared);
        Assert.Equal(1, hour.PeakPitsUsed);
        Assert.Equal("2", Assert.Single(hour.ActiveRoasts).OrderReference);
        Assert.Equal(1, day.PeakConcurrentPits);
    }

    [Fact]
    public void HourlyAndHalfHourlyLoadsReportTheSameMidHourOpening()
    {
        var day = Project([
            MakeOrder(1, Medium, At(6, 30), At(10), quantity: 9),
            MakeOrder(2, Medium, At(7, 30), At(11), quantity: 5)
        ]);

        var hour = day.HourlyLoads.Single(load => load.Hour == 9);
        var halfHour = day.HalfHourLoads.Single(load => load.StartTime == At(9, 30));
        Assert.True(hour.ClearsMidHour);
        Assert.Equal(14, hour.PeakPitsUsed);
        Assert.Equal(5, hour.EndOfHourPits);
        Assert.Equal(14, hour.Checkpoints[0].ActivePits);
        Assert.Equal(5, hour.Checkpoints[1].ActivePits);
        Assert.Equal(9, halfHour.FreePits);
        Assert.Equal(9, halfHour.ClearingCount);
        Assert.Equal(35, day.HalfHourLoads.Count);
        Assert.Equal(At(20), day.HalfHourLoads[^1].StartTime);
        Assert.Equal(At(9, 30), hour.OpenWindow!.SalangTime);
        Assert.Contains(hour.OpenWindow.Departures, window =>
            window.SizeLabel == "Belly" && window.EarliestDeparture == At(12) && window.LatestDeparture == At(12, 15));
        Assert.Equal(new KitchenNextOpenWave(At(9, 30), 9), Assert.Single(day.Batches).NextOpenWave);
    }

    [Fact]
    public void LockedWholeAndBellyPoleClearsWhenTheHostFinishes()
    {
        var day = Project([
            MakeOrder(1, Medium, At(6, 15), At(9, 45)),
            MakeOrder(2, SmallBelly, At(6), At(8, 30))
        ], links: [
            new() { Id = 1, ScheduleDate = Day, HostOrderId = 1, BellyOrderId = 2,
                SyncedSalangTime = At(6), SyncedTahiTime = At(5), BellyPullOffTime = At(8) }
        ]);

        Assert.Empty(day.HourlyLoads.Single(load => load.Hour == 8).ClearingPits);
        var clearing = Assert.Single(day.HourlyLoads.Single(load => load.Hour == 9).ClearingPits);
        Assert.Equal(At(9), clearing.CookFinishTime);
        Assert.Equal(1, clearing.PitsCleared);
        Assert.Equal("M", Assert.Single(clearing.Orders).Size);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void BellyOnlyPoleClearsAtTheLongestMemberCookFinish(bool isLocked)
    {
        var group = new BellyPoleGroup
        {
            Id = 1, ScheduleDate = Day, SyncedSalangTime = At(6), SyncedTahiTime = At(5, 30),
            Members = [new() { ScheduleDate = Day, BellyOrderId = 1 }, new() { ScheduleDate = Day, BellyOrderId = 2 }]
        };
        var day = Project([
            MakeOrder(1, SmallBelly, At(6), At(8, 30)),
            MakeOrder(2, LargeBelly, At(6, 15), At(9))
        ], bellyGroups: isLocked ? [group] : []);

        Assert.Equal(1, day.PeakConcurrentPits);
        var clearing = Assert.Single(day.HourlyLoads.Single(load => load.Hour == 8).ClearingPits);
        Assert.Equal(At(8, 15), clearing.CookFinishTime);
        var pole = Assert.Single(clearing.Orders);
        Assert.True(pole.IsBellyPoleGroup);
        Assert.Equal(isLocked, pole.IsLockedPole);
        Assert.Equal(2, pole.Quantity);
        Assert.Equal(0, day.HalfHourLoads.Single(load => load.StartTime == At(8, 30)).ActivePits);
    }

    [Fact]
    public void AShortManualScheduleEndsAtDepartureAndAfterSalang()
    {
        var order = MakeOrder(1, Medium, At(9, 15), At(9, 30));
        order.OrderItems[0].OrderItemSchedules[0].IsManualOverride = true;
        var day = Project([order]);

        var clearing = Assert.Single(day.HourlyLoads.Single(load => load.Hour == 9).ClearingPits);
        var roast = Assert.Single(clearing.Orders);
        Assert.Equal(At(9, 15), roast.SalangTime);
        Assert.Equal(At(9, 30), roast.CookFinishTime);
        Assert.Equal(0, day.HalfHourLoads.Single(load => load.StartTime == At(9, 30)).ActivePits);
    }

    private static DateTime At(int hour, int minute = 0) => Day.ToDateTime(new TimeOnly(hour, minute));

    private static Order MakeOrder(int id, ItemCategory category, DateTime salang, DateTime departure, int quantity = 1) => new()
    {
        Id = id, OrderReference = id.ToString(), TargetDeliveryTime = departure, RiderDepartureTime = departure,
        OrderItems = [
            new()
            {
                Id = id, ItemCategoryId = category.Id, ItemCategory = category, Quantity = quantity,
                OrderItemSchedules = [
                    new() { Id = id, UnitTotal = quantity, SalangStartTime = salang,
                        TahiStartTime = salang.AddHours(-1), PackagingStartTime = departure.AddMinutes(-30) }
                ]
            }
        ]
    };

    private static KitchenCapacityDay Project(Order[] orders, int pits = 14, PiggybackPoleLink[]? links = null,
        BellyPoleGroup[]? bellyGroups = null) =>
        KitchenCapacityService.ProjectDayFromMemory(Day,
            new() { Id = 1, Code = "CARMONA", TotalPits = pits },
            orders, [Medium, SmallBelly, LargeBelly], Profiles, [
                new() { Id = 1, BranchCode = "CARMONA", BatchCode = "WKND_B2", ScheduleType = "Weekend",
                    Label = "10 AM", AnchorTime = TimeSpan.FromHours(10), EndTime = TimeSpan.FromHours(23), MaxPits = pits }
            ], links, bellyGroups: bellyGroups);
}
