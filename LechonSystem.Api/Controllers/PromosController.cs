using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using LechonSystem.Api.Common;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Controllers;

[ApiController]
[Route("api/promos")]
[Authorize(Roles = AppRoles.Operations)]
public class PromosController : ControllerBase
{
    private static readonly string[] AllowedScopes = PromoDateRules.AllowedScopes;
    private static readonly string[] AllowedCloneTargetScopes = ["DateRange", "Regular"];

    private readonly LechonDbContext _context;

    public PromosController(LechonDbContext context)
    {
        _context = context;
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<PromoPackage>>> GetAll(
        CancellationToken cancellationToken)
    {
        var promos = await _context.PromoPackages
            .AsNoTracking()
            .OrderBy(promo => promo.SortOrder)
            .ThenBy(promo => promo.StartDate)
            .ThenBy(promo => promo.Name)
            .ToListAsync(cancellationToken);

        foreach (var promo in promos)
            PromoDateRules.UpdateDefaultDisplayLabels(promo);

        return Ok(promos);
    }

    [HttpGet("for-date")]
    public async Task<IActionResult> GetForDate(
        [FromQuery] DateOnly date,
        [FromQuery] bool includeMeta = false,
        CancellationToken cancellationToken = default)
    {
        var resolutionResponse = await ResolveResponseAsync(date, cancellationToken);
        if (!includeMeta)
        {
            return Ok(resolutionResponse.Packages);
        }

        return Ok(resolutionResponse);
    }

    [HttpGet("resolve")]
    public async Task<ActionResult<PromoResolutionResponse>> ResolveForDate(
        [FromQuery] DateOnly date,
        CancellationToken cancellationToken = default)
    {
        var resolutionResponse = await ResolveResponseAsync(date, cancellationToken);
        return Ok(resolutionResponse);
    }

    [HttpPost]
    [Authorize(Roles = AppRoles.Settings)]
    public async Task<ActionResult<PromoPackage>> Create(
        [FromBody] PromoPackage request,
        CancellationToken cancellationToken)
    {
        Normalize(request);
        var validationError = Validate(request);
        if (validationError != null)
        {
            return BadRequest(new { message = validationError });
        }

        if (await _context.PromoPackages.AnyAsync(
                promo => promo.Code == request.Code,
                cancellationToken))
        {
            return Conflict(new { message = $"Promo code '{request.Code}' already exists." });
        }

        var promo = new PromoPackage
        {
            Code = request.Code,
            GroupName = request.GroupName,
            Name = request.Name,
            Description = request.Description,
            SeasonScope = request.SeasonScope,
            StartDate = request.StartDate,
            EndDate = request.EndDate,
            DiscountAmount = request.DiscountAmount,
            IncludedItemsJson = request.IncludedItemsJson,
            AllowOnPeakDates = request.AllowOnPeakDates,
            IsActive = request.IsActive,
            SortOrder = request.SortOrder
        };

        _context.PromoPackages.Add(promo);
        await _context.SaveChangesAsync(cancellationToken);
        return Created($"/api/promos/{promo.Id}", promo);
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = AppRoles.Settings)]
    public async Task<ActionResult<PromoPackage>> Update(
        int id,
        [FromBody] PromoPackage request,
        CancellationToken cancellationToken)
    {
        var promo = await _context.PromoPackages.FindAsync([id], cancellationToken);
        if (promo == null)
        {
            return NotFound();
        }

        Normalize(request);
        var validationError = Validate(request);
        if (validationError != null)
        {
            return BadRequest(new { message = validationError });
        }

        if (await _context.PromoPackages.AnyAsync(
                existing => existing.Id != id && existing.Code == request.Code,
                cancellationToken))
        {
            return Conflict(new { message = $"Promo code '{request.Code}' already exists." });
        }

        promo.Code = request.Code;
        promo.GroupName = request.GroupName;
        promo.Name = request.Name;
        promo.Description = request.Description;
        promo.SeasonScope = request.SeasonScope;
        promo.StartDate = request.StartDate;
        promo.EndDate = request.EndDate;
        promo.DiscountAmount = request.DiscountAmount;
        promo.IncludedItemsJson = request.IncludedItemsJson;
        promo.AllowOnPeakDates = request.AllowOnPeakDates;
        promo.IsActive = request.IsActive;
        promo.SortOrder = request.SortOrder;

        await _context.SaveChangesAsync(cancellationToken);
        return Ok(promo);
    }

