using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using LechonSystem.Api.Common;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Xunit;

namespace LechonSystem.Api.Tests;

public class ShiftPlannerTests
{
    private const string TestPassword = "Test-only password";

    [Fact]
    public async Task OvernightPrevNightTahiAndOverlappingShiftBottlenecksCalculateAccurately()
    {
        await using var api = await FinanceOperationsTests.TestApi.StartAsync();
        await using (var db = api.OpenDb())
        {
            db.KitchenBranches.Add(new KitchenBranch
            {
                Code = "CARMONA",
                Name = "Carmona Main",
                TotalPits = 14,
                IsActive = true,
                IsDefault = true,
                PeakOvenEnabled = true,
                PeakOvenBellyCapacity = 10
            });

            // Dec 24, 2026 roasts:
            // 1) Two whole pigs starting Tahi on previous night (Dec 23 23:15 and 23:45 -> offset -45 and -15 -> Prev 11 PM bucket [-60])
            //    One is XL (heavyweight), one is Draft M -> 2 whole = 30m at default 15m/pig
            var prevNightOrder1 = MakeRoastOrder("DEC24-001", "Early Heavy", 6 /* XL */,
                tahi: new DateTime(2026, 12, 23, 23, 15, 0),
                salang: new DateTime(2026, 12, 24, 0, 15, 0),
                departure: new DateTime(2026, 12, 24, 6, 30, 0),
                delivery: new DateTime(2026, 12, 24, 7, 0, 0));

            var prevNightDraft = MakeRoastOrder("DEC24-002", "Draft Early", 4 /* M */,
                tahi: new DateTime(2026, 12, 23, 23, 45, 0),
                salang: new DateTime(2026, 12, 24, 0, 45, 0),
                departure: new DateTime(2026, 12, 24, 6, 30, 0),
                delivery: new DateTime(2026, 12, 24, 7, 0, 0),
                isDraft: true);

            // 2) Heavy 4:00 AM Tahi surge: 4 whole (60m) + 2 bellies (10m) = 70m required
            //    With 1 Taga-Tahi (60m): Bottleneck (overload 10m)
            //    With 2 Taga-Tahi (120m): Balanced (58%)
            var fourAmOrders = new[]
            {
                MakeRoastOrder("DEC24-003", "Surge A", 4 /* M */, new DateTime(2026, 12, 24, 4, 0, 0), new DateTime(2026, 12, 24, 5, 0, 0), new DateTime(2026, 12, 24, 9, 30, 0), new DateTime(2026, 12, 24, 10, 0, 0)),
                MakeRoastOrder("DEC24-004", "Surge B", 7 /* XXL */, new DateTime(2026, 12, 24, 4, 10, 0), new DateTime(2026, 12, 24, 5, 10, 0), new DateTime(2026, 12, 24, 9, 30, 0), new DateTime(2026, 12, 24, 10, 0, 0)),
                MakeRoastOrder("DEC24-005", "Surge C", 4 /* M */, new DateTime(2026, 12, 24, 4, 20, 0), new DateTime(2026, 12, 24, 5, 20, 0), new DateTime(2026, 12, 24, 9, 30, 0), new DateTime(2026, 12, 24, 10, 0, 0)),
                MakeRoastOrder("DEC24-006", "Surge D", 4 /* M */, new DateTime(2026, 12, 24, 4, 30, 0), new DateTime(2026, 12, 24, 5, 30, 0), new DateTime(2026, 12, 24, 9, 30, 0), new DateTime(2026, 12, 24, 10, 0, 0)),
                MakeRoastOrder("DEC24-007", "Belly 1", 11 /* Belly 3kg */, new DateTime(2026, 12, 24, 4, 35, 0), new DateTime(2026, 12, 24, 5, 5, 0), new DateTime(2026, 12, 24, 9, 30, 0), new DateTime(2026, 12, 24, 10, 0, 0)),
                MakeRoastOrder("DEC24-008", "Belly 2", 11 /* Belly 3kg */, new DateTime(2026, 12, 24, 4, 45, 0), new DateTime(2026, 12, 24, 5, 15, 0), new DateTime(2026, 12, 24, 9, 30, 0), new DateTime(2026, 12, 24, 10, 0, 0)),
            };

            // 3) 8:00 AM Saluhan Overlap hour: 7 whole pigs (105m required)
            //    Shift 1 has 1 Taga-Tahi (60m), Shift 2 has 1 distinct Taga-Tahi (60m) -> Overlap gives 2 Taga-Tahi (120m) -> 105/120 = 87.5% -> Tight!
            var eightAmOrders = Enumerable.Range(1, 7).Select(i =>
                MakeRoastOrder($"DEC24-08{i}", $"Overlap {i}", 4 /* M */,
                    tahi: new DateTime(2026, 12, 24, 8, (i - 1) * 5, 0),
                    salang: new DateTime(2026, 12, 24, 9, (i - 1) * 5, 0),
                    departure: new DateTime(2026, 12, 24, 13, 30, 0),
                    delivery: new DateTime(2026, 12, 24, 14, 0, 0))).ToArray();

            db.Orders.AddRange(prevNightOrder1, prevNightDraft);
            db.Orders.AddRange(fourAmOrders);
            db.Orders.AddRange(eightAmOrders);
            await db.SaveChangesAsync();
        }

        api.Authenticate(AppRoles.Owner);

        // Before adding shifts: Prev 11 PM, 4 AM, 8 AM should all be Unstaffed
        var initialDay = await api.Client.GetFromJsonAsync<ShiftPlannerDayResponseDto>("/api/shift-planner/day?date=2026-12-24");
        Assert.NotNull(initialDay);
        Assert.True(initialDay.IsPeakDate);
        Assert.Equal(13, initialDay.TotalWhole);
        Assert.Equal(2, initialDay.TotalBellies);
        Assert.Equal(1, initialDay.DraftRoastCount);

        var prev11 = initialDay.HourlyTahiLoads.Single(h => h.HourOffsetMinutes == -60);
        Assert.Equal("Prev 11 PM", prev11.Label);
        Assert.Equal(2, prev11.WholeCount);
        Assert.Equal(1, prev11.HeavyweightCount);
        Assert.Equal(30, prev11.RequiredTahiMinutes);
        Assert.Equal("Unstaffed", prev11.Status);
        Assert.Equal(1, prev11.RecommendedTagaTahi);

        var fourAm = initialDay.HourlyTahiLoads.Single(h => h.HourOffsetMinutes == 240);
        Assert.Equal(4, fourAm.WholeCount);
        Assert.Equal(1, fourAm.HeavyweightCount);
        Assert.Equal(2, fourAm.BellyCount);
        Assert.Equal(70, fourAm.RequiredTahiMinutes);
        Assert.Equal(2, fourAm.RecommendedTagaTahi);
        Assert.Equal("Unstaffed", fourAm.Status);

        // Apply 1-click 2-Shift Peak Standard preset
        using var presetResp = await api.Client.PostAsJsonAsync("/api/shift-planner/day/preset", new ApplyShiftPresetRequest
        {
            ScheduleDate = "2026-12-24",
            ReplaceExisting = false
        });
        Assert.Equal(HttpStatusCode.OK, presetResp.StatusCode);
        var withPreset = await presetResp.Content.ReadFromJsonAsync<ShiftPlannerDayResponseDto>();
        Assert.NotNull(withPreset);
        Assert.Equal(2, withPreset.Shifts.Count);
        Assert.Equal(-60, withPreset.Shifts[0].StartOffsetMinutes);
        Assert.Equal(540, withPreset.Shifts[0].EndOffsetMinutes);
        Assert.Equal(480, withPreset.Shifts[1].StartOffsetMinutes);
        Assert.Equal(1200, withPreset.Shifts[1].EndOffsetMinutes); // 8:00 PM on Dec 24!
        Assert.Single(withPreset.OverlapSummaries);
        Assert.Equal("8:00 AM – 9:00 AM", withPreset.OverlapSummaries[0].OverlapLabel);

        // Re-applying without replaceExisting returns 409 Conflict
        using var conflictResp = await api.Client.PostAsJsonAsync("/api/shift-planner/day/preset", new ApplyShiftPresetRequest
        {
            ScheduleDate = "2026-12-24",
            ReplaceExisting = false
        });
        Assert.Equal(HttpStatusCode.Conflict, conflictResp.StatusCode);

        // Create 2 distinct Taga-Tahi crew members and assign 1 to Shift 1 and 1 to Shift 2
        var crew1 = await CreateCrew(api.Client, "Kuya Mario", ShiftStationCodes.TagaTahi);
        var crew2 = await CreateCrew(api.Client, "Kuya Dante", ShiftStationCodes.TagaTahi);
        await AssignCrew(api.Client, withPreset.Shifts[0].Id, crew1.Id, ShiftStationCodes.TagaTahi);
        await AssignCrew(api.Client, withPreset.Shifts[1].Id, crew2.Id, ShiftStationCodes.TagaTahi);

        var staffedDay = await api.Client.GetFromJsonAsync<ShiftPlannerDayResponseDto>("/api/shift-planner/day?date=2026-12-24");
        Assert.NotNull(staffedDay);

        // Prev 11 PM: 30m required vs 60m available (1 staff) -> Balanced (50%)
        var prev11Staffed = staffedDay.HourlyTahiLoads.Single(h => h.HourOffsetMinutes == -60);
        Assert.Equal(1, prev11Staffed.ScheduledTagaTahi);
        Assert.Equal("Balanced", prev11Staffed.Status);

        // 4 AM: 70m required vs 60m available (1 staff) -> Bottleneck (10m short)
        var fourAmStaffed = staffedDay.HourlyTahiLoads.Single(h => h.HourOffsetMinutes == 240);
        Assert.Equal(1, fourAmStaffed.ScheduledTagaTahi);
        Assert.Equal("Bottleneck", fourAmStaffed.Status);
        Assert.Equal(10, fourAmStaffed.OverloadMinutes);
        Assert.Contains("Short by 10m", fourAmStaffed.Suggestion);

        // 8 AM overlap: Shift 1 + Shift 2 = 2 distinct Taga-Tahi (120m available) vs 105m required -> Tight (>85%)
        var eightAmStaffed = staffedDay.HourlyTahiLoads.Single(h => h.HourOffsetMinutes == 480);
        Assert.Equal(2, eightAmStaffed.ScheduledTagaTahi);
        Assert.Equal(120, eightAmStaffed.AvailableTahiMinutes);
        Assert.Equal(105, eightAmStaffed.RequiredTahiMinutes);
        Assert.Equal("Tight", eightAmStaffed.Status);

        // Add a 2nd Taga-Tahi to Shift 1 -> 4 AM transitions from Bottleneck -> Balanced (70/120 = 58%)
        var crew3 = await CreateCrew(api.Client, "Kuya Noel", ShiftStationCodes.TagaTahi);
        await AssignCrew(api.Client, withPreset.Shifts[0].Id, crew3.Id, ShiftStationCodes.TagaTahi);

        var balancedDay = await api.Client.GetFromJsonAsync<ShiftPlannerDayResponseDto>("/api/shift-planner/day?date=2026-12-24");
        Assert.Equal("Balanced", balancedDay!.HourlyTahiLoads.Single(h => h.HourOffsetMinutes == 240).Status);

        // Custom Tahi pace benchmark (20m/whole, 10m/belly): 4 AM becomes 4*20 + 2*10 = 100m vs 120m -> Tight (83%? No, 100/120=83% -> Balanced; 25m/whole -> 120m -> Tight; 30m/whole -> 140m -> Bottleneck)
        using var paceResp = await api.Client.PutAsJsonAsync("/api/shift-planner/day/settings", new UpdateShiftSettingsRequest
        {
            ScheduleDate = "2026-12-24",
            WholePigTahiMinutes = 30,
            BellyTahiMinutes = 10
        });
        paceResp.EnsureSuccessStatusCode();
        var customPaceDay = await api.Client.GetFromJsonAsync<ShiftPlannerDayResponseDto>("/api/shift-planner/day?date=2026-12-24");
        var customFourAm = customPaceDay!.HourlyTahiLoads.Single(h => h.HourOffsetMinutes == 240);
        Assert.Equal(140, customFourAm.RequiredTahiMinutes);
        Assert.Equal("Bottleneck", customFourAm.Status);
    }

