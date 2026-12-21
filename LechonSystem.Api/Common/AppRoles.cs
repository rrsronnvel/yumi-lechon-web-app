namespace LechonSystem.Api.Common;

public static class AppRoles
{
    public const string Owner = "Owner";
    public const string Admin = "Admin";
    public const string Manager = "Manager";
    public const string Cashier = "Cashier";
    public const string Accountant = "Accountant";

    public const string Operations = Owner + "," + Admin + "," + Manager + "," + Cashier;
    public const string Dispatch = Owner + "," + Admin + "," + Manager;
    public const string Settings = Owner + "," + Admin;
    public const string Expenses = Owner + "," + Accountant;
    public const string RiderAssignmentPolicy = "RiderAssignment";
    public const string RiderAssignmentClaim = "can_assign_riders";

    public static bool CanAssignRiders(string? role, bool granted) =>
        role is Owner or Admin or Manager || (role == Cashier && granted);

    public static string Normalize(string? role)
    {
        var value = role?.Trim();
        foreach (var canonical in new[] { Owner, Admin, Manager, Cashier, Accountant })
            if (string.Equals(value, canonical, StringComparison.OrdinalIgnoreCase))
                return canonical;
        throw new ArgumentException("Role must be Owner, Admin, Manager, Cashier, or Accountant.");
    }
}
