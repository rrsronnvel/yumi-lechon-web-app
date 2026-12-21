using LechonSystem.Api.Common;
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using LechonSystem.Api.Data;
using LechonSystem.Api.DTOs;
using LechonSystem.Api.Models;

namespace LechonSystem.Api.Services;

public class UserService : IUserService
{
    private readonly LechonDbContext _context;

    public UserService(LechonDbContext context)
    {
        _context = context;
    }

    public async Task<List<UserListItemDto>> GetUsersAsync()
    {
        return await _context.Users
            .AsNoTracking()
            .OrderBy(u => u.Role == AppRoles.Owner ? 0 : 1)
            .ThenBy(u => u.CreatedAt)
            .Select(u => new UserListItemDto
            {
                Id = u.Id,
                Username = u.Username,
                FullName = u.FullName,
                Role = u.Role,
                CanAssignRiders = AppRoles.CanAssignRiders(u.Role, u.CanAssignRiders),
                IsActive = u.IsActive,
                CreatedAt = u.CreatedAt
            })
            .ToListAsync();
    }

    public async Task<UserListItemDto> CreateUserAsync(CreateUserRequest request, bool actorIsOwner)
    {
        if (request == null)
        {
            throw new ArgumentException("Request body cannot be null.");
        }

        if (string.IsNullOrWhiteSpace(request.FullName))
        {
            throw new ArgumentException("Full name is required.");
        }

        var username = request.Username?.Trim().ToLowerInvariant() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(username) || !Regex.IsMatch(username, "^[a-z0-9]{3,}$"))
        {
            throw new ArgumentException("Username must be lowercase alphanumeric and at least 3 characters.");
        }

        if (string.IsNullOrWhiteSpace(request.Password) || request.Password.Length < 6)
        {
            throw new ArgumentException("Password must be at least 6 characters.");
        }

        var normalizedRole = AppRoles.Normalize(request.Role);
        ProtectOwnerAccount(normalizedRole, actorIsOwner);

        bool usernameExists = await _context.Users
            .AnyAsync(u => u.Username.ToLower() == username);

        if (usernameExists)
        {
            throw new ArgumentException("Username is already taken.");
        }

        var newUser = new User
        {
            Username = username,
            FullName = request.FullName.Trim(),
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
            Role = normalizedRole,
            CanAssignRiders = normalizedRole == AppRoles.Cashier && request.CanAssignRiders,
            IsActive = true,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        _context.Users.Add(newUser);
        await _context.SaveChangesAsync();

        return ToListItem(newUser);
    }

    public async Task<UserListItemDto> UpdateUserAsync(int userId, UpdateUserRequest request, string currentUsername, bool actorIsOwner)
    {
        if (request == null) throw new ArgumentException("Request body cannot be null.");
        if (string.IsNullOrWhiteSpace(request.FullName)) throw new ArgumentException("Full name is required.");

        var user = await _context.Users.FirstOrDefaultAsync(candidate => candidate.Id == userId)
            ?? throw new KeyNotFoundException($"User with ID {userId} was not found.");
        ProtectOwnerAccount(user.Role, actorIsOwner);
        var normalizedRole = AppRoles.Normalize(request.Role);
        ProtectOwnerAccount(normalizedRole, actorIsOwner);

        if (string.Equals(user.Username, currentUsername, StringComparison.OrdinalIgnoreCase) &&
            user.Role == AppRoles.Owner && normalizedRole != AppRoles.Owner)
        {
            throw new InvalidOperationException("You cannot remove the Owner role from your own account.");
        }

        if (user.Role == AppRoles.Owner && normalizedRole != AppRoles.Owner && user.IsActive)
        {
            var otherActiveOwners = await _context.Users.CountAsync(candidate =>
                candidate.Id != user.Id && candidate.Role == AppRoles.Owner && candidate.IsActive);
            if (otherActiveOwners == 0)
            {
                throw new InvalidOperationException("At least one active Owner account must remain.");
            }
        }

        user.FullName = request.FullName.Trim();
        if (user.Role != normalizedRole)
            user.CanAssignRiders = false;
        user.Role = normalizedRole;
        user.UpdatedAt = DateTime.UtcNow;
        await _context.SaveChangesAsync();

        return ToListItem(user);
    }

    public async Task UpdatePasswordAsync(int userId, string newPassword, bool actorIsOwner)
    {
        if (string.IsNullOrWhiteSpace(newPassword) || newPassword.Length < 6)
        {
            throw new ArgumentException("Password must be at least 6 characters.");
        }

        var user = await _context.Users.FindAsync(userId);
        if (user == null)
        {
            throw new KeyNotFoundException($"User with ID {userId} was not found.");
        }

        ProtectOwnerAccount(user.Role, actorIsOwner);
        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(newPassword);
        user.UpdatedAt = DateTime.UtcNow;

        await _context.SaveChangesAsync();
    }

    public async Task<UserListItemDto> ToggleUserStatusAsync(int userId, bool isActive, string currentUsername, bool actorIsOwner)
    {
        var user = await _context.Users.FindAsync(userId);
        if (user == null)
        {
            throw new KeyNotFoundException($"User with ID {userId} was not found.");
        }

        ProtectOwnerAccount(user.Role, actorIsOwner);

        // Self-Preservation Guard
        if (!isActive && string.Equals(user.Username, currentUsername, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("You cannot deactivate your own account.");
        }

        if (!isActive && user.IsActive && user.Role == AppRoles.Owner)
        {
            var otherActiveOwners = await _context.Users.CountAsync(candidate =>
                candidate.Id != user.Id && candidate.Role == AppRoles.Owner && candidate.IsActive);
            if (otherActiveOwners == 0)
            {
                throw new InvalidOperationException("At least one active Owner account must remain.");
            }
        }

        user.IsActive = isActive;
        user.UpdatedAt = DateTime.UtcNow;

        await _context.SaveChangesAsync();

        return ToListItem(user);
    }

    public async Task<UserListItemDto> UpdatePermissionsAsync(int userId, bool canAssignRiders, bool actorIsOwner)
    {
        var user = await _context.Users.FindAsync(userId)
            ?? throw new KeyNotFoundException($"User with ID {userId} was not found.");
        ProtectOwnerAccount(user.Role, actorIsOwner);
        if (user.Role != AppRoles.Cashier)
            throw new ArgumentException("Assign Riders can only be changed for Cashier accounts.");

        user.CanAssignRiders = canAssignRiders;
        user.UpdatedAt = DateTime.UtcNow;
        await _context.SaveChangesAsync();
        return ToListItem(user);
    }

    private static UserListItemDto ToListItem(User user) => new()
    {
        Id = user.Id,
        Username = user.Username,
        FullName = user.FullName,
        Role = user.Role,
        CanAssignRiders = AppRoles.CanAssignRiders(user.Role, user.CanAssignRiders),
        IsActive = user.IsActive,
        CreatedAt = user.CreatedAt
    };

    private static void ProtectOwnerAccount(string targetRole, bool actorIsOwner)
    {
        if (!actorIsOwner && targetRole == AppRoles.Owner)
            throw new UnauthorizedAccessException("Only an Owner can manage an Owner account.");
    }
}