    [Fact]
    public async Task CopyFromDateTagaLechonSubGroupsAndCrewCrudDeduplicateCleanly()
    {
        await using var api = await FinanceOperationsTests.TestApi.StartAsync();
        await using (var db = api.OpenDb())
        {
            db.KitchenBranches.Add(new KitchenBranch
            {
                Code = "CARMONA",
                Name = "Carmona Main",
                TotalPits = 14,
                IsActive = true,
                IsDefault = true,
                PeakOvenEnabled = true,
                PeakOvenBellyCapacity = 10
            });
            await db.SaveChangesAsync();
        }

        api.Authenticate(AppRoles.Manager);

        // Crew CRUD + case-insensitive deduplication
        var pitA = await CreateCrew(api.Client, "Rico Santos", ShiftStationCodes.TagaLechon, "Pit 1-7");
        var dup = await CreateCrew(api.Client, "rico santos", ShiftStationCodes.TagaLechon, "Pit 1-7");
        Assert.Equal(pitA.Id, dup.Id);

        var pitB = await CreateCrew(api.Client, "Lito Cruz", ShiftStationCodes.TagaLechon, "Pit 8-14");
        var ovenCrew = await CreateCrew(api.Client, "Benjie Reyes", ShiftStationCodes.TagaLechon, "Oven");

        // Update crew + soft deactivate + reactivate via Create
        using var patchResp = await api.Client.PatchAsJsonAsync($"/api/shift-planner/crew/{ovenCrew.Id}", new UpdateDispatchCrewRequest
        {
            IsActive = false
        });
        patchResp.EnsureSuccessStatusCode();
        var activeCrew = await api.Client.GetFromJsonAsync<List<DispatchCrewMemberDto>>("/api/shift-planner/crew");
        Assert.DoesNotContain(activeCrew!, c => c.Id == ovenCrew.Id);

        var reactivated = await CreateCrew(api.Client, "BENJIE REYES", ShiftStationCodes.TagaLechon, "Oven");
        Assert.Equal(ovenCrew.Id, reactivated.Id);
        Assert.True(reactivated.IsActive);

        // Apply preset on Dec 24 and assign all 3 Taga-Lechon sub-groups
        using var preset = await api.Client.PostAsJsonAsync("/api/shift-planner/day/preset", new ApplyShiftPresetRequest
        {
            ScheduleDate = "2026-12-24"
        });
        preset.EnsureSuccessStatusCode();
        var dec24 = await preset.Content.ReadFromJsonAsync<ShiftPlannerDayResponseDto>();
        var shift1Id = dec24!.Shifts[0].Id;

        await AssignCrew(api.Client, shift1Id, pitA.Id, ShiftStationCodes.TagaLechon, "Pit 1-7", "In 11 PM");
        await AssignCrew(api.Client, shift1Id, pitB.Id, ShiftStationCodes.TagaLechon, "Pit 8-14");
        await AssignCrew(api.Client, shift1Id, ovenCrew.Id, ShiftStationCodes.TagaLechon, "Oven", "Early Out 7 AM");

        // Copy Dec 24 -> Dec 31
        using var copyResp = await api.Client.PostAsJsonAsync("/api/shift-planner/day/copy-from", new CopyShiftsFromDateRequest
        {
            SourceDate = "2026-12-24",
            TargetDate = "2026-12-31",
            ReplaceExisting = false
        });
        Assert.Equal(HttpStatusCode.OK, copyResp.StatusCode);
        var dec31 = await copyResp.Content.ReadFromJsonAsync<ShiftPlannerDayResponseDto>();
        Assert.NotNull(dec31);
        Assert.Equal(2, dec31.Shifts.Count);
        var copiedAssignments = dec31.Shifts[0].Assignments;
        Assert.Equal(3, copiedAssignments.Count);
        Assert.Contains(copiedAssignments, a => a.SubGroup == "Pit 1-7" && a.CustomTimeNote == "In 11 PM");
        Assert.Contains(copiedAssignments, a => a.SubGroup == "Pit 8-14");
        Assert.Contains(copiedAssignments, a => a.SubGroup == "Oven" && a.CustomTimeNote == "Early Out 7 AM");
    }

