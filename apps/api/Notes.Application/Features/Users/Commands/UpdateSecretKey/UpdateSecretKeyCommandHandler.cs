using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;
using Notes.Application.Features.Users.Queries.GetUserSecretKey;

namespace Notes.Application.Features.Users.Commands.UpdateSecretKey;

public class UpdateSecretKeyCommandHandler : IRequestHandler<UpdateSecretKeyCommand, Result<UpdateSecretKeyResult>>
{
    private readonly IUserSecretKeyRepository _keys;
    private readonly IUnitOfWork _unitOfWork;

    public UpdateSecretKeyCommandHandler(IUserSecretKeyRepository keys, IUnitOfWork unitOfWork)
    {
        _keys = keys;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result<UpdateSecretKeyResult>> Handle(
        UpdateSecretKeyCommand request, CancellationToken cancellationToken)
    {
        var key = await _keys.GetByUserIdAsync(request.UserId, cancellationToken);
        if (key is null)
            return Result<UpdateSecretKeyResult>.Ok(new(null));

        key.Rewrap(request.KdfIterations, request.PasswordSalt, request.PasswordWrappedKey);
        await _unitOfWork.SaveChangesAsync(cancellationToken);

        return Result<UpdateSecretKeyResult>.Ok(new(UserSecretKeyDto.From(key)));
    }
}
