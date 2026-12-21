using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Threading.Tasks;
using LechonSystem.Api.Common;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Services;

public interface ILiveFloorService
{
    Task<LiveFloorDayResponseDto> GetDayAsync(DateTime? date, string? branchCode = null);
    Task<LiveFloorDayResponseDto> LockTagsAsync(DateOnly scheduleDate, string? branchCode, string actor);
    Task<LiveFloorDayResponseDto> UnlockTagsAsync(DateOnly scheduleDate, string? branchCode, string actor);
    Task<LiveFloorDayResponseDto> UpdateStageAsync(int scheduleId, UpdateFloorStageRequest request, string actor);
}

public class LiveFloorService : ILiveFloorService
{
    private readonly LechonDbContext _context;
    private readonly ISchedulingService _schedulingService;

    public LiveFloorService(LechonDbContext context, ISchedulingService schedulingService)
    {
        _context = context;
        _schedulingService = schedulingService;
    }

    public async Task<LiveFloorDayResponseDto> GetDayAsync(DateTime? date, string? branchCode = null)
    {
        var targetDate = (date ?? PhilippineTime.Today).Date;
        targetDate = PhilippineTime.NormalizeYear(targetDate);
        var scheduleDate = DateOnly.FromDateTime(targetDate);

        var branch = await ResolveBranchAsync(branchCode);
        var dailySheets = await _schedulingService.GetDailySheetsAsync(targetDate, includeDrafts: false);
        var orderedRoasts = SortLikeKitchenRoster(dailySheets.Items, branch.Code);

        var scheduleIds = orderedRoasts.Select(r => r.Id).Distinct().ToList();
        var schedulesById = scheduleIds.Count == 0
            ? new Dictionary<int, OrderItemSchedule>()
            : await _context.OrderItemSchedules
                .Where(s => scheduleIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id);

        var cookingProfiles = await _context.ProductCookingProfiles
            .AsNoTracking()
            .ToDictionaryAsync(p => p.ItemCategoryId, p => p.SalangDurationMinutes);

        var tagLock = await _context.DailyFloorTagLocks
            .FirstOrDefaultAsync(l => l.ScheduleDate == scheduleDate && l.BranchId == branch.Id);

        // If tags are locked for this date & branch, lazily assign R1, R2, ... to any untagged roast unit
        // without ever shifting existing locked P# numbers.
        var rushAssigned = false;
        if (tagLock != null && tagLock.IsLocked)
        {
            foreach (var roast in orderedRoasts)
            {
                if (!schedulesById.TryGetValue(roast.Id, out var sched)) continue;
                if (string.IsNullOrWhiteSpace(sched.FloorTagCode))
                {
                    var nextRush = Math.Max(1, tagLock.NextRushNumber);
                    sched.FloorTagCode = $"R{nextRush}";
                    sched.IsRushTag = true;
                    tagLock.NextRushNumber = nextRush + 1;
                    rushAssigned = true;
                }
            }

            if (rushAssigned)
            {
                await _context.SaveChangesAsync();
            }
        }

        var isLocked = tagLock?.IsLocked == true;
        var items = new List<LiveFloorItemDto>(orderedRoasts.Count);

        for (var i = 0; i < orderedRoasts.Count; i++)
        {
            var row = orderedRoasts[i];
            var priorityIndex = i + 1;
            schedulesById.TryGetValue(row.Id, out var sched);

            var floorStage = LiveFloorStages.Normalize(sched?.FloorStage) ?? LiveFloorStages.Queued;
            var tagCode = !string.IsNullOrWhiteSpace(sched?.FloorTagCode)
                ? sched!.FloorTagCode!.Trim()
                : $"P{priorityIndex}";
            var isRushTag = sched?.IsRushTag == true || tagCode.StartsWith("R", StringComparison.OrdinalIgnoreCase);

            var categoryId = row.FulfilledItemCategoryId ?? row.BookedItemCategoryId;
            var cookMinutes = cookingProfiles.TryGetValue(categoryId, out var mins) && mins > 0
                ? mins
                : (row.IsBelly ? 120 : 180);

            var scheduledTahi = row.PiggybackLink?.SyncedTahiTime
                ?? row.BellyPoleGroup?.SyncedTahiTime
                ?? row.TahiStartTime;
            var scheduledSalang = row.PiggybackLink?.SyncedSalangTime
                ?? row.BellyPoleGroup?.SyncedSalangTime
                ?? row.SalangStartTime;
            var scheduledDeparture = row.RiderDepartureTime ?? row.TargetDeliveryTime;

            string? poleLabel = null;
            string? poleGroupKey = null;
            if (row.PiggybackLink != null)
            {
                poleLabel = row.PiggybackLink.PoleLabel;
                poleGroupKey = $"piggyback:{row.PiggybackLink.Id}";
            }
            else if (row.BellyPoleGroup != null)
            {
                poleLabel = row.BellyPoleGroup.PoleLabel;
                poleGroupKey = $"belly:{row.BellyPoleGroup.GroupKey}";
            }

            var salangActualUtc = AsUtc(sched?.SalangActualStartedAt);
            DateTime? estimatedPullUtc = null;
            if (salangActualUtc.HasValue)
            {
                estimatedPullUtc = DateTime.SpecifyKind(salangActualUtc.Value.AddMinutes(cookMinutes), DateTimeKind.Utc);
            }
            else if (scheduledSalang.HasValue)
            {
                estimatedPullUtc = DateTime.SpecifyKind(
                    PhilippineTime.WallClockToUtc(scheduledSalang.Value).AddMinutes(cookMinutes),
                    DateTimeKind.Utc);
            }

            var fulfillmentMethod = ((FulfillmentType)row.Fulfillment) switch
            {
                FulfillmentType.Pickup => "Pickup",
                FulfillmentType.Lalamove => "Lalamove",
                _ => "Delivery"
            };

            var effectiveRider = !string.IsNullOrWhiteSpace(row.AssignedRiderName)
                ? row.AssignedRiderName!.Trim()
                : (!string.IsNullOrWhiteSpace(row.RiderName) && !string.Equals(row.RiderName, "Unassigned", StringComparison.OrdinalIgnoreCase)
                    ? row.RiderName.Trim()
                    : null);

            items.Add(new LiveFloorItemDto
            {
                ScheduleId = row.Id,
                OrderId = row.OrderId,
                OrderReference = row.OrderReference ?? string.Empty,
                OrderItemId = row.OrderItemId,
                UnitIndex = row.UnitIndex > 0 ? row.UnitIndex : 1,
                UnitTotal = row.UnitTotal > 0 ? row.UnitTotal : 1,
                TagCode = tagCode,
                IsRushTag = isRushTag,
                PriorityIndex = priorityIndex,
                CustomerName = row.CustomerName ?? string.Empty,
                CustomerFirstName = ExtractFirstName(row.CustomerName),
                SizeName = row.Size ?? row.CategoryName ?? string.Empty,
                WeightRange = row.WeightRange ?? row.Weight ?? "-",
                IsBelly = row.IsBelly,
                CookMinutes = cookMinutes,
                FulfillmentMethod = fulfillmentMethod,
                AssignedRiderName = effectiveRider,
                Source = row.Source ?? string.Empty,
                IsTrustedCustomer = row.IsTrustedCustomer,
                FreebiesSummary = row.FreebiesSummary,
                Remarks = row.Remarks,
                ScheduledTahiTime = scheduledTahi,
                ScheduledSalangTime = scheduledSalang,
                ScheduledDepartureTime = scheduledDeparture,
                PoleLabel = poleLabel,
                PoleGroupKey = poleGroupKey,
                IsPeakOvenPlanned = string.Equals(row.EffectiveCookingStation, "Oven", StringComparison.OrdinalIgnoreCase),
                FloorStage = floorStage,
                AssignedPitNumber = floorStage == LiveFloorStages.Salang ? sched?.AssignedPitNumber : null,
                IsPeakOvenFloor = floorStage == LiveFloorStages.Salang && sched?.IsPeakOvenFloor == true,
                TahiActualStartedAt = AsUtc(sched?.TahiActualStartedAt),
                WaitingForSalangAt = AsUtc(sched?.WaitingForSalangAt),
                SalangActualStartedAt = salangActualUtc,
                PackingActualStartedAt = AsUtc(sched?.PackingActualStartedAt),
                FinishedActualAt = AsUtc(sched?.FinishedActualAt),
                DispatchedOutAt = AsUtc(sched?.DispatchedOutAt),
                FloorUpdatedAt = AsUtc(sched?.FloorUpdatedAt),
                FloorUpdatedBy = sched?.FloorUpdatedBy,
                EstimatedPullTime = estimatedPullUtc
            });
        }

        PopulateOrderSiblingSummaries(items);

        var counts = new LiveFloorStageCountsDto
        {
            Queued = items.Count(x => x.FloorStage == LiveFloorStages.Queued),
            Tahi = items.Count(x => x.FloorStage == LiveFloorStages.Tahi),
            WaitingForSalang = items.Count(x => x.FloorStage == LiveFloorStages.WaitingForSalang),
            Salang = items.Count(x => x.FloorStage == LiveFloorStages.Salang),
            Packing = items.Count(x => x.FloorStage == LiveFloorStages.Packing),
            Finished = items.Count(x => x.FloorStage == LiveFloorStages.Finished),
            Out = items.Count(x => x.FloorStage == LiveFloorStages.Out)
        };

        return new LiveFloorDayResponseDto
        {
            ScheduleDate = scheduleDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            BranchCode = branch.Code,
            BranchName = branch.Name,
            PitCount = Math.Max(1, branch.TotalPits),
            PeakOvenEnabled = branch.PeakOvenEnabled,
            PeakOvenCapacity = Math.Max(1, branch.PeakOvenBellyCapacity),
            IsTagLocked = isLocked,
            LockedAt = AsUtc(tagLock?.LockedAt),
            LockedBy = tagLock?.LockedBy,
            StageCounts = counts,
            ServerTimeUtc = DateTime.UtcNow,
            Items = items
        };
    }

