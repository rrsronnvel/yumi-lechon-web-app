using System.Globalization;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace LechonSystem.Api.Services;

public sealed class KitchenCapacityService(LechonDbContext context)
{
    private const string PeakHoliday = "PeakHoliday";
    private const string Weekend = "Weekend";
    private const string Standard = "Standard";
    private const int SuggestionDays = 7;
    internal const int PackagingMinutes = 30;
    private const int Belly2To4CookMinutes = 120;
    private const int Belly5KgCookMinutes = 135;
    private const int MaxEarlyBellySpreadMinutes = 30;

    private static readonly string[] WholeSizes = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "Jumbo", "S. Jumbo"];
    private const string SmallBellySizes = "Belly 2–4kg";
    private const string LargeBellySize = "Belly 5kg";
    private static readonly (string Label, string[] Sizes)[] DepartureGuideGroups =
    [
        ("Belly", [SmallBellySizes, LargeBellySize]),
        ("XXS–M", ["XXS", "XS", "S", "M"]),
        ("L–XL", ["L", "XL"]),
        ("XXL", ["XXL"]),
        ("Jumbo/S. Jumbo", ["Jumbo", "S. Jumbo"])
    ];

    private readonly record struct RoastLoad(
        long Whole,
        long PiggybackedBellies,
        long BellyPolePits,
        long BellyPoleBellies,
        long StandaloneBellies)
    {
        public long TotalBellies => PiggybackedBellies + BellyPoleBellies + StandaloneBellies;

        public long PitsUsed => Whole + BellyPolePits + StandaloneBellies;

        public long Pits(KitchenBranch branch, bool squeeze = false) => PitsUsed;

        public static RoastLoad operator +(RoastLoad left, RoastLoad right) =>
            new(left.Whole + right.Whole,
                left.PiggybackedBellies + right.PiggybackedBellies,
                left.BellyPolePits + right.BellyPolePits,
                left.BellyPoleBellies + right.BellyPoleBellies,
                left.StandaloneBellies + right.StandaloneBellies);

        public static RoastLoad operator -(RoastLoad left, RoastLoad right) =>
            new(left.Whole - right.Whole,
                left.PiggybackedBellies - right.PiggybackedBellies,
                left.BellyPolePits - right.BellyPolePits,
                left.BellyPoleBellies - right.BellyPoleBellies,
                left.StandaloneBellies - right.StandaloneBellies);
    }

    private sealed record RoastUnit(
        int ScheduleId,
        int OrderId,
        string OrderReference,
        string CustomerName,
        int OrderItemId,
        int UnitIndex,
        int OrderUnitIndex,
        DateOnly ScheduleDate,
        DateTime KitchenDate,
        string? BatchCode,
        string Size,
        decimal MinimumWeightKg,
        int CookMinutes,
        bool IsBelly,
        bool IsEligibleHost,
        DateTime Tahi,
        DateTime Start,
        DateTime ComputedStart,
        DateTime Departure,
        DateTime? ManualStart = null,
        PiggybackPoleLink? LockedLink = null,
        bool IsExplicitStandalone = false,
        BellyPoleGroup? LockedBellyGroup = null,
        bool IsAutoGroupOptedOut = false,
        bool HasEarlyApproval = false,
        bool IsIncoming = false,
        DateTime? WaveDeparture = null,
        string? CookingStationOverride = null,
        DateTime? OvenManualSalang = null,
        DateTime? OvenManualTahi = null)
    {
        public bool CanUsePeakOven => IsBelly && MinimumWeightKg is >= 2 and <= 5;
        public DateTime CookFinish => CookFinishAt(Start);

        public DateTime CookFinishAt(DateTime salang)
        {
            var finish = FinishRoasting(salang, CookMinutes);
            // A manually shortened schedule can put the departure inside the nominal cook window.
            return Departure < finish ? (Departure > salang ? Departure : salang) : finish;
        }

        public RoastUnit Shift(TimeSpan offset, TimeSpan dateShift, DateTime departure, DateOnly newScheduleDate)
        {
            var savedStart = ManualStart + dateShift;
            var computed = ComputedStart + offset;
            var resolved = ResolveStart(savedStart, departure, computed, CookMinutes);
            var tahiLead = Start - Tahi;
            return this with
            {
                Tahi = resolved - tahiLead,
                Start = resolved,
                ComputedStart = computed,
                Departure = departure,
                ScheduleDate = newScheduleDate,
                KitchenDate = departure.Date,
                WaveDeparture = departure,
                OvenManualSalang = OvenManualSalang + dateShift,
                OvenManualTahi = OvenManualTahi + dateShift
            };
        }
    }

    private sealed record ResolvedRoast(
        DateTime PitStart,
        DateTime PitEnd,
        DateTime Departure,
        RoastLoad Load,
        int OrderId,
        string OrderReference,
        string CustomerName,
        string Size,
        bool IncludesIncoming,
        bool IsBellyPoleGroup = false,
        string? PoleLabel = null,
        bool IsLockedPole = false,
        bool IsSqueeze = false,
        string? MemberSummary = null,
        string? GroupKey = null);

    private sealed record BookedOrder(
        int Id,
        string Reference,
        string CustomerName,
        DateTime Date,
        string? BatchCode,
        DateTime Departure,
        IReadOnlyList<RoastUnit> Units);

    private sealed record LockedPolePair(RoastUnit Host, RoastUnit Belly, PiggybackPoleLink Link,
        string? GroupKey = null, string? DisplayLabel = null);
    private sealed record AutoPolePair(RoastUnit Host, RoastUnit Belly, SteelPoleSyncResult Sync);

    private sealed record ResolvedBellyPole(
        string PoleLabel,
        bool IsLocked,
        bool IsSqueeze,
        DateTime SyncedTahiTime,
        DateTime SyncedSalangTime,
        DateTime PitEnd,
        IReadOnlyList<RoastUnit> Members,
        string? GroupKey = null);

    private sealed record PairingResolution(
        IReadOnlyList<ResolvedRoast> Timeline,
        IReadOnlyList<LockedPolePair> LockedPairs,
        IReadOnlyList<AutoPolePair> AutoMatchedPairs,
        IReadOnlyList<ResolvedBellyPole> BellyPoles,
        IReadOnlyList<RoastUnit> StandaloneBellies,
        HashSet<int> ConsumedHostScheduleIds,
        HashSet<int> PairedBellyScheduleIds,
        HashSet<int> BellyPoleBellyScheduleIds)
    {
        public IReadOnlyDictionary<int, RoastUnit> OvenBellies { get; init; } = new Dictionary<int, RoastUnit>();
    }

    private sealed record AvailableSize(string Label, IReadOnlyList<ItemCategory> Variants);
    private sealed record SizeFit(string Label, bool IsEarly, bool Fits, long UnusedBellyHosts);
    private sealed record SlotAvailability(
        string Status,
        long PitsFree,
        long PeakPits,
        DateTime PeakTime,
        string FitsSummary,
        IReadOnlyList<string> FittingSizes,
        long PiggybackBellySlotsFree);

    private sealed record BatchWindow(
        KitchenBatchPreset Preset,
        DateTime Start,
        DateTime End,
        IReadOnlyList<BookedOrder> Orders)
    {
        public List<RoastUnit> Units { get; } = Orders.SelectMany(order => order.Units).ToList();
    }

    private sealed class KitchenWorkload(
        IReadOnlyList<KitchenBatchPreset> presets,
        List<BookedOrder> bookedOrders,
        Dictionary<int, ProductCookingProfile> profiles,
        List<RoastUnit> allUnits,
        PairingResolution pairing)
    {
        public IReadOnlyList<KitchenBatchPreset> Presets { get; } = presets;
        public IReadOnlyList<BookedOrder> Orders { get; } = bookedOrders;
        public Dictionary<int, ProductCookingProfile> Profiles { get; } = profiles;
        public IReadOnlyList<RoastUnit> Units { get; } = allUnits;
        public PairingResolution Pairing { get; } = pairing;
        public IReadOnlyList<ResolvedRoast> Timeline { get; } = pairing.Timeline;

        public long PeakWavePits(DateTime day, string code) => PeakWavePitCount(
            Units.Where(unit => unit.KitchenDate == day && UnitWaveCode(unit) == code).ToList(), Pairing);

        public Dictionary<int, int> SchedulePriorities()
        {
            var poleGroups = new List<IReadOnlyList<int>>();
            foreach (var pair in Pairing.LockedPairs)
            {
                poleGroups.Add([pair.Host.ScheduleId, pair.Belly.ScheduleId]);
            }
            foreach (var bellyPole in Pairing.BellyPoles)
            {
                if (bellyPole.Members.Count >= 2)
                {
                    poleGroups.Add(bellyPole.Members.Select(m => m.ScheduleId).ToList());
                }
            }

            var syncedSalangBySchedule = new Dictionary<int, DateTime>();
            var syncedTahiBySchedule = new Dictionary<int, DateTime>();
            foreach (var pair in Pairing.LockedPairs)
            {
                syncedSalangBySchedule[pair.Host.ScheduleId] = pair.Link.SyncedSalangTime;
                syncedSalangBySchedule[pair.Belly.ScheduleId] = pair.Link.SyncedSalangTime;
                syncedTahiBySchedule[pair.Host.ScheduleId] = pair.Link.SyncedTahiTime;
                syncedTahiBySchedule[pair.Belly.ScheduleId] = pair.Link.SyncedTahiTime;
            }
            foreach (var bellyPole in Pairing.BellyPoles)
            {
                foreach (var member in bellyPole.Members)
                {
                    syncedSalangBySchedule[member.ScheduleId] = bellyPole.SyncedSalangTime;
                    syncedTahiBySchedule[member.ScheduleId] = bellyPole.SyncedTahiTime;
                }
            }

            var priorities = new Dictionary<int, int>();
            foreach (var dayGroup in Units.Where(unit => !Pairing.OvenBellies.ContainsKey(unit.ScheduleId))
                         .GroupBy(unit => unit.ScheduleDate))
            {
                var ordered = KitchenPiggybackMatcher.OrderWithPoles(
                    dayGroup.ToList(),
                    poleGroups,
                    unit => unit.ScheduleId,
                    unit => (
                        syncedSalangBySchedule.TryGetValue(unit.ScheduleId, out var syncedSalang) ? syncedSalang : unit.Start,
                        syncedTahiBySchedule.TryGetValue(unit.ScheduleId, out var syncedTahi) ? syncedTahi : unit.Tahi,
                        unit.OrderItemId,
                        unit.UnitIndex));
                for (var idx = 0; idx < ordered.Count; idx++)
                {
                    priorities[ordered[idx].ScheduleId] = idx + 1;
                }
            }
            return priorities;
        }

        public List<KitchenBatchPreset> Batches(DateTime date, KitchenBranch branch) =>
            IsPeakWaveDay(date) ? PeakWaves(date, branch) : Presets
                .Where(batch => batch.ScheduleType == Weekend).OrderBy(batch => batch.AnchorTime).ToList();

        public List<BatchWindow> BatchWindows(DateTime day, IReadOnlyList<KitchenBatchPreset> batches)
        {
            var bookings = Orders.Where(order => order.Date == day)
                .Select(order => (Order: order, Batch: FindBatch(batches, order.BatchCode,
                    order.Units[0].WaveDeparture ?? order.Departure, allowClosest: true)))
                .ToLookup(booking => booking.Batch?.BatchCode, booking => booking.Order);
            var start = day;
            var windows = new List<BatchWindow>();
            foreach (var batch in batches)
            {
                var direct = bookings[batch.BatchCode].ToList();
                var anchor = day.Add(batch.AnchorTime);
                var end = direct.Select(order => order.Departure).DefaultIfEmpty(anchor).Max();
                windows.Add(new(batch, start, end, direct));
                if (end > start)
                    start = end;
            }
            return windows;
        }
    }

    public async Task<KitchenCapacityDay> GetDayAsync(DateOnly date, string? branchCode, CancellationToken cancellationToken)
    {
        var day = ValidateDate(date);
        var (branch, activeBranches) = await GetBranchAsync(branchCode, cancellationToken);
        var workload = await LoadWorkloadAsync(branch, day, day, null, cancellationToken);
        var sizeCatalog = await LoadSizeCatalogAsync(cancellationToken);
        return BuildDaySummary(date, branch, activeBranches, workload, sizeCatalog);
    }

    internal async Task<IReadOnlyDictionary<DateOnly, IReadOnlyList<OrderCalendarSlotDto>>> GetMonthlySlotsAsync(
        DateOnly firstOfMonth, CancellationToken cancellationToken)
    {
        // The calendar also supports years outside the capacity planner's range.
        var slots = new Dictionary<DateOnly, IReadOnlyList<OrderCalendarSlotDto>>();
        if (firstOfMonth.Year is < 2000 or > 9998)
            return slots;

        var active = await LoadActiveBranchesAsync(cancellationToken);
        var branch = active.FirstOrDefault();
        if (branch is null)
            return slots;

        var first = ValidateDate(firstOfMonth);
        var last = first.AddMonths(1).AddDays(-1);
        var data = await LoadWorkloadDataAsync(branch, first, last, null, cancellationToken);
        var catalog = await LoadSizeCatalogAsync(cancellationToken);
        var peakCatalog = PeakSizeCatalog(catalog);

        for (var day = first; day <= last; day = day.AddDays(1))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var peak = IsPeakWaveDay(day);
            var workload = data.Project(branch, day, day);
            var ovenEnabled = peak && branch.PeakOvenEnabled;
            slots.Add(DateOnly.FromDateTime(day), workload.BatchWindows(day, workload.Batches(day, branch))
                .Select(window =>
                {
                    var batch = window.Preset;
                    var availability = GetSlotAvailability(day, batch, branch, workload, peak ? peakCatalog : catalog);
                    var ovenUsed = ovenEnabled
                        ? window.Units.Count(unit => workload.Pairing.OvenBellies.ContainsKey(unit.ScheduleId))
                        : 0;
                    return new OrderCalendarSlotDto(ShortClock(day.Add(batch.AnchorTime)),
                        availability.Status.ToLowerInvariant(), availability.PeakPits, BatchLimit(branch, batch),
                        ovenEnabled, ovenUsed, ovenEnabled ? branch.PeakOvenBellyCapacity : 0);
                }).ToList());
        }

        return slots;
    }

    internal sealed record PeakKitchenRoster(
        IReadOnlyDictionary<int, KitchenPiggybackMatcher.PeakPole> PolesBySchedule,
        IReadOnlyDictionary<int, int> Priorities,
        IReadOnlyDictionary<int, PeakOvenRow> OvenBySchedule);

    internal sealed record PeakOvenRow(string WaveCode, DateTime Tahi, DateTime Salang, DateTime CookFinish, DateTime Departure);

    internal async Task<PeakKitchenRoster> GetPeakKitchenRosterAsync(KitchenBranch branch, DateTime from, DateTime through,
        CancellationToken cancellationToken, bool includeDrafts = true)
    {
        var workload = await LoadWorkloadAsync(branch, from, through, null, cancellationToken, includeDrafts);
        var poles = workload.Pairing.BellyPoles.Where(pole => pole.GroupKey != null)
            .Select(pole => new KitchenPiggybackMatcher.PeakPole(pole.GroupKey!, pole.Members[0].KitchenDate,
                pole.SyncedSalangTime, pole.SyncedTahiTime, pole.Members.Select(member => member.ScheduleId).ToList(), pole.PoleLabel))
            .Concat(workload.Pairing.LockedPairs.Where(pair => pair.GroupKey != null)
                .Select(pair => new KitchenPiggybackMatcher.PeakPole(pair.GroupKey!, pair.Host.KitchenDate,
                    pair.Link.SyncedSalangTime, pair.Link.SyncedTahiTime,
                    [pair.Host.ScheduleId, pair.Belly.ScheduleId], pair.DisplayLabel!)));
        return new(poles.SelectMany(pole => pole.ScheduleIds.Select(id => (id, pole)))
            .ToDictionary(entry => entry.id, entry => entry.pole), workload.SchedulePriorities(),
            workload.Pairing.OvenBellies.ToDictionary(entry => entry.Key, entry =>
                new PeakOvenRow(UnitWaveCode(entry.Value)!, entry.Value.Tahi, entry.Value.Start,
                    FinishRoasting(entry.Value.Start, entry.Value.CookMinutes), entry.Value.Departure)));
    }

    internal async Task<(long Pits, int OvenUsed, bool IsInOven)> GetPeakStationLoadAsync(
        KitchenBranch branch, DateTime day, int waveIndex, int scheduleId)
    {
        var workload = await LoadWorkloadAsync(branch, day, day, null, CancellationToken.None);
        var code = PeakWaves(day, branch)[waveIndex].BatchCode;
        return (workload.PeakWavePits(day, code),
            workload.Pairing.OvenBellies.Values.Count(unit => UnitWaveCode(unit) == code),
            workload.Pairing.OvenBellies.ContainsKey(scheduleId));
    }

    public static KitchenCapacityDay ProjectDayFromMemory(
        DateOnly date,
        KitchenBranch branch,
        IReadOnlyList<Order> orders,
        IReadOnlyList<ItemCategory> categories,
        IReadOnlyList<ProductCookingProfile> profiles,
        IReadOnlyList<KitchenBatchPreset> presets,
        IReadOnlyList<PiggybackPoleLink>? links = null,
        IReadOnlyList<PiggybackStandaloneBelly>? standalones = null,
        IReadOnlyList<BellyPoleGroup>? bellyGroups = null,
        IReadOnlyList<BellyAutoGroupOptOut>? optOuts = null)
    {
        var day = ValidateDate(date);
        var filteredOrders = orders
            .Where(order => !order.IsTimeTbd && !order.IsCancelled
                            && string.Equals(order.KitchenBranch, branch.Code, StringComparison.OrdinalIgnoreCase)
                            && order.TargetDeliveryTime.HasValue)
            .ToList();
        var profileMap = profiles.ToDictionary(profile => profile.ItemCategoryId);
        var workload = BuildWorkload(
            branch,
            day,
            day,
            filteredOrders,
            links ?? [],
            standalones ?? [],
            bellyGroups ?? [],
            optOuts ?? [],
            profileMap,
            presets.Where(preset => preset.BranchCode == branch.Code && preset.IsActive)
                .OrderBy(preset => preset.SortOrder).ThenBy(preset => preset.AnchorTime).ToList());
        var catalog = BuildSizeCatalog(categories);
        return BuildDaySummary(date, branch, [branch], workload, catalog);
    }

    private static KitchenCapacityDay BuildDaySummary(
        DateOnly date,
        KitchenBranch branch,
        IReadOnlyList<KitchenBranch> activeBranches,
        KitchenWorkload workload,
        IReadOnlyList<AvailableSize> sizeCatalog)
    {
        var day = ValidateDate(date);
        var peakMode = IsPeakWaveDay(day);
        if (peakMode)
            sizeCatalog = PeakSizeCatalog(sizeCatalog);
        var windows = workload.BatchWindows(day, workload.Batches(day, branch));
        var priorities = workload.SchedulePriorities();
        var clearings = BuildPitClearings(workload.Timeline, day, branch);
        var openings = peakMode ? [] : clearings
            .Select(clearing => BuildOpenWindow(clearing.CookFinishTime, day, branch, workload, sizeCatalog))
            .OfType<KitchenOpenWindow>().ToList();
        var zeroPitBellyOpenings = ComputeZeroPitBellyOpenings(day, branch, workload, priorities, sizeCatalog);
        var loads = windows.Select((window, index) =>
        {
            var availability = GetSlotAvailability(day, window.Preset, branch, workload, sizeCatalog);
            var next = peakMode || availability.Status == "Open" ? null : openings.FirstOrDefault(opening =>
                opening.SalangTime > availability.PeakTime && opening.FreePits > availability.PitsFree);
            var nextWave = next is null ? null : new KitchenNextOpenWave(next.SalangTime, next.FreePits);
            var load = MakeLoad(day, window, peakMode ? [] : windows.Skip(index + 1), branch, workload, priorities, availability, nextWave);
            return peakMode ? load with { ZeroPitBellySlots = zeroPitBellyOpenings
                .Where(opening => opening.WaveBatchCode == load.BatchCode).Sum(opening => opening.AvailableCount) } : load;
        }).ToList();
        var (hourlyLoads, halfHourLoads) = BuildFireLoads(day, branch, workload, sizeCatalog, clearings, openings);
        var peak = PeakLoad(workload.Timeline, day, day.AddDays(1), branch).Pits(branch);
        var wholeUnits = workload.Orders.Where(order => order.Date == day)
            .SelectMany(order => order.Units.Where(unit => !unit.IsBelly)).ToList();
        var jumbo = wholeUnits.Count(unit => SizeIs(unit.Size, "Jumbo"));
        var superJumbo = wholeUnits.Count(unit => SizeIs(unit.Size, "S. Jumbo"));
        var totalZeroPitBellySlots = zeroPitBellyOpenings.Sum(opening => opening.AvailableCount);
        return new(date, ModeFor(day), IsHalfDay(day), branch, activeBranches, loads, [], peak, jumbo, superJumbo,
            hourlyLoads, halfHourLoads, zeroPitBellyOpenings, totalZeroPitBellySlots, peakMode);
    }

    internal async Task AddPiggybackSuggestionsAsync(DateTime targetDate, IReadOnlyList<DailySheetItemDto> rows,
        CancellationToken cancellationToken)
    {
        var activeRows = rows.Where(row => row.EffectiveCookingStation != "Oven" && !row.IsDraft && !row.IsNonLechon && !row.IsTimeTbd && row.SalangStartTime.HasValue && row.TahiStartTime.HasValue)
            .ToLookup(row => row.KitchenBranch ?? "CARMONA", StringComparer.OrdinalIgnoreCase);
        if (activeRows.Count == 0)
            return;

        var branchCodes = activeRows.Select(group => group.Key).ToList();
        var branches = await context.KitchenBranches.AsNoTracking()
            .Where(branch => branch.IsActive && branch.AllowBellyPiggybackOnSmallMedium && branchCodes.Contains(branch.Code))
            .ToListAsync(cancellationToken);

        foreach (var branch in branches)
        {
            foreach (var dayGroup in activeRows[branch.Code].GroupBy(row => PeakWaveFor(
                row.TargetDeliveryTime, row.RiderDepartureTime, (FulfillmentType)row.Fulfillment)?.Day))
            {
                AddSuggestionsForSheet(dayGroup.ToList(), branch);
            }
        }

        static void AddSuggestionsForSheet(List<DailySheetItemDto> sheetRows, KitchenBranch branch)
        {
            var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime);
            var bellies = sheetRows.Where(row => row.IsBelly && row.PiggybackLink == null && !row.IsStandaloneBelly).ToList();
            var hosts = sheetRows.Where(row => !row.IsBelly && row.PiggybackLink == null
                && KitchenPiggybackMatcher.IsEligibleHostSize(row.Size)).ToList();

            foreach (var row in sheetRows.Where(r => r.IsBelly && (r.PiggybackLink != null || r.IsStandaloneBelly)))
            {
                row.SuggestedPiggybackHost = null;
                row.SuggestedPiggybackHosts = null;
            }

            if (bellies.Count == 0 || hosts.Count == 0)
                return;

            var bellyWindows = bellies.Select(row => new KitchenPiggybackMatcher.Window(
                row.TahiStartTime!.Value,
                row.SalangStartTime!.Value,
                row.RiderDepartureTime ?? row.TargetDeliveryTime ?? row.SalangStartTime.Value,
                row.Priority ?? int.MaxValue)).ToList();
            var hostWindows = hosts.Select(row => new KitchenPiggybackMatcher.Window(
                row.TahiStartTime!.Value,
                row.SalangStartTime!.Value,
                row.RiderDepartureTime ?? row.TargetDeliveryTime ?? row.SalangStartTime.Value,
                row.Priority ?? int.MaxValue)).ToList();

            var matches = KitchenPiggybackMatcher.Match(bellyWindows, hostWindows, earliestTime)
                .ToDictionary(m => m.BellyIndex);

            for (var i = 0; i < bellies.Count; i++)
            {
                var bellyRow = bellies[i];
                if (!matches.TryGetValue(i, out var match))
                {
                    bellyRow.SuggestedPiggybackHost = null;
                    bellyRow.SuggestedPiggybackHosts = null;
                    continue;
                }

                var matchedHost = hosts[match.HostIndex];
                var primary = BuildSuggestedHost(matchedHost, match.Sync);
                bellyRow.SuggestedPiggybackHost = primary;

                if (bellyRow.PiggybackCandidates is { Count: > 1 })
                {
                    var additional = bellyRow.PiggybackCandidates
                        .Where(candidate => candidate.HostScheduleId != matchedHost.Id)
                        .Select(candidate => new SuggestedPiggybackHost(
                            $"P{candidate.HostPriority}",
                            candidate.HostSize,
                            candidate.HostBaseSalangTime,
                            candidate.HostOrderReference,
                            candidate.HostCustomerName,
                            candidate.MatchType,
                            candidate.MatchType == "HostExact" ? candidate.BellyShiftMinutes : candidate.HostShiftMinutes,
                            candidate.SyncedSalangTime,
                            candidate.BellyPullOffTime));
                    bellyRow.SuggestedPiggybackHosts = new[] { primary }.Concat(additional).ToList();
                }
                else
                {
                    bellyRow.SuggestedPiggybackHosts = null;
                }
            }
        }
    }

    private static SuggestedPiggybackHost BuildSuggestedHost(DailySheetItemDto host, SteelPoleSyncResult sync)
    {
        var matchType = sync.MatchType == PiggybackMatchType.HostExact ? "HostExact" : "HostEarly";
        var shiftMinutes = sync.MatchType == PiggybackMatchType.HostExact
            ? sync.BellyShiftMinutes
            : sync.HostShiftMinutes;
        return new SuggestedPiggybackHost(
            $"P{host.Priority ?? 0}",
            host.Size,
            host.SalangStartTime!.Value,
            host.OrderReference,
            host.CustomerName,
            matchType,
            shiftMinutes,
            sync.SyncedSalangTime,
            sync.BellyPullOffTime);
    }

    public Task<KitchenCapacityEvaluation> EvaluateAsync(
        KitchenCapacityRequest request, CancellationToken cancellationToken)
    {
        var date = ValidateDate(request.Date);
        var target = ParseLocalTime(request.TargetTime, date);
        if (target.Date != date)
            throw new ArgumentException("The target time must be on the selected event date.");
        var departure = string.IsNullOrWhiteSpace(request.RiderDepartureTime)
            ? null
            : (DateTime?)ParseLocalTime(request.RiderDepartureTime, date);
        return EvaluateAsync(target, departure, request.Fulfillment, request.BranchCode, request.BatchCode,
            request.Items, request.ExcludeOrderId, cancellationToken, includeRecommendations: true);
    }

    public async Task<KitchenCapacityEvaluation> EvaluateAsync(
        DateTime target, DateTime? requestedDeparture, FulfillmentType fulfillment, string? branchCode,
        string? batchCode, IReadOnlyList<KitchenCapacityItem> items, int? excludeOrderId,
        CancellationToken cancellationToken = default, bool includeRecommendations = false)
    {
        var departure = OrderService.ResolveDepartureTime(target, requestedDeparture, fulfillment);
        var day = BookingKitchenDate(target, requestedDeparture, departure, fulfillment);
        var (branch, _) = await GetBranchAsync(branchCode, cancellationToken);
        var peakMode = IsPeakWaveDay(day);
        var waveDeparture = requestedDeparture ?? target;
        var products = await LoadProductsAsync(items.SelectMany(item => new[] { item.ItemCategoryId, CategoryId(item) }), cancellationToken);
        var (previousOrder, previousPoleManualScheduleIds, previousBellyOriginalSalangs) = await LoadPreviousOrderAsync(excludeOrderId, cancellationToken);
        var incoming = BuildIncomingUnits(items, products, previousOrder, previousPoleManualScheduleIds, previousBellyOriginalSalangs,
            target, departure, peakMode && branch.PeakOvenEnabled);
        if (peakMode)
            incoming = incoming.Select(unit => unit with { KitchenDate = day, WaveDeparture = waveDeparture }).ToList();
        var blockedSizes = peakMode ? GetBlockedPeakSizes(items, products, previousOrder, branch.Code, day) : [];
        var workload = await LoadWorkloadAsync(branch, day, day, excludeOrderId, cancellationToken);
        var batches = workload.Batches(day, branch);
        var batch = FindBatch(batches, batchCode, peakMode ? waveDeparture : departure, allowClosest: true);
        if (!peakMode && incoming.Count > 0 && !string.IsNullOrWhiteSpace(batchCode)
            && !string.Equals(batch?.BatchCode, batchCode.Trim(), StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("The selected kitchen batch is unavailable for this date and branch.");

        var windows = workload.BatchWindows(day, batches);
        var max = batch is null ? branch.TotalPits : BatchLimit(branch, batch);
        var peakOvenEnabled = peakMode && branch.PeakOvenEnabled;
        var unchangedPeakBooking = peakMode && IsSameRoastBooking(previousOrder, target, departure, fulfillment,
            branch.Code, items, products);
        var savedWorkload = peakOvenEnabled && unchangedPeakBooking
            ? await LoadWorkloadAsync(branch, day, day, null, cancellationToken) : null;
        var projectedPairing = savedWorkload?.Pairing ??
            (peakOvenEnabled ? ResolvePairings(workload.Units.Concat(incoming).ToList(), branch) : null);
        var (current, added, projected, squeezed, combined) = ProjectTimeline(workload.Units, incoming, branch,
            projectedPairing: savedWorkload == null ? projectedPairing : null);
        if (savedWorkload != null)
        {
            var savedWave = savedWorkload.Units.Where(unit => UnitWaveCode(unit) == batch?.BatchCode).ToList();
            combined = PeakWaveLoad(savedWave, savedWorkload.Pairing);
            projected = combined.PitsUsed;
            added = Math.Max(0, projected - current);
        }
        var ovenUsed = (projectedPairing ?? workload.Pairing).OvenBellies.Values.Count(unit => UnitWaveCode(unit) == batch?.BatchCode);
        var currentOvenUsed = workload.Pairing.OvenBellies.Values.Count(unit => UnitWaveCode(unit) == batch?.BatchCode);
        var exceedsCapacity = projected > max ||
            (peakOvenEnabled && ovenUsed > branch.PeakOvenBellyCapacity && ovenUsed > currentOvenUsed);
        var floor = EarliestSalang(branch, departure);
        var salang = EarliestStart(incoming);
        var violatesFloor = salang < floor && !unchangedPeakBooking;
        var suggestedEarliest = violatesFloor
            ? (fulfillment == FulfillmentType.Pickup ? departure : target) + (floor - salang!.Value)
            : (DateTime?)null;
        var includesOvenBelly = savedWorkload != null
            ? savedWorkload.Pairing.OvenBellies.Values.Any(unit => unit.OrderId == excludeOrderId)
            : peakOvenEnabled && incoming.Any(unit => projectedPairing!.OvenBellies.ContainsKey(unit.ScheduleId));
        var ovenFit = includesOvenBelly && !exceedsCapacity && !violatesFloor && blockedSizes.Count == 0;
        if (ovenFit)
            added = Math.Max(0, projected - current);
        var zeroPitFit = ovenFit ? default : ResolveZeroPitBellyFit(incoming, workload, branch, departure,
            current, projected, max, violatesFloor, projectedPairing);
        var collisions = !peakMode && batch is not null && incoming.Count > 0 && !zeroPitFit.IsFit
            ? await CrossBatchCollisionsAsync(windows, batch, incoming, departure, branch, workload, cancellationToken)
            : [];
        var isPeakDay = IsPeakRecommenderDay(day);
        List<KitchenSlotRecommendation> recommendations = [];
        IReadOnlyList<string> smallerSizes = [];
        KitchenConflictFreeDeparture? earliestConflictFree = null;
        IReadOnlyList<ZeroPitBellySuggestion> zeroPitBellySuggestions = [];
        if (includeRecommendations && isPeakDay && incoming.Count > 0)
        {
            recommendations = batches.Select(preset => RecommendSlot(preset, day, target, departure, incoming, workload,
                branch)).ToList();
            if (violatesFloor || exceedsCapacity)
            {
                var catalog = await LoadSizeCatalogAsync(cancellationToken);
                smallerSizes = EvaluateSizes(departure, DateOnly.FromDateTime(target.Date), workload, branch, max,
                        peakMode ? PeakSizeCatalog(catalog) : catalog, peakMode ? (day, waveDeparture) : null)
                    .Where(size => size.Fits && size.Label != "S. Jumbo").Select(size => size.Label).ToList();
            }
            earliestConflictFree = FindEarliestConflictFree(day, target, departure, fulfillment, incoming, workload, batches, branch);
        }

        if (includeRecommendations && incoming.Count > 0 && incoming.All(unit => unit.IsBelly))
        {
            var sizeCatalog = await LoadSizeCatalogAsync(cancellationToken);
            zeroPitBellySuggestions = BuildZeroPitBellySuggestions(day, target, departure, fulfillment, incoming, workload, batches, branch, sizeCatalog);
        }

        SuggestedKitchenSlot? suggestion = null;
        if (projected >= max && incoming.Count > 0 && !zeroPitFit.IsFit && !ovenFit)
        {
            suggestion = earliestConflictFree is not null && earliestConflictFree.DepartureTime > departure
                ? Suggest(earliestConflictFree.DepartureTime, target - departure,
                    FindBatch(batches, null, earliestConflictFree.DepartureTime, allowClosest: true)?.BatchCode,
                    ClockLabel(earliestConflictFree.DepartureTime))
                : await FindSuggestionAsync(branch, day, target, departure, fulfillment, incoming, excludeOrderId,
                    cancellationToken);
        }
        return new(branch.Code, batch?.BatchCode, current, added, projected, max, Math.Max(0, max - projected),
            Status(projected, max), projected > max && squeezed <= max, squeezed, suggestion,
            blockedSizes.Count > 0 || violatesFloor || (!unchangedPeakBooking && incoming.Count > 0 && exceedsCapacity), combined.PiggybackedBellies,
            combined.BellyPoleBellies + combined.StandaloneBellies,
            violatesFloor, salang, floor, suggestedEarliest, collisions, isPeakDay, recommendations, smallerSizes,
            earliestConflictFree, zeroPitBellySuggestions,
            zeroPitFit.IsFit, zeroPitFit.SourceLabel, zeroPitFit.SalangTime,
            zeroPitFit.DepartureWindowStart, zeroPitFit.DepartureWindowEnd,
            peakMode, blockedSizes.Count > 0, peakMode ? "XXL" : null, blockedSizes,
            peakMode ? batch?.Label : null, PeakDepartureRangeLabel(day, batch), ovenFit,
            peakOvenEnabled ? batch?.Label : null, ovenUsed, peakOvenEnabled ? branch.PeakOvenBellyCapacity : 0,
            peakOvenEnabled ? Math.Max(0, branch.PeakOvenBellyCapacity - ovenUsed) : 0);
    }

    private static bool IsSameRoastBooking(Order? previous, DateTime target, DateTime departure,
        FulfillmentType fulfillment, string branch, IReadOnlyList<KitchenCapacityItem> items,
        IReadOnlyDictionary<int, (ItemCategory Category, ProductCookingProfile? Profile)> products)
    {
        if (previous is null || previous.TargetDeliveryTime != target || previous.Fulfillment != fulfillment ||
            previous.IsTimeTbd || !string.Equals(previous.KitchenBranch, branch, StringComparison.OrdinalIgnoreCase) ||
            OrderService.ResolveDepartureTime(target, previous.RiderDepartureTime, fulfillment) != departure)
            return false;

        var saved = previous.OrderItems.Where(item => (item.FulfilledItemCategory ?? item.ItemCategory)?.MinimumWeightKg > 0)
            .Select(item => (Id: (int?)item.Id, item.ItemCategoryId,
                EffectiveId: item.FulfilledItemCategoryId ?? item.ItemCategoryId, item.Quantity)).OrderBy(item => item.Id);
        var requested = items.Where(item => products.GetValueOrDefault(CategoryId(item)).Category?.MinimumWeightKg > 0)
            .Select(item => (Id: item.OrderItemId, item.ItemCategoryId, EffectiveId: CategoryId(item), item.Quantity))
            .OrderBy(item => item.Id);
        return saved.SequenceEqual(requested);
    }

    private static IReadOnlyList<string> GetBlockedPeakSizes(
        IReadOnlyList<KitchenCapacityItem> items,
        IReadOnlyDictionary<int, (ItemCategory Category, ProductCookingProfile? Profile)> products,
        Order? previousOrder, string branch, DateTime day)
    {
        var existing = previousOrder is { TargetDeliveryTime: DateTime target } &&
            string.Equals(previousOrder.KitchenBranch, branch, StringComparison.OrdinalIgnoreCase) &&
            BookingKitchenDate(target, previousOrder.RiderDepartureTime, OrderService.ResolveDepartureTime(target, previousOrder.RiderDepartureTime,
                previousOrder.Fulfillment), previousOrder.Fulfillment) == day
                ? previousOrder.OrderItems.ToDictionary(item => item.Id)
                : [];
        return items.Where(item => item.Quantity > 0)
            .GroupBy(item => (item.OrderItemId, item.ItemCategoryId, EffectiveId: CategoryId(item)))
            .Where(group => group.Key.OrderItemId is not int id ||
                !existing.TryGetValue(id, out var item) || item.ItemCategoryId != group.Key.ItemCategoryId ||
                (item.FulfilledItemCategoryId ?? item.ItemCategoryId) != group.Key.EffectiveId ||
                group.Sum(entry => entry.Quantity) > item.Quantity)
            .SelectMany(group => new[] { group.Key.ItemCategoryId, group.Key.EffectiveId })
            .Select(id => products.GetValueOrDefault(id).Category)
            .Where(category => category is not null && IsAbovePeakCap(category))
            .Select(category => category.Name).Distinct(StringComparer.OrdinalIgnoreCase).Order().ToList();
    }

    private static bool IsAbovePeakCap(ItemCategory category) =>
        category.MaximumWeightKg > 35 || SizeRank(category.Name) >= 7;

    private static IReadOnlyList<AvailableSize> PeakSizeCatalog(IReadOnlyList<AvailableSize> catalog) => catalog
        .Select(size => size with { Variants = size.Variants.Where(category => !IsAbovePeakCap(category)).ToList() })
        .Where(size => size.Variants.Count > 0).ToList();

    internal async Task<KitchenBranch> ResolveBranchAsync(string? code) =>
        (await GetBranchAsync(code, CancellationToken.None)).Branch;

    private async Task<(KitchenBranch Branch, List<KitchenBranch> Active)> GetBranchAsync(
        string? code, CancellationToken cancellationToken)
    {
        var active = await LoadActiveBranchesAsync(cancellationToken);
        var selected = string.IsNullOrWhiteSpace(code) ? active.FirstOrDefault() :
            active.FirstOrDefault(branch => string.Equals(branch.Code, code.Trim(), StringComparison.OrdinalIgnoreCase));
        return (selected ?? throw new ArgumentException("Choose an active kitchen branch."), active);
    }

    private async Task<List<KitchenBranch>> LoadActiveBranchesAsync(CancellationToken cancellationToken)
    {
        var active = await context.KitchenBranches.AsNoTracking().Where(branch => branch.IsActive)
            .OrderByDescending(branch => branch.IsDefault).ThenBy(branch => branch.Name).ToListAsync(cancellationToken);
        foreach (var branch in active)
            branch.PostDepartureBufferMinutes = 0;
        return active;
    }

    private sealed record WorkloadData(
        IReadOnlyList<Order> Orders,
        IReadOnlyList<PiggybackPoleLink> Links,
        IReadOnlyList<PiggybackStandaloneBelly> Standalones,
        IReadOnlyList<BellyPoleGroup> Groups,
        IReadOnlyList<BellyAutoGroupOptOut> OptOuts,
        Dictionary<int, ProductCookingProfile> Profiles,
        List<KitchenBatchPreset> Presets,
        IReadOnlyList<PiggybackPoleLink> BrokenLinks,
        IReadOnlyList<BellyPoleGroupMember> BrokenMembers)
    {
        public KitchenWorkload Project(KitchenBranch branch, DateTime from, DateTime through) =>
            BuildWorkload(branch, from, through, Orders, Links, Standalones, Groups, OptOuts, Profiles,
                Presets, BrokenLinks, BrokenMembers);
    }

    private async Task<KitchenWorkload> LoadWorkloadAsync(KitchenBranch branch, DateTime from, DateTime through,
        int? excludeOrderId, CancellationToken cancellationToken, bool includeDrafts = true)
    {
        var data = await LoadWorkloadDataAsync(branch, from, through, excludeOrderId, cancellationToken, includeDrafts);
        return data.Project(branch, from, through);
    }

    private async Task<WorkloadData> LoadWorkloadDataAsync(KitchenBranch branch, DateTime from, DateTime through,
        int? excludeOrderId, CancellationToken cancellationToken, bool includeDrafts = true)
    {
        var lower = from.AddDays(-2);
        var upper = through.AddDays(3);
        var lowerDate = DateOnly.FromDateTime(lower.Date);
        var upperDate = DateOnly.FromDateTime(upper.Date);

        var orders = await WithSchedules(context.Orders.AsNoTracking())
            .Where(order => (includeDrafts || !order.IsDraft) && !order.IsTimeTbd && !order.IsCancelled && order.Id != excludeOrderId
                            && order.KitchenBranch == branch.Code && order.TargetDeliveryTime.HasValue
                            && ((order.TargetDeliveryTime >= lower && order.TargetDeliveryTime < upper)
                                || (order.RiderDepartureTime >= lower && order.RiderDepartureTime < upper)))
            .ToListAsync(cancellationToken);

        var allLinks = await context.PiggybackPoleLinks
            .AsNoTracking()
            .Where(link => link.BranchId == branch.Id && link.ScheduleDate >= lowerDate && link.ScheduleDate <= upperDate)
            .OrderBy(link => link.SyncedSalangTime).ThenBy(link => link.HostOrderId).ThenBy(link => link.HostHeadIndex)
            .ToListAsync(cancellationToken);

        var activeLinks = excludeOrderId.HasValue
            ? allLinks.Where(link => link.HostOrderId != excludeOrderId.Value && link.BellyOrderId != excludeOrderId.Value).ToList()
            : allLinks;

        var brokenPartnerLinks = excludeOrderId.HasValue
            ? allLinks.Where(link => link.HostOrderId == excludeOrderId.Value || link.BellyOrderId == excludeOrderId.Value).ToList()
            : [];

        var standalones = await context.PiggybackStandaloneBellies
            .AsNoTracking()
            .Where(row => row.BranchId == branch.Id
                          && row.ScheduleDate >= lowerDate && row.ScheduleDate <= upperDate
                          && (!excludeOrderId.HasValue || row.BellyOrderId != excludeOrderId.Value))
            .ToListAsync(cancellationToken);

        var allBellyGroups = await context.BellyPoleGroups
            .AsNoTracking()
            .Include(group => group.Members)
            .Where(group => group.BranchId == branch.Id && group.ScheduleDate >= lowerDate && group.ScheduleDate <= upperDate)
            .OrderBy(group => group.SyncedSalangTime).ThenBy(group => group.Id)
            .ToListAsync(cancellationToken);

        var activeBellyGroups = new List<BellyPoleGroup>(allBellyGroups.Count);
        var brokenBellyMembers = new List<BellyPoleGroupMember>();
        foreach (var group in allBellyGroups)
        {
            if (!excludeOrderId.HasValue || group.Members.All(m => m.BellyOrderId != excludeOrderId.Value))
            {
                activeBellyGroups.Add(group);
                continue;
            }
            var remainingMembers = group.Members.Where(m => m.BellyOrderId != excludeOrderId.Value).ToList();
            if (remainingMembers.Count >= 2)
            {
                activeBellyGroups.Add(new BellyPoleGroup
                {
                    Id = group.Id,
                    BranchId = group.BranchId,
                    ScheduleDate = group.ScheduleDate,
                    PoleLabel = group.PoleLabel,
                    SyncedTahiTime = group.SyncedTahiTime,
                    SyncedSalangTime = group.SyncedSalangTime,
                    IsSqueeze = remainingMembers.Count > branch.SafeBelliesPerPit,
                    CreatedBy = group.CreatedBy,
                    CreatedAt = group.CreatedAt,
                    Members = remainingMembers
                });
            }
            else
            {
                brokenBellyMembers.AddRange(remainingMembers);
            }
        }

        var optOuts = await context.BellyAutoGroupOptOuts
            .AsNoTracking()
            .Where(row => row.BranchId == branch.Id
                          && row.ScheduleDate >= lowerDate && row.ScheduleDate <= upperDate
                          && (!excludeOrderId.HasValue || row.BellyOrderId != excludeOrderId.Value))
            .ToListAsync(cancellationToken);

        var profiles = await context.ProductCookingProfiles.AsNoTracking()
            .ToDictionaryAsync(profile => profile.ItemCategoryId, cancellationToken);
        var presets = (await context.KitchenBatchPresets.AsNoTracking()
                .Where(batch => batch.BranchCode == branch.Code && batch.IsActive)
                .ToListAsync(cancellationToken))
            .OrderBy(batch => batch.SortOrder).ThenBy(batch => batch.AnchorTime).ToList();

        return new(orders, activeLinks, standalones, activeBellyGroups, optOuts,
            profiles, presets, brokenPartnerLinks, brokenBellyMembers);
    }

    private static KitchenWorkload BuildWorkload(
        KitchenBranch branch,
        DateTime from,
        DateTime through,
        IReadOnlyList<Order> orders,
        IReadOnlyList<PiggybackPoleLink> activeLinks,
        IReadOnlyList<PiggybackStandaloneBelly> standalones,
        IReadOnlyList<BellyPoleGroup> activeBellyGroups,
        IReadOnlyList<BellyAutoGroupOptOut> optOuts,
        Dictionary<int, ProductCookingProfile> profiles,
        List<KitchenBatchPreset> presets,
        IReadOnlyList<PiggybackPoleLink>? brokenPartnerLinks = null,
        IReadOnlyList<BellyPoleGroupMember>? brokenBellyMembers = null)
    {
        var booked = new List<BookedOrder>();
        var allUnits = new List<RoastUnit>();
        var syntheticScheduleId = -1;

        foreach (var order in orders)
        {
            var target = order.TargetDeliveryTime!.Value;
            var departure = OrderService.ResolveDepartureTime(target, order.RiderDepartureTime, order.Fulfillment);
            var effectiveDeparture = order.RiderDepartureTime ?? departure;
            var scheduleDate = DateOnly.FromDateTime(target.Date);
            var kitchenDate = BookingKitchenDate(target, order.RiderDepartureTime, departure, order.Fulfillment);
            if (kitchenDate < from.Date || kitchenDate > through.Date)
                continue;

            var orderUnits = new List<RoastUnit>();
            var wholeOrderIndex = 0;
            var bellyOrderIndex = 0;

            foreach (var item in order.OrderItems.OrderBy(i => i.Id))
            {
                var category = item.FulfilledItemCategory ?? item.ItemCategory;
                if (category is null || category.MinimumWeightKg <= 0 || item.Quantity <= 0)
                    continue;

                profiles.TryGetValue(category.Id, out var profile);
                var isBelly = SchedulingService.IsBellyCategory(category.Name);
                var isEligibleHost = !isBelly && KitchenPiggybackMatcher.IsEligibleHostSize(category.Name);
                var cookMinutes = CookMinutesFor(profile);
                var tahiMinutes = profile?.TahiDurationMinutes ?? (isBelly ? 30 : 60);
                var computedSalang = SalangFor(effectiveDeparture, profile);

                var schedulesByIndex = item.OrderItemSchedules
                    .Where(s => s.UnitIndex >= 1 && s.UnitIndex <= item.Quantity)
                    .OrderBy(s => s.UnitIndex)
                    .ToDictionary(s => s.UnitIndex);
                var fallbackSchedule = item.OrderItemSchedules.FirstOrDefault(s => s.UnitIndex == 1);

                for (var unitIdx = 1; unitIdx <= item.Quantity; unitIdx++)
                {
                    var orderUnitIdx = isBelly ? ++bellyOrderIndex : ++wholeOrderIndex;
                    schedulesByIndex.TryGetValue(unitIdx, out var savedSchedule);
                    var scheduleRef = savedSchedule ?? fallbackSchedule;
                    var scheduleId = savedSchedule?.Id ?? syntheticScheduleId--;

                    PiggybackPoleLink? activeLink = null;
                    if (isBelly)
                    {
                        activeLink = activeLinks.FirstOrDefault(l =>
                            l.ScheduleDate == scheduleDate &&
                            ((l.BellyScheduleId.HasValue && savedSchedule != null && l.BellyScheduleId.Value == savedSchedule.Id) ||
                             (l.BellyOrderId == order.Id && l.BellyUnitIndex == orderUnitIdx)));
                    }
                    else
                    {
                        activeLink = activeLinks.FirstOrDefault(l =>
                            l.ScheduleDate == scheduleDate &&
                            ((l.HostScheduleId.HasValue && savedSchedule != null && l.HostScheduleId.Value == savedSchedule.Id) ||
                             (l.HostOrderId == order.Id && l.HostHeadIndex == orderUnitIdx)));
                    }

                    // If editing the partner order (`excludeOrderId`), un-apply the link's temporary shift on the surviving side.
                    DateTime? savedSalang = scheduleRef?.SalangStartTime;
                    DateTime? savedTahi = scheduleRef?.TahiStartTime;
                    if (activeLink == null && brokenPartnerLinks is { Count: > 0 })
                    {
                        var broken = isBelly
                            ? brokenPartnerLinks.FirstOrDefault(l => l.ScheduleDate == scheduleDate &&
                                ((l.BellyScheduleId.HasValue && savedSchedule != null && l.BellyScheduleId.Value == savedSchedule.Id) ||
                                 (l.BellyOrderId == order.Id && l.BellyUnitIndex == orderUnitIdx)))
                            : brokenPartnerLinks.FirstOrDefault(l => l.ScheduleDate == scheduleDate &&
                                ((l.HostScheduleId.HasValue && savedSchedule != null && l.HostScheduleId.Value == savedSchedule.Id) ||
                                 (l.HostOrderId == order.Id && l.HostHeadIndex == orderUnitIdx)));
                        if (broken != null)
                        {
                            savedSalang = isBelly ? (broken.OriginalBellySalangTime ?? savedSalang) : (broken.OriginalHostSalangTime ?? savedSalang);
                            savedTahi = isBelly ? (broken.OriginalBellyTahiTime ?? savedTahi) : (broken.OriginalHostTahiTime ?? savedTahi);
                        }
                    }

                    BellyPoleGroup? activeBellyGroup = null;
                    if (isBelly && activeLink == null)
                    {
                        var groupMemberMatch = activeBellyGroups
                            .Where(g => g.ScheduleDate == scheduleDate)
                            .Select(g => new
                            {
                                Group = g,
                                Member = g.Members.FirstOrDefault(m =>
                                    (m.BellyScheduleId.HasValue && savedSchedule != null && m.BellyScheduleId.Value == savedSchedule.Id) ||
                                    (m.BellyOrderId == order.Id && m.BellyUnitIndex == orderUnitIdx))
                            })
                            .FirstOrDefault(x => x.Member != null);

                        if (groupMemberMatch != null)
                        {
                            activeBellyGroup = groupMemberMatch.Group;
                            savedSalang = groupMemberMatch.Member!.OriginalBellySalangTime ?? savedSalang;
                            savedTahi = groupMemberMatch.Member!.OriginalBellyTahiTime ?? savedTahi;
                        }
                        else if (brokenBellyMembers is { Count: > 0 })
                        {
                            var brokenMember = brokenBellyMembers.FirstOrDefault(m =>
                                m.ScheduleDate == scheduleDate &&
                                ((m.BellyScheduleId.HasValue && savedSchedule != null && m.BellyScheduleId.Value == savedSchedule.Id) ||
                                 (m.BellyOrderId == order.Id && m.BellyUnitIndex == orderUnitIdx)));
                            if (brokenMember != null)
                            {
                                savedSalang = brokenMember.OriginalBellySalangTime ?? savedSalang;
                                savedTahi = brokenMember.OriginalBellyTahiTime ?? savedTahi;
                            }
                        }
                    }

                    var start = ResolveStart(savedSalang, effectiveDeparture, computedSalang, cookMinutes);
                    var tahi = savedTahi ?? start.AddMinutes(-tahiMinutes);
                    var isExplicitStandalone = isBelly && activeLink == null && activeBellyGroup == null && standalones.Any(s =>
                        s.ScheduleDate == scheduleDate &&
                        ((s.BellyScheduleId.HasValue && savedSchedule != null && s.BellyScheduleId.Value == savedSchedule.Id) ||
                         (s.BellyOrderId == order.Id && s.BellyUnitIndex == orderUnitIdx)));
                    var isOptedOut = isBelly && activeLink == null && activeBellyGroup == null && (isExplicitStandalone || optOuts.Any(o =>
                        o.ScheduleDate == scheduleDate &&
                        ((o.BellyScheduleId.HasValue && savedSchedule != null && o.BellyScheduleId.Value == savedSchedule.Id) ||
                         (o.BellyOrderId == order.Id && o.BellyUnitIndex == orderUnitIdx))));

                    var unit = new RoastUnit(
                        scheduleId,
                        order.Id,
                        order.OrderReference,
                        order.CustomerName,
                        item.Id,
                        unitIdx,
                        orderUnitIdx,
                        scheduleDate,
                        kitchenDate,
                        order.KitchenBatchCode,
                        category.Name,
                        category.MinimumWeightKg,
                        cookMinutes,
                        isBelly,
                        isEligibleHost,
                        tahi,
                        start,
                        computedSalang,
                        effectiveDeparture,
                        savedSalang,
                        activeLink,
                        isExplicitStandalone,
                        activeBellyGroup,
                        isOptedOut,
                        order.CapacityOverrideApproved || (savedSchedule?.IsManualOverride ?? false),
                        WaveDeparture: IsPeakWaveDay(kitchenDate) ? order.RiderDepartureTime ?? target : null,
                        CookingStationOverride: savedSchedule?.CookingStationOverride,
                        OvenManualSalang: savedSchedule?.IsManualOverride == true ? savedSalang : null,
                        OvenManualTahi: savedSchedule?.IsManualOverride == true ? savedTahi : null);

                    orderUnits.Add(unit);
                    allUnits.Add(unit);
                }
            }

            if (orderUnits.Count > 0)
                booked.Add(new(order.Id, order.OrderReference, order.CustomerName,
                    kitchenDate, order.KitchenBatchCode, effectiveDeparture, orderUnits));
        }

        var pairing = LabelPeakPoles(ResolvePairings(allUnits, branch));
        return new(presets, booked, profiles, allUnits, pairing);
    }

    private static string? PeakPoleKey(KitchenBranch branch, RoastUnit first, IEnumerable<int> schedules) =>
        IsPeakWaveDay(first.KitchenDate)
            ? KitchenPiggybackMatcher.PeakPoleKey(branch.Id, first.KitchenDate,
                WaveIndex(first.KitchenDate, first.WaveDeparture ?? first.Departure), schedules)
            : null;

    private static PairingResolution LabelPeakPoles(PairingResolution pairing)
    {
        var poles = pairing.BellyPoles.Where(pole => pole.GroupKey != null)
            .Select(pole => new KitchenPiggybackMatcher.PeakPole(pole.GroupKey!, pole.Members[0].KitchenDate,
                pole.SyncedSalangTime, pole.SyncedTahiTime, pole.Members.Select(member => member.ScheduleId).ToList()))
            .Concat(pairing.LockedPairs.Where(pair => pair.GroupKey != null)
                .Select(pair => new KitchenPiggybackMatcher.PeakPole(pair.GroupKey!, pair.Host.KitchenDate,
                    pair.Link.SyncedSalangTime, pair.Link.SyncedTahiTime, [pair.Host.ScheduleId, pair.Belly.ScheduleId])));
        var identities = KitchenPiggybackMatcher.LabelPeakPoles(poles);
        if (identities.Count == 0)
            return pairing;

        return pairing with
        {
            LockedPairs = pairing.LockedPairs.Select(pair => pair.GroupKey is { } key
                ? pair with { DisplayLabel = identities[key].Label } : pair).ToList(),
            BellyPoles = pairing.BellyPoles.Select(pole => pole.GroupKey is { } key
                ? pole with { PoleLabel = identities[key].Label } : pole).ToList(),
            Timeline = pairing.Timeline.Select(roast => roast.GroupKey is { } key
                ? roast with { PoleLabel = identities[key].Label } : roast).ToList()
        };
    }

    private static (DateOnly ScheduleDate, (DateTime Day, int Index)? Wave) AutomaticPairingBucket(RoastUnit unit) =>
        (unit.ScheduleDate, UnitWave(unit));

    private static PairingResolution ResolvePairings(
        IReadOnlyList<RoastUnit> units, KitchenBranch branch, bool allowAutoSqueeze = false)
    {
        if (!branch.PeakOvenEnabled || !units.Any(unit => unit.CanUsePeakOven && UnitWave(unit).HasValue))
            return ResolveCharcoalPairings(units, branch, allowAutoSqueeze);

        var eligible = units.Where(unit => unit.CanUsePeakOven && UnitWave(unit).HasValue).ToList();
        var oven = eligible.Where(unit => unit.CookingStationOverride == "Oven").ToDictionary(unit => unit.ScheduleId);
        var charcoal = ResolveCharcoalPairings(units.Where(unit => !oven.ContainsKey(unit.ScheduleId)).ToList(), branch, allowAutoSqueeze);
        foreach (var wave in units.Where(unit => UnitWave(unit).HasValue).GroupBy(UnitWave).OrderBy(wave => wave.Key))
        {
            var remaining = branch.PeakOvenBellyCapacity - wave.Count(unit => oven.ContainsKey(unit.ScheduleId));
            var candidates = wave.Where(unit => unit.CanUsePeakOven && unit.CookingStationOverride == null &&
                    unit.LockedLink == null && unit.LockedBellyGroup == null)
                .OrderByDescending(unit => unit.OrderId).ThenByDescending(unit => unit.OrderItemId)
                .ThenByDescending(unit => unit.UnitIndex).ToList();
            var waveUnits = wave.ToList();
            while (remaining > 0 && PeakWavePitCount(waveUnits, charcoal) > branch.TotalPits)
            {
                // A host tip costs no additional pit. Prefer moving single bellies, then members of an automatic pole.
                var candidate = candidates.FirstOrDefault(unit => charcoal.StandaloneBellies.Contains(unit))
                    ?? candidates.FirstOrDefault(unit => charcoal.BellyPoleBellyScheduleIds.Contains(unit.ScheduleId));
                if (candidate == null)
                    break;
                candidates.Remove(candidate);
                oven.Add(candidate.ScheduleId, candidate);
                remaining--;
                charcoal = ResolveCharcoalPairings(units.Where(unit => !oven.ContainsKey(unit.ScheduleId)).ToList(), branch, allowAutoSqueeze);
            }
        }

        return charcoal with
        {
            OvenBellies = oven.ToDictionary(entry => entry.Key, entry =>
            {
                var unit = entry.Value;
                var start = unit.OvenManualSalang ?? unit.ComputedStart;
                return unit with { Start = start, Tahi = unit.OvenManualTahi ?? start.AddHours(-1) };
            })
        };
    }

    private static PairingResolution ResolveCharcoalPairings(
        IReadOnlyList<RoastUnit> units, KitchenBranch branch, bool allowAutoSqueeze)
    {
        var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime);
        var resolved = new List<ResolvedRoast>(units.Count);
        var lockedPairs = new List<LockedPolePair>();
        var autoMatchedPairs = new List<AutoPolePair>();
        var bellyPoles = new List<ResolvedBellyPole>();
        var standaloneBellies = new List<RoastUnit>();
        var consumedHosts = new HashSet<int>();
        var pairedBellies = new HashSet<int>();
        var bellyPoleBellies = new HashSet<int>();

        var effectiveMaxPerBellyPole = allowAutoSqueeze
            ? Math.Max(branch.SafeBelliesPerPit, branch.MaxSqueezeBelliesPerPit)
            : branch.SafeBelliesPerPit;

        // 1. Locked <=M Whole + 1 Belly Steel Poles First
        var wholeByLinkId = units
            .Where(u => !u.IsBelly && u.LockedLink != null)
            .GroupBy(u => u.LockedLink!.Id)
            .ToDictionary(g => g.Key, g => g.First());
        var bellyByLinkId = units
            .Where(u => u.IsBelly && u.LockedLink != null)
            .GroupBy(u => u.LockedLink!.Id)
            .ToDictionary(g => g.Key, g => g.First());

        foreach (var (linkId, host) in wholeByLinkId.OrderBy(kvp => kvp.Value.LockedLink!.SyncedSalangTime))
        {
            if (!bellyByLinkId.TryGetValue(linkId, out var belly))
                continue;

            var link = host.LockedLink!;
            consumedHosts.Add(host.ScheduleId);
            pairedBellies.Add(belly.ScheduleId);
            lockedPairs.Add(new(host, belly, link, PeakPoleKey(branch, host, [host.ScheduleId, belly.ScheduleId])));

            var hostFinish = FinishRoasting(link.SyncedSalangTime, host.CookMinutes);
            var bellyFinish = link.BellyPullOffTime > link.SyncedSalangTime
                ? link.BellyPullOffTime
                : FinishRoasting(link.SyncedSalangTime, belly.CookMinutes);
            resolved.Add(RoastOnFire(host, link.SyncedSalangTime, hostFinish, new(1, 0, 0, 0, 0)));
            resolved.Add(RoastOnFire(belly, link.SyncedSalangTime,
                bellyFinish <= hostFinish ? bellyFinish : hostFinish, new(0, 1, 0, 0, 0)));
        }

        // 2. Locked Belly-Only Poles Second (2-4 Bellies = 1 Pit Total)
        var lockedBellyGroups = units
            .Where(u => u.IsBelly && !pairedBellies.Contains(u.ScheduleId) && u.LockedBellyGroup != null)
            .GroupBy(u => u.LockedBellyGroup!.Id)
            .OrderBy(g => g.First().LockedBellyGroup!.SyncedSalangTime)
            .ThenBy(g => g.Key)
            .ToList();

        foreach (var groupBucket in lockedBellyGroups)
        {
            var dbGroup = groupBucket.First().LockedBellyGroup!;
            var members = groupBucket
                .OrderBy(m => m.Start)
                .ThenBy(m => m.Tahi)
                .ThenBy(m => m.OrderItemId)
                .ThenBy(m => m.UnitIndex)
                .ToList();
            if (members.Count < 2)
                continue;

            foreach (var member in members)
            {
                bellyPoleBellies.Add(member.ScheduleId);
            }

            // During POS capacity projection, allow incoming bellies to project into open slots on locked Belly Poles
            if (members.Count < effectiveMaxPerBellyPole && members.Select(UnitWave).Distinct().Count() == 1 &&
                !(branch.PeakOvenEnabled && UnitWave(members[0]).HasValue))
            {
                var incomingCandidates = units
                    .Where(u => u.IsBelly && u.IsIncoming && u.ScheduleDate == dbGroup.ScheduleDate && UnitWave(u) == UnitWave(members[0])
                                && !pairedBellies.Contains(u.ScheduleId) && !bellyPoleBellies.Contains(u.ScheduleId))
                    .OrderBy(u => u.Start)
                    .ToList();
                foreach (var incoming in incomingCandidates)
                {
                    if (members.Count >= effectiveMaxPerBellyPole) break;
                    var probe = members.Append(incoming)
                        .Select((m, idx) => new KitchenPiggybackMatcher.BellyPoleWindow(m.Tahi, m.Start, m.Departure, idx, m.HasEarlyApproval))
                        .ToList();
                    var probeSync = KitchenPiggybackMatcher.EvaluateBellyPoleGroupSync(probe, earliestTime, effectiveMaxPerBellyPole);
                    if (probeSync.IsValid)
                    {
                        members.Add(incoming);
                        bellyPoleBellies.Add(incoming.ScheduleId);
                    }
                }
            }

            AddBellyPole(dbGroup.PoleLabel, dbGroup.SyncedTahiTime, dbGroup.SyncedSalangTime,
                members, isLocked: true, isSqueeze: dbGroup.IsSqueeze || members.Count > branch.SafeBelliesPerPit);
        }

        // Preserve zero-extra-pit host tips before opening an automatic charcoal pole on oven-enabled waves.
        if (branch.PeakOvenEnabled && branch.AllowBellyPiggybackOnSmallMedium)
        {
            foreach (var wave in units.Where(unit => UnitWave(unit).HasValue).GroupBy(AutomaticPairingBucket))
            {
                var candidates = wave.Where(belly => belly.IsBelly && !belly.IsExplicitStandalone &&
                        !pairedBellies.Contains(belly.ScheduleId) && !bellyPoleBellies.Contains(belly.ScheduleId))
                    .OrderBy(belly => belly.Start).ThenBy(belly => belly.OrderItemId).ThenBy(belly => belly.UnitIndex).ToList();
                var hosts = wave.Where(host => host.IsEligibleHost && !consumedHosts.Contains(host.ScheduleId))
                    .OrderBy(host => host.Start).ThenBy(host => host.OrderItemId).ThenBy(host => host.UnitIndex).ToList();
                MatchTips(candidates, hosts, exactHostsOnly: true);
            }
        }

        // 3. Automatic Belly-Only Poles (2-3 Bellies; up to 4 only during Owner Squeeze projection)
        var lockedPoleCountByDate = units
            .Where(u => u.LockedLink != null)
            .Select(u => (u.ScheduleDate, Key: $"L-{u.LockedLink!.Id}"))
            .Concat(lockedBellyGroups.Select(g => (g.First().ScheduleDate, Key: $"B-{g.Key}")))
            .Distinct()
            .GroupBy(x => x.ScheduleDate)
            .ToDictionary(g => g.Key, g => g.Count());

        var autoEligibleBellies = units
            .Where(u => u.IsBelly
                        && !pairedBellies.Contains(u.ScheduleId)
                        && !bellyPoleBellies.Contains(u.ScheduleId)
                        && !u.IsExplicitStandalone
                        && !u.IsAutoGroupOptedOut)
            .ToList();

        foreach (var dayGroup in autoEligibleBellies.GroupBy(AutomaticPairingBucket))
        {
            var dayBellies = dayGroup
                .OrderBy(b => b.Start)
                .ThenBy(b => b.Tahi)
                .ThenBy(b => b.OrderItemId)
                .ThenBy(b => b.UnitIndex)
                .ToList();
            if (dayBellies.Count < 2)
                continue;

            var windows = dayBellies
                .Select((b, idx) => new KitchenPiggybackMatcher.BellyPoleWindow(
                    b.Tahi, b.Start, b.Departure, idx, b.HasEarlyApproval))
                .ToList();
            var clusters = KitchenPiggybackMatcher.AutoClusterBellies(windows, earliestTime, effectiveMaxPerBellyPole);
            var labelOffset = lockedPoleCountByDate.GetValueOrDefault(dayGroup.Key.ScheduleDate);
            var reservedIncomingHostIds = new HashSet<int>();
            var freeDayHosts = branch.AllowBellyPiggybackOnSmallMedium
                ? units.Where(u => !u.IsBelly && u.IsEligibleHost && AutomaticPairingBucket(u) == dayGroup.Key
                    && !consumedHosts.Contains(u.ScheduleId))
                    .OrderBy(h => h.Start).ThenBy(h => h.OrderItemId).ThenBy(h => h.UnitIndex).ToList()
                : [];
            var autoClusterIdx = 0;

            for (var c = 0; c < clusters.Count; c++)
            {
                var cluster = clusters[c];
                var members = cluster.MemberIndices.Select(idx => dayBellies[idx]).ToList();

                // During POS projection, if an all-incoming cluster can pair every member onto free <=M tips
                // at HostExact (0 extra pits instead of opening a new 1-pit Belly Pole), defer to Step 4.
                if (branch.AllowBellyPiggybackOnSmallMedium && members.All(member => member.IsIncoming) &&
                    !(branch.PeakOvenEnabled && dayGroup.Key.Wave.HasValue))
                {
                    var availableHosts = freeDayHosts
                        .Where(h => !reservedIncomingHostIds.Contains(h.ScheduleId))
                        .ToList();
                    if (availableHosts.Count >= members.Count)
                    {
                        var exactMatches = MatchIncomingToExactHosts(members, availableHosts, earliestTime);
                        if (exactMatches.Count == members.Count)
                        {
                            foreach (var hostId in exactMatches)
                                reservedIncomingHostIds.Add(hostId);
                            continue;
                        }
                    }
                }

                foreach (var member in members)
                {
                    bellyPoleBellies.Add(member.ScheduleId);
                }

                var poleLabel = KitchenPiggybackMatcher.FormatPoleLabel(labelOffset + autoClusterIdx++);
                AddBellyPole(poleLabel, cluster.Sync.SyncedTahiTime, cluster.Sync.SyncedSalangTime,
                    members, isLocked: false, isSqueeze: members.Count > branch.SafeBelliesPerPit);
            }
        }

        // 4. Single Ungrouped Bellies (eligible for <=M host suggestion/auto-match if not explicit standalone)
        var unlinkedBellies = units
            .Where(u => u.IsBelly
                        && !pairedBellies.Contains(u.ScheduleId)
                        && !bellyPoleBellies.Contains(u.ScheduleId)
                        && !u.IsExplicitStandalone)
            .ToList();
        var unusedEligibleHosts = branch.AllowBellyPiggybackOnSmallMedium
            ? units.Where(u => !u.IsBelly && u.IsEligibleHost && !consumedHosts.Contains(u.ScheduleId)).ToList()
            : [];

        if (branch.AllowBellyPiggybackOnSmallMedium && unlinkedBellies.Count > 0 && unusedEligibleHosts.Count > 0)
        {
            var hostsByDate = unusedEligibleHosts.ToLookup(AutomaticPairingBucket);
            foreach (var bellyDateGroup in unlinkedBellies.GroupBy(AutomaticPairingBucket))
            {
                var dayBellies = bellyDateGroup.OrderBy(b => b.Start).ThenBy(b => b.OrderItemId).ThenBy(b => b.UnitIndex).ToList();
                var dayHosts = hostsByDate[bellyDateGroup.Key].OrderBy(h => h.Start).ThenBy(h => h.OrderItemId).ThenBy(h => h.UnitIndex).ToList();
                if (dayHosts.Count == 0)
                    continue;

                MatchTips(dayBellies, dayHosts, exactHostsOnly: false);
            }
        }

        // 5. All remaining Whole heads (including unused <=M and all >=L) + single ungrouped Bellies
        foreach (var host in units.Where(u => !u.IsBelly && !consumedHosts.Contains(u.ScheduleId)))
        {
            resolved.Add(RoastOnFire(host, host.Start, host.CookFinish, new(1, 0, 0, 0, 0)));
        }

        foreach (var belly in units.Where(u => u.IsBelly
                                               && !pairedBellies.Contains(u.ScheduleId)
                                               && !bellyPoleBellies.Contains(u.ScheduleId)))
        {
            standaloneBellies.Add(belly);
            resolved.Add(RoastOnFire(belly, belly.Start, belly.CookFinish, new(0, 0, 0, 0, 1)));
        }

        return new(resolved, lockedPairs, autoMatchedPairs, bellyPoles, standaloneBellies,
            consumedHosts, pairedBellies, bellyPoleBellies);

        void MatchTips(List<RoastUnit> bellies, List<RoastUnit> hosts, bool exactHostsOnly)
        {
            var matches = KitchenPiggybackMatcher.Match(
                bellies.Select((belly, index) => new KitchenPiggybackMatcher.Window(belly.Tahi, belly.Start, belly.Departure, index)).ToList(),
                hosts.Select((host, index) => new KitchenPiggybackMatcher.Window(host.Tahi, host.Start, host.Departure, index)).ToList(),
                earliestTime, exactHostsOnly,
                branch.PeakOvenEnabled && bellies.Count > 0 && UnitWave(bellies[0]).HasValue ? CanSharePeakTip : null);
            foreach (var match in matches)
            {
                var belly = bellies[match.BellyIndex];
                var host = hosts[match.HostIndex];
                var sync = KitchenPiggybackMatcher.EvaluateSteelPoleSync(
                    host.Tahi, host.Start, belly.Start, belly.CookMinutes, earliestTime);
                if (!sync.IsValid)
                    continue;

                consumedHosts.Add(host.ScheduleId);
                pairedBellies.Add(belly.ScheduleId);
                autoMatchedPairs.Add(new(host, belly, sync));

                var hostFinish = host.CookFinishAt(sync.SyncedSalangTime);
                resolved.Add(RoastOnFire(host, sync.SyncedSalangTime, hostFinish, new(1, 0, 0, 0, 0)));
                resolved.Add(RoastOnFire(belly, sync.SyncedSalangTime,
                    sync.BellyPullOffTime <= hostFinish ? sync.BellyPullOffTime : hostFinish, new(0, 1, 0, 0, 0)));
            }

            bool CanSharePeakTip(int bellyIndex, int hostIndex, SteelPoleSyncResult sync)
            {
                var belly = bellies[bellyIndex];
                var pullOff = FinishRoasting(sync.SyncedSalangTime, belly.CookMinutes);
                return pullOff <= hosts[hostIndex].CookFinishAt(sync.SyncedSalangTime) &&
                    pullOff <= belly.Departure;
            }
        }

        void AddBellyPole(string label, DateTime tahi, DateTime salang, List<RoastUnit> members,
            bool isLocked, bool isSqueeze)
        {
            var finish = FinishRoasting(salang, members.Max(member => member.CookMinutes));
            var groupKey = PeakPoleKey(branch, members[0], members.Select(member => member.ScheduleId));
            bellyPoles.Add(new(label, isLocked, isSqueeze, tahi, salang, finish, members, groupKey));
            var memberSummary = string.Join(" · ", members.Select(member =>
                string.IsNullOrWhiteSpace(member.OrderReference)
                    ? member.Size : $"#{member.OrderReference} {member.CustomerName} ({member.Size})"));
            var orderReferences = string.Join(" + ", members.Select(member => member.OrderReference)
                .Where(reference => !string.IsNullOrWhiteSpace(reference)).Distinct());
            resolved.Add(new(salang, finish, members.Max(member => member.Departure), new(0, 0, 1, members.Count, 0),
                members[0].OrderId, orderReferences, $"{members.Count} Bellies", "Belly Pole",
                members.Any(member => member.IsIncoming), IsBellyPoleGroup: true, PoleLabel: label,
                IsLockedPole: isLocked, IsSqueeze: isSqueeze, MemberSummary: memberSummary, GroupKey: groupKey));
        }
    }

    private static ResolvedRoast RoastOnFire(RoastUnit unit, DateTime salang, DateTime cookFinish, RoastLoad load) =>
        new(salang, cookFinish, unit.Departure, load, unit.OrderId, unit.OrderReference,
            unit.CustomerName, unit.Size, unit.IsIncoming);

    private static List<int> MatchIncomingToExactHosts(
        IReadOnlyList<RoastUnit> incomingBellies,
        IReadOnlyList<RoastUnit> availableHosts,
        TimeSpan earliestTime)
    {
        var usedHosts = new HashSet<int>();
        var matchedHostIds = new List<int>(incomingBellies.Count);
        foreach (var belly in incomingBellies)
        {
            var host = availableHosts.FirstOrDefault(candidate =>
            {
                if (usedHosts.Contains(candidate.ScheduleId)) return false;
                var sync = KitchenPiggybackMatcher.EvaluateSteelPoleSync(
                    candidate.Tahi, candidate.Start, belly.Start, belly.CookMinutes, earliestTime);
                return sync.IsValid && sync.MatchType == PiggybackMatchType.HostExact;
            });
            if (host is null)
                break;
            usedHosts.Add(host.ScheduleId);
            matchedHostIds.Add(host.ScheduleId);
        }
        return matchedHostIds;
    }

    private static List<ZeroPitBellyOpening> ComputeZeroPitBellyOpenings(
        DateTime day,
        KitchenBranch branch,
        KitchenWorkload workload,
        Dictionary<int, int> priorities,
        IReadOnlyList<AvailableSize> sizeCatalog)
    {
        var openings = new List<ZeroPitBellyOpening>();
        var floor = EarliestSalang(branch, day);
        var safeCapacity = Math.Max(1, branch.SafeBelliesPerPit);
        bool HasRoomAfter(DateTime start, DateTime end) => IsPeakWaveDay(day) ||
            PeakLoad(workload.Timeline, start, end, branch).Pits(branch) < branch.TotalPits;

        // Source A: Unused <=M Whole Lechon Tips (strict HostExact: 0m host shift)
        if (branch.AllowBellyPiggybackOnSmallMedium)
        {
            var unusedHosts = workload.Units
                .Where(u => !u.IsBelly && u.IsEligibleHost && u.KitchenDate == day
                            && !workload.Pairing.ConsumedHostScheduleIds.Contains(u.ScheduleId))
                .ToList();

            foreach (var host in unusedHosts)
            {
                var salang = host.Start;
                if (salang < floor && !host.HasEarlyApproval)
                    continue;

                var finish2To4 = FinishRoasting(salang, Belly2To4CookMinutes);
                var finish5Kg = FinishRoasting(salang, Belly5KgCookMinutes);
                var hostFinish = host.CookFinishAt(salang);
                var supports5Kg = finish5Kg <= hostFinish || HasRoomAfter(hostFinish, finish5Kg);

                var priority = priorities.GetValueOrDefault(host.ScheduleId);
                openings.Add(new ZeroPitBellyOpening(
                    SourceType: "WholeHostTip",
                    AvailableCount: 1,
                    HostSalangTime: salang,
                    DepartureStart2To4Kg: salang.AddMinutes(Belly2To4CookMinutes + PackagingMinutes),
                    DepartureEnd2To4Kg: salang.AddMinutes(Belly2To4CookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes),
                    DepartureStart5Kg: salang.AddMinutes(Belly5KgCookMinutes + PackagingMinutes),
                    DepartureEnd5Kg: salang.AddMinutes(Belly5KgCookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes),
                    Supports5Kg: supports5Kg,
                    PoleLabel: null,
                    OrderId: host.OrderId,
                    OrderReference: host.OrderReference,
                    CustomerName: host.CustomerName,
                    SizeLabel: host.Size,
                    UnitIndex: host.UnitIndex,
                    MemberCount: 1,
                    SafeCapacity: 1,
                    ActiveHourStart: salang.Hour,
                    OverlappingHours: ComputeOverlappingHours(day, salang, finish2To4),
                    Priority: priority > 0 ? priority : null,
                    MemberPriorities: priority > 0 ? [priority] : [],
                    IsLockedPole: false, WaveBatchCode: UnitWaveCode(host)));
            }
        }

        // Source B1: Active Belly-Only Poles (Locked or Auto) with open safe slots (< SafeBelliesPerPit)
        if (safeCapacity > 1)
        {
            foreach (var pole in workload.Pairing.BellyPoles)
            {
                if (pole.Members.Count == 0 || pole.Members[0].KitchenDate != day)
                    continue;
                if (pole.Members.Count >= safeCapacity || pole.Members.Select(UnitWave).Distinct().Count() > 1)
                    continue;

                var salang = pole.SyncedSalangTime;
                if (salang < floor && !pole.Members.Any(m => m.HasEarlyApproval))
                    continue;

                var existingMaxSalang = pole.Members.Max(m => m.Start);
                if ((existingMaxSalang - salang).TotalMinutes > MaxEarlyBellySpreadMinutes)
                    continue;

                var finish2To4 = FinishRoasting(salang, Belly2To4CookMinutes);
                var finish5Kg = FinishRoasting(salang, Belly5KgCookMinutes);
                var supports5Kg = finish5Kg <= pole.PitEnd || HasRoomAfter(pole.PitEnd, finish5Kg);

                var memberPriorities = pole.Members
                    .Select(m => priorities.GetValueOrDefault(m.ScheduleId))
                    .Where(p => p > 0)
                    .Order()
                    .ToList();
                var orderRefs = string.Join(" + ", pole.Members
                    .Select(m => m.OrderReference)
                    .Where(r => !string.IsNullOrWhiteSpace(r))
                    .Distinct());
                var customers = string.Join(" + ", pole.Members
                    .Select(m => m.CustomerName)
                    .Where(c => !string.IsNullOrWhiteSpace(c))
                    .Distinct());
                var sizes = string.Join(" + ", pole.Members.Select(m => m.Size).Distinct());

                openings.Add(new ZeroPitBellyOpening(
                    SourceType: "BellyPoleRoom",
                    AvailableCount: safeCapacity - pole.Members.Count,
                    HostSalangTime: salang,
                    DepartureStart2To4Kg: salang.AddMinutes(Belly2To4CookMinutes + PackagingMinutes),
                    DepartureEnd2To4Kg: salang.AddMinutes(Belly2To4CookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes),
                    DepartureStart5Kg: salang.AddMinutes(Belly5KgCookMinutes + PackagingMinutes),
                    DepartureEnd5Kg: salang.AddMinutes(Belly5KgCookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes),
                    Supports5Kg: supports5Kg,
                    PoleLabel: pole.PoleLabel,
                    OrderId: pole.Members[0].OrderId,
                    OrderReference: orderRefs,
                    CustomerName: customers,
                    SizeLabel: sizes,
                    UnitIndex: pole.Members[0].UnitIndex,
                    MemberCount: pole.Members.Count,
                    SafeCapacity: safeCapacity,
                    ActiveHourStart: salang.Hour,
                    OverlappingHours: ComputeOverlappingHours(day, salang, finish2To4),
                    Priority: memberPriorities.Count > 0 ? memberPriorities[0] : null,
                    MemberPriorities: memberPriorities,
                    IsLockedPole: pole.IsLocked, WaveBatchCode: UnitWaveCode(pole.Members[0]), GroupKey: pole.GroupKey));
            }

            // Source B2: Ungrouped single bellies not opted out of auto-grouping (SafeBelliesPerPit - 1 open safe slots)
            foreach (var belly in workload.Pairing.StandaloneBellies)
            {
                if (belly.KitchenDate != day || belly.IsExplicitStandalone || belly.IsAutoGroupOptedOut)
                    continue;

                var salang = belly.Start;
                if (salang < floor && !belly.HasEarlyApproval)
                    continue;

                var finish2To4 = FinishRoasting(salang, Belly2To4CookMinutes);
                var finish5Kg = FinishRoasting(salang, Belly5KgCookMinutes);
                var bellyFinish = belly.CookFinish;
                var supports5Kg = finish5Kg <= bellyFinish || HasRoomAfter(bellyFinish, finish5Kg);

                var priority = priorities.GetValueOrDefault(belly.ScheduleId);
                openings.Add(new ZeroPitBellyOpening(
                    SourceType: "BellyPoleRoom",
                    AvailableCount: safeCapacity - 1,
                    HostSalangTime: salang,
                    DepartureStart2To4Kg: salang.AddMinutes(Belly2To4CookMinutes + PackagingMinutes),
                    DepartureEnd2To4Kg: salang.AddMinutes(Belly2To4CookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes),
                    DepartureStart5Kg: salang.AddMinutes(Belly5KgCookMinutes + PackagingMinutes),
                    DepartureEnd5Kg: salang.AddMinutes(Belly5KgCookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes),
                    Supports5Kg: supports5Kg,
                    PoleLabel: null,
                    OrderId: belly.OrderId,
                    OrderReference: belly.OrderReference,
                    CustomerName: belly.CustomerName,
                    SizeLabel: belly.Size,
                    UnitIndex: belly.UnitIndex,
                    MemberCount: 1,
                    SafeCapacity: safeCapacity,
                    ActiveHourStart: salang.Hour,
                    OverlappingHours: ComputeOverlappingHours(day, salang, finish2To4),
                    Priority: priority > 0 ? priority : null,
                    MemberPriorities: priority > 0 ? [priority] : [],
                    IsLockedPole: false, WaveBatchCode: UnitWaveCode(belly)));
            }
        }

        if (IsPeakWaveDay(day))
        {
            var openWaves = PeakWaves(day, branch).Where(wave => workload.PeakWavePits(day, wave.BatchCode) <= wave.MaxPits)
                .ToDictionary(wave => wave.BatchCode);
            var variants = sizeCatalog.SelectMany(size => size.Variants)
                .Where(category => SchedulingService.IsBellyCategory(category.Name)).ToList();
            var smallerBellies = variants.Where(category => category.MinimumWeightKg < 5).ToList();
            var largerBellies = variants.Where(category => category.MinimumWeightKg == 5).ToList();
            var fitCache = new Dictionary<(DateTime Departure, int CategoryId, int Quantity), bool>();
            openings = openings.Where(opening => openWaves.ContainsKey(opening.WaveBatchCode!))
                .Select(opening => ValidatePeakOpening(
                    LimitOpeningToWave(day, opening, openWaves[opening.WaveBatchCode!]), day, branch, workload,
                    smallerBellies, largerBellies, fitCache))
                .OfType<ZeroPitBellyOpening>().ToList();
        }
        return openings
            .OrderBy(o => o.HostSalangTime)
            .ThenBy(o => o.SourceType == "WholeHostTip" ? 0 : 1)
            .ThenBy(o => o.Priority ?? int.MaxValue)
            .ThenBy(o => o.OrderId)
            .ThenBy(o => o.UnitIndex)
            .ToList();
    }

    private static ZeroPitBellyOpening LimitOpeningToWave(DateTime day, ZeroPitBellyOpening opening, KitchenBatchPreset wave)
    {
        var start = CeilingMinute(day.Add(wave.StartTime));
        var end = day.Add(wave.EndTime);
        return opening with
        {
            DepartureStart2To4Kg = opening.DepartureStart2To4Kg < start ? start : opening.DepartureStart2To4Kg,
            DepartureEnd2To4Kg = opening.DepartureEnd2To4Kg > end ? end : opening.DepartureEnd2To4Kg,
            DepartureStart5Kg = opening.DepartureStart5Kg < start ? start : opening.DepartureStart5Kg,
            DepartureEnd5Kg = opening.DepartureEnd5Kg > end ? end : opening.DepartureEnd5Kg,
            Supports5Kg = opening.Supports5Kg && opening.DepartureStart5Kg <= end && opening.DepartureEnd5Kg >= start
        };
    }

    private static ZeroPitBellyOpening? ValidatePeakOpening(ZeroPitBellyOpening opening, DateTime day,
        KitchenBranch branch, KitchenWorkload workload, IReadOnlyList<ItemCategory> small, IReadOnlyList<ItemCategory> large,
        Dictionary<(DateTime Departure, int CategoryId, int Quantity), bool> cache)
    {
        for (var count = opening.AvailableCount; count > 0; count--)
        {
            var smaller = FindWindow(opening.DepartureStart2To4Kg, opening.DepartureEnd2To4Kg, small, count);
            var larger = opening.Supports5Kg
                ? FindWindow(opening.DepartureStart5Kg, opening.DepartureEnd5Kg, large, count)
                : null;
            if (smaller is null && larger is null)
                continue;

            return opening with
            {
                AvailableCount = count,
                Supports2To4Kg = smaller.HasValue,
                Supports5Kg = larger.HasValue,
                DepartureStart2To4Kg = smaller?.Start ?? opening.DepartureStart2To4Kg,
                DepartureEnd2To4Kg = smaller?.End ?? opening.DepartureEnd2To4Kg,
                DepartureStart5Kg = larger?.Start ?? opening.DepartureStart5Kg,
                DepartureEnd5Kg = larger?.End ?? opening.DepartureEnd5Kg
            };
        }
        return null;

        (DateTime Start, DateTime End)? FindWindow(DateTime start, DateTime end, IReadOnlyList<ItemCategory> sizes, int count)
        {
            if (sizes.Count == 0)
                return null;

            DateTime? validStart = null;
            for (var time = CeilingMinute(start); time <= end; time = time.AddMinutes(1))
            {
                if (sizes.All(category => Fits(time, category, 1) && Fits(time, category, count)))
                    validStart ??= time;
                else if (validStart.HasValue)
                    return (validStart.Value, time.AddMinutes(-1));
            }

            return validStart.HasValue ? (validStart.Value, new DateTime(end.Ticks - end.Ticks % TimeSpan.TicksPerMinute)) : null;
        }

        bool Fits(DateTime departure, ItemCategory category, int count)
        {
            var key = (departure, category.Id, count);
            if (cache.TryGetValue(key, out var result))
                return result;

            var incoming = BuildUnitsFromQuantity(count, category, workload.Profiles.GetValueOrDefault(category.Id),
                departure, DateOnly.FromDateTime(day), int.MinValue + 1000);
            var floor = EarliestSalang(branch, departure);
            if (EarliestStart(incoming) < floor)
                return cache[key] = false;

            var existing = UnitsInIncomingWave(workload.Units, incoming[0]);
            var current = PeakWavePitCount(existing, workload.Pairing);
            var combined = ResolvePairings(IncludeLockedPartners(workload.Units, existing).Concat(incoming).ToList(), branch);
            var projected = PeakWavePitCount(existing.Concat(incoming).ToList(), combined);
            return cache[key] = ResolveZeroPitBellyFit(incoming, workload, branch, departure, current, projected,
                branch.TotalPits, false, combined).IsFit;
        }
    }

    private static List<int> ComputeOverlappingHours(DateTime day, DateTime salang, DateTime cookFinish)
    {
        var hours = new List<int>();
        for (var hour = 3; hour <= 20; hour++)
        {
            var start = day.AddHours(hour);
            var end = start.AddHours(1);
            if (salang < end && cookFinish > start)
                hours.Add(hour);
        }
        return hours;
    }

    private static List<ZeroPitBellySuggestion> BuildZeroPitBellySuggestions(
        DateTime day,
        DateTime target,
        DateTime departure,
        FulfillmentType fulfillment,
        IReadOnlyList<RoastUnit> incoming,
        KitchenWorkload workload,
        IReadOnlyList<KitchenBatchPreset> batches,
        KitchenBranch branch, IReadOnlyList<AvailableSize> sizeCatalog)
    {
        if (incoming.Count == 0 || incoming.Any(u => !u.IsBelly))
            return [];

        var priorities = workload.SchedulePriorities();
        var allOpenings = ComputeZeroPitBellyOpenings(day, branch, workload, priorities, sizeCatalog);
        if (allOpenings.Count == 0)
            return [];

        var bellyCount = incoming.Count;
        var maxCookMinutes = incoming.Max(u => u.CookMinutes);
        var requires5Kg = maxCookMinutes > Belly2To4CookMinutes;
        var travelOffset = target - departure;
        var floor = EarliestSalang(branch, day);

        var peakMode = IsPeakWaveDay(day);
        var eligibleOpenings = allOpenings
            .Where(o => (requires5Kg ? o.Supports5Kg : o.Supports2To4Kg) && (peakMode || o.HostSalangTime >= floor))
            .ToList();
        if (eligibleOpenings.Count == 0)
            return [];

        DateTime WindowStart(ZeroPitBellyOpening opening) => requires5Kg ? opening.DepartureStart5Kg : opening.DepartureStart2To4Kg;
        DateTime WindowEnd(ZeroPitBellyOpening opening) => requires5Kg ? opening.DepartureEnd5Kg : opening.DepartureEnd2To4Kg;
        var candidates = eligibleOpenings
            .Where(opening => !peakMode || WindowStart(opening) <= WindowEnd(opening))
            .Select(opening => (Salang: opening.HostSalangTime, Departure: peakMode ? WindowStart(opening)
                : opening.HostSalangTime.AddMinutes(maxCookMinutes + PackagingMinutes)))
            .Distinct().OrderBy(candidate => candidate.Departure).ThenBy(candidate => candidate.Salang);

        var suggestions = new List<ZeroPitBellySuggestion>();
        var seenDepartures = new HashSet<DateTime>();

        foreach (var (salang, recommendedDeparture) in candidates)
        {
            var recommendedDelivery = recommendedDeparture + travelOffset;
            if (KitchenDate(recommendedDelivery, recommendedDeparture, fulfillment) != day)
                continue;
            if (seenDepartures.Contains(recommendedDeparture))
                continue;

            var batch = FindBatch(batches, null, recommendedDeparture, allowClosest: true);
            var matching = eligibleOpenings.Where(o => o.WaveBatchCode is null || o.WaveBatchCode == batch?.BatchCode)
                .Where(o => peakMode ? WindowStart(o) <= recommendedDeparture && recommendedDeparture <= WindowEnd(o)
                    : o.HostSalangTime <= salang && (bellyCount == 1 ? o.HostSalangTime == salang
                        : salang <= o.HostSalangTime.AddMinutes(MaxEarlyBellySpreadMinutes)))
                .ToList();

            var totalAvailableAtAnchor = matching.Sum(o => o.AvailableCount);
            if (totalAvailableAtAnchor < bellyCount)
                continue;

            var moved = MoveCart(incoming, departure, target, recommendedDeparture);
            if (EarliestStart(moved) < floor)
                continue;

            var limit = batch is null ? branch.TotalPits : BatchLimit(branch, batch);
            var (current, _, projected, _, _) = ProjectTimeline(workload.Units, moved, branch);
            if (projected > limit || projected > current || (peakMode &&
                !ResolveZeroPitBellyFit(moved, workload, branch, recommendedDeparture, current, projected, limit, false).IsFit))
                continue;

            var exactAtAnchor = matching.Where(o => peakMode ? WindowStart(o) == recommendedDeparture : o.HostSalangTime == salang).ToList();
            var safeDepartureWindowEnd = recommendedDeparture.AddMinutes(MaxEarlyBellySpreadMinutes);
            if (peakMode)
            {
                var available = 0;
                foreach (var opening in matching.OrderByDescending(WindowEnd))
                {
                    available += opening.AvailableCount;
                    if (available < bellyCount) continue;
                    safeDepartureWindowEnd = WindowEnd(opening);
                    break;
                }
            }
            ZeroPitBellySuggestion suggestion;

            if (bellyCount == 1)
            {
                var primary = exactAtAnchor.FirstOrDefault(o => o.SourceType == "WholeHostTip")
                    ?? exactAtAnchor[0];
                var sourceSummary = BuildAnchorSourceSummary(exactAtAnchor);
                var label = primary.SourceType == "WholeHostTip"
                    ? $"w/ {primary.SizeLabel} Tip (+0 pits)"
                    : primary.PoleLabel is not null
                        ? $"{primary.PoleLabel} {primary.MemberCount}/{primary.SafeCapacity} (+0 pits)"
                        : $"Belly Pole {primary.MemberCount}/{primary.SafeCapacity} (+0 pits)";
                var note = primary.SourceType == "WholeHostTip"
                    ? (totalAvailableAtAnchor > 1
                        ? $"{totalAvailableAtAnchor} zero-pit openings at this time ({sourceSummary})"
                        : $"Shares {primary.SizeLabel} pole (#{primary.OrderReference} {primary.CustomerName})")
                    : (primary.PoleLabel is not null
                        ? $"Joins {primary.PoleLabel} ({primary.MemberCount}/{primary.SafeCapacity} safe)"
                        : $"Shares pole with {primary.SizeLabel} (#{primary.OrderReference} {primary.CustomerName})");

                suggestion = new ZeroPitBellySuggestion(
                    SourceType: primary.SourceType,
                    Label: label,
                    HostSalangTime: salang,
                    RecommendedDepartureTime: recommendedDeparture,
                    RecommendedDeliveryTime: recommendedDelivery,
                    AvailableCount: totalAvailableAtAnchor,
                    Supports5Kg: primary.Supports5Kg,
                    PoleLabel: primary.PoleLabel,
                    SizeLabel: primary.SizeLabel,
                    MemberCount: primary.MemberCount,
                    SafeCapacity: primary.SafeCapacity,
                    Note: note,
                    SafeDepartureWindowEnd: safeDepartureWindowEnd,
                    AvailableSlotCount: totalAvailableAtAnchor,
                    SourceSummary: sourceSummary);
            }
            else
            {
                var singleRoom = exactAtAnchor.FirstOrDefault(o => o.SourceType == "BellyPoleRoom" && o.AvailableCount >= bellyCount)
                    ?? matching.FirstOrDefault(o => o.SourceType == "BellyPoleRoom" && o.AvailableCount >= bellyCount);
                if (singleRoom is not null)
                {
                    var sourceSummary = singleRoom.PoleLabel is not null
                        ? $"{singleRoom.PoleLabel} {singleRoom.MemberCount}/{singleRoom.SafeCapacity}"
                        : $"Belly Pole {singleRoom.MemberCount}/{singleRoom.SafeCapacity}";
                    var label = $"{sourceSummary} (+0 pits)";
                    suggestion = new ZeroPitBellySuggestion(
                        SourceType: "BellyPoleRoom",
                        Label: label,
                        HostSalangTime: salang,
                        RecommendedDepartureTime: recommendedDeparture,
                        RecommendedDeliveryTime: recommendedDelivery,
                        AvailableCount: totalAvailableAtAnchor,
                        Supports5Kg: singleRoom.Supports5Kg,
                        PoleLabel: singleRoom.PoleLabel,
                        SizeLabel: singleRoom.SizeLabel,
                        MemberCount: singleRoom.MemberCount,
                        SafeCapacity: singleRoom.SafeCapacity,
                        Note: $"Fits all {bellyCount} bellies on existing Belly Pole",
                        SafeDepartureWindowEnd: safeDepartureWindowEnd,
                        AvailableSlotCount: totalAvailableAtAnchor,
                        SourceSummary: sourceSummary);
                }
                else
                {
                    var tipOpenings = matching.Where(o => o.SourceType == "WholeHostTip").ToList();
                    var tipCount = tipOpenings.Count;
                    var distinctTipSizes = tipOpenings.Select(o => o.SizeLabel).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                    var sourceSummary = tipCount >= bellyCount
                        ? (distinctTipSizes.Count == 1 ? $"{bellyCount}× {distinctTipSizes[0]} Tips" : $"{bellyCount}× ≤M Tips")
                        : "Shared Tips/Poles";
                    var label = tipCount >= bellyCount
                        ? $"w/ {sourceSummary} (+0 pits)"
                        : $"{sourceSummary} (+0 pits)";
                    suggestion = new ZeroPitBellySuggestion(
                        SourceType: "Combined",
                        Label: label,
                        HostSalangTime: salang,
                        RecommendedDepartureTime: recommendedDeparture,
                        RecommendedDeliveryTime: recommendedDelivery,
                        AvailableCount: totalAvailableAtAnchor,
                        Supports5Kg: matching.All(o => o.Supports5Kg),
                        PoleLabel: null,
                        SizeLabel: null,
                        MemberCount: null,
                        SafeCapacity: branch.SafeBelliesPerPit,
                        Note: $"Fits all {bellyCount} bellies across {matching.Count} zero-pit openings",
                        SafeDepartureWindowEnd: safeDepartureWindowEnd,
                        AvailableSlotCount: totalAvailableAtAnchor,
                        SourceSummary: sourceSummary);
                }
            }

            suggestions.Add(suggestion);
            seenDepartures.Add(recommendedDeparture);
        }

        return suggestions
            .OrderBy(s => s.RecommendedDepartureTime)
            .ToList();
    }

    private readonly record struct ZeroPitBellyFitResult(
        bool IsFit,
        string? SourceLabel = null,
        DateTime? SalangTime = null,
        DateTime? DepartureWindowStart = null,
        DateTime? DepartureWindowEnd = null);

    private static string BuildAnchorSourceSummary(IReadOnlyList<ZeroPitBellyOpening> openings)
    {
        var parts = new List<string>();
        var tipSizes = openings
            .Where(o => o.SourceType == "WholeHostTip")
            .Select(o => o.SizeLabel)
            .Where(size => !string.IsNullOrWhiteSpace(size))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (tipSizes.Count > 0)
        {
            parts.Add($"{string.Join("/", tipSizes)} Tip");
        }

        var poleLabels = openings
            .Where(o => o.SourceType == "BellyPoleRoom")
            .Select(o => o.PoleLabel is not null
                ? $"{o.PoleLabel} {o.MemberCount}/{o.SafeCapacity}"
                : $"Belly Pole {o.MemberCount}/{o.SafeCapacity}")
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        parts.AddRange(poleLabels);

        return parts.Count > 0 ? string.Join(" + ", parts) : "Shared Pole";
    }

    private static ZeroPitBellyFitResult ResolveZeroPitBellyFit(
        IReadOnlyList<RoastUnit> incoming,
        KitchenWorkload workload,
        KitchenBranch branch,
        DateTime departure,
        long currentPits,
        long projectedPits,
        int maxPits,
        bool violatesFloor,
        PairingResolution? combinedResolution = null)
    {
        if (incoming.Count == 0 || incoming.Any(u => !u.IsBelly) || violatesFloor)
            return default;
        if (projectedPits > maxPits || projectedPits > currentPits)
            return default;

        combinedResolution ??= ResolvePairings(IncludeLockedPartners(workload.Units, UnitsInIncomingWave(workload.Units, incoming[0])).Concat(incoming).ToList(),
            branch, allowAutoSqueeze: false);
        var incomingIds = incoming.Select(u => u.ScheduleId).ToHashSet();
        var maxCookMinutes = incoming.Max(u => u.CookMinutes);

        var matchedPairs = combinedResolution.AutoMatchedPairs
            .Where(pair => incomingIds.Contains(pair.Belly.ScheduleId) && !pair.Host.IsIncoming)
            .ToList();
        var matchedPoles = combinedResolution.BellyPoles
            .Where(pole => pole.Members.Any(m => incomingIds.Contains(m.ScheduleId))
                           && pole.Members.Any(m => !m.IsIncoming))
            .ToList();

        var coveredIncomingIds = new HashSet<int>();
        foreach (var pair in matchedPairs)
            coveredIncomingIds.Add(pair.Belly.ScheduleId);
        foreach (var pole in matchedPoles)
        {
            foreach (var member in pole.Members.Where(m => incomingIds.Contains(m.ScheduleId)))
                coveredIncomingIds.Add(member.ScheduleId);
        }

        if (coveredIncomingIds.Count != incoming.Count)
            return default;

        var safeCapacity = Math.Max(1, branch.SafeBelliesPerPit);
        var existingPoleByMemberId = workload.Pairing.BellyPoles
            .SelectMany(pole => pole.Members.Select(member => (member.ScheduleId, Pole: pole)))
            .GroupBy(x => x.ScheduleId)
            .ToDictionary(g => g.Key, g => g.First().Pole);

        var sourceLabels = new List<string>();
        var salangTimes = new List<DateTime>();
        var windowStarts = new List<DateTime>();
        var windowEnds = new List<DateTime>();

        if (matchedPairs.Count > 0)
        {
            var distinctSizes = matchedPairs
                .Select(p => p.Host.Size)
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            if (matchedPairs.Count == 1)
            {
                sourceLabels.Add($"{matchedPairs[0].Host.Size} Tip");
            }
            else if (distinctSizes.Count == 1)
            {
                sourceLabels.Add($"{matchedPairs.Count}× {distinctSizes[0]} Tips");
            }
            else
            {
                sourceLabels.Add($"{matchedPairs.Count}× ≤M Tips");
            }

            foreach (var pair in matchedPairs)
            {
                salangTimes.Add(pair.Sync.SyncedSalangTime);
                var startAnchor = pair.Sync.MatchType == PiggybackMatchType.HostEarly
                    ? pair.Sync.SyncedSalangTime
                    : pair.Host.Start;
                windowStarts.Add(startAnchor.AddMinutes(maxCookMinutes + PackagingMinutes));
                windowEnds.Add(pair.Host.Start.AddMinutes(maxCookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes));
            }
        }

        foreach (var pole in matchedPoles)
        {
            var existingMembers = pole.Members.Where(m => !m.IsIncoming).ToList();
            var existingPole = existingMembers
                .Select(m => existingPoleByMemberId.GetValueOrDefault(m.ScheduleId))
                .FirstOrDefault(p => p is not null);
            var label = existingPole is not null && !string.IsNullOrWhiteSpace(existingPole.PoleLabel)
                ? $"{existingPole.PoleLabel} {existingMembers.Count}/{safeCapacity}"
                : $"Belly Pole {existingMembers.Count}/{safeCapacity}";
            sourceLabels.Add(label);

            var existingBaseSalang = existingPole?.SyncedSalangTime ?? existingMembers.Min(m => m.Start);
            var startAnchor = pole.SyncedSalangTime < existingBaseSalang ? pole.SyncedSalangTime : existingBaseSalang;
            salangTimes.Add(pole.SyncedSalangTime);
            windowStarts.Add(startAnchor.AddMinutes(maxCookMinutes + PackagingMinutes));
            windowEnds.Add(existingBaseSalang.AddMinutes(maxCookMinutes + PackagingMinutes + MaxEarlyBellySpreadMinutes));
        }

        var fitSalang = salangTimes.Min();
        var windowStart = windowStarts.Max();
        var windowEnd = windowEnds.Min();
        if (IsPeakWaveDay(incoming[0].KitchenDate))
        {
            var day = incoming[0].KitchenDate;
            var wave = PeakWaves(day, branch)[WaveIndex(day, incoming[0].WaveDeparture ?? departure)];
            var floorDeparture = EarliestSalang(branch, departure).AddMinutes(maxCookMinutes + PackagingMinutes);
            windowStart = new[] { windowStart, CeilingMinute(day.Add(wave.StartTime)), floorDeparture }.Max();
            windowEnd = new[] { windowEnd, day.Add(wave.EndTime) }.Min();
        }
        if (windowEnd < windowStart)
        {
            windowStart = departure;
            windowEnd = departure;
        }

        return new ZeroPitBellyFitResult(
            IsFit: true,
            SourceLabel: string.Join(" + ", sourceLabels.Distinct(StringComparer.OrdinalIgnoreCase)),
            SalangTime: fitSalang,
            DepartureWindowStart: windowStart,
            DepartureWindowEnd: windowEnd);
    }

    private static DateTime FinishRoasting(DateTime salang, int cookMinutes) =>
        salang.AddMinutes(Math.Max(0, cookMinutes));

    private async Task<Dictionary<int, (ItemCategory Category, ProductCookingProfile? Profile)>> LoadProductsAsync(
        IEnumerable<int> categoryIds, CancellationToken cancellationToken)
    {
        var ids = categoryIds.Distinct().ToList();
        return await (from category in context.ItemCategories.AsNoTracking()
                      where ids.Contains(category.Id)
                      join profile in context.ProductCookingProfiles.AsNoTracking()
                          on category.Id equals profile.ItemCategoryId into profiles
                      from profile in profiles.DefaultIfEmpty()
                      select new { category, profile })
            .ToDictionaryAsync(row => row.category.Id, row => (row.category, (ProductCookingProfile?)row.profile), cancellationToken);
    }

    private async Task<IReadOnlyList<AvailableSize>> LoadSizeCatalogAsync(CancellationToken cancellationToken)
    {
        var categories = await context.ItemCategories.AsNoTracking()
            .Where(category => category.IsActive && category.MinimumWeightKg > 0)
            .OrderBy(category => category.Id).ToListAsync(cancellationToken);
        return BuildSizeCatalog(categories);
    }

    private static IReadOnlyList<AvailableSize> BuildSizeCatalog(IReadOnlyList<ItemCategory> categories)
    {
        var bellies = categories.Where(category => SchedulingService.IsBellyCategory(category.Name)).ToList();
        var sizes = new List<AvailableSize>
        {
            new(SmallBellySizes, bellies.Where(category => category.MinimumWeightKg is >= 2 and <= 4).ToList()),
            new(LargeBellySize, bellies.Where(category => category.MinimumWeightKg == 5).ToList())
        };
        sizes.AddRange(WholeSizes.Select(size => new AvailableSize(size,
            categories.Where(category => SizeIs(category.Name, size)).ToList())));
        return sizes.Where(size => size.Variants.Count > 0).ToList();
    }

    private static List<SizeFit> EvaluateSizes(DateTime departure, DateOnly scheduleDate, KitchenWorkload workload, KitchenBranch branch,
        int limit, IReadOnlyList<AvailableSize> catalog, (DateTime Day, DateTime Departure)? peakWave = null)
    {
        var floor = EarliestSalang(branch, departure);
        var earliestTime = KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime);
        var unusedHostsOnDate = branch.AllowBellyPiggybackOnSmallMedium
            ? workload.Units.Where(u => !u.IsBelly && u.IsEligibleHost && u.ScheduleDate == scheduleDate
                && !workload.Pairing.ConsumedHostScheduleIds.Contains(u.ScheduleId)).ToList()
            : [];

        var fits = new List<SizeFit>();
        foreach (var size in catalog)
        {
            var variantFits = new List<(bool Fits, bool TooEarly, long SpareHosts)>();
            foreach (var variant in size.Variants)
            {
                var probeUnits = BuildUnitsFromQuantity(1, variant, workload.Profiles.GetValueOrDefault(variant.Id),
                    departure, scheduleDate, -10000);
                if (peakWave is { } wave)
                    probeUnits[0] = probeUnits[0] with { KitchenDate = wave.Day, WaveDeparture = wave.Departure };
                var tooEarly = probeUnits.Any(unit => unit.Start < floor);
                var canFit = !tooEarly && ProjectTimeline(workload.Units, probeUnits, branch).Projected <= limit;
                long spareHosts = 0;
                if (canFit && probeUnits[0].IsBelly && branch.AllowBellyPiggybackOnSmallMedium)
                {
                    var probe = probeUnits[0];
                    spareHosts = UnitsInIncomingWave(unusedHostsOnDate, probe).Count(host =>
                        KitchenPiggybackMatcher.EvaluateSteelPoleSync(host.Tahi, host.Start, probe.Start, probe.CookMinutes, earliestTime).IsValid);
                }
                variantFits.Add((canFit, tooEarly, spareHosts));
            }

            fits.Add(new(
                size.Label,
                variantFits.Any(v => v.TooEarly),
                variantFits.All(v => v.Fits),
                variantFits.Min(v => v.SpareHosts)));
        }
        return fits;
    }

    private static SlotAvailability GetSlotAvailability(DateTime day, KitchenBatchPreset batch, KitchenBranch branch,
        KitchenWorkload workload, IReadOnlyList<AvailableSize> catalog)
    {
        var departure = day.Add(batch.AnchorTime);
        var floor = EarliestSalang(branch, departure);
        var limit = BatchLimit(branch, batch);
        var fits = EvaluateSizes(departure, DateOnly.FromDateTime(day.Date), workload, branch, limit, catalog);
        var available = fits.Where(size => size.Fits).Select(size => size.Label).ToList();
        var legalWhole = fits.Where(size => SizeRank(size.Label) >= 0 && !size.IsEarly).ToList();
        var bookingStatus = available.Count == 0 ? "Full"
            : legalWhole.Count > 0 && legalWhole.All(size => size.Fits) ? "Open" : "Limited";
        var piggybackSlots = fits.Select(size => size.UnusedBellyHosts).DefaultIfEmpty(0).Max();
        if (IsPeakWaveDay(day))
        {
            var used = workload.PeakWavePits(day, batch.BatchCode);
            return new(bookingStatus, Math.Max(0, limit - used), used, departure,
                SummarizeFits(fits, available), available, piggybackSlots);
        }

        var legalStarts = catalog.SelectMany(size => size.Variants)
            .Select(category => SalangFor(departure, workload.Profiles.GetValueOrDefault(category.Id)))
            .Where(start => start >= floor);
        var cookFinish = departure.AddMinutes(-PackagingMinutes);
        var (peakTime, peakLoad) = TimedPeakLoad(workload.Timeline, legalStarts.DefaultIfEmpty(cookFinish).Min(),
            cookFinish, branch);
        var standardStarts = catalog.Where(size => size.Label is "M" or "L").SelectMany(size => size.Variants)
            .Select(category => SalangFor(departure, workload.Profiles.GetValueOrDefault(category.Id)))
            .Where(start => start >= floor).ToList();
        var freeForStandard = standardStarts.Count == 0 ? 0 : Math.Max(0,
            limit - PeakLoad(workload.Timeline, standardStarts.Min(), cookFinish, branch).Pits(branch));
        return new(bookingStatus, bookingStatus == "Full" ? 0 : freeForStandard, peakLoad.Pits(branch),
            peakTime, SummarizeFits(fits, available), available, piggybackSlots);
    }

    private static string SummarizeFits(List<SizeFit> sizes, List<string> available)
    {
        if (available.Count == 0)
            return "Full";
        if (available.Count == sizes.Count)
            return "All sizes fit";
        var whole = WholeSizes.Where(available.Contains).ToList();
        var bellies = available.Where(size => SizeRank(size) < 0).ToList();
        if (whole.Count == 0 && sizes.Where(size => size.Fits).All(size => size.UnusedBellyHosts > 0))
            return "Only piggyback Belly fits";

        var labels = bellies.Count == 2 ? new List<string> { "Belly" } : bellies;
        if (whole.Count >= 3 && SizeRank(whole[^1]) - SizeRank(whole[0]) == whole.Count - 1)
            labels.Add($"{whole[0]}–{whole[^1]}");
        else
            labels.AddRange(whole);
        return string.Join(", ", labels);
    }

    private static KitchenOpenWindow? BuildOpenWindow(DateTime salang, DateTime day, KitchenBranch branch,
        KitchenWorkload workload, IReadOnlyList<AvailableSize> catalog)
    {
        var free = branch.TotalPits - ActivePitsAt(workload.Timeline, salang, branch);
        if (free <= 0 || salang < EarliestSalang(branch, day))
            return null;

        var batches = workload.Batches(day, branch);
        var departuresBySize = new Dictionary<string, List<DateTime>>();
        foreach (var size in catalog)
        {
            var departures = new List<DateTime>();
            foreach (var category in size.Variants)
            {
                var profile = workload.Profiles.GetValueOrDefault(category.Id);
                var finish = FinishRoasting(salang, CookMinutesFor(profile));
                var departure = finish.AddMinutes(PackagingMinutes);
                var batch = FindBatch(batches, null, departure, allowClosest: true);
                var limit = batch is null ? branch.TotalPits : BatchLimit(branch, batch);
                if (departure.Date != day || (IsHalfDay(day) && finish > day.AddHours(12)) ||
                    PeakLoad(workload.Timeline, salang, finish, branch).Pits(branch) >= limit)
                    break;

                departures.Add(departure);
            }

            if (departures.Count == size.Variants.Count)
                departuresBySize.Add(size.Label, departures);
        }

        var guide = new List<KitchenBookableDeparture>();
        foreach (var (label, sizes) in DepartureGuideGroups)
        {
            var bookable = sizes.Where(departuresBySize.ContainsKey).ToList();
            if (bookable.Count == 0)
                continue;

            var departures = bookable.SelectMany(size => departuresBySize[size]).ToList();
            guide.Add(new(bookable.Count == sizes.Length ? label : string.Join(", ", bookable),
                departures.Min(), departures.Max()));
        }
        return guide.Count > 0 ? new(salang, free, guide) : null;
    }

    private static List<KitchenPitClearing> BuildPitClearings(IReadOnlyList<ResolvedRoast> timeline, DateTime day,
        KitchenBranch branch) =>
        timeline.Where(roast => roast.PitStart < roast.PitEnd && roast.PitEnd >= day && roast.PitEnd < day.AddDays(1))
            .GroupBy(roast => roast.PitEnd).OrderBy(group => group.Key)
            .Select(group => new KitchenPitClearing(group.Key, CombinedLoad(group).Pits(branch), HourlyRoasts(group)))
            .Where(clearing => clearing.PitsCleared > 0).ToList();

    private static (List<KitchenHourlyLoad> Hourly, List<KitchenHalfHourLoad> HalfHourly) BuildFireLoads(
        DateTime day, KitchenBranch branch, KitchenWorkload workload, IReadOnlyList<AvailableSize> catalog,
        IReadOnlyList<KitchenPitClearing> clearings, IReadOnlyList<KitchenOpenWindow> openings)
    {
        var timeline = workload.Timeline;
        var hourly = new List<KitchenHourlyLoad>();
        var halfHourly = new List<KitchenHalfHourLoad>();
        for (var hour = 3; hour <= 20; hour++)
        {
            var start = day.AddHours(hour);
            var end = start.AddHours(1);
            var middle = start.AddMinutes(30);
            var hourClearings = clearings.Where(clearing => clearing.CookFinishTime >= start && clearing.CookFinishTime < end).ToList();
            var (peakTime, peakLoad) = TimedPeakLoad(timeline, start, end, branch);
            var peak = peakLoad.Pits(branch);
            var endPits = CombinedLoad(timeline.Where(roast => roast.PitStart < end && roast.PitEnd >= end)).Pits(branch);
            var low = hourClearings.Where(clearing => clearing.CookFinishTime > peakTime)
                .Select(clearing => ActivePitsAt(timeline, clearing.CookFinishTime, branch))
                .DefaultIfEmpty(peak).Min();
            var dropsMidHour = peak >= branch.TotalPits - 2 && low < Math.Min(peak, branch.TotalPits);
            var first = Checkpoint(start);
            var second = Checkpoint(middle);
            var firstHalf = HalfHour(first);
            var secondHalf = HalfHour(second);
            halfHourly.Add(firstHalf);
            if (hour < 20)
                halfHourly.Add(secondHalf);

            hourly.Add(new(hour, ShortClock(start), peak, branch.TotalPits, FireStatus(peak, branch.TotalPits),
                ActiveRoasts(start, end), hourClearings, endPits, dropsMidHour, dropsMidHour ? low : null, [first, second],
                FindOpening(start, end) ?? firstHalf.OpenWindow ?? secondHalf.OpenWindow));

            KitchenHalfHourLoad HalfHour(KitchenFireCheckpoint checkpoint)
            {
                var time = checkpoint.Time;
                var until = time.AddMinutes(30);
                return new(time, checkpoint.ActivePits, checkpoint.FreePits, FireStatus(checkpoint.ActivePits, branch.TotalPits),
                    hourClearings.Where(clearing => clearing.CookFinishTime >= time && clearing.CookFinishTime < until)
                        .Sum(clearing => clearing.PitsCleared),
                    ActiveRoasts(time, until),
                    FindOpening(time, until) ?? BuildOpenWindow(time, day, branch, workload, catalog));
            }
        }
        return (hourly, halfHourly);

        KitchenOpenWindow? FindOpening(DateTime start, DateTime end) =>
            openings.FirstOrDefault(opening => opening.SalangTime >= start && opening.SalangTime < end);

        KitchenFireCheckpoint Checkpoint(DateTime time)
        {
            var active = ActivePitsAt(timeline, time, branch);
            return new(time, active, Math.Max(0, branch.TotalPits - active));
        }

        List<KitchenHourlyRoast> ActiveRoasts(DateTime start, DateTime end) =>
            HourlyRoasts(timeline.Where(roast => roast.PitStart < roast.PitEnd && roast.PitStart < end && roast.PitEnd > start));
    }

    private static string FireStatus(long used, int limit) => (limit - used) switch
    {
        < 0 => "over",
        0 => "atCap",
        <= 2 => "busy",
        _ => "open"
    };

    private static long ActivePitsAt(IReadOnlyList<ResolvedRoast> timeline, DateTime time, KitchenBranch branch) =>
        CombinedLoad(timeline.Where(roast => roast.PitStart <= time && roast.PitEnd > time)).Pits(branch);

    private static long PitsClearedAt(IReadOnlyList<ResolvedRoast> timeline, DateTime time, KitchenBranch branch)
        => CombinedLoad(timeline.Where(roast => roast.PitStart < time && roast.PitEnd == time)).Pits(branch);

    private static List<KitchenHourlyRoast> HourlyRoasts(IEnumerable<ResolvedRoast> entries)
    {
        var list = entries.ToList();
        var bellyGroups = list
            .Where(entry => entry.IsBellyPoleGroup)
            .GroupBy(entry => (entry.PoleLabel, entry.OrderReference, entry.CustomerName, entry.Size,
                entry.PitStart, entry.PitEnd, entry.Departure, entry.IsLockedPole, entry.IsSqueeze, entry.MemberSummary, entry.GroupKey))
            .Select(group => new KitchenHourlyRoast(
                group.Key.OrderReference,
                group.Key.CustomerName,
                group.Key.Size,
                group.Sum(entry => entry.Load.BellyPoleBellies),
                group.Key.PitStart,
                group.Key.PitEnd,
                group.Key.Departure,
                IsBellyPoleGroup: true,
                PoleLabel: group.Key.PoleLabel,
                IsLockedPole: group.Key.IsLockedPole,
                IsSqueeze: group.Key.IsSqueeze,
                MemberSummary: group.Key.MemberSummary, GroupKey: group.Key.GroupKey));

        var individual = list
            .Where(entry => !entry.IsBellyPoleGroup)
            .GroupBy(entry => (entry.OrderId, entry.OrderReference, entry.CustomerName,
                entry.Size, entry.PitStart, entry.PitEnd, entry.Departure))
            .Select(group => new KitchenHourlyRoast(group.Key.OrderReference, group.Key.CustomerName, group.Key.Size,
                group.Sum(entry => entry.Load.Whole + entry.Load.TotalBellies), group.Key.PitStart, group.Key.PitEnd,
                group.Key.Departure));

        return bellyGroups
            .Concat(individual)
            .OrderBy(roast => roast.SalangTime)
            .ThenBy(roast => roast.IsBellyPoleGroup ? 0 : 1)
            .ThenBy(roast => roast.PoleLabel ?? roast.OrderReference)
            .ThenBy(roast => roast.Size)
            .ToList();
    }

    private async Task<(Order? Order, HashSet<int> PoleAutoManualScheduleIds, Dictionary<int, DateTime> BellyGroupOriginalSalangs)> LoadPreviousOrderAsync(
        int? orderId, CancellationToken cancellationToken)
    {
        if (!orderId.HasValue)
            return (null, [], []);

        var order = await WithSchedules(context.Orders.AsNoTracking())
            .FirstOrDefaultAsync(order => order.Id == orderId && !order.IsDraft && !order.IsCancelled,
                cancellationToken);
        if (order is null)
            return (null, [], []);

        var poleAutoManualScheduleIds = await context.PiggybackPoleLinks
            .AsNoTracking()
            .Where(link => link.HostOrderId == orderId && link.MatchType == "HostEarly" && !link.OriginalHostIsManualOverride && link.HostScheduleId.HasValue)
            .Select(link => link.HostScheduleId!.Value)
            .ToHashSetAsync(cancellationToken);

        var bellyGroupOriginalSalangs = await context.BellyPoleGroupMembers
            .AsNoTracking()
            .Where(member => member.BellyOrderId == orderId && member.BellyScheduleId.HasValue && member.OriginalBellySalangTime.HasValue)
            .ToDictionaryAsync(member => member.BellyScheduleId!.Value, member => member.OriginalBellySalangTime!.Value, cancellationToken);

        return (order, poleAutoManualScheduleIds, bellyGroupOriginalSalangs);
    }

    private static IQueryable<Order> WithSchedules(IQueryable<Order> orders) =>
        orders.Include(order => order.OrderItems).ThenInclude(item => item.ItemCategory)
            .Include(order => order.OrderItems).ThenInclude(item => item.FulfilledItemCategory)
            .Include(order => order.OrderItems).ThenInclude(item => item.OrderItemSchedules).AsSplitQuery();

    private static List<RoastUnit> BuildIncomingUnits(
        IReadOnlyList<KitchenCapacityItem> items,
        Dictionary<int, (ItemCategory Category, ProductCookingProfile? Profile)> products,
        Order? previous,
        HashSet<int> poleAutoManualScheduleIds,
        Dictionary<int, DateTime> bellyGroupOriginalSalangs,
        DateTime target,
        DateTime departure,
        bool peakOvenEnabled)
    {
        var units = new List<RoastUnit>();
        var available = previous?.OrderItems.ToList() ?? [];
        var scheduleDate = DateOnly.FromDateTime(target.Date);
        var syntheticId = -100000;
        var wholeOrderIndex = 0;
        var bellyOrderIndex = 0;

        foreach (var item in items)
        {
            var id = CategoryId(item);
            if (!products.TryGetValue(id, out var product))
                throw new ArgumentException($"Item category {id} is unavailable.");
            if (product.Category.MinimumWeightKg <= 0 || item.Quantity <= 0)
                continue;

            var existing = item.OrderItemId == 0 ? null : available.FirstOrDefault(candidate =>
                item.OrderItemId.HasValue ? item.OrderItemId == candidate.Id : item.ItemCategoryId == candidate.ItemCategoryId);
            if (existing is not null)
                available.Remove(existing);

            var isBelly = SchedulingService.IsBellyCategory(product.Category.Name);
            var isEligibleHost = !isBelly && KitchenPiggybackMatcher.IsEligibleHostSize(product.Category.Name);
            var cookMinutes = CookMinutesFor(product.Profile);
            var tahiMinutes = product.Profile?.TahiDurationMinutes ?? (isBelly ? 30 : 60);
            var computed = SalangFor(departure, product.Profile);

            var stationByIndex = (existing?.OrderItemSchedules ?? [])
                .Where(schedule => schedule.CookingStationOverride != null)
                .ToDictionary(schedule => schedule.UnitIndex, schedule => schedule.CookingStationOverride);
            var manualByIndex = (existing?.OrderItemSchedules ?? [])
                .Where(s => s.IsManualOverride && !poleAutoManualScheduleIds.Contains(s.Id)
                    && s.SalangStartTime != default && s.UnitIndex >= 1)
                .ToDictionary(s => s.UnitIndex);

            for (var unitIdx = 1; unitIdx <= item.Quantity; unitIdx++)
            {
                var orderUnitIdx = isBelly ? ++bellyOrderIndex : ++wholeOrderIndex;
                manualByIndex.TryGetValue(unitIdx, out var manualSchedule);
                DateTime? savedStart = null;
                if (manualSchedule != null)
                {
                    var baseSalang = bellyGroupOriginalSalangs.TryGetValue(manualSchedule.Id, out var origSalang)
                        ? origSalang
                        : manualSchedule.SalangStartTime;
                    savedStart = baseSalang + (target.Date - manualSchedule.TargetDeliveryTime.Date);
                }
                var resolvedStart = ResolveStart(savedStart, departure, computed, cookMinutes);
                var tahi = resolvedStart.AddMinutes(-tahiMinutes);
                units.Add(new RoastUnit(
                    syntheticId--,
                    peakOvenEnabled ? previous?.Id ?? int.MaxValue : 0,
                    string.Empty,
                    string.Empty,
                    existing?.Id ?? (peakOvenEnabled ? int.MaxValue : 0),
                    unitIdx,
                    orderUnitIdx,
                    scheduleDate,
                    departure.Date,
                    null,
                    product.Category.Name,
                    product.Category.MinimumWeightKg,
                    cookMinutes,
                    isBelly,
                    isEligibleHost,
                    tahi,
                    resolvedStart,
                    computed,
                    departure,
                    savedStart,
                    IsIncoming: true, CookingStationOverride: stationByIndex.GetValueOrDefault(unitIdx), OvenManualSalang: savedStart));
            }
        }
        return units;
    }

    private static List<RoastUnit> BuildUnitsFromQuantity(
        int quantity, ItemCategory category, ProductCookingProfile? profile,
        DateTime departure, DateOnly scheduleDate, int startingSyntheticId)
    {
        var isBelly = SchedulingService.IsBellyCategory(category.Name);
        var isEligibleHost = !isBelly && KitchenPiggybackMatcher.IsEligibleHostSize(category.Name);
        var cookMinutes = CookMinutesFor(profile);
        var tahiMinutes = profile?.TahiDurationMinutes ?? (isBelly ? 30 : 60);
        var computed = SalangFor(departure, profile);
        var list = new List<RoastUnit>(quantity);
        for (var idx = 1; idx <= quantity; idx++)
        {
            list.Add(new RoastUnit(
                startingSyntheticId - idx,
                0,
                string.Empty,
                string.Empty,
                0,
                idx,
                idx,
                scheduleDate,
                departure.Date,
                null,
                category.Name,
                category.MinimumWeightKg,
                cookMinutes,
                isBelly,
                isEligibleHost,
                computed.AddMinutes(-tahiMinutes),
                computed,
                computed,
                departure,
                IsIncoming: true));
        }
        return list;
    }

    private static int CookMinutesFor(ProductCookingProfile? profile) => profile?.SalangDurationMinutes ?? 180;

    internal static bool IsPeakOvenBelly(ItemCategory category) =>
        SchedulingService.IsBellyCategory(category.Name) && category.MinimumWeightKg is >= 2 and <= 5;

    private static DateTime SalangFor(DateTime departure, ProductCookingProfile? profile) =>
        departure.AddMinutes(-PackagingMinutes - CookMinutesFor(profile));

    private static DateTime? EarliestStart(IReadOnlyList<RoastUnit> units) =>
        units.Count == 0 ? null : units.Min(unit => unit.Start);

    private static DateTime EarliestSalang(KitchenBranch branch, DateTime departure) =>
        departure.Date.Add(KitchenPiggybackMatcher.ParseEarliestSalangTime(branch.EarliestSalangTime));

    public static DateTime ResolveStart(DateTime? start, DateTime departure, DateTime fallback, int cookMinutes = 180)
    {
        if (!start.HasValue)
            return fallback;

        var maxDurationMinutes = Math.Min(480, Math.Max(60, cookMinutes) + 120);
        var candidate = start.Value > departure && start.Value.Date == departure.Date
            ? start.Value.AddDays(-1)
            : start.Value;
        var spanMinutes = (departure - candidate).TotalMinutes;

        if (spanMinutes <= 0 || spanMinutes > maxDurationMinutes)
            return fallback;

        return candidate;
    }

    private static int CategoryId(KitchenCapacityItem item) => item.FulfilledItemCategoryId ?? item.ItemCategoryId;

    private static bool SizeIs(string size, string canonicalSize) =>
        string.Equals(size.Trim(), canonicalSize, StringComparison.OrdinalIgnoreCase);

    private static int SizeRank(string size) => Array.FindIndex(WholeSizes, candidate => SizeIs(size, candidate));

    private static bool IsHeavyweight(RoastUnit unit) => !unit.IsBelly && SizeRank(unit.Size) >= 7;

    private static DateTime KitchenDate(DateTime target, DateTime departure, FulfillmentType fulfillment) =>
        OrderService.IsPriorDayDeparture(target, departure, fulfillment) ? departure.Date : target.Date;

    private static bool IsHalfDay(DateTime date) => date.Month == 12 && date.Day == 25;

    private static bool IsPeakRecommenderDay(DateTime date) =>
        ModeFor(date) == PeakHoliday || date.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday;

    internal static bool IsPeakWaveDay(DateTime date) => KitchenPiggybackMatcher.IsPeakWaveDay(date);

    private static DateTime BookingKitchenDate(DateTime target, DateTime? requestedDeparture, DateTime departure,
        FulfillmentType fulfillment)
    {
        var day = KitchenDate(target, departure, fulfillment);
        return !requestedDeparture.HasValue && (IsPeakWaveDay(target) || IsPeakWaveDay(day)) ? target.Date : day;
    }

    private static string ModeFor(DateTime date) => IsPeakWaveDay(date)
        ? PeakHoliday : date.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday ? Weekend : Standard;

    internal static (DateTime Day, int Index)? PeakWaveFor(DateTime? target, DateTime? departure, FulfillmentType fulfillment)
    {
        if (!target.HasValue) return null;
        var day = BookingKitchenDate(target.Value, departure, OrderService.ResolveDepartureTime(target.Value, departure, fulfillment), fulfillment);
        return IsPeakWaveDay(day) ? (day, WaveIndex(day, departure ?? target.Value)) : null;
    }

    private static int WaveIndex(DateTime day, DateTime departure) =>
        KitchenPiggybackMatcher.ResolvePeakWave(departure.TimeOfDay, IsHalfDay(day)).Index;

    private static (DateTime Day, int Index)? UnitWave(RoastUnit unit) => IsPeakWaveDay(unit.KitchenDate)
        ? (unit.KitchenDate, WaveIndex(unit.KitchenDate, unit.WaveDeparture ?? unit.Departure)) : null;

    private static string? UnitWaveCode(RoastUnit unit) => IsPeakWaveDay(unit.KitchenDate)
        ? KitchenPiggybackMatcher.ResolvePeakWave((unit.WaveDeparture ?? unit.Departure).TimeOfDay, IsHalfDay(unit.KitchenDate)).Code
        : null;

    private static List<KitchenBatchPreset> PeakWaves(DateTime day, KitchenBranch branch) =>
        KitchenPiggybackMatcher.PeakDepartureWaves(IsHalfDay(day)).Select(wave => new KitchenBatchPreset
        {
            BranchCode = branch.Code,
            ScheduleType = PeakHoliday,
            BatchCode = wave.Code,
            AnchorTime = TimeSpan.FromHours(wave.AnchorHour),
            Label = ShortClock(day.AddHours(wave.AnchorHour)),
            StartTime = TimeSpan.FromHours(wave.StartHour),
            EndTime = TimeSpan.FromHours(wave.EndHour).Subtract(TimeSpan.FromTicks(1)),
            MaxPits = branch.TotalPits,
            SortOrder = wave.Index + 1
        }).ToList();

    private static string? PeakDepartureRangeLabel(DateTime day, KitchenBatchPreset? batch) =>
        batch?.ScheduleType == PeakHoliday
            ? KitchenPiggybackMatcher.PeakDepartureWaves(IsHalfDay(day))[batch.SortOrder - 1].RangeLabel
            : null;

    private static IReadOnlyList<RoastUnit> UnitsInIncomingWave(IReadOnlyList<RoastUnit> units, RoastUnit incoming)
    {
        var wave = UnitWave(incoming);
        return wave.HasValue ? units.Where(unit => UnitWave(unit) == wave).ToList() : units;
    }

    private static IReadOnlyList<RoastUnit> IncludeLockedPartners(IReadOnlyList<RoastUnit> all, IReadOnlyList<RoastUnit> selected)
    {
        if (ReferenceEquals(all, selected))
            return all;

        var links = selected.Where(unit => unit.LockedLink != null).Select(unit => unit.LockedLink!.Id).ToHashSet();
        var groups = selected.Where(unit => unit.LockedBellyGroup != null).Select(unit => unit.LockedBellyGroup!.Id).ToHashSet();
        if (links.Count == 0 && groups.Count == 0)
            return selected;

        var selectedIds = selected.Select(unit => unit.ScheduleId).ToHashSet();
        return all.Where(unit => selectedIds.Contains(unit.ScheduleId) ||
            (unit.LockedLink != null && links.Contains(unit.LockedLink.Id)) ||
            (unit.LockedBellyGroup != null && groups.Contains(unit.LockedBellyGroup.Id))).ToList();
    }

    private static KitchenBatchPreset? FindBatch(IReadOnlyList<KitchenBatchPreset> batches, string? code, DateTime departure,
        bool allowClosest = false)
    {
        if (batches.Count > 0 && batches[0].ScheduleType == PeakHoliday)
            return batches[KitchenPiggybackMatcher.ResolvePeakWave(departure.TimeOfDay, batches.Count == 4).Index];

        var minute = new TimeSpan(departure.Hour, departure.Minute, 0);
        return batches.FirstOrDefault(batch => string.Equals(batch.BatchCode, code?.Trim(), StringComparison.OrdinalIgnoreCase))
               ?? batches.FirstOrDefault(batch => batch.StartTime <= minute && minute <= batch.EndTime)
               ?? (allowClosest ? batches.MinBy(batch => (batch.AnchorTime - minute).Duration()) : null);
    }

    private static int BatchLimit(KitchenBranch branch, KitchenBatchPreset batch) => Math.Min(branch.TotalPits, batch.MaxPits);

    private static RoastLoad CombinedLoad(IEnumerable<ResolvedRoast> roasts) =>
        roasts.Aggregate(new RoastLoad(), (total, roast) => total + roast.Load);

    private static RoastLoad PeakWaveLoad(IReadOnlyList<RoastUnit> units, PairingResolution pairing)
    {
        var ids = units.Select(unit => unit.ScheduleId).ToHashSet();
        // Cross-wave locked poles count 1 pit in the Host's (or lead member's) wave and 0 extra pits in the partner's wave.
        return new(
            units.LongCount(unit => !unit.IsBelly),
            units.LongCount(unit => pairing.PairedBellyScheduleIds.Contains(unit.ScheduleId)),
            pairing.BellyPoles.LongCount(pole => pole.Members.Count > 0 && ids.Contains(pole.Members[0].ScheduleId)),
            units.LongCount(unit => pairing.BellyPoleBellyScheduleIds.Contains(unit.ScheduleId)),
            pairing.StandaloneBellies.LongCount(unit => ids.Contains(unit.ScheduleId)));
    }

    private static long PeakWavePitCount(IReadOnlyList<RoastUnit> units, PairingResolution pairing) =>
        PeakWaveLoad(units, pairing).PitsUsed;

    private static KitchenCapacityLoad MakeLoad(DateTime day, BatchWindow window, IEnumerable<BatchWindow> laterBatches,
        KitchenBranch branch, KitchenWorkload workload, Dictionary<int, int> priorities, SlotAvailability availability,
        KitchenNextOpenWave? nextOpenWave)
    {
        var batch = window.Preset;
        var limit = BatchLimit(branch, batch);
        var batchOrderIds = window.Orders.Select(o => o.Id).ToHashSet();

        var wholeCount = window.Units.LongCount(u => !u.IsBelly);
        var bellyCount = window.Units.LongCount(u => u.IsBelly);
        var piggybackedBellies = window.Units.LongCount(u => u.IsBelly && workload.Pairing.PairedBellyScheduleIds.Contains(u.ScheduleId));
        var overflowBellies = bellyCount - piggybackedBellies;
        var standaloneIds = workload.Pairing.StandaloneBellies.Select(b => b.ScheduleId).ToHashSet();
        var batchBellyPoleCount = workload.Pairing.BellyPoles.LongCount(pole => batchOrderIds.Contains(pole.Members[0].OrderId));
        var batchStandaloneCount = window.Units.LongCount(u => u.IsBelly && standaloneIds.Contains(u.ScheduleId));
        var used = batch.ScheduleType == PeakHoliday ? PeakWavePitCount(window.Units, workload.Pairing)
            : wholeCount + batchBellyPoleCount + batchStandaloneCount;

        var ovenEnabled = batch.ScheduleType == PeakHoliday && branch.PeakOvenEnabled;
        var ovenItems = ovenEnabled ? window.Units.Select(unit => workload.Pairing.OvenBellies.GetValueOrDefault(unit.ScheduleId))
            .OfType<RoastUnit>().OrderBy(unit => unit.Start).ThenBy(unit => unit.OrderItemId).ThenBy(unit => unit.UnitIndex)
            .Select(unit => new KitchenCapacityBreakdownItem(unit.OrderId, unit.OrderReference, unit.CustomerName,
                unit.Size, 1, unit.Start, unit.Departure, batch.BatchCode, batch.Label,
                CookFinishTime: FinishRoasting(unit.Start, unit.CookMinutes), ScheduleId: unit.ScheduleId)).ToList() : null;
        var ovenUsed = ovenItems?.Count ?? 0;
        var direct = Breakdown(window, unit => !workload.Pairing.OvenBellies.ContainsKey(unit.ScheduleId));

        var lockedPoleItems = workload.Pairing.LockedPairs
            .Where(pair => batchOrderIds.Contains(pair.Host.OrderId) || batchOrderIds.Contains(pair.Belly.OrderId))
            .Select(pair =>
            {
                var hostPriority = priorities.GetValueOrDefault(pair.Host.ScheduleId);
                var bellyPriority = priorities.GetValueOrDefault(pair.Belly.ScheduleId);
                return new KitchenCapacityBreakdownItem(
                    pair.Belly.OrderId,
                    pair.Belly.OrderReference,
                    pair.Belly.CustomerName,
                    pair.Belly.Size,
                    1,
                    pair.Link.SyncedSalangTime,
                    pair.Host.Departure,
                    batch.BatchCode,
                    batch.Label,
                    new SuggestedPiggybackHost(
                        $"P{hostPriority}",
                        pair.Host.Size,
                        pair.Link.SyncedSalangTime,
                        pair.Host.OrderReference,
                        pair.Host.CustomerName,
                        pair.Link.MatchType,
                        pair.Link.HostShiftMinutes,
                        pair.Link.SyncedSalangTime,
                        pair.Link.BellyPullOffTime),
                    IsLocked: true,
                    PoleLabel: pair.DisplayLabel ?? pair.Link.PoleLabel,
                    GroupKey: pair.GroupKey,
                    BellyPullOffTime: pair.Link.BellyPullOffTime,
                    MatchType: pair.Link.MatchType,
                    HostShiftMinutes: pair.Link.HostShiftMinutes,
                    BellyShiftMinutes: pair.Link.BellyShiftMinutes,
                    BellyPriorityLabel: $"P{bellyPriority}");
            })
            .ToList();

        var suggestedItems = workload.Pairing.AutoMatchedPairs
            .Where(pair => batchOrderIds.Contains(pair.Belly.OrderId))
            .Select(pair =>
            {
                var hostPriority = priorities.GetValueOrDefault(pair.Host.ScheduleId);
                var bellyPriority = priorities.GetValueOrDefault(pair.Belly.ScheduleId);
                var matchType = pair.Sync.MatchType == PiggybackMatchType.HostExact ? "HostExact" : "HostEarly";
                return new KitchenCapacityBreakdownItem(
                    pair.Belly.OrderId,
                    pair.Belly.OrderReference,
                    pair.Belly.CustomerName,
                    pair.Belly.Size,
                    1,
                    pair.Belly.Start,
                    pair.Belly.Departure,
                    batch.BatchCode,
                    batch.Label,
                    new SuggestedPiggybackHost(
                        $"P{hostPriority}",
                        pair.Host.Size,
                        pair.Host.Start,
                        pair.Host.OrderReference,
                        pair.Host.CustomerName,
                        matchType,
                        pair.Sync.MatchType == PiggybackMatchType.HostExact ? pair.Sync.BellyShiftMinutes : pair.Sync.HostShiftMinutes,
                        pair.Sync.SyncedSalangTime,
                        pair.Sync.BellyPullOffTime),
                    IsLocked: false,
                    MatchType: matchType,
                    HostShiftMinutes: pair.Sync.HostShiftMinutes,
                    BellyShiftMinutes: pair.Sync.BellyShiftMinutes,
                    BellyPriorityLabel: $"P{bellyPriority}");
            })
            .ToList();

        var standaloneItems = workload.Pairing.StandaloneBellies
            .Where(belly => batchOrderIds.Contains(belly.OrderId))
            .Select(belly => new KitchenCapacityBreakdownItem(
                belly.OrderId,
                belly.OrderReference,
                belly.CustomerName,
                belly.Size,
                1,
                belly.Start,
                belly.Departure,
                batch.BatchCode,
                batch.Label,
                BellyPriorityLabel: $"P{priorities.GetValueOrDefault(belly.ScheduleId)}",
                IsExplicitStandalone: belly.IsExplicitStandalone, CookFinishTime: belly.CookFinish))
            .ToList();

        var bellyPoleItems = workload.Pairing.BellyPoles
            .Where(pole => pole.Members.Any(m => batchOrderIds.Contains(m.OrderId)))
            .Select(pole =>
            {
                var first = pole.Members[0];
                var memberSummary = string.Join(" · ", pole.Members.Select(m =>
                    $"P{priorities.GetValueOrDefault(m.ScheduleId)} {m.Size} (#{m.OrderReference} {m.CustomerName})"));
                var orderRefsSummary = string.Join(" + ", pole.Members.Select(m => $"#{m.OrderReference}").Distinct());
                return new KitchenCapacityBreakdownItem(
                    first.OrderId,
                    orderRefsSummary,
                    $"{pole.Members.Count} Bellies",
                    string.Join(" + ", pole.Members.Select(m => m.Size).Distinct()),
                    pole.Members.Count,
                    pole.SyncedSalangTime,
                    pole.Members.Max(member => member.Departure),
                    batch.BatchCode,
                    batch.Label,
                    IsLocked: pole.IsLocked,
                    PoleLabel: pole.PoleLabel,
                    BellyPriorityLabel: string.Join(", ", pole.Members.Select(m => $"P{priorities.GetValueOrDefault(m.ScheduleId)}")),
                    IsAutoGrouped: !pole.IsLocked,
                    IsSqueeze: pole.IsSqueeze,
                    MemberCount: pole.Members.Count,
                    SafeCapacity: branch.SafeBelliesPerPit,
                    GroupSummary: memberSummary,
                    CookFinishTime: pole.PitEnd, GroupKey: pole.GroupKey);
            })
            .ToList();

        bool SpillsOver(RoastUnit unit) => IsHeavyweight(unit) && Overlaps(unit, window);
        var later = laterBatches.ToList();
        var spilloverUnits = later.SelectMany(other => other.Units).Where(SpillsOver).ToList();
        var spillover = later.SelectMany(other => Breakdown(other, SpillsOver)).ToList();
        var spilloverPits = spilloverUnits
            .Select(unit => RoastOnFire(unit, unit.Start, unit.CookFinish, new(1, 0, 0, 0, 0)))
            .ToList();
        var spilloverPeak = PeakLoad(spilloverPits, window.Start, window.End, branch).Whole;

        return new(batch.BatchCode, batch.Label, batch.StartTime, batch.EndTime, batch.AnchorTime,
            used, limit, wholeCount, bellyCount, Math.Max(0, limit - used), Status(used, limit),
            piggybackedBellies, overflowBellies - ovenUsed, spilloverPeak, direct, suggestedItems, spillover,
            availability.Status, availability.PitsFree, availability.PeakPits, ShortClock(availability.PeakTime),
            availability.FitsSummary, availability.FittingSizes, availability.PiggybackBellySlotsFree,
            lockedPoleItems, standaloneItems, bellyPoleItems, nextOpenWave,
            DepartureRangeLabel: PeakDepartureRangeLabel(day, batch), PeakOvenEnabled: ovenEnabled,
            OvenUsedBellies: ovenUsed, OvenCapacityBellies: ovenEnabled ? branch.PeakOvenBellyCapacity : 0,
            OvenRemainingBellies: ovenEnabled ? Math.Max(0, branch.PeakOvenBellyCapacity - ovenUsed) : 0, OvenItems: ovenItems);
    }

    private static List<KitchenCapacityBreakdownItem> Breakdown(BatchWindow window, Func<RoastUnit, bool> include) =>
        window.Orders.OrderBy(order => order.Departure).ThenBy(order => order.Id)
            .SelectMany(order => order.Units.Where(include)
                .GroupBy(unit => (unit.Size, unit.Start, unit.CookFinish, unit.Departure))
                .Select(group => new KitchenCapacityBreakdownItem(order.Id, order.Reference, order.CustomerName,
                    group.Key.Size, group.Count(), group.Key.Start,
                    group.Key.Departure, window.Preset.BatchCode, window.Preset.Label, CookFinishTime: group.Key.CookFinish)))
            .ToList();

    private static bool Overlaps(RoastUnit unit, BatchWindow window) =>
        unit.Start < unit.CookFinish && unit.Start < window.End && unit.CookFinish > window.Start;

    private async Task<List<KitchenCrossBatchCollision>> CrossBatchCollisionsAsync(IReadOnlyList<BatchWindow> windows,
        KitchenBatchPreset incomingBatch, IReadOnlyList<RoastUnit> incoming, DateTime departure, KitchenBranch branch,
        KitchenWorkload workload, CancellationToken cancellationToken)
    {
        var overlaps = windows.TakeWhile(window => window.Preset.Id != incomingBatch.Id)
            .Select(window => (Window: window, Units: incoming.Where(unit => Overlaps(unit, window)).ToList()))
            .Where(overlap => overlap.Units.Count > 0).ToList();
        if (overlaps.Count == 0)
            return [];

        var catalog = await context.ItemCategories.AsNoTracking()
            .Where(category => category.IsActive && category.MinimumWeightKg > 0)
            .OrderBy(category => category.MinimumWeightKg).ToListAsync(cancellationToken);
        var results = new List<KitchenCrossBatchCollision>();
        foreach (var (window, units) in overlaps)
        {
            var (current, _, projected, _, _) = ProjectTimeline(workload.Units, units, branch, window.Start, window.End);
            var overlapMinutes = units.Max(unit =>
            {
                var start = unit.Start > window.Start ? unit.Start : window.Start;
                var end = unit.CookFinish < window.End ? unit.CookFinish : window.End;
                return (int)Math.Ceiling((end - start).TotalMinutes);
            });
            var largest = units.Max(unit => unit.MinimumWeightKg);
            var fits = catalog.Where(category => category.MinimumWeightKg < largest &&
                SalangFor(departure, workload.Profiles.GetValueOrDefault(category.Id)) >= window.End).ToList();
            var groupedBellies = fits.Where(category => SchedulingService.IsBellyCategory(category.Name) &&
                category.MinimumWeightKg is 2 or 3 or 4 or 5).ToList();
            var fitSizes = fits.Select(category => category.Name).ToList();
            if (groupedBellies.Select(category => category.MinimumWeightKg).Distinct().Count() == 4)
            {
                fitSizes.RemoveAll(size => groupedBellies.Any(category => category.Name == size));
                fitSizes.Insert(0, "Belly 2–5kg");
            }
            results.Add(new(window.Preset.BatchCode, window.Preset.Label, overlapMinutes, units.Min(unit => unit.Start),
                current, projected, BatchLimit(branch, window.Preset), fitSizes,
                units.Select(unit => unit.Size).Distinct(StringComparer.OrdinalIgnoreCase).ToList()));
        }
        return results;
    }

    private static string Status(long used, int limit) => (limit - used) switch
    {
        < 0 => "Overbooked",
        0 => "Full",
        1 => "LastSlot",
        _ => "Open"
    };

    private static RoastLoad PeakLoad(IReadOnlyList<ResolvedRoast> roasts, DateTime start, DateTime end, KitchenBranch branch) =>
        TimedPeakLoad(roasts, start, end, branch).Load;

    private static (DateTime Time, RoastLoad Load) TimedPeakLoad(IReadOnlyList<ResolvedRoast> roasts, DateTime start, DateTime end,
        KitchenBranch branch)
    {
        var changes = new SortedDictionary<DateTime, (RoastLoad Existing, RoastLoad Combined, RoastLoad Squeezed)>();
        AddChanges(changes, roasts, start, end, slot: 0);
        var peakTime = start;
        var peak = new RoastLoad();
        var current = new RoastLoad();
        foreach (var (time, change) in changes)
        {
            current += change.Existing;
            if (current.Pits(branch) > peak.Pits(branch))
            {
                peak = current;
                peakTime = time;
            }
        }
        return (peakTime, peak);
    }

    private static (long Current, long Incoming, long Projected, long Squeezed, RoastLoad ProjectedLoad) ProjectTimeline(
        IReadOnlyList<RoastUnit> existingUnits, IReadOnlyList<RoastUnit> incomingUnits, KitchenBranch branch,
        DateTime? windowStart = null, DateTime? windowEnd = null, PairingResolution? projectedPairing = null)
    {
        if (incomingUnits.Count == 0)
            return (0, 0, 0, 0, default);

        var waveUnits = UnitsInIncomingWave(existingUnits, incomingUnits[0]);
        var existingWithLocks = branch.PeakOvenEnabled && UnitWave(incomingUnits[0]).HasValue
            ? existingUnits : IncludeLockedPartners(existingUnits, waveUnits);
        var existingPairing = ResolvePairings(existingWithLocks, branch);
        var incomingPairing = ResolvePairings(incomingUnits, branch);
        var combinedUnits = existingWithLocks.Concat(incomingUnits).ToList();
        var combinedPairing = projectedPairing ?? ResolvePairings(combinedUnits, branch);
        var squeezedPairing = branch.MaxSqueezeBelliesPerPit > branch.SafeBelliesPerPit
            ? ResolvePairings(combinedUnits, branch, allowAutoSqueeze: true)
            : combinedPairing;
        if (UnitWave(incomingUnits[0]).HasValue)
        {
            var projectedUnits = waveUnits.Concat(incomingUnits).ToList();
            var waveLoad = PeakWaveLoad(projectedUnits, combinedPairing);
            var currentWavePits = PeakWavePitCount(waveUnits, existingPairing);
            var incomingWavePits = PeakWavePitCount(incomingUnits, incomingPairing);
            var squeezedWavePits = PeakWavePitCount(projectedUnits, squeezedPairing);
            // An all-whole cart needs free charcoal pits even if changing the roster could displace existing bellies.
            var wholeOnlyMinimum = branch.PeakOvenEnabled && incomingUnits.All(unit => !unit.IsBelly)
                ? currentWavePits + incomingWavePits : 0;
            return (currentWavePits, incomingWavePits, Math.Max(waveLoad.PitsUsed, wholeOnlyMinimum),
                Math.Max(squeezedWavePits, wholeOnlyMinimum), waveLoad);
        }

        var existingResolved = existingPairing.Timeline;
        var incomingResolved = incomingPairing.Timeline;
        var combinedResolved = combinedPairing.Timeline;
        var squeezedResolved = squeezedPairing.Timeline;

        var incomingFireWindows = incomingResolved.Concat(combinedResolved.Where(roast => roast.IncludesIncoming))
            .Concat(squeezedResolved.Where(roast => roast.IncludesIncoming)).ToList();
        var start = windowStart ?? incomingFireWindows.Min(roast => roast.PitStart);
        var end = windowEnd ?? incomingFireWindows.Max(roast => roast.PitEnd);

        var changes = new SortedDictionary<DateTime, (RoastLoad Existing, RoastLoad Combined, RoastLoad Squeezed)>();
        AddChanges(changes, existingResolved, start, end, slot: 0);
        AddChanges(changes, combinedResolved, start, end, slot: 1);
        AddChanges(changes, squeezedResolved, start, end, slot: 2);

        var existingLoad = new RoastLoad();
        var combinedLoad = new RoastLoad();
        var squeezedLoad = new RoastLoad();
        var projectedLoad = new RoastLoad();
        long current = 0, projected = 0, squeezed = 0;

        foreach (var change in changes.Values)
        {
            existingLoad += change.Existing;
            combinedLoad += change.Combined;
            squeezedLoad += change.Squeezed;
            current = Math.Max(current, existingLoad.Pits(branch));
            var pits = combinedLoad.Pits(branch);
            if (pits > projected || (pits == projected && combinedLoad.TotalBellies > projectedLoad.TotalBellies))
            {
                projected = pits;
                projectedLoad = combinedLoad;
            }
            squeezed = Math.Max(squeezed, squeezedLoad.Pits(branch, squeeze: true));
        }

        var added = PeakLoad(incomingResolved, start, end, branch).Pits(branch);
        return (current, added, projected, squeezed, projectedLoad);
    }

    private static void AddChanges(
        SortedDictionary<DateTime, (RoastLoad Existing, RoastLoad Combined, RoastLoad Squeezed)> changes,
        IReadOnlyList<ResolvedRoast> roasts, DateTime start, DateTime end, int slot)
    {
        foreach (var roast in roasts)
        {
            var clippedStart = roast.PitStart > start ? roast.PitStart : start;
            var clippedEnd = roast.PitEnd < end ? roast.PitEnd : end;
            if (clippedStart >= clippedEnd)
                continue;
            var opening = changes.GetValueOrDefault(clippedStart);
            var closing = changes.GetValueOrDefault(clippedEnd);
            changes[clippedStart] = slot switch
            {
                0 => (opening.Existing + roast.Load, opening.Combined, opening.Squeezed),
                1 => (opening.Existing, opening.Combined + roast.Load, opening.Squeezed),
                _ => (opening.Existing, opening.Combined, opening.Squeezed + roast.Load)
            };
            changes[clippedEnd] = slot switch
            {
                0 => (closing.Existing - roast.Load, closing.Combined, closing.Squeezed),
                1 => (closing.Existing, closing.Combined - roast.Load, closing.Squeezed),
                _ => (closing.Existing, closing.Combined, closing.Squeezed - roast.Load)
            };
        }
    }

    private static KitchenSlotRecommendation RecommendSlot(KitchenBatchPreset batch, DateTime day, DateTime target,
        DateTime departure, IReadOnlyList<RoastUnit> incoming, KitchenWorkload workload, KitchenBranch branch)
    {
        var anchor = day.Add(batch.AnchorTime);
        var targetOffset = target - departure;
        var moved = MoveCart(incoming, departure, target, anchor);
        var projected = ProjectTimeline(workload.Units, moved, branch).Projected;
        var floor = EarliestSalang(branch, anchor);
        var peak = BatchLimit(branch, batch);
        var status = EarliestStart(moved) < floor ? "EarlySalang" : (peak - projected) switch
        {
            < 0 => "Full",
            <= 2 => "Limited",
            _ => "Open"
        };
        var reason = status switch
        {
            "EarlySalang" => $"Salang starts before {ClockLabel(floor)}.",
            "Full" => $"This cart needs {projected}/{peak} pits at peak.",
            "Limited" when projected == peak => "This cart uses the last available pit.",
            "Limited" => $"{peak - projected} pits remain at peak.",
            _ => "The cart fits throughout its roasting window."
        };
        return new(batch.BatchCode, batch.Label, anchor, anchor + targetOffset, status, projected, peak, reason,
            PeakDepartureRangeLabel(day, batch));
    }

    private static KitchenConflictFreeDeparture? FindEarliestConflictFree(DateTime day, DateTime target,
        DateTime departure, FulfillmentType fulfillment, IReadOnlyList<RoastUnit> incoming, KitchenWorkload workload,
        IReadOnlyList<KitchenBatchPreset> batches, KitchenBranch branch)
    {
        var end = day.AddHours(IsPeakWaveDay(day) ? 24 : 20).AddTicks(IsPeakWaveDay(day) ? -1 : 0);
        var floor = EarliestSalang(branch, day);
        var firstOpen = floor + (departure - incoming.Min(unit => unit.ComputedStart));
        var releases = workload.Timeline.Where(roast => roast.Load.Pits(branch) > 0).Select(roast => roast.PitEnd)
            .Where(endTime => endTime >= day && endTime <= end).Distinct().Order().ToList();
        var candidates = ShiftedReleases(workload, incoming, departure)
            .Concat(batches.SelectMany(batch => new[] { day.Add(batch.AnchorTime), day.Add(batch.StartTime) }))
            .Append(firstOpen).ToHashSet();
        for (var candidate = CeilingMinute(departure); candidate <= end; candidate = candidate.AddMinutes(15))
            candidates.Add(candidate);

        foreach (var candidate in candidates.Where(time => time >= departure && time <= end).Order())
        {
            var newTarget = candidate + (target - departure);
            if (KitchenDate(newTarget, candidate, fulfillment) != day)
                continue;
            var moved = MoveCart(incoming, departure, target, candidate);
            var salang = EarliestStart(moved)!.Value;
            if (salang < floor)
                continue;
            var batch = FindBatch(batches, null, candidate, allowClosest: true);
            var max = batch is null ? branch.TotalPits : BatchLimit(branch, batch);
            var projected = ProjectTimeline(workload.Units, moved, branch).Projected;
            if (projected > max)
                continue;
            var starts = moved.Select(unit => unit.Start).ToHashSet();
            var clearsAt = releases.FirstOrDefault(time => starts.Contains(CeilingMinute(time)) &&
                PitsClearedAt(workload.Timeline, time, branch) > 0);
            var note = IsPeakWaveDay(day) ? "Fits in the departure wave." : clearsAt == default ? "Fits throughout the roasting window."
                : $"Reuses pit capacity clearing at {ClockLabel(clearsAt)}.";
            return new(candidate, newTarget, salang, projected, max, note);
        }
        return null;
    }

    private static List<RoastUnit> MoveCart(IReadOnlyList<RoastUnit> incoming, DateTime departure, DateTime target,
        DateTime candidateDeparture)
    {
        var offset = candidateDeparture - departure;
        var newTarget = target + offset;
        var dateShift = newTarget.Date - target.Date;
        var newScheduleDate = DateOnly.FromDateTime(newTarget.Date);
        return incoming.Select(unit => unit.Shift(offset, dateShift, candidateDeparture, newScheduleDate)).ToList();
    }

    private static IEnumerable<DateTime> ShiftedReleases(KitchenWorkload workload, IReadOnlyList<RoastUnit> incoming,
        DateTime departure)
    {
        var offsets = incoming.Select(unit => departure - unit.ComputedStart).Distinct().ToList();
        return workload.Timeline.Select(roast => CeilingMinute(roast.PitEnd)).Distinct()
            .SelectMany(end => offsets.Select(offset => end + offset));
    }

    private static DateTime CeilingMinute(DateTime value)
    {
        var remainder = value.Ticks % TimeSpan.TicksPerMinute;
        return remainder == 0 ? value : value.AddTicks(TimeSpan.TicksPerMinute - remainder);
    }

    private async Task<SuggestedKitchenSlot?> FindSuggestionAsync(KitchenBranch branch, DateTime day,
        DateTime target, DateTime departure, FulfillmentType fulfillment,
        IReadOnlyList<RoastUnit> incoming, int? excludeOrderId, CancellationToken cancellationToken)
    {
        var through = day.AddDays(SuggestionDays);
        var workload = await LoadWorkloadAsync(branch, day, through, excludeOrderId, cancellationToken);
        if (ProjectTimeline([], incoming, branch).Projected > branch.TotalPits)
            return null;

        var releases = ShiftedReleases(workload, incoming, departure).Distinct().ToList();
        var targetOffset = target - departure;
        var minDepartureLead = departure - incoming.Min(unit => unit.ComputedStart);

        for (var candidateDay = day; candidateDay <= through; candidateDay = candidateDay.AddDays(1))
        {
            var batches = workload.Batches(candidateDay, branch);
            var floor = EarliestSalang(branch, candidateDay);
            var firstOpenDeparture = floor + minDepartureLead;
            var candidateStart = candidateDay == day ? departure.AddMinutes(1) : candidateDay;
            var candidateEnd = candidateDay.AddDays(1);
            var candidates = releases.Concat(batches.Select(batch => candidateDay.Add(batch.AnchorTime)))
                .Append(candidateStart).Append(firstOpenDeparture).Distinct()
                .Where(time => time >= candidateStart && time < candidateEnd).Order();
            foreach (var anchor in candidates)
            {
                if (KitchenDate(anchor + targetOffset, anchor, fulfillment) != candidateDay)
                    continue;
                var shifted = MoveCart(incoming, departure, target, anchor);
                if (EarliestStart(shifted) < floor)
                    continue;
                var batch = FindBatch(batches, null, anchor, allowClosest: true);
                var limit = batch is null ? branch.TotalPits : BatchLimit(branch, batch);
                if (ProjectTimeline(workload.Units, shifted, branch).Projected <= limit)
                    return Suggest(anchor, targetOffset, batch?.BatchCode, ClockLabel(anchor));
            }
        }
        return null;
    }

    private static SuggestedKitchenSlot Suggest(DateTime departure, TimeSpan targetOffset, string? batchCode, string label) =>
        new(DateOnly.FromDateTime(departure + targetOffset), departure + targetOffset, departure, batchCode, label);

    private static string ShortClock(DateTime time) => time.ToString("h tt", CultureInfo.InvariantCulture);

    private static string ClockLabel(DateTime time) => time.ToString("h:mm tt", CultureInfo.InvariantCulture);

    private static DateTime ValidateDate(DateOnly date) =>
        date.Year is >= 2000 and <= 9998 ? date.ToDateTime(TimeOnly.MinValue)
            : throw new ArgumentException("Enter a valid scheduling date in YYYY-MM-DD format.");

    private static DateTime ParseLocalTime(string value, DateTime date)
    {
        if (TimeOnly.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var time))
            return date.Add(time.ToTimeSpan());
        if (value.Length >= 16 && DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal, out var dateTime))
        {
            var timePart = value.AsSpan(10);
            return timePart.Contains('Z') || timePart.Contains('z') || timePart.Contains('+') || timePart.Contains('-')
                ? dateTime.ToOffset(TimeSpan.FromHours(8)).DateTime
                : dateTime.DateTime;
        }
        throw new ArgumentException("Enter a valid scheduling time.");
    }
}

public sealed class KitchenCapacityExceededException(KitchenCapacityEvaluation capacity) : Exception(
    capacity.ViolatesEarliestSalang
        ? FormattableString.Invariant($"⚠️ Earliest Salang is {capacity.ComputedSalangTime:h:mm tt} (before {capacity.EarliestAllowedSalangTime:h:mm tt} kitchen open). Adjust delivery/departure time, offer a faster-cooking size, or ask Owner for a VIP override.")
        : capacity.SizeCapBlocked
            ? "Peak dates Dec 24, 25 & 31 accept up to XXL only — Owner override required for Jumbo / S. Jumbo."
            : $"Slot full ({capacity.MaxPits}/{capacity.MaxPits} pits). Choose another batch/time or ask the Owner to approve a squeeze/override.")
{
    public KitchenCapacityEvaluation Capacity { get; } = capacity;
}
