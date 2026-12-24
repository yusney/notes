using MediatR;
using Notes.Application.Common.Models;
using Notes.Domain.Entities;

namespace Notes.Application.Features.Users.Queries.GetUserSecretKey;

public record GetUserSecretKeyQuery(Guid UserId) : IRequest<Result<UserSecretKeyDto>>;

public record UserSecretKeyDto(
    int KdfIterations,
    string PasswordSalt,
    string PasswordWrappedKey,
    string RecoverySalt,
    string RecoveryWrappedKey,
    DateTime UpdatedAt)
{
    public static UserSecretKeyDto From(UserSecretKey key)
        => new(key.KdfIterations, key.PasswordSalt, key.PasswordWrappedKey,
            key.RecoverySalt, key.RecoveryWrappedKey, key.UpdatedAt);
}