    public async Task<LiveFloorDayResponseDto> LockTagsAsync(DateOnly scheduleDate, string? branchCode, string actor)
    {
        var branch = await ResolveBranchAsync(branchCode);
        var targetDate = scheduleDate.ToDateTime(TimeOnly.MinValue);

        var tagLock = await _context.DailyFloorTagLocks
            .FirstOrDefaultAsync(l => l.ScheduleDate == scheduleDate && l.BranchId == branch.Id);

        if (tagLock != null && tagLock.IsLocked)
        {
            return await GetDayAsync(targetDate, branch.Code);
        }

        var dailySheets = await _schedulingService.GetDailySheetsAsync(targetDate, includeDrafts: false);
        var orderedRoasts = SortLikeKitchenRoster(dailySheets.Items, branch.Code);
        var scheduleIds = orderedRoasts.Select(r => r.Id).Distinct().ToList();
        var schedulesById = scheduleIds.Count == 0
            ? new Dictionary<int, OrderItemSchedule>()
            : await _context.OrderItemSchedules
                .Where(s => scheduleIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id);

        var now = DateTime.UtcNow;
        await using var transaction = await _context.Database.BeginTransactionAsync();

        for (var i = 0; i < orderedRoasts.Count; i++)
        {
            if (schedulesById.TryGetValue(orderedRoasts[i].Id, out var sched))
            {
                sched.FloorTagCode = $"P{i + 1}";
                sched.IsRushTag = false;
                sched.FloorUpdatedAt = now;
                sched.FloorUpdatedBy = actor;
            }
        }

        if (tagLock == null)
        {
            tagLock = new DailyFloorTagLock
            {
                ScheduleDate = scheduleDate,
                BranchId = branch.Id,
                IsLocked = true,
                LockedAt = now,
                LockedBy = actor,
                NextRushNumber = 1
            };
            _context.DailyFloorTagLocks.Add(tagLock);
        }
        else
        {
            tagLock.IsLocked = true;
            tagLock.LockedAt = now;
            tagLock.LockedBy = actor;
            if (tagLock.NextRushNumber < 1) tagLock.NextRushNumber = 1;
        }

        await _context.SaveChangesAsync();
        await transaction.CommitAsync();

        return await GetDayAsync(targetDate, branch.Code);
    }

