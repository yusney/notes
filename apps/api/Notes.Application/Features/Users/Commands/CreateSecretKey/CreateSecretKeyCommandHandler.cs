using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;
using Notes.Application.Features.Users.Queries.GetUserSecretKey;
using Notes.Domain.Entities;

namespace Notes.Application.Features.Users.Commands.CreateSecretKey;

public class CreateSecretKeyCommandHandler : IRequestHandler<CreateSecretKeyCommand, Result<CreateSecretKeyResult>>
{
    private readonly IUserSecretKeyRepository _keys;
    private readonly IUnitOfWork _unitOfWork;

    public CreateSecretKeyCommandHandler(IUserSecretKeyRepository keys, IUnitOfWork unitOfWork)
    {
        _keys = keys;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result<CreateSecretKeyResult>> Handle(
        CreateSecretKeyCommand request, CancellationToken cancellationToken)
    {
        // Never overwrite: everything encrypted with the existing key would be lost.
        if (await _keys.GetByUserIdAsync(request.UserId, cancellationToken) is not null)
            return Result<CreateSecretKeyResult>.Ok(new(CreateSecretKeyStatus.AlreadyExists));

        var key = UserSecretKey.Create(request.UserId, request.KdfIterations,
            request.PasswordSalt, request.PasswordWrappedKey,
            request.RecoverySalt, request.RecoveryWrappedKey);
        await _keys.AddAsync(key, cancellationToken);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return Result<CreateSecretKeyResult>.Ok(new(CreateSecretKeyStatus.Created, UserSecretKeyDto.From(key)));
    }
}
