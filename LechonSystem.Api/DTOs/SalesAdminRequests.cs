using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace LechonSystem.Api.DTOs;

public sealed class SaveSalesAdminRequest
{
    [Required, MaxLength(64)]
    public string Name { get; set; } = string.Empty;
    [MaxLength(1024)]
    public string? AliasesCsv { get; set; }
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}

public sealed record UpdateAssistedAdminRequest([property: JsonRequired] string? AssistedByAdmin);