    public async Task<LiveFloorDayResponseDto> UnlockTagsAsync(DateOnly scheduleDate, string? branchCode, string actor)
    {
        var branch = await ResolveBranchAsync(branchCode);
        var targetDate = scheduleDate.ToDateTime(TimeOnly.MinValue);

        var dailySheets = await _schedulingService.GetDailySheetsAsync(targetDate, includeDrafts: false);
        var orderedRoasts = SortLikeKitchenRoster(dailySheets.Items, branch.Code);
        var scheduleIds = orderedRoasts.Select(r => r.Id).Distinct().ToList();

        await using var transaction = await _context.Database.BeginTransactionAsync();

        var tagLock = await _context.DailyFloorTagLocks
            .FirstOrDefaultAsync(l => l.ScheduleDate == scheduleDate && l.BranchId == branch.Id);
        if (tagLock != null)
        {
            tagLock.IsLocked = false;
            tagLock.LockedAt = null;
            tagLock.LockedBy = null;
            tagLock.NextRushNumber = 1;
        }

        if (scheduleIds.Count > 0)
        {
            var schedules = await _context.OrderItemSchedules
                .Where(s => scheduleIds.Contains(s.Id))
                .ToListAsync();
            var now = DateTime.UtcNow;
            foreach (var sched in schedules)
            {
                sched.FloorTagCode = null;
                sched.IsRushTag = false;
                sched.FloorUpdatedAt = now;
                sched.FloorUpdatedBy = actor;
            }
        }

        await _context.SaveChangesAsync();
        await transaction.CommitAsync();

        return await GetDayAsync(targetDate, branch.Code);
    }