    [HttpDelete("{id:int}")]
    [Authorize(Roles = AppRoles.Settings)]
    public async Task<IActionResult> Delete(int id, CancellationToken cancellationToken)
    {
        var promo = await _context.PromoPackages.FindAsync([id], cancellationToken);
        if (promo == null)
        {
            return NotFound();
        }

        _context.PromoPackages.Remove(promo);
        await _context.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpPost("clone-campaign")]
    [Authorize(Roles = AppRoles.Settings)]
    public async Task<ActionResult<ClonePromoCampaignResponse>> CloneCampaign(
        [FromBody] ClonePromoCampaignRequest request,
        CancellationToken cancellationToken)
    {
        var requestedSourceScope = (request.SourceScope ?? string.Empty).Trim();
        var sourceScope = AllowedScopes.FirstOrDefault(scope =>
            scope.Equals(requestedSourceScope, StringComparison.OrdinalIgnoreCase));
        if (sourceScope == null)
        {
            return BadRequest(new
            {
                message = $"Source scope must be one of: {string.Join(", ", AllowedScopes)}."
            });
        }

        var requestedTargetScope = (request.TargetScope ?? string.Empty).Trim();
        var targetScope = AllowedCloneTargetScopes.FirstOrDefault(scope =>
            scope.Equals(requestedTargetScope, StringComparison.OrdinalIgnoreCase));
        if (targetScope == null)
        {
            return BadRequest(new
            {
                message = $"Target scope must be one of: {string.Join(", ", AllowedCloneTargetScopes)}."
            });
        }

        DateOnly? targetStartDate = null;
        DateOnly? targetEndDate = null;
        if (string.Equals(targetScope, "DateRange", StringComparison.OrdinalIgnoreCase))
        {
            if (!request.TargetStartDate.HasValue || !request.TargetEndDate.HasValue)
            {
                return BadRequest(new { message = "Target start date and end date are required for DateRange." });
            }

            if (request.TargetStartDate.Value > request.TargetEndDate.Value)
            {
                return BadRequest(new { message = "Target start date must be on or before target end date." });
            }

            targetStartDate = request.TargetStartDate;
            targetEndDate = request.TargetEndDate;
        }

        if (request.SourceStartDate.HasValue != request.SourceEndDate.HasValue)
        {
            return BadRequest(new { message = "Both sourceStartDate and sourceEndDate must be provided together." });
        }

        if (request.SourceStartDate.HasValue &&
            request.SourceEndDate.HasValue &&
            request.SourceStartDate.Value > request.SourceEndDate.Value)
        {
            return BadRequest(new { message = "Source start date must be on or before source end date." });
        }

        var sourceQuery = _context.PromoPackages
            .AsNoTracking()
            .Where(promo => promo.SeasonScope == sourceScope);

        if (request.OnlyActive)
        {
            sourceQuery = sourceQuery.Where(promo => promo.IsActive);
        }

        var candidates = await sourceQuery
            .OrderBy(promo => promo.SortOrder)
            .ThenBy(promo => promo.Id)
            .ToListAsync(cancellationToken);

        if (string.Equals(sourceScope, "DateRange", StringComparison.OrdinalIgnoreCase))
        {
            if (request.SourceStartDate.HasValue && request.SourceEndDate.HasValue)
            {
                candidates = candidates
                    .Where(promo =>
                        promo.StartDate == request.SourceStartDate &&
                        promo.EndDate == request.SourceEndDate)
                    .ToList();
            }
            else
            {
                var distinctCampaigns = candidates
                    .Select(promo => (promo.StartDate, promo.EndDate))
                    .Distinct()
                    .ToList();

                if (distinctCampaigns.Count > 1)
                {
                    return BadRequest(new
                    {
                        message = "Specify sourceStartDate and sourceEndDate when cloning from DateRange with multiple campaigns."
                    });
                }
            }
        }

        if (candidates.Count == 0)
        {
            return BadRequest(new { message = "No matching source promo packages found to clone." });
        }

        var prefix = SanitizeCodePrefix(request.CodePrefix, targetScope, targetStartDate);
        var existingCodes = (await _context.PromoPackages
                .AsNoTracking()
                .Select(promo => promo.Code)
                .ToListAsync(cancellationToken))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var clonedPackages = new List<PromoPackage>(candidates.Count);
        foreach (var source in candidates)
        {
            var uniqueCode = GenerateUniqueCode(prefix, source.Code, existingCodes);
            var clone = new PromoPackage
            {
                Code = uniqueCode,
                GroupName = source.GroupName,
                Name = source.Name,
                Description = source.Description,
                SeasonScope = targetScope,
                StartDate = targetStartDate,
                EndDate = targetEndDate,
                DiscountAmount = source.DiscountAmount,
                IncludedItemsJson = CanonicalizeItems(source.IncludedItemsJson),
                AllowOnPeakDates = source.AllowOnPeakDates,
                IsActive = true,
                SortOrder = source.SortOrder
            };
            clonedPackages.Add(clone);
        }

        _context.PromoPackages.AddRange(clonedPackages);
        await _context.SaveChangesAsync(cancellationToken);

        return Ok(new ClonePromoCampaignResponse
        {
            ClonedCount = clonedPackages.Count,
            TargetScope = targetScope,
            StartDate = targetStartDate,
            EndDate = targetEndDate,
            Packages = clonedPackages
        });
    }