    [Fact]
    public async Task RoleIsolationAllowsDispatchRolesAndBlocksCashierEvenWithRiderGrantAndAccountant()
    {
        await using var api = await FinanceOperationsTests.TestApi.StartAsync(verifyStaffSessions: true);
        var owner = MakeUser("sp-owner", AppRoles.Owner);
        var admin = MakeUser("sp-admin", AppRoles.Admin);
        var manager = MakeUser("sp-manager", AppRoles.Manager);
        var cashierWithRiders = MakeUser("sp-cashier", AppRoles.Cashier, canAssignRiders: true);
        var accountant = MakeUser("sp-accountant", AppRoles.Accountant);

        await using (var db = api.OpenDb())
        {
            db.KitchenBranches.Add(new KitchenBranch { Code = "CARMONA", Name = "Carmona", TotalPits = 14, IsActive = true, IsDefault = true });
            db.Users.AddRange(owner, admin, manager, cashierWithRiders, accountant);
            await db.SaveChangesAsync();
        }

        // Allowed roles: Owner, Admin, Manager
        foreach (var allowedUser in new[] { owner, admin, manager })
        {
            await SignInAs(api.Client, allowedUser.Username);
            using var getDay = await api.Client.GetAsync("/api/shift-planner/day?date=2026-12-24");
            Assert.Equal(HttpStatusCode.OK, getDay.StatusCode);
            using var getCrew = await api.Client.GetAsync("/api/shift-planner/crew");
            Assert.Equal(HttpStatusCode.OK, getCrew.StatusCode);
        }

        // Blocked roles: Cashier (even with CanAssignRiders=true) & Accountant
        foreach (var blockedUser in new[] { cashierWithRiders, accountant })
        {
            await SignInAs(api.Client, blockedUser.Username);
            using var getDay = await api.Client.GetAsync("/api/shift-planner/day?date=2026-12-24");
            Assert.Equal(HttpStatusCode.Forbidden, getDay.StatusCode);

            using var preset = await api.Client.PostAsJsonAsync("/api/shift-planner/day/preset", new ApplyShiftPresetRequest
            {
                ScheduleDate = "2026-12-24"
            });
            Assert.Equal(HttpStatusCode.Forbidden, preset.StatusCode);

            using var createCrew = await api.Client.PostAsJsonAsync("/api/shift-planner/crew", new CreateDispatchCrewRequest
            {
                FullName = "Unauthorized Crew",
                DefaultStation = ShiftStationCodes.TagaTahi
            });
            Assert.Equal(HttpStatusCode.Forbidden, createCrew.StatusCode);
        }
    }

