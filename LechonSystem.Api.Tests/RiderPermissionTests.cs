using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using LechonSystem.Api.Common;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace LechonSystem.Api.Tests;

public class RiderPermissionTests
{
    private const string TestPassword = "Test-only password";

    [Fact]
    public async Task CashierGrantChangesLiveSessionAndAllowsOnlyDispatchOperations()
    {
        await using var api = await FinanceOperationsTests.TestApi.StartAsync(verifyStaffSessions: true);
        var client = api.Client;
        var target = new DateTime(2026, 12, 24, 10, 0, 0);
        var cashier = MakeUser("testcashier", AppRoles.Cashier);
        var admin = MakeUser("testadmin", AppRoles.Admin);
        var owner = MakeUser("testowner", AppRoles.Owner);
        var order = new Order
        {
            OrderReference = "PRIVATE-REF", CustomerName = "Private Test Customer", GrandTotal = 12345m,
            Fulfillment = FulfillmentType.Delivery, DeliveryAddress = "Private Test Address",
            TargetDeliveryTime = target, RiderDepartureTime = target.AddMinutes(-20),
            OrderItems = [new() { ItemCategoryId = 4, Quantity = 1, OrderItemSchedules = [new()
            {
                UnitIndex = 1, UnitTotal = 1, TargetDeliveryTime = target,
                TahiStartTime = target.AddHours(-4), SalangStartTime = target.AddHours(-3),
                PackagingStartTime = target.AddMinutes(-40)
            }] }]
        };
        var schedule = order.OrderItems.Single().OrderItemSchedules.Single();
        await using (var db = api.OpenDb())
        {
            db.Users.AddRange(cashier, admin, owner);
            db.KitchenBranches.Add(new KitchenBranch { Code = "CARMONA", Name = "Carmona", IsActive = true, IsDefault = true });
            db.Orders.Add(order);
            await db.SaveChangesAsync();
        }

        var cashierSession = await SignIn(client, cashier.Username);
        Assert.False(cashierSession.CanAssignRiders);
        SelectSession(client, cashierSession);
        await Expect(HttpStatusCode.Forbidden, client.GetAsync("/api/schedules/daily-sheet?date=2026-12-24"));
        await Expect(HttpStatusCode.Forbidden, client.GetAsync("/api/logistics/today"));
        await Expect(HttpStatusCode.Forbidden, client.PutAsJsonAsync($"/api/orders/{order.Id}/riders", new { riderName = "Rider" }));
        await Expect(HttpStatusCode.OK, client.GetAsync("/api/dashboard/order-calendar?year=2026&month=12"));
        using (var availability = await client.GetAsync("/api/kitchen-capacity/day?date=2026-12-24&availabilityOnly=true"))
        {
            availability.EnsureSuccessStatusCode();
            var summary = await availability.Content.ReadFromJsonAsync<KitchenAvailabilityDay>();
            Assert.NotNull(summary);
            Assert.Equal(5, summary.Batches.Count);
            var json = await availability.Content.ReadAsStringAsync();
            Assert.DoesNotContain("Private Test", json);
            Assert.DoesNotContain("PRIVATE-REF", json);
            Assert.DoesNotContain("12345", json);
        }

        var adminSession = await SignIn(client, admin.Username);
        Assert.True(adminSession.CanAssignRiders);
        SelectSession(client, adminSession);
        await Expect(HttpStatusCode.Forbidden, client.PatchAsJsonAsync($"/api/users/{owner.Id}/permissions", new { canAssignRiders = true }));
        await Expect(HttpStatusCode.BadRequest, client.PatchAsJsonAsync($"/api/users/{cashier.Id}/permissions", new { }));
        await Expect(HttpStatusCode.BadRequest, client.PatchAsJsonAsync($"/api/users/{cashier.Id}/permissions", new { canAssignRiders = "true" }));
        await Expect(HttpStatusCode.OK, client.PatchAsJsonAsync($"/api/users/{cashier.Id}/permissions", new { canAssignRiders = true }));

        SelectSession(client, cashierSession);
        Assert.True((await client.GetFromJsonAsync<UserDto>("/api/auth/me"))!.CanAssignRiders);
        await Expect(HttpStatusCode.OK, client.GetAsync("/api/schedules/daily-sheet?date=2026-12-24"));
        await Expect(HttpStatusCode.OK, client.GetAsync("/api/logistics/today"));
        await Expect(HttpStatusCode.OK, client.GetAsync("/api/logistics/unassigned"));
        await Expect(HttpStatusCode.OK, client.GetAsync("/api/riders"));
        await Expect(HttpStatusCode.OK, client.PutAsJsonAsync($"/api/orders/{order.Id}/riders", new { riderName = "Assigned Rider" }));
        await Expect(HttpStatusCode.OK, client.PatchAsJsonAsync($"/api/schedules/{schedule.Id}", new { assignedRiderName = (string?)null }));
        await Expect(HttpStatusCode.Forbidden,
            client.PatchAsJsonAsync($"/api/schedules/{schedule.Id}", new { assignedRiderName = "Assigned Rider", remarks = "New remark" }));
        await Expect(HttpStatusCode.Forbidden,
            client.PutAsJsonAsync($"/api/schedules/items/{schedule.OrderItemId}/override", new { tahiStartTime = target, salangStartTime = target }));
        await Expect(HttpStatusCode.Forbidden, client.PostAsJsonAsync("/api/schedules/piggyback-links", new { }));
        await Expect(HttpStatusCode.Forbidden, client.PostAsJsonAsync($"/api/schedules/items/{schedule.Id}/cooking-station", new { station = "Oven" }));
        await Expect(HttpStatusCode.Forbidden, client.PostAsJsonAsync("/api/schedules/items/reset-auto", new { }));
        await Expect(HttpStatusCode.Forbidden, client.PostAsJsonAsync($"/api/logistics/downpayments/{order.Id}/verify", new { }));
        await Expect(HttpStatusCode.Forbidden, client.PostAsJsonAsync("/api/logistics/settlements/qr-session/test/owner-approve", new { }));
        await Expect(HttpStatusCode.Forbidden, client.PostAsJsonAsync($"/api/orders/{order.Id}/payments/1/void", new { }));
        await Expect(HttpStatusCode.Forbidden, client.PatchAsJsonAsync($"/api/users/{cashier.Id}/permissions", new { canAssignRiders = false }));
        await using (var db = api.OpenDb())
        {
            var savedOrder = await db.Orders.Include(item => item.DeliveryTrip).SingleAsync(item => item.Id == order.Id);
            Assert.Equal("Assigned Rider", savedOrder.DeliveryTrip!.RiderName);
            Assert.Equal(schedule.TahiStartTime, (await db.OrderItemSchedules.FindAsync(schedule.Id))!.TahiStartTime);
        }

        var grantedSession = await SignIn(client, cashier.Username);
        Assert.True(grantedSession.CanAssignRiders);
        var claim = new JwtSecurityTokenHandler().ReadJwtToken(grantedSession.Token).Claims
            .Single(entry => entry.Type == AppRoles.RiderAssignmentClaim);
        Assert.True(bool.Parse(claim.Value));
        SelectSession(client, adminSession);
        await Expect(HttpStatusCode.OK, client.PatchAsJsonAsync($"/api/users/{cashier.Id}/permissions", new { canAssignRiders = false }));
        SelectSession(client, grantedSession);
        Assert.False((await client.GetFromJsonAsync<UserDto>("/api/auth/me"))!.CanAssignRiders);
        await Expect(HttpStatusCode.Forbidden, client.GetAsync("/api/schedules/daily-sheets?date=2026-12-24"));
        await Expect(HttpStatusCode.Forbidden, client.GetAsync("/api/logistics/today"));
        await Expect(HttpStatusCode.Forbidden, client.PatchAsJsonAsync($"/api/schedules/{schedule.Id}", new { assignedRiderName = "Assigned Rider" }));
    }

