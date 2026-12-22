using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace LechonSystem.Api.Models;

public static class ShiftStationCodes
{
    public const string TagaChop = "TagaChop";
    public const string TagaTahi = "TagaTahi";
    public const string TagaLechon = "TagaLechon";
    public const string KitchenFreebies = "KitchenFreebies";
    public const string TagaPack = "TagaPack";

    public static readonly string[] All =
    [
        TagaChop,
        TagaTahi,
        TagaLechon,
        KitchenFreebies,
        TagaPack
    ];

    public static string Normalize(string? value)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
            throw new ArgumentException("Station is required.");

        foreach (var code in All)
        {
            if (string.Equals(code, trimmed, StringComparison.OrdinalIgnoreCase))
                return code;
        }

        throw new ArgumentException($"Invalid station '{trimmed}'. Allowed: {string.Join(", ", All)}.");
    }
}

public static class TagaLechonSubGroups
{
    public const string Pit1To7 = "Pit 1-7";
    public const string Pit8To14 = "Pit 8-14";
    public const string Oven = "Oven";

    public static readonly string[] All = [Pit1To7, Pit8To14, Oven];

    public static string? Normalize(string? station, string? subGroup)
    {
        var trimmed = subGroup?.Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
            return null;

        if (string.Equals(station, ShiftStationCodes.TagaLechon, StringComparison.OrdinalIgnoreCase))
        {
            var compact = trimmed.Replace("–", "-").Replace("—", "-");
            if (string.Equals(compact, Pit1To7, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(compact, "Team A", StringComparison.OrdinalIgnoreCase))
                return Pit1To7;
            if (string.Equals(compact, Pit8To14, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(compact, "Team B", StringComparison.OrdinalIgnoreCase))
                return Pit8To14;
            if (string.Equals(compact, Oven, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(compact, "Peak Oven", StringComparison.OrdinalIgnoreCase))
                return Oven;
        }

        return trimmed.Length > 40 ? trimmed[..40] : trimmed;
    }
}

[Table("DispatchCrewMembers")]
public class DispatchCrewMember
{
    [Key]
    public int Id { get; set; }

    [Required]
    [MaxLength(100)]
    public string FullName { get; set; } = string.Empty;

    [Required]
    [MaxLength(40)]
    public string DefaultStation { get; set; } = ShiftStationCodes.TagaTahi;

    [MaxLength(40)]
    public string? DefaultSubGroup { get; set; }

    public bool IsActive { get; set; } = true;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

[Table("DailyShiftSettings")]
public class DailyShiftSetting
{
    [Key]
    public int Id { get; set; }

    [Column(TypeName = "date")]
    public DateOnly ScheduleDate { get; set; }

    public int WholePigTahiMinutes { get; set; } = 15;

    public int BellyTahiMinutes { get; set; } = 5;

    [MaxLength(100)]
    public string? UpdatedBy { get; set; }

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

[Table("DailyShiftBlocks")]
public class DailyShiftBlock
{
    [Key]
    public int Id { get; set; }

    [Column(TypeName = "date")]
    public DateOnly ScheduleDate { get; set; }

    [Required]
    [MaxLength(80)]
    public string Label { get; set; } = string.Empty;

    /// <summary>
    /// Signed minutes relative to ScheduleDate 00:00 PH time.
    /// Example: -60 = Prev 11:00 PM, 0 = 12:00 AM, 480 = 8:00 AM.
    /// </summary>
    public int StartOffsetMinutes { get; set; }

    /// <summary>
    /// Signed minutes relative to ScheduleDate 00:00 PH time. Must be &gt; StartOffsetMinutes and &lt;= 1560 (2:00 AM next day).
    /// </summary>
    public int EndOffsetMinutes { get; set; }

    public int SortOrder { get; set; }

    [MaxLength(250)]
    public string? Notes { get; set; }

    public List<DailyShiftAssignment> Assignments { get; set; } = [];
}

[Table("DailyShiftAssignments")]
public class DailyShiftAssignment
{
    [Key]
    public int Id { get; set; }

    public int ShiftBlockId { get; set; }

    [ForeignKey(nameof(ShiftBlockId))]
    public DailyShiftBlock? ShiftBlock { get; set; }

    public int CrewMemberId { get; set; }

    [ForeignKey(nameof(CrewMemberId))]
    public DispatchCrewMember? CrewMember { get; set; }

    [Required]
    [MaxLength(40)]
    public string Station { get; set; } = ShiftStationCodes.TagaTahi;

    [MaxLength(40)]
    public string? SubGroup { get; set; }

    [MaxLength(60)]
    public string? CustomTimeNote { get; set; }

    public int SortOrder { get; set; }
}
