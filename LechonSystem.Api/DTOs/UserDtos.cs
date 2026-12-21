using LechonSystem.Api.Common;
using System.ComponentModel.DataAnnotations;
namespace LechonSystem.Api.DTOs;

public class UserListItemDto
{
    public int Id { get; set; }
    public string Username { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string Role { get; set; } = string.Empty;
    public bool IsActive { get; set; }
    public bool CanAssignRiders { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class CreateUserRequest
{
    public string Username { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string Role { get; set; } = AppRoles.Cashier;
    public bool CanAssignRiders { get; set; }
}

public class UpdateUserPermissionsRequest
{
    [Required]
    public bool? CanAssignRiders { get; set; }
}

public class UpdateUserRequest
{
    public string FullName { get; set; } = string.Empty;
    public string Role { get; set; } = AppRoles.Cashier;
}

public class UpdateUserPasswordRequest
{
    public string NewPassword { get; set; } = string.Empty;
}

public class UpdateUserStatusRequest
{
    public bool IsActive { get; set; }
}
