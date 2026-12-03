using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Services;

public sealed class SalesAdminService(LechonDbContext context)
{
    public Task<List<SalesAdmin>> ListAsync(bool includeInactive) => context.SalesAdmins.AsNoTracking()
        .Where(admin => includeInactive || admin.IsActive)
        .OrderBy(admin => admin.SortOrder).ThenBy(admin => admin.Name).ThenBy(admin => admin.Id)
        .ToListAsync();

    public async Task<Dictionary<string, string>> LoadNameMapAsync() => BuildNameMap(await ListAsync(includeInactive: true));

    internal static Dictionary<string, string> BuildNameMap(IEnumerable<SalesAdmin> roster)
    {
        var admins = roster.ToList();
        var nameMap = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var admin in admins)
            nameMap.TryAdd(admin.Name, admin.Name);
        foreach (var admin in admins)
        {
            foreach (var alias in SplitAliases(admin.AliasesCsv))
                nameMap.TryAdd(alias, admin.Name);
        }
        return nameMap;
    }

    internal static string? NormalizeName(string? name, IReadOnlyDictionary<string, string> nameMap)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var trimmedName = name.Trim();
        return nameMap.GetValueOrDefault(trimmedName, trimmedName);
    }

    public async Task<string?> NormalizeForOrderAsync(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var normalized = NormalizeName(name, await LoadNameMapAsync());
        if (normalized?.Length > 64)
            throw new ArgumentException("Assisted by admin must be 64 characters or fewer.");
        return normalized;
    }

    public async Task<SalesAdmin> SaveAsync(int? id, SaveSalesAdminRequest request)
    {
        var name = request.Name.Trim();
        if (name.Length == 0 || name.Contains(','))
            throw new ArgumentException("Enter an admin name without commas.");

        await using var transaction = await context.Database.BeginTransactionAsync();
        await SalesAdminSchema.LockAsync(context);

        var admin = id.HasValue ? await FindAsync(id.Value) : new SalesAdmin();
        var aliases = SplitAliases(request.AliasesCsv).ToList();
        if (id.HasValue && !string.Equals(admin.Name, name, StringComparison.OrdinalIgnoreCase))
            aliases.Add(admin.Name);

        var aliasesCsv = string.Join(',', aliases.Distinct(StringComparer.OrdinalIgnoreCase));
        if (aliases.Any(alias => alias.Length > 64) || aliasesCsv.Length > 1024)
            throw new ArgumentException("Aliases must be 64 characters or fewer, with up to 1024 characters in total.");

        var otherAdmins = await context.SalesAdmins.AsNoTracking().Where(entry => entry.Id != admin.Id).ToListAsync();
        var otherNames = BuildNameMap(otherAdmins);
        var duplicate = aliases.Prepend(name).FirstOrDefault(otherNames.ContainsKey);
        if (duplicate is not null)
            throw new ArgumentException($"'{duplicate}' already belongs to {otherNames[duplicate]} in the roster.");

        admin.Name = name;
        admin.AliasesCsv = aliasesCsv.Length > 0 ? aliasesCsv : null;
        admin.IsActive = request.IsActive;
        admin.SortOrder = request.SortOrder;
        if (!id.HasValue) context.SalesAdmins.Add(admin);

        await context.SaveChangesAsync();
        await transaction.CommitAsync();
        return admin;
    }

    public async Task DeactivateAsync(int id)
    {
        await using var transaction = await context.Database.BeginTransactionAsync();
        await SalesAdminSchema.LockAsync(context);
        var admin = await FindAsync(id);
        admin.IsActive = false;
        await context.SaveChangesAsync();
        await transaction.CommitAsync();
    }

    private async Task<SalesAdmin> FindAsync(int id) => await context.SalesAdmins.FindAsync(id)
        ?? throw new KeyNotFoundException($"Sales admin with ID {id} was not found.");

    private static string[] SplitAliases(string? aliasesCsv) =>
        aliasesCsv?.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries) ?? [];
}
