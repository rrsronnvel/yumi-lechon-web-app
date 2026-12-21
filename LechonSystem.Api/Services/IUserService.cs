using System.Collections.Generic;
using System.Threading.Tasks;
using LechonSystem.Api.DTOs;

namespace LechonSystem.Api.Services;

public interface IUserService
{
    Task<List<UserListItemDto>> GetUsersAsync();
    Task<UserListItemDto> CreateUserAsync(CreateUserRequest request, bool actorIsOwner);
    Task<UserListItemDto> UpdateUserAsync(int userId, UpdateUserRequest request, string currentUsername, bool actorIsOwner);
    Task UpdatePasswordAsync(int userId, string newPassword, bool actorIsOwner);
    Task<UserListItemDto> ToggleUserStatusAsync(int userId, bool isActive, string currentUsername, bool actorIsOwner);
    Task<UserListItemDto> UpdatePermissionsAsync(int userId, bool canAssignRiders, bool actorIsOwner);
}
