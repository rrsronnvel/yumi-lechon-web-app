using System.Security.Claims;
using LechonSystem.Api.Data;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Common;

internal static class StaffAuthorization
{
    public static IServiceCollection AddStaffAuthorization(this IServiceCollection services) =>
        services.AddAuthorization(options =>
            options.AddPolicy(AppRoles.RiderAssignmentPolicy, policy => policy
                .RequireAuthenticatedUser()
                .RequireAssertion(context => AppRoles.CanAssignRiders(
                    context.User.FindFirstValue(ClaimTypes.Role),
                    context.User.HasClaim(AppRoles.RiderAssignmentClaim, "true")))));

    public static async Task ValidateSessionAsync(TokenValidatedContext context)
    {
        var principal = context.Principal;
        var claimedRole = principal?.FindFirstValue(ClaimTypes.Role);
        if (!int.TryParse(principal?.FindFirstValue(ClaimTypes.NameIdentifier), out var id))
        {
            context.Fail("The session does not identify a staff account.");
            return;
        }

        var db = context.HttpContext.RequestServices.GetRequiredService<LechonDbContext>();
        var currentUser = await db.Users.AsNoTracking().Where(user => user.Id == id && user.IsActive)
            .Select(user => new { user.Role, user.CanAssignRiders }).SingleOrDefaultAsync(context.HttpContext.RequestAborted);
        if (currentUser == null || currentUser.Role != claimedRole || principal?.Identity is not ClaimsIdentity identity)
        {
            context.Fail("The staff account changed. Sign in again.");
            return;
        }

        // Resolve the Cashier permission from storage for each authenticated request.
        foreach (var claim in identity.FindAll(AppRoles.RiderAssignmentClaim).ToList())
            identity.RemoveClaim(claim);
        var canAssignRiders = AppRoles.CanAssignRiders(currentUser.Role, currentUser.CanAssignRiders);
        identity.AddClaim(new Claim(AppRoles.RiderAssignmentClaim, canAssignRiders ? "true" : "false"));
    }
}
