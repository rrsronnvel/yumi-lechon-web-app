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

    private static readonly string[] WholeSizes = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "Jumbo", "S. Jumbo"];

    private readonly record struct RoastLoad(long Whole, long EligibleWhole, long Belly)
    {
        public long Piggybacked(KitchenBranch branch) =>
            branch.AllowBellyPiggybackOnSmallMedium ? Math.Min(Belly, EligibleWhole) : 0;

        public long Overflow(KitchenBranch branch) => Belly - Piggybacked(branch);

        public long Pits(KitchenBranch branch, bool squeeze = false)
        {
            var belliesPerPit = squeeze ? branch.MaxSqueezeBelliesPerPit : branch.SafeBelliesPerPit;
            return Whole + (Overflow(branch) + belliesPerPit - 1) / belliesPerPit;
        }

        public static RoastLoad operator +(RoastLoad left, RoastLoad right) =>
            new(left.Whole + right.Whole, left.EligibleWhole + right.EligibleWhole, left.Belly + right.Belly);

        public static RoastLoad operator -(RoastLoad left, RoastLoad right) =>
            new(left.Whole - right.Whole, left.EligibleWhole - right.EligibleWhole, left.Belly - right.Belly);
    }

    private sealed record Roast(DateTime Start, DateTime ComputedStart, DateTime End, RoastLoad Load, string Size,
        decimal MinimumWeightKg, DateTime? ManualStart = null)
    {
        public Roast Shift(TimeSpan offset, TimeSpan dateShift, DateTime departure)
        {
            var savedStart = ManualStart + dateShift;
            var computed = ComputedStart + offset;
            return this with { Start = ResolveStart(savedStart, departure, computed), ComputedStart = computed, End = departure };
        }
    }

    private sealed record BookedOrder(int Id, string Reference, string CustomerName, DateTime Date, string? BatchCode,
        DateTime Departure, IReadOnlyList<Roast> Roasts);

    private sealed record BatchWindow(KitchenBatchPreset Preset, DateTime Start, DateTime End,
        IReadOnlyList<BookedOrder> Orders)
    {
        public List<Roast> Roasts { get; } = Orders.SelectMany(order => order.Roasts).ToList();
    }

    private sealed class KitchenWorkload(
        IReadOnlyList<KitchenBatchPreset> presets, List<BookedOrder> bookedOrders,
        Dictionary<int, ProductCookingProfile> profiles)
    {
        public IReadOnlyList<KitchenBatchPreset> Presets { get; } = presets;
        public IReadOnlyList<BookedOrder> Orders { get; } = bookedOrders;
        public Dictionary<int, ProductCookingProfile> Profiles { get; } = profiles;
        public IReadOnlyList<Roast> Timeline { get; } = bookedOrders.SelectMany(order => order.Roasts).ToList();

        public List<KitchenBatchPreset> Batches(DateTime date) => Presets
            .Where(batch => batch.ScheduleType == (ModeFor(date) == PeakHoliday ? PeakHoliday : Weekend))
            .OrderBy(batch => batch.AnchorTime).ToList();

        public List<BatchWindow> BatchWindows(DateTime day, IReadOnlyList<KitchenBatchPreset> batches)
        {
            var bookings = Orders.Where(order => order.Date == day)
                .Select(order => (Order: order, Batch: FindBatch(batches, order.BatchCode, order.Departure, allowClosest: true)))
                .ToLookup(booking => booking.Batch?.Id, booking => booking.Order);
            var start = day;
            var windows = new List<BatchWindow>();
            foreach (var batch in batches)
            {
                var direct = bookings[batch.Id].ToList();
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
        var windows = workload.BatchWindows(day, workload.Batches(day));
        var loads = windows.Select((window, index) => MakeLoad(window, windows.Skip(index + 1), branch)).ToList();
        var peak = PeakLoad(workload.Timeline, day, day.AddDays(1), branch).Pits(branch);
        var roasts = workload.Orders.Where(order => order.Date == day).SelectMany(order => order.Roasts).ToList();
        var jumbo = roasts.Where(roast => SizeIs(roast.Size, "Jumbo")).Sum(roast => roast.Load.Whole);
        var superJumbo = roasts.Where(roast => SizeIs(roast.Size, "S. Jumbo")).Sum(roast => roast.Load.Whole);
        return new(date, ModeFor(day), IsHalfDay(day), branch, activeBranches, loads, [], peak, jumbo, superJumbo);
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
            request.Items, request.ExcludeOrderId, cancellationToken);
    }

    public async Task<KitchenCapacityEvaluation> EvaluateAsync(
        DateTime target, DateTime? requestedDeparture, FulfillmentType fulfillment, string? branchCode,
        string? batchCode, IReadOnlyList<KitchenCapacityItem> items, int? excludeOrderId,
        CancellationToken cancellationToken = default)
    {
        var departure = OrderService.ResolveDepartureTime(target, requestedDeparture, fulfillment);
        var day = KitchenDate(target, departure, fulfillment);
        var (branch, _) = await GetBranchAsync(branchCode, cancellationToken);
        var products = await LoadProductsAsync(items.Select(CategoryId), cancellationToken);
        var previousOrder = await LoadPreviousOrderAsync(excludeOrderId, cancellationToken);
        var incoming = BuildIncomingRoasts(items, products, previousOrder, target, departure);
        var workload = await LoadWorkloadAsync(branch, day, day, excludeOrderId, cancellationToken);
        var batches = workload.Batches(day);
        var batch = FindBatch(batches, batchCode, departure, allowClosest: true);
        if (incoming.Count > 0 && !string.IsNullOrWhiteSpace(batchCode)
            && !string.Equals(batch?.BatchCode, batchCode.Trim(), StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("The selected kitchen batch is unavailable for this date and branch.");

        var incomingLoad = CombinedLoad(incoming);
        var windows = workload.BatchWindows(day, batches);
        var max = batch is null ? branch.TotalPits : BatchLimit(branch, batch);
        var combined = new RoastLoad();
        long current, added, projected, squeezed;
        if (batch is not null && ModeFor(day) != Standard)
        {
            var existing = CombinedLoad(windows.First(window => window.Preset.Id == batch.Id).Roasts);
            combined = existing + incomingLoad;
            current = existing.Pits(branch);
            added = incomingLoad.Pits(branch);
            projected = combined.Pits(branch);
            squeezed = combined.Pits(branch, squeeze: true);
        }
        else
        {
            var existing = batch is null ? workload.Timeline : windows.First(window => window.Preset.Id == batch.Id).Roasts;
            (current, added, projected, squeezed, combined) = ProjectTimeline(existing, incoming, branch);
        }

        var floor = EarliestSalang(branch, departure);
        var salang = EarliestStart(incoming);
        var violatesFloor = salang < floor;
        var suggestedEarliest = violatesFloor
            ? (fulfillment == FulfillmentType.Pickup ? departure : target) + (floor - salang!.Value)
            : (DateTime?)null;
        var collisions = batch is not null && incoming.Count > 0
            ? await CrossBatchCollisionsAsync(windows, batch, incoming, departure, branch, workload, cancellationToken)
            : [];
        var suggestion = incoming.Count > 0 && projected >= max
            ? await FindSuggestionAsync(branch, day, batch, target, departure, fulfillment, incoming, excludeOrderId,
                cancellationToken)
            : null;
        return new(branch.Code, batch?.BatchCode, current, added, projected, max, Math.Max(0, max - projected),
            Status(projected, max), projected > max && squeezed <= max, squeezed, suggestion,
            violatesFloor || (incoming.Count > 0 && projected > max), combined.Piggybacked(branch), combined.Overflow(branch),
            violatesFloor, salang, floor, suggestedEarliest, collisions);
    }

    internal async Task<KitchenBranch> ResolveBranchAsync(string? code) =>
        (await GetBranchAsync(code, CancellationToken.None)).Branch;

    private async Task<(KitchenBranch Branch, List<KitchenBranch> Active)> GetBranchAsync(
        string? code, CancellationToken cancellationToken)
    {
        var active = await context.KitchenBranches.AsNoTracking().Where(branch => branch.IsActive)
            .OrderByDescending(branch => branch.IsDefault).ThenBy(branch => branch.Name).ToListAsync(cancellationToken);
        foreach (var branch in active)
            branch.PostDepartureBufferMinutes = 0;
        var selected = string.IsNullOrWhiteSpace(code) ? active.FirstOrDefault() :
            active.FirstOrDefault(branch => string.Equals(branch.Code, code.Trim(), StringComparison.OrdinalIgnoreCase));
        return (selected ?? throw new ArgumentException("Choose an active kitchen branch."), active);
    }

    private async Task<KitchenWorkload> LoadWorkloadAsync(KitchenBranch branch, DateTime from, DateTime through,
        int? excludeOrderId, CancellationToken cancellationToken)
    {
        // Bookings that roast before midnight can affect a neighboring day.
        var lower = from.AddDays(-2);
        var upper = through.AddDays(3);
        var orders = await WithSchedules(context.Orders.AsNoTracking())
            .Where(order => !order.IsDraft && !order.IsTimeTbd && !order.IsCancelled && order.Id != excludeOrderId
                            && order.KitchenBranch == branch.Code && order.TargetDeliveryTime.HasValue
                            && ((order.TargetDeliveryTime >= lower && order.TargetDeliveryTime < upper)
                                || (order.RiderDepartureTime >= lower && order.RiderDepartureTime < upper)))
            .ToListAsync(cancellationToken);
        var profiles = await context.ProductCookingProfiles.AsNoTracking().ToDictionaryAsync(profile => profile.ItemCategoryId, cancellationToken);
        var presets = await context.KitchenBatchPresets.AsNoTracking()
            .Where(batch => batch.BranchCode == branch.Code && batch.IsActive)
            .OrderBy(batch => batch.SortOrder).ThenBy(batch => batch.AnchorTime).ToListAsync(cancellationToken);
        var booked = new List<BookedOrder>();

        foreach (var order in orders)
        {
            var target = order.TargetDeliveryTime!.Value;
            var departure = OrderService.ResolveDepartureTime(target, order.RiderDepartureTime, order.Fulfillment);
            var roasts = new List<Roast>();
            foreach (var item in order.OrderItems)
            {
                var category = item.FulfilledItemCategory ?? item.ItemCategory;
                if (category is null || category.MinimumWeightKg <= 0 || item.Quantity <= 0)
                    continue;

                profiles.TryGetValue(category.Id, out var profile);
                AddRoasts(roasts, item.Quantity, category, profile, item.OrderItemSchedules, departure);
            }
            if (roasts.Count > 0)
                booked.Add(new(order.Id, order.OrderReference, order.CustomerName,
                    KitchenDate(target, departure, order.Fulfillment), order.KitchenBatchCode, departure, roasts));
        }

        return new(presets, booked, profiles);
    }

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

    private async Task<Order?> LoadPreviousOrderAsync(int? orderId, CancellationToken cancellationToken)
    {
        if (!orderId.HasValue)
            return null;

        return await WithSchedules(context.Orders.AsNoTracking())
            .FirstOrDefaultAsync(order => order.Id == orderId && !order.IsDraft && !order.IsCancelled,
                cancellationToken);
    }

    private static IQueryable<Order> WithSchedules(IQueryable<Order> orders) =>
        orders.Include(order => order.OrderItems).ThenInclude(item => item.ItemCategory)
            .Include(order => order.OrderItems).ThenInclude(item => item.FulfilledItemCategory)
            .Include(order => order.OrderItems).ThenInclude(item => item.OrderItemSchedules).AsSplitQuery();

    private static List<Roast> BuildIncomingRoasts(IReadOnlyList<KitchenCapacityItem> items,
        Dictionary<int, (ItemCategory Category, ProductCookingProfile? Profile)> products, Order? previous,
        DateTime target, DateTime departure)
    {
        var roasts = new List<Roast>();
        var available = previous?.OrderItems.ToList() ?? [];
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
            AddRoasts(roasts, item.Quantity, product.Category, product.Profile, existing?.OrderItemSchedules,
                departure, target);
        }
        return roasts;
    }

    private static void AddRoasts(List<Roast> roasts, int quantity, ItemCategory category, ProductCookingProfile? profile,
        IEnumerable<OrderItemSchedule>? schedules, DateTime departure, DateTime? editTarget = null)
    {
        var computed = SalangFor(departure, profile);
        var manualSchedules = schedules?.Where(schedule => schedule.IsManualOverride);
        Roast MakeRoast(RoastLoad load, OrderItemSchedule? schedule = null)
        {
            var start = schedule?.SalangStartTime;
            if (schedule is not null && editTarget.HasValue)
                start += editTarget.Value.Date - schedule.TargetDeliveryTime.Date;
            return new(ResolveStart(start, departure, computed), computed, departure, load, category.Name,
                category.MinimumWeightKg, start);
        }

        if (SchedulingService.IsBellyCategory(category.Name))
        {
            roasts.Add(MakeRoast(new(0, 0, quantity), manualSchedules?.FirstOrDefault(schedule => schedule.UnitIndex == 1)));
            return;
        }

        var eligible = SizeRank(category.Name) is >= 0 and <= 3;
        var scheduledHeads = manualSchedules?.Where(schedule => schedule.UnitIndex <= quantity).ToList() ?? [];
        foreach (var head in scheduledHeads)
            roasts.Add(MakeRoast(new(1, eligible ? 1 : 0, 0), head));
        if (quantity > scheduledHeads.Count)
        {
            var remaining = quantity - scheduledHeads.Count;
            roasts.Add(MakeRoast(new(remaining, eligible ? remaining : 0, 0)));
        }
    }

    private static DateTime SalangFor(DateTime departure, ProductCookingProfile? profile) =>
        departure.AddMinutes(-PackagingMinutes - (profile?.SalangDurationMinutes ?? 180));

    private static DateTime? EarliestStart(IReadOnlyList<Roast> roasts) =>
        roasts.Count == 0 ? null : roasts.Min(roast => roast.ComputedStart);

    private static DateTime EarliestSalang(KitchenBranch branch, DateTime departure) =>
        departure.Date.Add(TimeOnly.ParseExact(branch.EarliestSalangTime, "HH:mm", CultureInfo.InvariantCulture).ToTimeSpan());

    private static DateTime ResolveStart(DateTime? start, DateTime departure, DateTime fallback)
    {
        if (!start.HasValue)
            return fallback;
        // Older schedules stored the clock on the event date even when roasting began the night before.
        return start > departure && start.Value.Date == departure.Date ? start.Value.AddDays(-1) : start.Value;
    }

    private static int CategoryId(KitchenCapacityItem item) => item.FulfilledItemCategoryId ?? item.ItemCategoryId;

    private static bool SizeIs(string size, string canonicalSize) =>
        string.Equals(size.Trim(), canonicalSize, StringComparison.OrdinalIgnoreCase);

    private static int SizeRank(string size) => Array.FindIndex(WholeSizes, candidate => SizeIs(size, candidate));

    private static bool IsHeavyweight(Roast roast) => SizeRank(roast.Size) >= 7;

    private static DateTime KitchenDate(DateTime target, DateTime departure, FulfillmentType fulfillment) =>
        OrderService.IsPriorDayDeparture(target, departure, fulfillment) ? departure.Date : target.Date;

    private static bool IsHalfDay(DateTime date) => date.Month == 12 && date.Day == 25;

    private static string ModeFor(DateTime date) => date.Month == 12 && date.Day is 24 or 31
        ? PeakHoliday : !IsHalfDay(date) && date.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday ? Weekend : Standard;

    private static KitchenBatchPreset? FindBatch(IReadOnlyList<KitchenBatchPreset> batches, string? code, DateTime departure,
        bool allowClosest = false)
    {
        var minute = new TimeSpan(departure.Hour, departure.Minute, 0);
        return batches.FirstOrDefault(batch => string.Equals(batch.BatchCode, code?.Trim(), StringComparison.OrdinalIgnoreCase))
               ?? batches.FirstOrDefault(batch => batch.StartTime <= minute && minute <= batch.EndTime)
               ?? (allowClosest ? batches.MinBy(batch => (batch.AnchorTime - minute).Duration()) : null);
    }

    private static int BatchLimit(KitchenBranch branch, KitchenBatchPreset batch) => Math.Min(branch.TotalPits, batch.MaxPits);

    private static RoastLoad CombinedLoad(IEnumerable<Roast> roasts) =>
        roasts.Aggregate(new RoastLoad(), (total, roast) => total + roast.Load);

    private static KitchenCapacityLoad MakeLoad(BatchWindow window, IEnumerable<BatchWindow> laterBatches, KitchenBranch branch)
    {
        var batch = window.Preset;
        var load = CombinedLoad(window.Roasts);
        var used = load.Pits(branch);
        var limit = BatchLimit(branch, batch);
        var piggybacked = load.Piggybacked(branch);
        var direct = Breakdown(window, _ => true);
        var shared = new List<KitchenCapacityBreakdownItem>();
        var remainingToShare = piggybacked;
        foreach (var belly in direct.Where(item => SchedulingService.IsBellyCategory(item.Size)))
        {
            if (remainingToShare == 0)
                break;
            var quantity = Math.Min(remainingToShare, belly.Quantity);
            shared.Add(belly with { Quantity = quantity });
            remainingToShare -= quantity;
        }

        bool SpillsOver(Roast roast) => IsHeavyweight(roast) && Overlaps(roast, window);
        var later = laterBatches.ToList();
        var spilloverRoasts = later.SelectMany(other => other.Roasts).Where(SpillsOver).ToList();
        var spillover = later.SelectMany(other => Breakdown(other, SpillsOver)).ToList();
        var spilloverPits = PeakLoad(spilloverRoasts, window.Start, window.End, branch).Whole;
        return new(batch.BatchCode, batch.Label, batch.StartTime, batch.EndTime, batch.AnchorTime,
            used, limit, load.Whole, load.Belly, Math.Max(0, limit - used), Status(used, limit),
            piggybacked, load.Overflow(branch), spilloverPits, direct, shared, spillover);
    }

    private static List<KitchenCapacityBreakdownItem> Breakdown(BatchWindow window, Func<Roast, bool> include) =>
        window.Orders.OrderBy(order => order.Departure).ThenBy(order => order.Id)
            .SelectMany(order => order.Roasts.Where(include)
                .GroupBy(roast => (roast.Size, roast.Start, roast.End))
                .Select(group => new KitchenCapacityBreakdownItem(order.Id, order.Reference, order.CustomerName,
                    group.Key.Size, group.Sum(roast => roast.Load.Whole + roast.Load.Belly), group.Key.Start,
                    group.Key.End, window.Preset.BatchCode, window.Preset.Label)))
            .ToList();

    private static bool Overlaps(Roast roast, BatchWindow window) =>
        roast.Start < roast.End && roast.Start < window.End && roast.End > window.Start;

    private async Task<List<KitchenCrossBatchCollision>> CrossBatchCollisionsAsync(IReadOnlyList<BatchWindow> windows,
        KitchenBatchPreset incomingBatch, IReadOnlyList<Roast> incoming, DateTime departure, KitchenBranch branch,
        KitchenWorkload workload, CancellationToken cancellationToken)
    {
        var overlaps = windows.TakeWhile(window => window.Preset.Id != incomingBatch.Id)
            .Select(window => (Window: window, Roasts: incoming.Where(roast => Overlaps(roast, window)).ToList()))
            .Where(overlap => overlap.Roasts.Count > 0).ToList();
        if (overlaps.Count == 0)
            return [];

        var catalog = await context.ItemCategories.AsNoTracking()
            .Where(category => category.IsActive && category.MinimumWeightKg > 0)
            .OrderBy(category => category.MinimumWeightKg).ToListAsync(cancellationToken);
        var results = new List<KitchenCrossBatchCollision>();
        foreach (var (window, roasts) in overlaps)
        {
            var (current, _, projected, _, _) = ProjectTimeline(workload.Timeline, roasts, branch, window.Start, window.End);
            var overlapMinutes = roasts.Max(roast =>
            {
                var start = roast.Start > window.Start ? roast.Start : window.Start;
                var end = roast.End < window.End ? roast.End : window.End;
                return (int)Math.Ceiling((end - start).TotalMinutes);
            });
            var largest = roasts.Max(roast => roast.MinimumWeightKg);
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
            results.Add(new(window.Preset.BatchCode, window.Preset.Label, overlapMinutes, roasts.Min(roast => roast.Start),
                current, projected, BatchLimit(branch, window.Preset), fitSizes,
                roasts.Select(roast => roast.Size).Distinct(StringComparer.OrdinalIgnoreCase).ToList()));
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

    private static RoastLoad PeakLoad(IReadOnlyList<Roast> roasts, DateTime start, DateTime end, KitchenBranch branch)
    {
        var changes = new SortedDictionary<DateTime, (RoastLoad Existing, RoastLoad Incoming)>();
        AddChanges(changes, roasts, start, end, incoming: false);
        var peak = new RoastLoad();
        var current = new RoastLoad();
        foreach (var change in changes.Values)
        {
            current += change.Existing;
            if (current.Pits(branch) > peak.Pits(branch))
                peak = current;
        }
        return peak;
    }

    private static (long Current, long Incoming, long Projected, long Squeezed, RoastLoad ProjectedLoad) ProjectTimeline(
        IReadOnlyList<Roast> existing, IReadOnlyList<Roast> incoming, KitchenBranch branch,
        DateTime? windowStart = null, DateTime? windowEnd = null)
    {
        if (incoming.Count == 0)
            return (0, 0, 0, 0, default);

        var start = windowStart ?? incoming.Min(roast => roast.Start);
        var end = windowEnd ?? incoming.Max(roast => roast.End);
        var changes = new SortedDictionary<DateTime, (RoastLoad Existing, RoastLoad Incoming)>();
        AddChanges(changes, existing, start, end, incoming: false);
        AddChanges(changes, incoming, start, end, incoming: true);
        var currentLoad = new RoastLoad();
        var incomingLoad = new RoastLoad();
        var projectedLoad = new RoastLoad();
        long current = 0, added = 0, projected = 0, squeezed = 0;

        foreach (var change in changes.Values)
        {
            currentLoad += change.Existing;
            incomingLoad += change.Incoming;
            if (incomingLoad == default)
                continue;
            var combined = currentLoad + incomingLoad;
            current = Math.Max(current, currentLoad.Pits(branch));
            added = Math.Max(added, incomingLoad.Pits(branch));
            var pits = combined.Pits(branch);
            if (pits > projected || (pits == projected && combined.Belly > projectedLoad.Belly))
            {
                projected = pits;
                projectedLoad = combined;
            }
            squeezed = Math.Max(squeezed, combined.Pits(branch, squeeze: true));
        }

        return (current, added, projected, squeezed, projectedLoad);
    }

    private static void AddChanges(SortedDictionary<DateTime, (RoastLoad Existing, RoastLoad Incoming)> changes,
        IReadOnlyList<Roast> roasts, DateTime start, DateTime end, bool incoming)
    {
        foreach (var roast in roasts)
        {
            var clippedStart = roast.Start > start ? roast.Start : start;
            var clippedEnd = roast.End < end ? roast.End : end;
            if (clippedStart >= clippedEnd)
                continue;
            var opening = changes.GetValueOrDefault(clippedStart);
            var closing = changes.GetValueOrDefault(clippedEnd);
            changes[clippedStart] = incoming
                ? (opening.Existing, opening.Incoming + roast.Load)
                : (opening.Existing + roast.Load, opening.Incoming);
            changes[clippedEnd] = incoming
                ? (closing.Existing, closing.Incoming - roast.Load)
                : (closing.Existing - roast.Load, closing.Incoming);
        }
    }

    private async Task<SuggestedKitchenSlot?> FindSuggestionAsync(KitchenBranch branch, DateTime day,
        KitchenBatchPreset? atBatch, DateTime target, DateTime departure, FulfillmentType fulfillment,
        IReadOnlyList<Roast> incoming, int? excludeOrderId, CancellationToken cancellationToken)
    {
        var through = day.AddDays(SuggestionDays);
        var workload = await LoadWorkloadAsync(branch, day, through, excludeOrderId, cancellationToken);
        var total = CombinedLoad(incoming);
        if (total.Pits(branch) > branch.TotalPits)
            return null;

        // The earliest feasible shift can begin when an existing roast frees a pit.
        var startOffsets = incoming.Select(roast => departure - roast.Start).Distinct().ToList();
        var releases = workload.Timeline.Select(roast => roast.End).Distinct()
            .SelectMany(end => startOffsets.Select(offset => end + offset)).Distinct().Order().ToList();
        var targetOffset = target - departure;
        var minDepartureLead = departure - EarliestStart(incoming)!.Value;

        for (var candidateDay = day; candidateDay <= through; candidateDay = candidateDay.AddDays(1))
        {
            var batches = workload.Batches(candidateDay);
            var windows = workload.BatchWindows(candidateDay, batches);
            var firstOpenDeparture = EarliestSalang(branch, candidateDay) + minDepartureLead;
            if (ModeFor(candidateDay) != Standard && windows.Count > 0)
            {
                foreach (var window in windows)
                {
                    var batch = window.Preset;
                    var anchor = candidateDay.Add(batch.AnchorTime);
                    if (anchor <= departure || (candidateDay == day && batch.Id == atBatch?.Id))
                        continue;
                    if (anchor < firstOpenDeparture)
                        continue;
                    if ((CombinedLoad(window.Roasts) + total).Pits(branch) <= BatchLimit(branch, batch))
                        return Suggest(anchor, targetOffset, batch.BatchCode, batch.Label);
                }
                continue;
            }

            var candidateStart = candidateDay == day ? departure.AddMinutes(1) : candidateDay;
            var candidateEnd = candidateDay.AddHours(IsHalfDay(candidateDay) ? 12 : 24);
            var candidates = releases.Concat(batches.Select(batch => candidateDay.Add(batch.AnchorTime)))
                .Append(candidateStart).Append(firstOpenDeparture).Distinct()
                .Where(time => time >= candidateStart && time < candidateEnd).Order();
            foreach (var anchor in candidates)
            {
                if (anchor < firstOpenDeparture || KitchenDate(anchor + targetOffset, anchor, fulfillment) != candidateDay)
                    continue;
                var dateShift = (anchor + targetOffset).Date - target.Date;
                var shifted = incoming.Select(roast => roast.Shift(anchor - departure, dateShift, anchor)).ToList();
                var batch = FindBatch(batches, null, anchor, allowClosest: true);
                var existing = batch is null ? workload.Timeline : windows.First(window => window.Preset.Id == batch.Id).Roasts;
                var limit = batch is null ? branch.TotalPits : BatchLimit(branch, batch);
                if (ProjectTimeline(existing, shifted, branch).Projected <= limit)
                    return Suggest(anchor, targetOffset, batch?.BatchCode, anchor.ToString("h:mm tt", CultureInfo.InvariantCulture));
            }
        }
        return null;
    }

    private static SuggestedKitchenSlot Suggest(DateTime departure, TimeSpan targetOffset, string? batchCode, string label) =>
        new(DateOnly.FromDateTime(departure + targetOffset), departure + targetOffset, departure, batchCode, label);

    private static DateTime ValidateDate(DateOnly date) =>
        date.Year is >= 2000 and <= 9998 ? date.ToDateTime(TimeOnly.MinValue)
            : throw new ArgumentException("Enter a valid scheduling date in YYYY-MM-DD format.");

    private static DateTime ParseLocalTime(string value, DateTime date)
    {
        if (TimeOnly.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var time))
            return date.Add(time.ToTimeSpan());
        // Offsetless ISO inputs and plain clocks represent Manila time. Honor explicit offsets on absolute inputs.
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
        : $"Slot full ({capacity.MaxPits}/{capacity.MaxPits} pits). Choose another batch/time or ask the Owner to approve a squeeze/override.")
{
    public KitchenCapacityEvaluation Capacity { get; } = capacity;
}
