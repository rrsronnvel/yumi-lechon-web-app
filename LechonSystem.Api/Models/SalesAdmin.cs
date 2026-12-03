using System.ComponentModel.DataAnnotations;

namespace LechonSystem.Api.Models;

public sealed class SalesAdmin
{
    public int Id { get; set; }
    [MaxLength(64)]
    public string Name { get; set; } = string.Empty;
    [MaxLength(1024)]
    public string? AliasesCsv { get; set; }
    public bool IsActive { get; set; } = true;
    public int SortOrder { get; set; }
}