    public async Task<LiveFloorDayResponseDto> UpdateStageAsync(int scheduleId, UpdateFloorStageRequest request, string actor)
    {
        var targetStage = LiveFloorStages.Normalize(request.FloorStage);
        if (targetStage == null)
        {
            throw new ArgumentException($"Invalid floorStage '{request.FloorStage}'. Allowed values: {string.Join(", ", LiveFloorStages.Ordered)}.");
        }

        var schedule = await _context.OrderItemSchedules
            .Include(s => s.OrderItem)
                .ThenInclude(oi => oi!.Order)
            .FirstOrDefaultAsync(s => s.Id == scheduleId);

        if (schedule?.OrderItem?.Order is not { IsDraft: false })
        {
            throw new KeyNotFoundException($"Roast schedule #{scheduleId} was not found.");
        }

        var order = schedule.OrderItem.Order;
        if (!order.TargetDeliveryTime.HasValue)
        {
            throw new ArgumentException($"Order #{order.Id} does not have a scheduled delivery date.");
        }

        var scheduleDate = ResolveScheduleDate(order);
        var branchCode = string.IsNullOrWhiteSpace(order.KitchenBranch) ? "CARMONA" : order.KitchenBranch.Trim().ToUpperInvariant();
        var daySnapshot = await GetDayAsync(scheduleDate.ToDateTime(TimeOnly.MinValue), branchCode);
        var targetItem = daySnapshot.Items.FirstOrDefault(i => i.ScheduleId == scheduleId);
        if (targetItem == null)
        {
            throw new KeyNotFoundException($"Roast schedule #{scheduleId} is not active on {daySnapshot.ScheduleDate} ({daySnapshot.BranchCode}).");
        }

        var now = DateTime.UtcNow;

        if (targetStage == LiveFloorStages.Salang)
        {
            DateTime? explicitSalangStartUtc = null;
            if (request.SalangActualStartedAtUtc.HasValue)
            {
                var rawStart = request.SalangActualStartedAtUtc.Value;
                var normalizedStartUtc = rawStart.Kind switch
                {
                    DateTimeKind.Local => rawStart.ToUniversalTime(),
                    DateTimeKind.Unspecified => DateTime.SpecifyKind(rawStart, DateTimeKind.Utc),
                    _ => rawStart
                };

                var withinNowWindow = Math.Abs((normalizedStartUtc - now).TotalHours) <= 18d;
                var scheduleDayStartUtc = PhilippineTime.DayStartUtc(scheduleDate);
                var scheduleDayEndUtc = PhilippineTime.DayStartUtc(scheduleDate.AddDays(1));
                var withinScheduleWindow =
                    normalizedStartUtc >= scheduleDayStartUtc.AddHours(-18) &&
                    normalizedStartUtc <= scheduleDayEndUtc.AddHours(18);

                if (!withinNowWindow && !withinScheduleWindow)
                {
                    throw new ArgumentException("Actual Salang start time must be within 18 hours of the current time or schedule date.");
                }

                explicitSalangStartUtc = normalizedStartUtc;
            }

            var isPeakOven = request.IsPeakOvenFloor == true;
            int? pitNumber = isPeakOven ? null : request.AssignedPitNumber;

            if (isPeakOven)
            {
                if (!daySnapshot.PeakOvenEnabled)
                {
                    throw new ArgumentException("Peak Oven is not enabled for this branch.");
                }
            }
            else
            {
                if (!pitNumber.HasValue || pitNumber.Value < 1 || pitNumber.Value > daySnapshot.PitCount)
                {
                    throw new ArgumentException($"Choose a valid pit number between 1 and {daySnapshot.PitCount}, or select Peak Oven.");
                }

                // Pit Conflict Guard: reject if another active 'Salang' roast (not in the same locked pole) occupies this pit.
                var occupant = daySnapshot.Items.FirstOrDefault(item =>
                    item.ScheduleId != scheduleId
                    && item.FloorStage == LiveFloorStages.Salang
                    && !item.IsPeakOvenFloor
                    && item.AssignedPitNumber == pitNumber.Value
                    && (string.IsNullOrEmpty(targetItem.PoleGroupKey) || item.PoleGroupKey != targetItem.PoleGroupKey));

                if (occupant != null)
                {
                    throw new InvalidOperationException(
                        $"Pit {pitNumber.Value} is currently occupied by {occupant.TagCode} ({occupant.CustomerFirstName}). Pull or move it first.");
                }
            }

            var targetScheduleIds = new HashSet<int> { scheduleId };
            if (request.ApplyToWholePole && !string.IsNullOrEmpty(targetItem.PoleGroupKey))
            {
                var wasAlreadySalangOnPit = targetItem.FloorStage == LiveFloorStages.Salang ? targetItem.AssignedPitNumber : null;
                foreach (var sibling in daySnapshot.Items.Where(i => i.PoleGroupKey == targetItem.PoleGroupKey && i.ScheduleId != scheduleId))
                {
                    var isPreSalang = sibling.FloorStage is LiveFloorStages.Queued or LiveFloorStages.Tahi or LiveFloorStages.WaitingForSalang;
                    var isMovingTogether = wasAlreadySalangOnPit.HasValue
                        && sibling.FloorStage == LiveFloorStages.Salang
                        && sibling.AssignedPitNumber == wasAlreadySalangOnPit.Value;
                    if (isPreSalang || isMovingTogether)
                    {
                        targetScheduleIds.Add(sibling.ScheduleId);
                    }
                }
            }

            await using var transaction = await _context.Database.BeginTransactionAsync();
            var schedulesToUpdate = await _context.OrderItemSchedules
                .Where(s => targetScheduleIds.Contains(s.Id))
                .ToListAsync();

            foreach (var sched in schedulesToUpdate)
            {
                var alreadyOnFire = string.Equals(sched.FloorStage, LiveFloorStages.Salang, StringComparison.OrdinalIgnoreCase);
                sched.FloorStage = LiveFloorStages.Salang;
                sched.AssignedPitNumber = pitNumber;
                sched.IsPeakOvenFloor = isPeakOven;
                if (explicitSalangStartUtc.HasValue)
                {
                    sched.SalangActualStartedAt = explicitSalangStartUtc.Value;
                }
                else if (!alreadyOnFire || !sched.SalangActualStartedAt.HasValue)
                {
                    sched.SalangActualStartedAt = now;
                }
                sched.PackingActualStartedAt = null;
                sched.FinishedActualAt = null;
                sched.DispatchedOutAt = null;
                sched.FloorUpdatedAt = now;
                sched.FloorUpdatedBy = actor;
                sched.UpdatedAt = now;
            }

            await _context.SaveChangesAsync();
            await transaction.CommitAsync();
        }
        else
        {
            // Moving out of Salang or between non-Salang stages ALWAYS affects only this single scheduleId
            // (so a Belly can pull off early to Packing while the Whole Lechon host stays on fire!).
            schedule.FloorStage = targetStage;
            schedule.AssignedPitNumber = null;
            schedule.IsPeakOvenFloor = false;

            switch (targetStage)
            {
                case LiveFloorStages.Queued:
                    schedule.TahiActualStartedAt = null;
                    schedule.WaitingForSalangAt = null;
                    schedule.SalangActualStartedAt = null;
                    schedule.PackingActualStartedAt = null;
                    schedule.FinishedActualAt = null;
                    schedule.DispatchedOutAt = null;
                    break;
                case LiveFloorStages.Tahi:
                    schedule.TahiActualStartedAt = now;
                    schedule.WaitingForSalangAt = null;
                    schedule.SalangActualStartedAt = null;
                    schedule.PackingActualStartedAt = null;
                    schedule.FinishedActualAt = null;
                    schedule.DispatchedOutAt = null;
                    break;
                case LiveFloorStages.WaitingForSalang:
                    schedule.WaitingForSalangAt = now;
                    schedule.SalangActualStartedAt = null;
                    schedule.PackingActualStartedAt = null;
                    schedule.FinishedActualAt = null;
                    schedule.DispatchedOutAt = null;
                    break;
                case LiveFloorStages.Packing:
                    schedule.PackingActualStartedAt = now;
                    schedule.FinishedActualAt = null;
                    schedule.DispatchedOutAt = null;
                    break;
                case LiveFloorStages.Finished:
                    schedule.FinishedActualAt = now;
                    schedule.DispatchedOutAt = null;
                    break;
                case LiveFloorStages.Out:
                    schedule.DispatchedOutAt = now;
                    break;
            }

            schedule.FloorUpdatedAt = now;
            schedule.FloorUpdatedBy = actor;
            schedule.UpdatedAt = now;

            await _context.SaveChangesAsync();
        }

        return await GetDayAsync(scheduleDate.ToDateTime(TimeOnly.MinValue), branchCode);
    }

