using System.ComponentModel.DataAnnotations;
using LechonSystem.Api.Common;
namespace LechonSystem.Api.Models;

public class User
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string PasswordHash { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    [ConcurrencyCheck]
    public string Role { get; set; } = AppRoles.Cashier;
    public bool CanAssignRiders { get; set; } = false;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