    private static async Task<DispatchCrewMemberDto> CreateCrew(
        HttpClient client,
        string fullName,
        string station,
        string? subGroup = null)
    {
        using var resp = await client.PostAsJsonAsync("/api/shift-planner/crew", new CreateDispatchCrewRequest
        {
            FullName = fullName,
            DefaultStation = station,
            DefaultSubGroup = subGroup
        });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<DispatchCrewMemberDto>())!;
    }

    private static async Task AssignCrew(
        HttpClient client,
        int shiftId,
        int crewId,
        string station,
        string? subGroup = null,
        string? customTimeNote = null)
    {
        using var resp = await client.PostAsJsonAsync($"/api/shift-planner/shifts/{shiftId}/assignments", new CreateShiftAssignmentRequest
        {
            CrewMemberId = crewId,
            Station = station,
            SubGroup = subGroup,
            CustomTimeNote = customTimeNote
        });
        resp.EnsureSuccessStatusCode();
    }

    private static Order MakeRoastOrder(
        string reference,
        string customer,
        int categoryId,
        DateTime tahi,
        DateTime salang,
        DateTime departure,
        DateTime delivery,
        bool isDraft = false) => new()
    {
        OrderReference = reference,
        CustomerName = customer,
        Fulfillment = FulfillmentType.Delivery,
        DeliveryAddress = "Carmona, Cavite",
        TargetDeliveryTime = delivery,
        RiderDepartureTime = departure,
        IsDraft = isDraft,
        GrandTotal = 12700m,
        OrderItems =
        [
            new OrderItem
            {
                ItemCategoryId = categoryId,
                Quantity = 1,
                Price = 12700m,
                TotalPrice = 12700m,
                OrderItemSchedules =
                [
                    new OrderItemSchedule
                    {
                        UnitIndex = 1,
                        UnitTotal = 1,
                        TargetDeliveryTime = delivery,
                        TahiStartTime = tahi,
                        SalangStartTime = salang,
                        PackagingStartTime = departure.AddMinutes(-30),
                        IsManualOverride = true
                    }
                ]
            }
        ]
    };

    private static User MakeUser(string username, string role, bool canAssignRiders = false) => new()
    {
        Username = username,
        FullName = username,
        Role = role,
        CanAssignRiders = canAssignRiders,
        PasswordHash = BCrypt.Net.BCrypt.HashPassword(TestPassword),
        IsActive = true
    };

    private static async Task SignInAs(HttpClient client, string username)
    {
        client.DefaultRequestHeaders.Authorization = null;
        using var resp = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest
        {
            Username = username,
            Password = TestPassword
        });
        resp.EnsureSuccessStatusCode();
        var auth = (await resp.Content.ReadFromJsonAsync<AuthResponseDto>())!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", auth.Token);
    }
}