    private async Task<KitchenBranch> ResolveBranchAsync(string? branchCode)
    {
        var branches = await _context.KitchenBranches.AsNoTracking().ToListAsync();
        if (!string.IsNullOrWhiteSpace(branchCode))
        {
            var normalized = branchCode.Trim().ToUpperInvariant();
            var matched = branches.FirstOrDefault(b => string.Equals(b.Code, normalized, StringComparison.OrdinalIgnoreCase));
            if (matched != null) return matched;
        }

        var defaultBranch = branches.FirstOrDefault(b => b.IsDefault && b.IsActive)
            ?? branches.FirstOrDefault(b => b.IsActive)
            ?? branches.FirstOrDefault();

        if (defaultBranch != null) return defaultBranch;

        return new KitchenBranch
        {
            Id = 1,
            Code = "CARMONA",
            Name = "Carmona Main Kitchen",
            TotalPits = 14,
            PeakOvenEnabled = false,
            PeakOvenBellyCapacity = 10,
            IsActive = true,
            IsDefault = true
        };
    }

    private static DateOnly ResolveScheduleDate(Order order)
    {
        var targetDate = order.TargetDeliveryTime!.Value.Date;
        if (order.RiderDepartureTime.HasValue
            && order.RiderDepartureTime.Value.Date == targetDate.AddDays(-1)
            && (order.Fulfillment == FulfillmentType.Delivery || order.Fulfillment == FulfillmentType.Lalamove)
            && KitchenPiggybackMatcher.IsPeakWaveDay(order.RiderDepartureTime.Value.Date))
        {
            return DateOnly.FromDateTime(order.RiderDepartureTime.Value.Date);
        }

        return DateOnly.FromDateTime(targetDate);
    }

