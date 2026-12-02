using MediatR;
using Notes.Application.Common.Interfaces;
using Notes.Application.Common.Models;

namespace Notes.Application.Features.Users.Commands.DeleteAccount;

public class DeleteAccountCommandHandler : IRequestHandler<DeleteAccountCommand, Result>
{
    public const string ConflictError = "Account deletion conflicted with another change. Try again.";

    private readonly IUserRepository _userRepository;
    private readonly IPasswordHasher _passwordHasher;
    private readonly IUnitOfWork _unitOfWork;

    public DeleteAccountCommandHandler(
        IUserRepository userRepository,
        IPasswordHasher passwordHasher,
        IUnitOfWork unitOfWork)
    {
        _userRepository = userRepository;
        _passwordHasher = passwordHasher;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result> Handle(DeleteAccountCommand request, CancellationToken cancellationToken)
    {
        var user = await _userRepository.GetByIdAsync(request.UserId, cancellationToken);
        // Already gone: a retry after a lost 204 converges instead of failing.
        if (user is null)
            return Result.Ok();

        // Accounts with a password must re-authenticate before a destructive action.
        if (user.PasswordHash is not null)
        {
            if (string.IsNullOrWhiteSpace(request.Password)
                || !_passwordHasher.Verify(request.Password, user.PasswordHash))
                return Result.Fail("Invalid password.");
        }

        await _userRepository.DeleteWithAllDataAsync(request.UserId, cancellationToken);
        if (await _unitOfWork.TrySaveChangesAsync(cancellationToken))
            return Result.Ok();

        // Concurrency conflict: nothing was committed. A simultaneous DELETE /api/user that
        // removed the account first is a success for this request too; any other conflict
        // (e.g. a note deleted meanwhile) left the account in place.
        return await _userRepository.ExistsAsync(request.UserId, cancellationToken)
            ? Result.Fail(ConflictError)
            : Result.Ok();
    }
}
