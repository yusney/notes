using MediatR;
using Notes.Application.Common.Models;
using Notes.Domain.Entities;

namespace Notes.Application.Features.Users.Queries.GetUserProfile;

public record GetUserProfileQuery(Guid UserId) : IRequest<Result<UserProfileDto>>;

public record UserProfileDto(
    Guid Id,
    string DisplayName,
    string Email,
    string Provider,
    DateTime CreatedAt,
    bool HasPassword)
{
    /// <summary>
    /// Maps a user to its profile. <see cref="HasPassword"/> is true whenever a password hash is
    /// stored, which includes OAuth accounts that set one through forgot/reset password.
    /// </summary>
    public static UserProfileDto From(User user) => new(
        user.Id,
        user.DisplayName,
        user.Email.Value,
        user.Provider.ToString(),
        user.CreatedAt,
        user.PasswordHash is not null);
}
