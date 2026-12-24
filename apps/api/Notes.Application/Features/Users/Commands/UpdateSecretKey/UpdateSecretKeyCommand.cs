using MediatR;
using Notes.Application.Common.Models;
using Notes.Application.Features.Users.Queries.GetUserSecretKey;

namespace Notes.Application.Features.Users.Commands.UpdateSecretKey;

public record UpdateSecretKeyCommand(
    Guid UserId,
    int KdfIterations,
    string PasswordSalt,
    string PasswordWrappedKey) : IRequest<Result<UpdateSecretKeyResult>>;

/// <summary><see cref="Key"/> is null when the user has no secret key.</summary>
public record UpdateSecretKeyResult(UserSecretKeyDto? Key);