    /// <summary>
    /// Mirrors lechon-system-web/src/utils/dispatchRoster.ts sortAndNumberKitchenRoster
    /// so P1..PN priority order matches Kitchen View 1:1.
    /// </summary>
    private static List<DailySheetItemDto> SortLikeKitchenRoster(List<DailySheetItemDto> allItems, string branchCode)
    {
        var roastRows = allItems
            .Where(item => !item.IsNonLechon
                           && !item.IsDraft
                           && !item.IsTimeTbd
                           && item.TahiStartTime.HasValue
                           && string.Equals(
                               string.IsNullOrWhiteSpace(item.KitchenBranch) ? "CARMONA" : item.KitchenBranch.Trim(),
                               branchCode,
                               StringComparison.OrdinalIgnoreCase))
            .ToList();

        var hostByLinkId = new Dictionary<int, DailySheetItemDto>();
        var bellyByHost = new Dictionary<DailySheetItemDto, DailySheetItemDto>();
        var pairedBellies = new HashSet<DailySheetItemDto>();

        foreach (var row in roastRows)
        {
            if (LinkMatchesHost(row) && row.PiggybackLink != null)
            {
                hostByLinkId[row.PiggybackLink.Id] = row;
            }
        }

        foreach (var row in roastRows)
        {
            if (LinkMatchesBelly(row) && row.PiggybackLink != null
                && hostByLinkId.TryGetValue(row.PiggybackLink.Id, out var host)
                && !bellyByHost.ContainsKey(host))
            {
                bellyByHost[host] = row;
                pairedBellies.Add(row);
            }
        }

        var followersByLeader = new Dictionary<DailySheetItemDto, List<DailySheetItemDto>>();
        var followerRows = new HashSet<DailySheetItemDto>();

        foreach (var kvp in bellyByHost)
        {
            followersByLeader[kvp.Key] = [kvp.Value];
            followerRows.Add(kvp.Value);
        }

        var bellyGroupRowsByKey = new Dictionary<string, List<DailySheetItemDto>>(StringComparer.OrdinalIgnoreCase);
        foreach (var row in roastRows)
        {
            if (pairedBellies.Contains(row) || bellyByHost.ContainsKey(row)) continue;
            var groupKey = BuildBellyGroupSortKey(row);
            if (string.IsNullOrEmpty(groupKey)) continue;
            if (!bellyGroupRowsByKey.TryGetValue(groupKey, out var list))
            {
                list = [];
                bellyGroupRowsByKey[groupKey] = list;
            }
            list.Add(row);
        }

        foreach (var groupRows in bellyGroupRowsByKey.Values)
        {
            if (groupRows.Count < 2) continue;
            var memberOrder = (groupRows[0].BellyPoleGroup?.Members ?? []).ToList();
            groupRows.Sort((a, b) =>
            {
                var unitA = a.OrderUnitIndex > 0 ? a.OrderUnitIndex : (a.UnitIndex > 0 ? a.UnitIndex : 1);
                var unitB = b.OrderUnitIndex > 0 ? b.OrderUnitIndex : (b.UnitIndex > 0 ? b.UnitIndex : 1);
                var idxA = memberOrder.FindIndex(m =>
                    (m.ScheduleId.HasValue && m.ScheduleId.Value == a.Id)
                    || (m.OrderId == a.OrderId && m.UnitIndex == unitA));
                var idxB = memberOrder.FindIndex(m =>
                    (m.ScheduleId.HasValue && m.ScheduleId.Value == b.Id)
                    || (m.OrderId == b.OrderId && m.UnitIndex == unitB));
                if (idxA != -1 && idxB != -1 && idxA != idxB) return idxA.CompareTo(idxB);
                return CompareRoastRows(a, b);
            });

            var leader = groupRows[0];
            var followers = groupRows.Skip(1).ToList();
            followersByLeader[leader] = followers;
            foreach (var f in followers) followerRows.Add(f);
        }

        var primaryRoasts = roastRows.Where(row => !followerRows.Contains(row)).ToList();
        primaryRoasts.Sort(CompareRoastRows);

        var ordered = new List<DailySheetItemDto>(roastRows.Count);
        foreach (var row in primaryRoasts)
        {
            ordered.Add(row);
            if (followersByLeader.TryGetValue(row, out var followers))
            {
                ordered.AddRange(followers);
            }
        }

        return ordered;
    }

