using System.Globalization;

namespace LechonSystem.Api.Services;

internal enum PiggybackMatchType
{
    HostExact,
    HostEarly
}

internal readonly record struct SteelPoleSyncResult(
    bool IsValid,
    string? ErrorMessage,
    PiggybackMatchType MatchType,
    DateTime SyncedTahiTime,
    DateTime SyncedSalangTime,
    int DiffMinutes,
    int HostShiftMinutes,
    int BellyShiftMinutes,
    DateTime BellyPullOffTime);

internal static class KitchenPiggybackMatcher
{
    internal static readonly TimeSpan Tolerance = TimeSpan.FromMinutes(30);

    internal readonly record struct Window(DateTime Tahi, DateTime Salang, DateTime Departure, int SortPriority = 0);
    internal readonly record struct MatchResult(int BellyIndex, int HostIndex, SteelPoleSyncResult Sync);

    internal readonly record struct BellyPoleWindow(
        DateTime Tahi,
        DateTime Salang,
        DateTime Departure,
        int SortPriority = 0,
        bool HasEarlyApproval = false);

    internal readonly record struct BellyPoleMemberSync(
        int Index,
        DateTime SyncedTahiTime,
        DateTime SyncedSalangTime,
        int ShiftMinutes);

    internal readonly record struct BellyPoleGroupSyncResult(
        bool IsValid,
        string? ErrorMessage,
        DateTime SyncedTahiTime,
        DateTime SyncedSalangTime,
        int SpreadMinutes,
        IReadOnlyList<BellyPoleMemberSync> Members);

    internal readonly record struct BellyAutoCluster(
        IReadOnlyList<int> MemberIndices,
        BellyPoleGroupSyncResult Sync);

    internal static bool IsEligibleHostSize(string? size) =>
        size?.Trim().ToUpperInvariant() is "XXS" or "XS" or "S" or "M";

    internal static TimeSpan ParseEarliestSalangTime(string? earliestSalangTime) =>
        TimeOnly.TryParseExact((earliestSalangTime ?? "03:00").Trim(), "HH:mm", CultureInfo.InvariantCulture,
            DateTimeStyles.None, out var parsed)
            ? parsed.ToTimeSpan()
            : TimeSpan.FromHours(3);

    internal sealed record PeakDepartureWave(int Index, int AnchorHour, int StartHour, int EndHour, string RangeLabel)
    {
        public string Code => $"PEAK_B{Index + 1}";
    }

    private static readonly PeakDepartureWave[] FullPeakDay =
    [
        new(0, 7, 0, 10, "3:00–9:59 AM"),
        new(1, 10, 10, 14, "10:00–1:59 PM"),
        new(2, 14, 14, 17, "2:00–4:59 PM"),
        new(3, 17, 17, 20, "5:00–7:59 PM"),
        new(4, 20, 20, 24, "8:00 PM+")
    ];

    private static readonly PeakDepartureWave[] ChristmasDay =
        [.. FullPeakDay.Take(3), new(3, 17, 17, 24, "5:00 PM+")];

    internal static bool IsPeakWaveDay(DateTime day) => day.Month == 12 && day.Day is 24 or 25 or 31;

    internal static IReadOnlyList<PeakDepartureWave> PeakDepartureWaves(bool halfDay) =>
        halfDay ? ChristmasDay : FullPeakDay;

    internal static PeakDepartureWave ResolvePeakWave(TimeSpan departureClock, bool halfDay) =>
        PeakDepartureWaves(halfDay).First(wave => departureClock < TimeSpan.FromHours(wave.EndHour));

    internal sealed record PeakPole(string GroupKey, DateTime KitchenDate, DateTime Salang, DateTime Tahi,
        IReadOnlyList<int> ScheduleIds, string Label = "");

    internal static string PeakPoleKey(int branchId, DateTime day, int wave, IEnumerable<int> scheduleIds) =>
        $"peak-{branchId}-{day:yyyyMMdd}-{wave + 1}-{string.Join("-", scheduleIds.Order())}";

    internal static Dictionary<string, PeakPole> LabelPeakPoles(IEnumerable<PeakPole> poles) => poles
        .GroupBy(pole => pole.KitchenDate)
        .SelectMany(day => day.OrderBy(pole => pole.Salang).ThenBy(pole => pole.Tahi)
            .ThenBy(pole => pole.ScheduleIds.Min()).ThenBy(pole => pole.GroupKey, StringComparer.Ordinal)
            .Select((pole, index) => pole with { Label = FormatPoleLabel(index) }))
        .ToDictionary(pole => pole.GroupKey);