    [Fact]
    public async Task StaffCreationAppliesEffectivePermissionsByRole()
    {
        await using var api = await FinanceOperationsTests.TestApi.StartAsync(verifyStaffSessions: true);
        await using (var db = api.OpenDb())
        {
            db.Users.Add(MakeUser("testowner", AppRoles.Owner));
            await db.SaveChangesAsync();
        }
        var client = api.Client;
        SelectSession(client, await SignIn(client, "testowner"));
        foreach (var entry in new[] { (AppRoles.Cashier, true), (AppRoles.Manager, true), (AppRoles.Accountant, false) })
        {
            using var response = await client.PostAsJsonAsync("/api/users", new CreateUserRequest
            {
                Username = "test" + entry.Item1.ToLowerInvariant(), FullName = entry.Item1,
                Password = TestPassword, Role = entry.Item1, CanAssignRiders = true
            });
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            Assert.Equal(entry.Item2, (await response.Content.ReadFromJsonAsync<UserListItemDto>())!.CanAssignRiders);
        }
        var accounts = await client.GetFromJsonAsync<UserListItemDto[]>("/api/users");
        Assert.True(Assert.Single(accounts!, account => account.Username == "testcashier").CanAssignRiders);
        Assert.False(Assert.Single(accounts!, account => account.Username == "testaccountant").CanAssignRiders);
    }

    private static User MakeUser(string username, string role) => new()
    {
        Username = username, FullName = username, Role = role,
        PasswordHash = BCrypt.Net.BCrypt.HashPassword(TestPassword)
    };

    private static async Task<AuthResponseDto> SignIn(HttpClient client, string username)
    {
        using var response = await client.PostAsJsonAsync("/api/auth/login", new LoginRequest { Username = username, Password = TestPassword });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<AuthResponseDto>())!;
    }

    private static void SelectSession(HttpClient client, AuthResponseDto session) =>
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.Token);

    private static async Task Expect(HttpStatusCode expected, Task<HttpResponseMessage> request)
    {
        using var response = await request;
        Assert.Equal(expected, response.StatusCode);
    }
}