    private async Task<PromoResolutionResponse> ResolveResponseAsync(
        DateOnly date,
        CancellationToken cancellationToken)
    {
        var allPromos = await _context.PromoPackages
            .AsNoTracking()
            .ToListAsync(cancellationToken);

        var resolution = PromoDateRules.ResolveForDate(allPromos, date);
        var noFreebiesDiscount = await GetNoFreebiesDiscountPerPigAsync(cancellationToken);

        if (HttpContext?.Response != null)
        {
            Response.Headers["X-Promo-Resolved-Scope"] = resolution.ResolvedScope;
            Response.Headers["X-Promo-Is-Peak-Date"] = resolution.IsPeakDate ? "true" : "false";
            Response.Headers["X-Promo-Default-No-Freebies-Discount"] =
                noFreebiesDiscount.ToString("0.##", CultureInfo.InvariantCulture);
        }

        return new PromoResolutionResponse
        {
            Date = date,
            ResolvedScope = resolution.ResolvedScope,
            IsPeakDate = resolution.IsPeakDate,
            DefaultNoFreebiesDiscountPerPig = noFreebiesDiscount,
            Packages = resolution.Packages
        };
    }

    private async Task<decimal> GetNoFreebiesDiscountPerPigAsync(CancellationToken cancellationToken)
    {
        var setting = await _context.SystemSettings
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.SettingKey == "NoFreebiesDiscountPerPig", cancellationToken);

        if (setting != null &&
            decimal.TryParse(
                setting.SettingValue,
                NumberStyles.Any,
                CultureInfo.InvariantCulture,
                out var parsed) &&
            parsed >= 0m)
        {
            return parsed;
        }