    internal static string FormatPoleLabel(int zeroBasedIndex)
    {
        if (zeroBasedIndex < 0) zeroBasedIndex = 0;
        var letters = new Stack<char>();
        var n = zeroBasedIndex;
        while (true)
        {
            letters.Push((char)('A' + (n % 26)));
            n = (n / 26) - 1;
            if (n < 0) break;
        }
        return $"POLE {new string(letters.ToArray())}";
    }

    internal static SteelPoleSyncResult EvaluateSteelPoleSync(
        DateTime hostBaseTahi,
        DateTime hostBaseSalang,
        DateTime bellyBaseSalang,
        int bellyCookMinutes,
        TimeSpan earliestSalangTimeOfDay)
    {
        var diffSpan = bellyBaseSalang - hostBaseSalang;
        var diffMinutes = (int)Math.Round(diffSpan.TotalMinutes);
        if (diffSpan.Duration() > Tolerance)
        {
            return new(
                false,
                $"Steel-pole pairing requires Salang times within ±30 minutes (currently {Math.Abs(diffMinutes)}m apart).",
                PiggybackMatchType.HostExact,
                hostBaseTahi,
                hostBaseSalang,
                diffMinutes,
                0,
                0,
                bellyBaseSalang.AddMinutes(bellyCookMinutes));
        }

        var syncedSalang = hostBaseSalang <= bellyBaseSalang ? hostBaseSalang : bellyBaseSalang;
        var hostPullEarlier = hostBaseSalang - syncedSalang;
        var syncedTahi = hostBaseTahi - hostPullEarlier;
        var matchType = bellyBaseSalang >= hostBaseSalang
            ? PiggybackMatchType.HostExact
            : PiggybackMatchType.HostEarly;
        var hostShiftMinutes = matchType == PiggybackMatchType.HostEarly
            ? (int)Math.Round((syncedSalang - hostBaseSalang).TotalMinutes)
            : 0;
        var bellyShiftMinutes = matchType == PiggybackMatchType.HostExact
            ? (int)Math.Round((syncedSalang - bellyBaseSalang).TotalMinutes)
            : 0;

        var earliestBoundary = syncedSalang.Date.Add(earliestSalangTimeOfDay);
        if (syncedSalang < earliestBoundary && hostBaseSalang >= earliestBoundary)
        {
            return new(
                false,
                $"Pairing rejected: synced Salang ({syncedSalang:h:mm tt}) would cross earlier than {earliestBoundary:h:mm tt} kitchen open without an approved early Host Salang.",
                matchType,
                syncedTahi,
                syncedSalang,
                diffMinutes,
                hostShiftMinutes,
                bellyShiftMinutes,
                syncedSalang.AddMinutes(bellyCookMinutes));
        }

        var bellyPullOffTime = syncedSalang.AddMinutes(bellyCookMinutes);
        return new(
            true,
            null,
            matchType,
            syncedTahi,
            syncedSalang,
            diffMinutes,
            hostShiftMinutes,
            bellyShiftMinutes,
            bellyPullOffTime);
    }

