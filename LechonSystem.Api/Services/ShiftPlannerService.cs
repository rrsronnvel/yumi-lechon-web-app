using System.Globalization;
using LechonSystem.Api.Common;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Services;

public interface IShiftPlannerService
{
    Task<ShiftPlannerDayResponseDto> GetDayAsync(DateOnly scheduleDate, string? branchCode = null, CancellationToken ct = default);
    Task<DailyShiftSettingsDto> UpdateDaySettingsAsync(UpdateShiftSettingsRequest request, string? updatedBy, CancellationToken ct = default);
    Task<ShiftPlannerDayResponseDto> ApplyPeakStandardPresetAsync(ApplyShiftPresetRequest request, CancellationToken ct = default);
    Task<ShiftPlannerDayResponseDto> CopyFromDateAsync(CopyShiftsFromDateRequest request, CancellationToken ct = default);
    Task<DailyShiftBlockDto> CreateShiftBlockAsync(CreateShiftBlockRequest request, CancellationToken ct = default);
    Task<DailyShiftBlockDto> UpdateShiftBlockAsync(int shiftId, UpdateShiftBlockRequest request, CancellationToken ct = default);
    Task<bool> DeleteShiftBlockAsync(int shiftId, CancellationToken ct = default);
    Task<DailyShiftAssignmentDto> CreateAssignmentAsync(int shiftId, CreateShiftAssignmentRequest request, CancellationToken ct = default);
    Task<DailyShiftAssignmentDto> UpdateAssignmentAsync(int assignmentId, UpdateShiftAssignmentRequest request, CancellationToken ct = default);
    Task<bool> DeleteAssignmentAsync(int assignmentId, CancellationToken ct = default);
    Task<List<DispatchCrewMemberDto>> GetCrewDirectoryAsync(bool includeInactive = false, CancellationToken ct = default);
    Task<DispatchCrewMemberDto> CreateCrewMemberAsync(CreateDispatchCrewRequest request, CancellationToken ct = default);
    Task<DispatchCrewMemberDto> UpdateCrewMemberAsync(int crewId, UpdateDispatchCrewRequest request, CancellationToken ct = default);
}