        return 2000m;
    }

    private static string SanitizeCodePrefix(string? rawPrefix, string targetScope, DateOnly? targetStartDate)
    {
        if (!string.IsNullOrWhiteSpace(rawPrefix))
        {
            var upper = rawPrefix.Trim().ToUpperInvariant();
            var sanitized = Regex.Replace(upper, @"[^A-Z0-9_-]+", "_");
            if (!string.IsNullOrWhiteSpace(sanitized) && Regex.IsMatch(sanitized, @"[A-Z0-9]"))
            {
                return sanitized;
            }
        }

        return string.Equals(targetScope, "DateRange", StringComparison.OrdinalIgnoreCase) && targetStartDate.HasValue
            ? $"{targetStartDate.Value:yyyyMMdd}_"
            : "COPY_";
    }

    private static string GenerateUniqueCode(
        string prefix,
        string sourceCode,
        HashSet<string> existingCodes)
    {
        var normalizedSource = Regex.Replace((sourceCode ?? "PROMO").Trim().ToUpperInvariant(), @"[^A-Z0-9_-]+", "_");
        if (string.IsNullOrWhiteSpace(normalizedSource))
        {
            normalizedSource = "PROMO";
        }

        var baseCode = $"{prefix}{normalizedSource}";
        if (baseCode.Length > 100)
        {
            baseCode = baseCode[..100];
        }

        if (existingCodes.Add(baseCode))
        {
            return baseCode;
        }

        for (var suffix = 2; ; suffix++)
        {
            var suffixText = $"_{suffix}";
            var maxBaseLen = Math.Max(1, 100 - suffixText.Length);
            var trimmedBase = baseCode.Length > maxBaseLen ? baseCode[..maxBaseLen] : baseCode;
            var candidate = $"{trimmedBase}{suffixText}";
            if (existingCodes.Add(candidate))
            {
                return candidate;
            }
        }
    }

    private static void Normalize(PromoPackage promo)
    {
        promo.Code = (promo.Code ?? string.Empty).Trim().ToUpperInvariant();
        promo.GroupName = (promo.GroupName ?? string.Empty).Trim();
        promo.Name = (promo.Name ?? string.Empty).Trim();
        promo.Description = string.IsNullOrWhiteSpace(promo.Description)
            ? null
            : promo.Description.Trim();
        var requestedScope = (promo.SeasonScope ?? string.Empty).Trim();
        promo.SeasonScope = AllowedScopes.FirstOrDefault(scope =>
            scope.Equals(requestedScope, StringComparison.OrdinalIgnoreCase)) ?? requestedScope;
        if (!string.Equals(promo.SeasonScope, "DateRange", StringComparison.OrdinalIgnoreCase))
        {
            promo.StartDate = null;
            promo.EndDate = null;
        }
        promo.IncludedItemsJson = CanonicalizeItems(promo.IncludedItemsJson);
    }

    private static string? Validate(PromoPackage promo)
    {
        if (!Regex.IsMatch(promo.Code, "^[A-Z0-9_-]+$"))
        {
            return "Code must be a non-empty slug containing only letters, numbers, underscores, or hyphens.";
        }

        if (string.IsNullOrWhiteSpace(promo.GroupName) || string.IsNullOrWhiteSpace(promo.Name))
        {
            return "Group name and display name are required.";
        }

        if (!AllowedScopes.Contains(promo.SeasonScope, StringComparer.OrdinalIgnoreCase))
        {
            return $"Season scope must be one of: {string.Join(", ", AllowedScopes)}.";
        }

        if (string.Equals(promo.SeasonScope, "DateRange", StringComparison.OrdinalIgnoreCase))
        {
            if (!promo.StartDate.HasValue || !promo.EndDate.HasValue)
            {
                return "Start date and end date are required for DateRange campaigns.";
            }

            if (promo.StartDate.Value > promo.EndDate.Value)
            {
                return "Start date must be on or before end date.";
            }
        }

        if (promo.DiscountAmount < 0)
        {
            return "Discount amount cannot be negative.";
        }

        try
        {
            var items = JsonSerializer.Deserialize<Dictionary<string, int>>(promo.IncludedItemsJson);
            if (items == null || items.Any(item => string.IsNullOrWhiteSpace(item.Key) || item.Value < 0))
            {
                return "Included items must be a JSON object with non-negative integer quantities.";
            }
        }
        catch (JsonException)
        {
            return "Included items must be a valid JSON object with integer quantities.";
        }

        return null;
    }

    private static string CanonicalizeItems(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return "{}";
        }

        try
        {
            var items = JsonSerializer.Deserialize<Dictionary<string, int>>(json);
            return items == null ? json.Trim() : JsonSerializer.Serialize(items);
        }
        catch (JsonException)
        {
            return json.Trim();
        }
    }
}