    private static bool LinkMatchesHost(DailySheetItemDto item)
    {
        var link = item.PiggybackLink;
        if (link == null || item.IsBelly) return false;
        if (link.HostScheduleId.HasValue) return item.Id == link.HostScheduleId.Value;
        var unit = item.OrderUnitIndex > 0 ? item.OrderUnitIndex : (item.UnitIndex > 0 ? item.UnitIndex : 1);
        return item.OrderId == link.HostOrderId && unit == link.HostHeadIndex;
    }

    private static bool LinkMatchesBelly(DailySheetItemDto item)
    {
        var link = item.PiggybackLink;
        if (link == null || !item.IsBelly) return false;
        if (link.BellyScheduleId.HasValue) return item.Id == link.BellyScheduleId.Value;
        var unit = item.OrderUnitIndex > 0 ? item.OrderUnitIndex : (item.UnitIndex > 0 ? item.UnitIndex : 1);
        return item.OrderId == link.BellyOrderId && unit == link.BellyUnitIndex;
    }

    private static string? BuildBellyGroupSortKey(DailySheetItemDto item)
    {
        var pole = item.BellyPoleGroup;
        if (pole == null || string.IsNullOrWhiteSpace(pole.GroupKey)) return null;
        var branch = string.IsNullOrWhiteSpace(item.KitchenBranch) ? "CARMONA" : item.KitchenBranch.Trim();
        return $"{branch}:{pole.GroupKey}:{pole.SyncedSalangTime:O}:{pole.SyncedTahiTime:O}";
    }