public sealed class ShiftPlannerService(
    LechonDbContext context,
    ISchedulingService schedulingService,
    KitchenCapacityService kitchenCapacity) : IShiftPlannerService
{
    private const int MinOffsetMinutes = -720;  // Prev 12:00 PM
    private const int MaxOffsetMinutes = 1560;  // Next day 2:00 AM

    private sealed record ScheduledRoastEntry(
        DailySheetItemDto Item,
        DateTime EffectiveTahi,
        DateTime? EffectiveSalang,
        DateTime? EffectiveCookFinish,
        DateTime EffectiveDeparture,
        int TahiOffsetMinutes,
        int TahiHourOffset,
        int? SalangOffsetMinutes,
        int? CookFinishOffsetMinutes,
        int DepartureOffsetMinutes,
        bool IsHeavyweight,
        string EffectiveStation,
        string? PoleLabel);

    public async Task<ShiftPlannerDayResponseDto> GetDayAsync(DateOnly scheduleDate, string? branchCode = null, CancellationToken ct = default)
    {
        var targetDateTime = scheduleDate.ToDateTime(TimeOnly.MinValue);
        var dailySheets = await schedulingService.GetDailySheetsAsync(targetDateTime, includeDrafts: true);
        var dayCapacity = await kitchenCapacity.GetDayAsync(scheduleDate, branchCode, ct);
        var freebiesPrep = await schedulingService.GetFreebiesPrepSheetAsync(targetDateTime);

        var resolvedBranch = dayCapacity.Branch.Code;
        var isPeakDate = KitchenPiggybackMatcher.IsPeakWaveDay(targetDateTime);
        var hasOven = isPeakDate && (dayCapacity.Batches.Any(b => b.PeakOvenEnabled) ||
                                     dailySheets.OvenItems.Any(i => i.EffectiveCookingStation == "Oven"));

        var settingsEntity = await context.DailyShiftSettings
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.ScheduleDate == scheduleDate, ct);

        var settings = new DailyShiftSettingsDto
        {
            WholePigTahiMinutes = settingsEntity?.WholePigTahiMinutes ?? 15,
            BellyTahiMinutes = settingsEntity?.BellyTahiMinutes ?? 5,
            UpdatedBy = settingsEntity?.UpdatedBy,
            UpdatedAt = settingsEntity != null
                ? DateTime.SpecifyKind(settingsEntity.UpdatedAt, DateTimeKind.Utc)
                : null
        };

        var shifts = await context.DailyShiftBlocks
            .AsNoTracking()
            .Include(b => b.Assignments)
                .ThenInclude(a => a.CrewMember)
            .Where(b => b.ScheduleDate == scheduleDate)
            .OrderBy(b => b.SortOrder)
            .ThenBy(b => b.StartOffsetMinutes)
            .ThenBy(b => b.Id)
            .ToListAsync(ct);

        var crewDirectory = await context.DispatchCrewMembers
            .AsNoTracking()
            .Where(c => c.IsActive)
            .OrderBy(c => c.DefaultStation)
            .ThenBy(c => c.FullName)
            .Select(c => MapCrew(c))
            .ToListAsync(ct);

        // Combine Charcoal + Peak Oven items (deduplicated by Schedule Id, skipping non-lechon rows).
        var seenIds = new HashSet<int>();
        var rawItems = new List<DailySheetItemDto>();
        foreach (var item in dailySheets.Items.Concat(dailySheets.OvenItems))
        {
            if (item.IsNonLechon) continue;
            if (!string.IsNullOrWhiteSpace(branchCode) &&
                !string.Equals(item.KitchenBranch, branchCode, StringComparison.OrdinalIgnoreCase))
                continue;
            if (item.Id > 0 && !seenIds.Add(item.Id)) continue;
            rawItems.Add(item);
        }

        var roasts = new List<ScheduledRoastEntry>(rawItems.Count);
        foreach (var item in rawItems)
        {
            var effectiveTahi = item.PiggybackLink?.SyncedTahiTime
                ?? item.BellyPoleGroup?.SyncedTahiTime
                ?? item.TahiStartTime;
            if (!effectiveTahi.HasValue) continue;

            var effectiveSalang = item.PiggybackLink?.SyncedSalangTime
                ?? item.BellyPoleGroup?.SyncedSalangTime
                ?? item.SalangStartTime;
            var defaultCookMinutes = item.IsBelly
                ? (item.MinimumWeightKg >= 5m ? 135 : 120)
                : 180;
            var effectiveCookFinish = item.CookFinishTime
                ?? effectiveSalang?.AddMinutes(defaultCookMinutes);
            var effectiveDeparture = item.CookingDepartureTime
                ?? item.RiderDepartureTime
                ?? item.TargetDeliveryTime
                ?? effectiveTahi.Value;

            var tahiOffset = ToSignedOffsetMinutes(targetDateTime, effectiveTahi.Value);
            var tahiHour = FloorToHourOffset(tahiOffset);
            var salangOffset = effectiveSalang.HasValue
                ? ToSignedOffsetMinutes(targetDateTime, effectiveSalang.Value)
                : (int?)null;
            var cookFinishOffset = effectiveCookFinish.HasValue
                ? ToSignedOffsetMinutes(targetDateTime, effectiveCookFinish.Value)
                : (int?)null;
            var departureOffset = ToSignedOffsetMinutes(targetDateTime, effectiveDeparture);

            roasts.Add(new ScheduledRoastEntry(
                Item: item,
                EffectiveTahi: effectiveTahi.Value,
                EffectiveSalang: effectiveSalang,
                EffectiveCookFinish: effectiveCookFinish,
                EffectiveDeparture: effectiveDeparture,
                TahiOffsetMinutes: tahiOffset,
                TahiHourOffset: tahiHour,
                SalangOffsetMinutes: salangOffset,
                CookFinishOffsetMinutes: cookFinishOffset,
                DepartureOffsetMinutes: departureOffset,
                IsHeavyweight: IsHeavyweightSize(item.Size),
                EffectiveStation: string.IsNullOrWhiteSpace(item.EffectiveCookingStation)
                    ? "Charcoal"
                    : item.EffectiveCookingStation,
                PoleLabel: item.PiggybackLink?.PoleLabel ?? item.BellyPoleGroup?.PoleLabel));
        }

        // Order roasts chronologically for clean inspection popovers
        roasts.Sort((a, b) =>
        {
            var cmp = a.TahiOffsetMinutes.CompareTo(b.TahiOffsetMinutes);
            if (cmp != 0) return cmp;
            cmp = (a.Item.Priority ?? int.MaxValue).CompareTo(b.Item.Priority ?? int.MaxValue);
            if (cmp != 0) return cmp;
            return a.Item.Id.CompareTo(b.Item.Id);
        });

        var totalWhole = roasts.Count(r => !r.Item.IsBelly);
        var totalBellies = roasts.Count(r => r.Item.IsBelly);
        var totalOrders = roasts.Select(r => r.Item.OrderId).Distinct().Count();
        var draftRoastCount = roasts.Count(r => r.Item.IsDraft);

        int? firstTahiOffset = roasts.Count > 0 ? roasts.Min(r => r.TahiOffsetMinutes) : null;
        int? lastTahiOffset = roasts.Count > 0 ? roasts.Max(r => r.TahiOffsetMinutes) : null;

        // Build hourly Tahi bottleneck timeline
        var hourlyTahiLoads = BuildHourlyTahiLoads(roasts, shifts, settings);

        // Build wave Tahi summaries
        var waveSummaries = BuildWaveSummaries(scheduleDate, roasts, settings);

        // Build shift overlap summaries
        var overlapSummaries = BuildOverlapSummaries(shifts);

        // Build shift block DTOs with real per-shift workload
        var shiftDtos = shifts.Select(shift => BuildShiftBlockDto(
            shift,
            targetDateTime,
            roasts,
            dayCapacity,
            freebiesPrep,
            settings.WholePigTahiMinutes,
            settings.BellyTahiMinutes)).ToList();

        return new ShiftPlannerDayResponseDto
        {
            ScheduleDate = scheduleDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            FormattedDate = targetDateTime.ToString("dddd, MMMM dd, yyyy", CultureInfo.InvariantCulture),
            BranchCode = resolvedBranch,
            IsPeakDate = isPeakDate,
            HasOven = hasOven,
            TotalWhole = totalWhole,
            TotalBellies = totalBellies,
            TotalOrders = totalOrders,
            DraftRoastCount = draftRoastCount,
            FirstTahiOffsetMinutes = firstTahiOffset,
            FirstTahiLabel = firstTahiOffset.HasValue ? FormatOffsetClock(firstTahiOffset.Value) : null,
            LastTahiOffsetMinutes = lastTahiOffset,
            LastTahiLabel = lastTahiOffset.HasValue ? FormatOffsetClock(lastTahiOffset.Value) : null,
            Settings = settings,
            HourlyTahiLoads = hourlyTahiLoads,
            WaveSummaries = waveSummaries,
            Shifts = shiftDtos,
            OverlapSummaries = overlapSummaries,
            CrewDirectory = crewDirectory
        };
    }

    public async Task<DailyShiftSettingsDto> UpdateDaySettingsAsync(
        UpdateShiftSettingsRequest request,
        string? updatedBy,
        CancellationToken ct = default)
    {
        var scheduleDate = ParseDateOnly(request.ScheduleDate, nameof(request.ScheduleDate));
        var wholeMinutes = Math.Clamp(request.WholePigTahiMinutes, 5, 45);
        var bellyMinutes = Math.Clamp(request.BellyTahiMinutes, 2, 20);

        var entity = await context.DailyShiftSettings
            .FirstOrDefaultAsync(s => s.ScheduleDate == scheduleDate, ct);

        if (entity == null)
        {
            entity = new DailyShiftSetting
            {
                ScheduleDate = scheduleDate
            };
            context.DailyShiftSettings.Add(entity);
        }

        entity.WholePigTahiMinutes = wholeMinutes;
        entity.BellyTahiMinutes = bellyMinutes;
        entity.UpdatedBy = string.IsNullOrWhiteSpace(updatedBy) ? "Staff" : updatedBy.Trim();
        entity.UpdatedAt = DateTime.UtcNow;

        await context.SaveChangesAsync(ct);

        return new DailyShiftSettingsDto
        {
            WholePigTahiMinutes = entity.WholePigTahiMinutes,
            BellyTahiMinutes = entity.BellyTahiMinutes,
            UpdatedBy = entity.UpdatedBy,
            UpdatedAt = DateTime.SpecifyKind(entity.UpdatedAt, DateTimeKind.Utc)
        };
    }

    public async Task<ShiftPlannerDayResponseDto> ApplyPeakStandardPresetAsync(
        ApplyShiftPresetRequest request,
        CancellationToken ct = default)
    {
        var scheduleDate = ParseDateOnly(request.ScheduleDate, nameof(request.ScheduleDate));
        var existing = await context.DailyShiftBlocks
            .Where(b => b.ScheduleDate == scheduleDate)
            .ToListAsync(ct);

        if (existing.Count > 0)
        {
            if (!request.ReplaceExisting)
                throw new InvalidOperationException("Shifts already exist for this date. Confirm replaceExisting=true to overwrite them.");

            context.DailyShiftBlocks.RemoveRange(existing);
            await context.SaveChangesAsync(ct);
        }

        var has8PmWave = scheduleDate.Month == 12 && scheduleDate.Day is 24 or 31;
        var shift2EndOffset = has8PmWave ? 1200 : 1080; // 8:00 PM on Dec 24/31, 6:00 PM otherwise

        var shift1 = new DailyShiftBlock
        {
            ScheduleDate = scheduleDate,
            Label = "Shift 1 · Early / Morning Crew",
            StartOffsetMinutes = -60,  // Prev 11:00 PM
            EndOffsetMinutes = 540,    // 9:00 AM
            SortOrder = 1,
            Notes = "Early Tahi & Morning Waves · Saluhan handoff 8:00–9:00 AM"
        };

        var shift2 = new DailyShiftBlock
        {
            ScheduleDate = scheduleDate,
            Label = "Shift 2 · Midday / Closing Crew",
            StartOffsetMinutes = 480,  // 8:00 AM
            EndOffsetMinutes = shift2EndOffset,
            SortOrder = 2,
            Notes = "Saluhan handoff 8:00–9:00 AM · Afternoon & Closing Waves"
        };

        context.DailyShiftBlocks.AddRange(shift1, shift2);
        await context.SaveChangesAsync(ct);

        return await GetDayAsync(scheduleDate, null, ct);
    }

    public async Task<ShiftPlannerDayResponseDto> CopyFromDateAsync(
        CopyShiftsFromDateRequest request,
        CancellationToken ct = default)
    {
        var sourceDate = ParseDateOnly(request.SourceDate, nameof(request.SourceDate));
        var targetDate = ParseDateOnly(request.TargetDate, nameof(request.TargetDate));

        if (sourceDate == targetDate)
            throw new ArgumentException("Source date and target date must be different.");

        var sourceShifts = await context.DailyShiftBlocks
            .AsNoTracking()
            .Include(b => b.Assignments)
                .ThenInclude(a => a.CrewMember)
            .Where(b => b.ScheduleDate == sourceDate)
            .OrderBy(b => b.SortOrder)
            .ThenBy(b => b.StartOffsetMinutes)
            .ToListAsync(ct);

        if (sourceShifts.Count == 0)
            throw new ArgumentException($"No shift blocks found on {sourceDate:yyyy-MM-dd} to copy.");

        var existingTarget = await context.DailyShiftBlocks
            .Where(b => b.ScheduleDate == targetDate)
            .ToListAsync(ct);

        if (existingTarget.Count > 0)
        {
            if (!request.ReplaceExisting)
                throw new InvalidOperationException($"Shifts already exist for {targetDate:yyyy-MM-dd}. Confirm replaceExisting=true to overwrite them.");

            context.DailyShiftBlocks.RemoveRange(existingTarget);
            await context.SaveChangesAsync(ct);
        }

        foreach (var source in sourceShifts)
        {
            var cloned = new DailyShiftBlock
            {
                ScheduleDate = targetDate,
                Label = source.Label,
                StartOffsetMinutes = source.StartOffsetMinutes,
                EndOffsetMinutes = source.EndOffsetMinutes,
                SortOrder = source.SortOrder,
                Notes = source.Notes,
                Assignments = source.Assignments
                    .Where(a => a.CrewMember == null || a.CrewMember.IsActive)
                    .OrderBy(a => a.SortOrder)
                    .ThenBy(a => a.Id)
                    .Select(a => new DailyShiftAssignment
                    {
                        CrewMemberId = a.CrewMemberId,
                        Station = a.Station,
                        SubGroup = a.SubGroup,
                        CustomTimeNote = a.CustomTimeNote,
                        SortOrder = a.SortOrder
                    })
                    .ToList()
            };
            context.DailyShiftBlocks.Add(cloned);
        }

        var targetSettings = await context.DailyShiftSettings
            .FirstOrDefaultAsync(s => s.ScheduleDate == targetDate, ct);
        if (targetSettings == null)
        {
            var sourceSettings = await context.DailyShiftSettings
                .AsNoTracking()
                .FirstOrDefaultAsync(s => s.ScheduleDate == sourceDate, ct);
            if (sourceSettings != null)
            {
                context.DailyShiftSettings.Add(new DailyShiftSetting
                {
                    ScheduleDate = targetDate,
                    WholePigTahiMinutes = sourceSettings.WholePigTahiMinutes,
                    BellyTahiMinutes = sourceSettings.BellyTahiMinutes,
                    UpdatedBy = sourceSettings.UpdatedBy,
                    UpdatedAt = DateTime.UtcNow
                });
            }
        }

        await context.SaveChangesAsync(ct);
        return await GetDayAsync(targetDate, null, ct);
    }

    public async Task<DailyShiftBlockDto> CreateShiftBlockAsync(CreateShiftBlockRequest request, CancellationToken ct = default)
    {
        var scheduleDate = ParseDateOnly(request.ScheduleDate, nameof(request.ScheduleDate));
        var label = NormalizeRequiredLabel(request.Label, 80, "Shift label");
        ValidateShiftOffsets(request.StartOffsetMinutes, request.EndOffsetMinutes);

        var nextSort = request.SortOrder ?? ((await context.DailyShiftBlocks
            .Where(b => b.ScheduleDate == scheduleDate)
            .Select(b => (int?)b.SortOrder)
            .MaxAsync(ct) ?? 0) + 1);

        var block = new DailyShiftBlock
        {
            ScheduleDate = scheduleDate,
            Label = label,
            StartOffsetMinutes = request.StartOffsetMinutes,
            EndOffsetMinutes = request.EndOffsetMinutes,
            SortOrder = nextSort,
            Notes = TrimOptional(request.Notes, 250)
        };

        context.DailyShiftBlocks.Add(block);
        await context.SaveChangesAsync(ct);

        return MapSimpleShiftBlock(block);
    }

    public async Task<DailyShiftBlockDto> UpdateShiftBlockAsync(int shiftId, UpdateShiftBlockRequest request, CancellationToken ct = default)
    {
        var block = await context.DailyShiftBlocks
            .Include(b => b.Assignments)
                .ThenInclude(a => a.CrewMember)
            .FirstOrDefaultAsync(b => b.Id == shiftId, ct)
            ?? throw new KeyNotFoundException($"Shift block #{shiftId} was not found.");

        block.Label = NormalizeRequiredLabel(request.Label, 80, "Shift label");
        ValidateShiftOffsets(request.StartOffsetMinutes, request.EndOffsetMinutes);
        block.StartOffsetMinutes = request.StartOffsetMinutes;
        block.EndOffsetMinutes = request.EndOffsetMinutes;
        if (request.SortOrder.HasValue)
            block.SortOrder = request.SortOrder.Value;
        block.Notes = TrimOptional(request.Notes, 250);

        await context.SaveChangesAsync(ct);
        return MapSimpleShiftBlock(block);
    }

    public async Task<bool> DeleteShiftBlockAsync(int shiftId, CancellationToken ct = default)
    {
        var block = await context.DailyShiftBlocks.FirstOrDefaultAsync(b => b.Id == shiftId, ct);
        if (block == null) return false;

        context.DailyShiftBlocks.Remove(block);
        await context.SaveChangesAsync(ct);
        return true;
    }

    public async Task<DailyShiftAssignmentDto> CreateAssignmentAsync(
        int shiftId,
        CreateShiftAssignmentRequest request,
        CancellationToken ct = default)
    {
        var shift = await context.DailyShiftBlocks
            .Include(b => b.Assignments)
            .FirstOrDefaultAsync(b => b.Id == shiftId, ct)
            ?? throw new KeyNotFoundException($"Shift block #{shiftId} was not found.");

        var crew = await context.DispatchCrewMembers
            .FirstOrDefaultAsync(c => c.Id == request.CrewMemberId && c.IsActive, ct)
            ?? throw new KeyNotFoundException($"Active crew member #{request.CrewMemberId} was not found.");

        var station = ShiftStationCodes.Normalize(request.Station);
        var subGroup = TagaLechonSubGroups.Normalize(station, request.SubGroup);
        var customTimeNote = TrimOptional(request.CustomTimeNote, 60);

        var duplicate = shift.Assignments.FirstOrDefault(a =>
            a.CrewMemberId == crew.Id &&
            string.Equals(a.Station, station, StringComparison.OrdinalIgnoreCase) &&
            string.Equals(a.SubGroup ?? string.Empty, subGroup ?? string.Empty, StringComparison.OrdinalIgnoreCase));

        if (duplicate != null)
        {
            duplicate.CustomTimeNote = customTimeNote ?? duplicate.CustomTimeNote;
            await context.SaveChangesAsync(ct);
            return MapAssignment(duplicate, crew.FullName);
        }

        var nextSort = request.SortOrder ?? (shift.Assignments
            .Where(a => string.Equals(a.Station, station, StringComparison.OrdinalIgnoreCase))
            .Select(a => (int?)a.SortOrder)
            .Max() ?? 0) + 1;

        var assignment = new DailyShiftAssignment
        {
            ShiftBlockId = shift.Id,
            CrewMemberId = crew.Id,
            Station = station,
            SubGroup = subGroup,
            CustomTimeNote = customTimeNote,
            SortOrder = nextSort
        };

        context.DailyShiftAssignments.Add(assignment);
        await context.SaveChangesAsync(ct);

        return MapAssignment(assignment, crew.FullName);
    }

    public async Task<DailyShiftAssignmentDto> UpdateAssignmentAsync(
        int assignmentId,
        UpdateShiftAssignmentRequest request,
        CancellationToken ct = default)
    {
        var assignment = await context.DailyShiftAssignments
            .Include(a => a.CrewMember)
            .FirstOrDefaultAsync(a => a.Id == assignmentId, ct)
            ?? throw new KeyNotFoundException($"Shift assignment #{assignmentId} was not found.");

        if (!string.IsNullOrWhiteSpace(request.Station))
            assignment.Station = ShiftStationCodes.Normalize(request.Station);

        if (request.SubGroup != null)
            assignment.SubGroup = TagaLechonSubGroups.Normalize(assignment.Station, request.SubGroup);

        if (request.CustomTimeNote != null)
            assignment.CustomTimeNote = TrimOptional(request.CustomTimeNote, 60);

        if (request.SortOrder.HasValue)
            assignment.SortOrder = request.SortOrder.Value;

        await context.SaveChangesAsync(ct);
        return MapAssignment(assignment, assignment.CrewMember?.FullName ?? "Crew");
    }

    public async Task<bool> DeleteAssignmentAsync(int assignmentId, CancellationToken ct = default)
    {
        var assignment = await context.DailyShiftAssignments.FirstOrDefaultAsync(a => a.Id == assignmentId, ct);
        if (assignment == null) return false;

        context.DailyShiftAssignments.Remove(assignment);
        await context.SaveChangesAsync(ct);
        return true;
    }

    public async Task<List<DispatchCrewMemberDto>> GetCrewDirectoryAsync(bool includeInactive = false, CancellationToken ct = default)
    {
        var query = context.DispatchCrewMembers.AsNoTracking();
        if (!includeInactive)
            query = query.Where(c => c.IsActive);

        return await query
            .OrderByDescending(c => c.IsActive)
            .ThenBy(c => c.DefaultStation)
            .ThenBy(c => c.FullName)
            .Select(c => MapCrew(c))
            .ToListAsync(ct);
    }

    public async Task<DispatchCrewMemberDto> CreateCrewMemberAsync(CreateDispatchCrewRequest request, CancellationToken ct = default)
    {
        var fullName = NormalizeRequiredLabel(request.FullName, 100, "Crew full name");
        var station = ShiftStationCodes.Normalize(request.DefaultStation);
        var subGroup = TagaLechonSubGroups.Normalize(station, request.DefaultSubGroup);
        var normalizedLower = fullName.ToLowerInvariant();

        var existing = await context.DispatchCrewMembers
            .FirstOrDefaultAsync(c => c.FullName.ToLower() == normalizedLower, ct);

        if (existing != null)
        {
            existing.FullName = fullName;
            if (!existing.IsActive)
            {
                existing.IsActive = true;
                existing.DefaultStation = station;
                existing.DefaultSubGroup = subGroup;
            }
            await context.SaveChangesAsync(ct);
            return MapCrew(existing);
        }

        var member = new DispatchCrewMember
        {
            FullName = fullName,
            DefaultStation = station,
            DefaultSubGroup = subGroup,
            IsActive = true,
            CreatedAt = DateTime.UtcNow
        };

        context.DispatchCrewMembers.Add(member);
        await context.SaveChangesAsync(ct);
        return MapCrew(member);
    }

    public async Task<DispatchCrewMemberDto> UpdateCrewMemberAsync(
        int crewId,
        UpdateDispatchCrewRequest request,
        CancellationToken ct = default)
    {
        var member = await context.DispatchCrewMembers
            .FirstOrDefaultAsync(c => c.Id == crewId, ct)
            ?? throw new KeyNotFoundException($"Crew member #{crewId} was not found.");

        if (request.FullName != null)
        {
            var fullName = NormalizeRequiredLabel(request.FullName, 100, "Crew full name");
            var lower = fullName.ToLowerInvariant();
            var clash = await context.DispatchCrewMembers
                .AnyAsync(c => c.Id != crewId && c.FullName.ToLower() == lower, ct);
            if (clash)
                throw new InvalidOperationException($"Another crew member named '{fullName}' already exists.");
            member.FullName = fullName;
        }

        if (!string.IsNullOrWhiteSpace(request.DefaultStation))
            member.DefaultStation = ShiftStationCodes.Normalize(request.DefaultStation);

        if (request.DefaultSubGroup != null)
            member.DefaultSubGroup = TagaLechonSubGroups.Normalize(member.DefaultStation, request.DefaultSubGroup);

        if (request.IsActive.HasValue)
            member.IsActive = request.IsActive.Value;

        await context.SaveChangesAsync(ct);
        return MapCrew(member);
    }

    private static List<HourlyTahiLoadDto> BuildHourlyTahiLoads(
        List<ScheduledRoastEntry> roasts,
        List<DailyShiftBlock> shifts,
        DailyShiftSettingsDto settings)
    {
        if (roasts.Count == 0 && shifts.Count == 0)
            return [];

        var candidateHours = new List<int>();
        if (roasts.Count > 0)
        {
            candidateHours.Add(roasts.Min(r => r.TahiHourOffset));
            candidateHours.Add(roasts.Max(r => r.TahiHourOffset));
        }

        foreach (var shift in shifts)
        {
            candidateHours.Add(FloorToHourOffset(shift.StartOffsetMinutes));
            var lastActiveHour = FloorToHourOffset(Math.Max(shift.StartOffsetMinutes, shift.EndOffsetMinutes - 1));
            candidateHours.Add(lastActiveHour);
        }

        var minHour = candidateHours.Min();
        var maxHour = candidateHours.Max();

        var roastsByHour = roasts.ToLookup(r => r.TahiHourOffset);
        var buckets = new List<HourlyTahiLoadDto>();

        for (var hourStart = minHour; hourStart <= maxHour; hourStart += 60)
        {
            var hourEnd = hourStart + 60;
            var hourRoasts = roastsByHour[hourStart].ToList();
            var wholeCount = hourRoasts.Count(r => !r.Item.IsBelly);
            var heavyweightCount = hourRoasts.Count(r => !r.Item.IsBelly && r.IsHeavyweight);
            var bellyCount = hourRoasts.Count(r => r.Item.IsBelly);

            var requiredMinutes = (wholeCount * settings.WholePigTahiMinutes) +
                                  (bellyCount * settings.BellyTahiMinutes);
            var recommendedStaff = requiredMinutes == 0
                ? 0
                : (int)Math.Ceiling(requiredMinutes / 60.0);

            var scheduledTagaTahi = shifts
                .Where(s => s.StartOffsetMinutes < hourEnd && s.EndOffsetMinutes > hourStart)
                .SelectMany(s => s.Assignments)
                .Where(a => string.Equals(a.Station, ShiftStationCodes.TagaTahi, StringComparison.OrdinalIgnoreCase) &&
                            (a.CrewMember == null || a.CrewMember.IsActive))
                .Select(a => a.CrewMemberId)
                .Distinct()
                .Count();

            var availableMinutes = scheduledTagaTahi * 60;
            var overloadMinutes = Math.Max(0, requiredMinutes - availableMinutes);

            string status;
            if (requiredMinutes == 0)
                status = "Idle";
            else if (scheduledTagaTahi == 0)
                status = "Unstaffed";
            else if (requiredMinutes > availableMinutes)
                status = "Bottleneck";
            else if (requiredMinutes * 100 > availableMinutes * 85)
                status = "Tight";
            else
                status = "Balanced";

            var utilizationPercent = requiredMinutes == 0
                ? 0
                : availableMinutes == 0
                    ? 100
                    : (int)Math.Round(requiredMinutes * 100.0 / availableMinutes);

            string? suggestion = null;
            if (status == "Unstaffed")
            {
                suggestion = $"Unstaffed ({requiredMinutes}m Tahi load) — assign {recommendedStaff} Taga-Tahi for this hour.";
            }
            else if (status == "Bottleneck")
            {
                var addCount = Math.Max(1, recommendedStaff - scheduledTagaTahi);
                var approxPigs = Math.Max(1, (int)Math.Ceiling(overloadMinutes / (double)Math.Max(1, settings.WholePigTahiMinutes)));
                var pigWord = approxPigs == 1 ? "pig" : "pigs";
                suggestion = $"Short by {overloadMinutes}m (~{approxPigs} {pigWord}) — add {addCount} Taga-Tahi or pre-tahi earlier";
            }

            buckets.Add(new HourlyTahiLoadDto
            {
                HourOffsetMinutes = hourStart,
                Label = FormatHourLabel(hourStart),
                WholeCount = wholeCount,
                HeavyweightCount = heavyweightCount,
                BellyCount = bellyCount,
                RequiredTahiMinutes = requiredMinutes,
                RecommendedTagaTahi = recommendedStaff,
                ScheduledTagaTahi = scheduledTagaTahi,
                AvailableTahiMinutes = availableMinutes,
                UtilizationPercent = utilizationPercent,
                Status = status,
                OverloadMinutes = overloadMinutes,
                Suggestion = suggestion,
                RoastItems = hourRoasts.Select(r => new HourlyTahiRoastItemDto
                {
                    ScheduleId = r.Item.Id,
                    OrderId = r.Item.OrderId,
                    OrderReference = r.Item.OrderReference,
                    Priority = r.Item.Priority,
                    PriorityLabel = r.Item.Priority.HasValue ? $"P{r.Item.Priority.Value}" : "-",
                    CustomerName = r.Item.CustomerName,
                    Size = r.Item.Size,
                    IsBelly = r.Item.IsBelly,
                    IsHeavyweight = r.IsHeavyweight,
                    IsDraft = r.Item.IsDraft,
                    EffectiveCookingStation = r.EffectiveStation,
                    TahiTimeLabel = FormatOffsetClock(r.TahiOffsetMinutes),
                    SalangTimeLabel = r.SalangOffsetMinutes.HasValue ? FormatOffsetClock(r.SalangOffsetMinutes.Value) : "-",
                    DepartureTimeLabel = FormatOffsetClock(r.DepartureOffsetMinutes),
                    PoleLabel = r.PoleLabel
                }).ToList()
            });
        }

        return buckets;
    }

    private static List<WaveTahiSummaryDto> BuildWaveSummaries(
        DateOnly scheduleDate,
        List<ScheduledRoastEntry> roasts,
        DailyShiftSettingsDto settings)
    {
        var isChristmas = scheduleDate.Month == 12 && scheduleDate.Day == 25;
        var isPeakFullDay = scheduleDate.Month == 12 && scheduleDate.Day is 24 or 31;
        var hasLateDeparture = roasts.Any(r => r.DepartureOffsetMinutes >= 20 * 60);
        var include8PmWave = isPeakFullDay || (!isChristmas && hasLateDeparture);

        var waves = KitchenPiggybackMatcher.PeakDepartureWaves(halfDay: !include8PmWave);
        var waveBuckets = waves.ToDictionary(w => w.Code, _ => new List<ScheduledRoastEntry>());

        foreach (var roast in roasts)
        {
            var depMinutes = roast.DepartureOffsetMinutes;
            TimeSpan clock;
            if (depMinutes < 0)
                clock = TimeSpan.Zero;
            else if (depMinutes >= 1440)
                clock = TimeSpan.FromMinutes(1439);
            else
                clock = TimeSpan.FromMinutes(depMinutes);

            var matchedWave = KitchenPiggybackMatcher.ResolvePeakWave(clock, halfDay: !include8PmWave);
            waveBuckets[matchedWave.Code].Add(roast);
        }

        var summaries = new List<WaveTahiSummaryDto>(waves.Count);
        foreach (var wave in waves)
        {
            var list = waveBuckets[wave.Code];
            var wholeCount = list.Count(r => !r.Item.IsBelly);
            var heavyweightCount = list.Count(r => !r.Item.IsBelly && r.IsHeavyweight);
            var bellyCount = list.Count(r => r.Item.IsBelly);
            var totalMinutes = (wholeCount * settings.WholePigTahiMinutes) +
                               (bellyCount * settings.BellyTahiMinutes);

            var peakRecommended = 0;
            if (list.Count > 0)
            {
                peakRecommended = list
                    .GroupBy(r => r.TahiHourOffset)
                    .Select(g =>
                    {
                        var mins = (g.Count(r => !r.Item.IsBelly) * settings.WholePigTahiMinutes) +
                                   (g.Count(r => r.Item.IsBelly) * settings.BellyTahiMinutes);
                        return mins == 0 ? 0 : (int)Math.Ceiling(mins / 60.0);
                    })
                    .Max();
            }

            var anchorLabel = FormatHourLabel(wave.AnchorHour * 60);
            summaries.Add(new WaveTahiSummaryDto
            {
                WaveCode = wave.Code,
                Label = $"{anchorLabel} Wave",
                RangeLabel = wave.RangeLabel,
                TahiWindowStart = list.Count > 0 ? FormatOffsetClock(list.Min(r => r.TahiOffsetMinutes)) : null,
                TahiWindowEnd = list.Count > 0 ? FormatOffsetClock(list.Max(r => r.TahiOffsetMinutes)) : null,
                WholeCount = wholeCount,
                HeavyweightCount = heavyweightCount,
                BellyCount = bellyCount,
                TotalTahiMinutes = totalMinutes,
                PeakRecommendedTagaTahi = peakRecommended
            });
        }

        return summaries;
    }

    private static List<ShiftOverlapSummaryDto> BuildOverlapSummaries(List<DailyShiftBlock> shifts)
    {
        var overlaps = new List<ShiftOverlapSummaryDto>();
        for (var i = 0; i < shifts.Count; i++)
        {
            for (var j = i + 1; j < shifts.Count; j++)
            {
                var a = shifts[i];
                var b = shifts[j];
                var start = Math.Max(a.StartOffsetMinutes, b.StartOffsetMinutes);
                var end = Math.Min(a.EndOffsetMinutes, b.EndOffsetMinutes);
                if (end <= start) continue;

                overlaps.Add(new ShiftOverlapSummaryDto
                {
                    ShiftAId = a.Id,
                    ShiftALabel = a.Label,
                    ShiftBId = b.Id,
                    ShiftBLabel = b.Label,
                    OverlapStartOffsetMinutes = start,
                    OverlapEndOffsetMinutes = end,
                    OverlapLabel = $"{FormatOffsetClock(start)} – {FormatOffsetClock(end)}",
                    DurationMinutes = end - start
                });
            }
        }
        return overlaps;
    }

    private static DailyShiftBlockDto BuildShiftBlockDto(
        DailyShiftBlock shift,
        DateTime targetDateTime,
        List<ScheduledRoastEntry> roasts,
        KitchenCapacityDay dayCapacity,
        FreebiesPrepResponseDto freebiesPrep,
        int wholeTahiMinutes,
        int bellyTahiMinutes)
    {
        var start = shift.StartOffsetMinutes;
        var end = shift.EndOffsetMinutes;

        var tahiInShift = roasts
            .Where(r => r.TahiOffsetMinutes >= start && r.TahiOffsetMinutes < end)
            .ToList();
        var tahiWhole = tahiInShift.Count(r => !r.Item.IsBelly);
        var tahiBellies = tahiInShift.Count(r => r.Item.IsBelly);
        var tahiMinutes = (tahiWhole * wholeTahiMinutes) + (tahiBellies * bellyTahiMinutes);

        var peakPits = 0;
        foreach (var halfHour in dayCapacity.HalfHourLoads)
        {
            var hhStart = ToSignedOffsetMinutes(targetDateTime, halfHour.StartTime);
            var hhEnd = hhStart + 30;
            if (hhStart < end && hhEnd > start)
            {
                peakPits = Math.Max(peakPits, (int)halfHour.ActivePits);
            }
        }

        // Also check hourly peak pits within the shift so mid-hour spikes are reflected accurately.
        foreach (var hourLoad in dayCapacity.HourlyLoads)
        {
            var hStart = hourLoad.Hour * 60;
            var hEnd = hStart + 60;
            if (hStart < end && hEnd > start)
            {
                peakPits = Math.Max(peakPits, (int)hourLoad.PeakPitsUsed);
            }
        }

        // Fallback if charcoal roasts fire before 3 AM (e.g., manual override or prev-night fire)
        if (peakPits == 0)
        {
            var charcoalInShift = roasts
                .Where(r => !string.Equals(r.EffectiveStation, "Oven", StringComparison.OrdinalIgnoreCase) &&
                            r.SalangOffsetMinutes.HasValue && r.CookFinishOffsetMinutes.HasValue &&
                            r.SalangOffsetMinutes.Value < end && r.CookFinishOffsetMinutes.Value > start)
                .ToList();
            if (charcoalInShift.Count > 0)
            {
                // Count unique pit-occupying groups (whole heads + distinct poles + standalone bellies)
                peakPits = charcoalInShift
                    .Select(r => r.PoleLabel ?? $"unit-{r.Item.Id}")
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .Count();
            }
        }

        var ovenBellyCount = roasts.Count(r =>
            string.Equals(r.EffectiveStation, "Oven", StringComparison.OrdinalIgnoreCase) &&
            ((r.SalangOffsetMinutes.HasValue && r.CookFinishOffsetMinutes.HasValue &&
              r.SalangOffsetMinutes.Value < end && r.CookFinishOffsetMinutes.Value > start) ||
             (r.TahiOffsetMinutes >= start && r.TahiOffsetMinutes < end)));

        var departingOrdersCount = roasts
            .Where(r => r.DepartureOffsetMinutes >= start && r.DepartureOffsetMinutes < end)
            .Select(r => r.Item.OrderId)
            .Distinct()
            .Count();

        var dishCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var freebiesTotal = 0;
        foreach (var row in freebiesPrep.Roster)
        {
            if (row.IsTimeTbd || !row.TimeNeeded.HasValue) continue;
            var rowOffset = ToSignedOffsetMinutes(targetDateTime, row.TimeNeeded.Value);
            if (rowOffset < start || rowOffset >= end) continue;

            foreach (var pill in row.ChecklistPills)
            {
                if (pill.Quantity <= 0 || string.IsNullOrWhiteSpace(pill.ItemName)) continue;
                freebiesTotal += pill.Quantity;
                dishCounts[pill.ItemName] = dishCounts.GetValueOrDefault(pill.ItemName) + pill.Quantity;
            }
        }

        var topFreebies = dishCounts
            .OrderByDescending(kvp => kvp.Value)
            .ThenBy(kvp => kvp.Key, StringComparer.OrdinalIgnoreCase)
            .Take(3)
            .Select(kvp => $"{kvp.Value} {kvp.Key}")
            .ToList();

        var activeAssignments = shift.Assignments
            .Where(a => a.CrewMember == null || a.CrewMember.IsActive)
            .OrderBy(a => a.Station)
            .ThenBy(a => a.SubGroup)
            .ThenBy(a => a.SortOrder)
            .ThenBy(a => a.Id)
            .ToList();

        var tagaTahiCount = activeAssignments
            .Where(a => string.Equals(a.Station, ShiftStationCodes.TagaTahi, StringComparison.OrdinalIgnoreCase))
            .Select(a => a.CrewMemberId)
            .Distinct()
            .Count();

        var dto = MapSimpleShiftBlock(shift);
        dto.Assignments = activeAssignments
            .Select(a => MapAssignment(a, a.CrewMember?.FullName ?? "Crew"))
            .ToList();
        dto.Workload = new ShiftWorkloadDto
        {
            TahiWholeCount = tahiWhole,
            TahiBellyCount = tahiBellies,
            TahiTotalMinutes = tahiMinutes,
            PeakConcurrentPits = peakPits,
            MaxPits = dayCapacity.Branch.TotalPits,
            OvenBellyCount = ovenBellyCount,
            DepartingOrdersCount = departingOrdersCount,
            FreebiesItemTotal = freebiesTotal,
            TopFreebiesSummary = topFreebies.Count > 0 ? string.Join(" · ", topFreebies) : null,
            TagaTahiAssignedCount = tagaTahiCount,
            MinutesPerTagaTahi = tagaTahiCount > 0
                ? (int)Math.Round(tahiMinutes / (double)tagaTahiCount)
                : tahiMinutes
        };
        return dto;
    }

    private static DailyShiftBlockDto MapSimpleShiftBlock(DailyShiftBlock shift)
    {
        var durationMinutes = Math.Max(0, shift.EndOffsetMinutes - shift.StartOffsetMinutes);
        return new DailyShiftBlockDto
        {
            Id = shift.Id,
            ScheduleDate = shift.ScheduleDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            Label = shift.Label,
            StartOffsetMinutes = shift.StartOffsetMinutes,
            EndOffsetMinutes = shift.EndOffsetMinutes,
            StartLabel = FormatOffsetClock(shift.StartOffsetMinutes),
            EndLabel = FormatOffsetClock(shift.EndOffsetMinutes),
            DurationMinutes = durationMinutes,
            DurationLabel = FormatDurationLabel(durationMinutes),
            SortOrder = shift.SortOrder,
            Notes = shift.Notes,
            Assignments = shift.Assignments
                .Where(a => a.CrewMember == null || a.CrewMember.IsActive)
                .OrderBy(a => a.SortOrder)
                .ThenBy(a => a.Id)
                .Select(a => MapAssignment(a, a.CrewMember?.FullName ?? "Crew"))
                .ToList()
        };
    }

    private static DailyShiftAssignmentDto MapAssignment(DailyShiftAssignment a, string crewFullName) => new()
    {
        Id = a.Id,
        ShiftBlockId = a.ShiftBlockId,
        CrewMemberId = a.CrewMemberId,
        CrewFullName = crewFullName,
        Station = a.Station,
        SubGroup = a.SubGroup,
        CustomTimeNote = a.CustomTimeNote,
        SortOrder = a.SortOrder
    };

    private static DispatchCrewMemberDto MapCrew(DispatchCrewMember c) => new()
    {
        Id = c.Id,
        FullName = c.FullName,
        DefaultStation = c.DefaultStation,
        DefaultSubGroup = c.DefaultSubGroup,
        IsActive = c.IsActive,
        CreatedAt = DateTime.SpecifyKind(c.CreatedAt, DateTimeKind.Utc)
    };

    internal static int ToSignedOffsetMinutes(DateTime scheduleDateMidnight, DateTime wallClockTime) =>
        (int)Math.Round((wallClockTime - scheduleDateMidnight).TotalMinutes);

    internal static int FloorToHourOffset(int offsetMinutes) =>
        (int)Math.Floor(offsetMinutes / 60.0) * 60;

    internal static string FormatHourLabel(int hourOffsetMinutes)
    {
        var prefix = hourOffsetMinutes < 0 ? "Prev " : hourOffsetMinutes >= 1440 ? "Next " : string.Empty;
        var mod = ((hourOffsetMinutes % 1440) + 1440) % 1440;
        var hour24 = mod / 60;
        var suffix = hour24 >= 12 ? "PM" : "AM";
        var hour12 = hour24 % 12;
        if (hour12 == 0) hour12 = 12;
        return $"{prefix}{hour12} {suffix}";
    }

    internal static string FormatOffsetClock(int offsetMinutes)
    {
        var prefix = offsetMinutes < 0 ? "Prev " : offsetMinutes >= 1440 ? "Next " : string.Empty;
        var mod = ((offsetMinutes % 1440) + 1440) % 1440;
        var hour24 = mod / 60;
        var minute = mod % 60;
        var suffix = hour24 >= 12 ? "PM" : "AM";
        var hour12 = hour24 % 12;
        if (hour12 == 0) hour12 = 12;
        return $"{prefix}{hour12}:{minute:00} {suffix}";
    }

    private static string FormatDurationLabel(int durationMinutes)
    {
        var hours = durationMinutes / 60;
        var mins = durationMinutes % 60;
        if (mins == 0) return $"{hours}h";
        if (hours == 0) return $"{mins}m";
        return $"{hours}h {mins}m";
    }

    internal static bool IsHeavyweightSize(string? size)
    {
        if (string.IsNullOrWhiteSpace(size)) return false;
        var compact = size.Replace(".", string.Empty).Replace(" ", string.Empty).ToUpperInvariant();
        return compact is "XL" or "XXL" or "JUMBO" or "SJUMBO" or "SUPERJUMBO";
    }

    private static DateOnly ParseDateOnly(string raw, string fieldName)
    {
        if (!DateOnly.TryParseExact(raw?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
            throw new ArgumentException($"{fieldName} must be in YYYY-MM-DD format.");
        return parsed;
    }

    private static void ValidateShiftOffsets(int startOffset, int endOffset)
    {
        if (startOffset < MinOffsetMinutes || startOffset > MaxOffsetMinutes - 30)
            throw new ArgumentException($"Shift start offset must be between {MinOffsetMinutes} (Prev 12:00 PM) and {MaxOffsetMinutes - 30}.");
        if (endOffset <= startOffset)
            throw new ArgumentException("Shift end time must be after shift start time.");
        if (endOffset > MaxOffsetMinutes)
            throw new ArgumentException($"Shift end offset cannot exceed {MaxOffsetMinutes} (Next 2:00 AM).");
    }

    private static string NormalizeRequiredLabel(string? value, int maxLength, string fieldName)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
            throw new ArgumentException($"{fieldName} is required.");
        if (trimmed.Length > maxLength)
            throw new ArgumentException($"{fieldName} cannot exceed {maxLength} characters.");
        return trimmed;
    }

    private static string? TrimOptional(string? value, int maxLength)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrWhiteSpace(trimmed)) return null;
        return trimmed.Length > maxLength ? trimmed[..maxLength] : trimmed;
    }
}
