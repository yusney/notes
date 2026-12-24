using MediatR;
using Notes.Application.Common.Models;
using Notes.Application.Features.Users.Queries.GetUserSecretKey;

namespace Notes.Application.Features.Users.Commands.CreateSecretKey;

public record CreateSecretKeyCommand(
    Guid UserId,
    int KdfIterations,
    string PasswordSalt,
    string PasswordWrappedKey,
    string RecoverySalt,
    string RecoveryWrappedKey) : IRequest<Result<CreateSecretKeyResult>>;

public enum CreateSecretKeyStatus { Created, AlreadyExists }

/// <summary><see cref="Key"/> is set only when the key was created.</summary>
public record CreateSecretKeyResult(CreateSecretKeyStatus Status, UserSecretKeyDto? Key = null);
