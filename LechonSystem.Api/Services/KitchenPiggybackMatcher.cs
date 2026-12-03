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

    internal static bool IsEligibleHostSize(string? size) =>
        size?.Trim().ToUpperInvariant() is "XXS" or "XS" or "S" or "M";

    internal static TimeSpan ParseEarliestSalangTime(string? earliestSalangTime) =>
        TimeOnly.TryParseExact((earliestSalangTime ?? "03:00").Trim(), "HH:mm", CultureInfo.InvariantCulture,
            DateTimeStyles.None, out var parsed)
            ? parsed.ToTimeSpan()
            : TimeSpan.FromHours(3);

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
        TimeSpan earliestSalangTimeOfDay)
    {
        if (bellies.Count == 0 || hosts.Count == 0)
            return [];

        var candidates = bellies.Select(belly => hosts
            .Select((host, index) => (
                Host: host,
                Index: index,
                Sync: EvaluateSteelPoleSync(host.Tahi, host.Salang, belly.Salang, 120, earliestSalangTimeOfDay)))
            .Where(candidate => candidate.Sync.IsValid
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

    internal static List<T> OrderWithLockedPoles<T>(
        IReadOnlyList<T> rows,
        IReadOnlyList<(int HostKey, int BellyKey)> lockedPairs,
        Func<T, int> getKey,
        Func<T, (DateTime Salang, DateTime Tahi, int OrderItemId, int UnitIndex)> sortKey)
    {
        if (rows.Count <= 1 || lockedPairs.Count == 0)
            return rows.OrderBy(sortKey).ToList();

        var byKey = rows.ToDictionary(getKey);
        var bellyByHost = new Dictionary<int, T>();
        var lockedBellyKeys = new HashSet<int>();
        foreach (var (hostKey, bellyKey) in lockedPairs)
        {
            if (hostKey == bellyKey || !byKey.ContainsKey(hostKey) || !byKey.TryGetValue(bellyKey, out var bellyRow))
                continue;
            if (!lockedBellyKeys.Contains(bellyKey) && bellyByHost.TryAdd(hostKey, bellyRow))
                lockedBellyKeys.Add(bellyKey);
        }

        var ordered = new List<T>(rows.Count);
        foreach (var row in rows.Where(r => !lockedBellyKeys.Contains(getKey(r))).OrderBy(sortKey))
        {
            ordered.Add(row);
            if (bellyByHost.TryGetValue(getKey(row), out var pairedBelly))
                ordered.Add(pairedBelly);
        }
        return ordered;
    }
}
