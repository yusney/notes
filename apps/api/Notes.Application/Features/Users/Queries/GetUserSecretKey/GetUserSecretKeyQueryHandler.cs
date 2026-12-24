using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Users.Queries.GetUserSecretKey;

public class GetUserSecretKeyQueryHandler : IRequestHandler<GetUserSecretKeyQuery, Result<UserSecretKeyDto>>
{
    private readonly IUserSecretKeyRepository _keys;

    public GetUserSecretKeyQueryHandler(IUserSecretKeyRepository keys) => _keys = keys;

    public async Task<Result<UserSecretKeyDto>> Handle(
        GetUserSecretKeyQuery request, CancellationToken cancellationToken)
    {
        var key = await _keys.GetByUserIdAsync(request.UserId, cancellationToken);

        return key is null
            ? Result<UserSecretKeyDto>.Fail("No secret key is set up.")
            : Result<UserSecretKeyDto>.Ok(UserSecretKeyDto.From(key));
    }
}