    internal static IReadOnlyList<MatchResult> Match(
        IReadOnlyList<Window> bellies,
        IReadOnlyList<Window> hosts,
        TimeSpan earliestSalangTimeOfDay,
        bool exactHostsOnly = false,
        Func<int, int, SteelPoleSyncResult, bool>? canShareTip = null)
    {
        if (bellies.Count == 0 || hosts.Count == 0)
            return [];

        var candidates = bellies.Select((belly, bellyIndex) => hosts
            .Select((host, index) => (
                Host: host,
                Index: index,
                Sync: EvaluateSteelPoleSync(host.Tahi, host.Salang, belly.Salang, 120, earliestSalangTimeOfDay)))
            .Where(candidate => candidate.Sync.IsValid
                && (!exactHostsOnly || candidate.Sync.MatchType == PiggybackMatchType.HostExact)
                && (canShareTip == null || canShareTip(bellyIndex, candidate.Index, candidate.Sync))
                && candidate.Host.Salang < candidate.Host.Departure
                && belly.Salang < belly.Departure)
            .OrderBy(candidate => Math.Abs((belly.Salang - candidate.Host.Salang).Ticks))
            .ThenBy(candidate => candidate.Sync.MatchType == PiggybackMatchType.HostExact ? 0 : 1)
            .ThenBy(candidate => candidate.Host.SortPriority)
            .ThenBy(candidate => candidate.Index)
            .ToArray()).ToArray();

        var matchByHost = Enumerable.Repeat(-1, hosts.Count).ToArray();
        var syncByHost = new SteelPoleSyncResult[hosts.Count];

        var order = Enumerable.Range(0, bellies.Count)
            .OrderBy(index => candidates[index].Length == 0 ? int.MaxValue : candidates[index].Length)
            .ThenBy(index => candidates[index].Length > 0
                ? Math.Abs((bellies[index].Salang - candidates[index][0].Host.Salang).Ticks)
                : long.MaxValue)
            .ThenBy(index => bellies[index].SortPriority)
            .ThenBy(index => index);

        foreach (var bellyIndex in order)
            Assign(bellyIndex, new HashSet<int>());

        return matchByHost.Select((bellyIndex, hostIndex) => (bellyIndex, hostIndex))
            .Where(pair => pair.bellyIndex >= 0)
            .Select(pair => new MatchResult(pair.bellyIndex, pair.hostIndex, syncByHost[pair.hostIndex]))
            .OrderBy(match => match.BellyIndex)
            .ToList();

        bool Assign(int bellyIndex, HashSet<int> visitedHosts)
        {
            foreach (var candidate in candidates[bellyIndex])
            {
                if (matchByHost[candidate.Index] == -1 && visitedHosts.Add(candidate.Index))
                {
                    matchByHost[candidate.Index] = bellyIndex;
                    syncByHost[candidate.Index] = candidate.Sync;
                    return true;
                }
            }

            foreach (var candidate in candidates[bellyIndex])
            {
                if (visitedHosts.Add(candidate.Index) && Assign(matchByHost[candidate.Index], visitedHosts))
                {
                    matchByHost[candidate.Index] = bellyIndex;
                    syncByHost[candidate.Index] = candidate.Sync;
                    return true;
                }
            }

            return false;
        }
    }

    internal static BellyPoleGroupSyncResult EvaluateBellyPoleGroupSync(
        IReadOnlyList<BellyPoleWindow> members,
        TimeSpan earliestSalangTimeOfDay,
        int maxAllowedMembers = 4)
    {
        if (members.Count < 2)
        {
            return new(false, "A Belly-Only Steel Pole requires at least 2 bellies.", default, default, 0, []);
        }
        if (members.Count > maxAllowedMembers)
        {
            return new(false, $"A Belly-Only Steel Pole supports at most {maxAllowedMembers} bellies.", default, default, 0, []);
        }

        var minSalang = members.Min(m => m.Salang);
        var maxSalang = members.Max(m => m.Salang);
        var spreadSpan = maxSalang - minSalang;
        var spreadMinutes = (int)Math.Round(spreadSpan.TotalMinutes);

        if (spreadSpan > Tolerance)
        {
            return new(
                false,
                $"Belly-only pole requires baseline Salang times within ±30 minutes (currently {spreadMinutes}m spread).",
                default,
                minSalang,
                spreadMinutes,
                []);
        }

        var syncedSalang = minSalang;
        var earliestMember = members
            .OrderBy(m => m.Salang)
            .ThenBy(m => m.Tahi)
            .ThenBy(m => m.SortPriority)
            .First();
        var earliestBoundary = syncedSalang.Date.Add(earliestSalangTimeOfDay);
        if (syncedSalang < earliestBoundary && !earliestMember.HasEarlyApproval)
        {
            return new(
                false,
                $"Belly-only pole rejected: synced Salang ({syncedSalang:h:mm tt}) would cross earlier than {earliestBoundary:h:mm tt} kitchen open without an approved early Salang.",
                earliestMember.Tahi,
                syncedSalang,
                spreadMinutes,
                []);
        }

        if (members.Any(m => syncedSalang >= m.Departure))
        {
            return new(
                false,
                "Belly-only pole rejected: synced Salang must be earlier than every member's departure or pickup time.",
                earliestMember.Tahi,
                syncedSalang,
                spreadMinutes,
                []);
        }

        var poleTahiOffset = earliestMember.Salang > earliestMember.Tahi
            ? earliestMember.Salang - earliestMember.Tahi
            : TimeSpan.Zero;
        var syncedTahi = syncedSalang - poleTahiOffset;

        var syncedMembers = new List<BellyPoleMemberSync>(members.Count);
        for (var i = 0; i < members.Count; i++)
        {
            var m = members[i];
            var shiftSpan = syncedSalang - m.Salang;
            var shiftMinutes = (int)Math.Round(shiftSpan.TotalMinutes);
            syncedMembers.Add(new BellyPoleMemberSync(i, syncedTahi, syncedSalang, shiftMinutes));
        }

        return new(
            true,
            null,
            syncedTahi,
            syncedSalang,
            spreadMinutes,
            syncedMembers);
    }