    private static int CompareRoastRows(DailySheetItemDto a, DailySheetItemDto b)
    {
        var salangA = a.PiggybackLink?.SyncedSalangTime ?? a.BellyPoleGroup?.SyncedSalangTime ?? a.SalangStartTime ?? a.TahiStartTime ?? DateTime.MaxValue;
        var salangB = b.PiggybackLink?.SyncedSalangTime ?? b.BellyPoleGroup?.SyncedSalangTime ?? b.SalangStartTime ?? b.TahiStartTime ?? DateTime.MaxValue;
        var salangDiff = salangA.CompareTo(salangB);
        if (salangDiff != 0) return salangDiff;

        var tahiA = a.PiggybackLink?.SyncedTahiTime ?? a.BellyPoleGroup?.SyncedTahiTime ?? a.TahiStartTime ?? DateTime.MaxValue;
        var tahiB = b.PiggybackLink?.SyncedTahiTime ?? b.BellyPoleGroup?.SyncedTahiTime ?? b.TahiStartTime ?? DateTime.MaxValue;
        var tahiDiff = tahiA.CompareTo(tahiB);
        if (tahiDiff != 0) return tahiDiff;

        var itemA = a.OrderItemId > 0 ? a.OrderItemId : a.Id;
        var itemB = b.OrderItemId > 0 ? b.OrderItemId : b.Id;
        var itemDiff = itemA.CompareTo(itemB);
        if (itemDiff != 0) return itemDiff;

        return (a.UnitIndex > 0 ? a.UnitIndex : 1).CompareTo(b.UnitIndex > 0 ? b.UnitIndex : 1);
    }

    private static void PopulateOrderSiblingSummaries(List<LiveFloorItemDto> items)
    {
        foreach (var group in items.GroupBy(i => i.OrderId))
        {
            var members = group.ToList();
            var total = members.Count;
            var readyCount = members.Count(m => m.FloorStage is LiveFloorStages.Finished or LiveFloorStages.Out);

            foreach (var item in members)
            {
                item.OrderTotalRoastUnits = total;
                item.OrderFinishedOrOutUnits = readyCount;

                if (total <= 1)
                {
                    item.OrderSiblingSummary = null;
                    continue;
                }

                var pendingSiblings = members
                    .Where(other => other.ScheduleId != item.ScheduleId
                                    && other.FloorStage is not (LiveFloorStages.Finished or LiveFloorStages.Out))
                    .Select(other =>
                    {
                        var location = other.FloorStage switch
                        {
                            LiveFloorStages.Salang when other.IsPeakOvenFloor => "Oven",
                            LiveFloorStages.Salang when other.AssignedPitNumber.HasValue => $"Pit {other.AssignedPitNumber.Value}",
                            LiveFloorStages.Salang => "Salang",
                            LiveFloorStages.WaitingForSalang => "Waiting",
                            _ => other.FloorStage
                        };
                        return $"{other.TagCode} ({location})";
                    })
                    .ToList();

                item.OrderSiblingSummary = pendingSiblings.Count > 0
                    ? $"{readyCount}/{total} Ready · Waiting {string.Join(", ", pendingSiblings)}"
                    : $"{readyCount}/{total} Ready";
            }
        }
    }

    private static DateTime? AsUtc(DateTime? value) =>
        value.HasValue ? DateTime.SpecifyKind(value.Value, DateTimeKind.Utc) : null;

    private static string ExtractFirstName(string? fullName)
    {
        if (string.IsNullOrWhiteSpace(fullName)) return "Customer";
        var parts = fullName.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 0 ? parts[0] : fullName.Trim();
    }
}