    internal static IReadOnlyList<BellyAutoCluster> AutoClusterBellies(
        IReadOnlyList<BellyPoleWindow> bellies,
        TimeSpan earliestSalangTimeOfDay,
        int maxSafePerPole)
    {
        var limit = Math.Clamp(maxSafePerPole, 2, 4);
        if (bellies.Count < 2)
            return [];

        var sortedIndices = Enumerable.Range(0, bellies.Count)
            .OrderBy(i => bellies[i].Salang)
            .ThenBy(i => bellies[i].Tahi)
            .ThenBy(i => bellies[i].SortPriority)
            .ThenBy(i => i)
            .ToList();

        var clusters = new List<BellyAutoCluster>();
        var cursor = 0;
        while (cursor < sortedIndices.Count)
        {
            var groupIndices = new List<int> { sortedIndices[cursor] };
            var groupWindows = new List<BellyPoleWindow> { bellies[sortedIndices[cursor]] };
            BellyPoleGroupSyncResult? bestSync = null;

            for (var next = cursor + 1; next < sortedIndices.Count && groupIndices.Count < limit; next++)
            {
                var nextIdx = sortedIndices[next];
                var nextWindow = bellies[nextIdx];
                if ((nextWindow.Salang - groupWindows[0].Salang) > Tolerance)
                    break;

                var candidateWindows = new List<BellyPoleWindow>(groupWindows) { nextWindow };
                var sync = EvaluateBellyPoleGroupSync(candidateWindows, earliestSalangTimeOfDay, limit);
                if (!sync.IsValid)
                    break;

                groupIndices.Add(nextIdx);
                groupWindows = candidateWindows;
                bestSync = sync;
            }

            if (groupIndices.Count >= 2 && bestSync is { IsValid: true })
            {
                clusters.Add(new BellyAutoCluster(groupIndices, bestSync.Value));
                cursor += groupIndices.Count;
            }
            else
            {
                cursor += 1;
            }
        }

        return clusters;
    }

    internal static List<T> OrderWithLockedPoles<T>(
        IReadOnlyList<T> rows,
        IReadOnlyList<(int HostKey, int BellyKey)> lockedPairs,
        Func<T, int> getKey,
        Func<T, (DateTime Salang, DateTime Tahi, int OrderItemId, int UnitIndex)> sortKey)
    {
        var groups = lockedPairs
            .Select(pair => (IReadOnlyList<int>)new[] { pair.HostKey, pair.BellyKey })
            .ToList();
        return OrderWithPoles(rows, groups, getKey, sortKey);
    }

    internal static List<T> OrderWithPoles<T>(
        IReadOnlyList<T> rows,
        IReadOnlyList<IReadOnlyList<int>> poleGroups,
        Func<T, int> getKey,
        Func<T, (DateTime Salang, DateTime Tahi, int OrderItemId, int UnitIndex)> sortKey)
    {
        if (rows.Count <= 1 || poleGroups.Count == 0)
            return rows.OrderBy(sortKey).ToList();

        var byKey = rows.ToDictionary(getKey);
        var followersByLeader = new Dictionary<int, List<T>>();
        var attachedFollowerKeys = new HashSet<int>();

        foreach (var group in poleGroups)
        {
            if (group.Count < 2) continue;
            var leaderKey = group[0];
            if (!byKey.ContainsKey(leaderKey) || attachedFollowerKeys.Contains(leaderKey))
                continue;

            var followers = new List<T>();
            for (var i = 1; i < group.Count; i++)
            {
                var followerKey = group[i];
                if (followerKey == leaderKey || !byKey.TryGetValue(followerKey, out var followerRow))
                    continue;
                if (attachedFollowerKeys.Add(followerKey))
                    followers.Add(followerRow);
            }

            if (followers.Count > 0 && followersByLeader.TryAdd(leaderKey, followers))
            {
                // Leader owns these followers
            }
            else
            {
                foreach (var f in followers)
                    attachedFollowerKeys.Remove(getKey(f));
            }
        }

        var ordered = new List<T>(rows.Count);
        foreach (var row in rows.Where(r => !attachedFollowerKeys.Contains(getKey(r))).OrderBy(sortKey))
        {
            ordered.Add(row);
            if (followersByLeader.TryGetValue(getKey(row), out var followers))
                ordered.AddRange(followers);
        }
        return ordered;
    }
}
