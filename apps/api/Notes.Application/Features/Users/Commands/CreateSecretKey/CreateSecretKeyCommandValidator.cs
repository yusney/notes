using FluentValidation;

namespace Notes.Application.Features.Users.Commands.CreateSecretKey;

public class CreateSecretKeyCommandValidator : AbstractValidator<CreateSecretKeyCommand>
{
    public CreateSecretKeyCommandValidator()
    {
        RuleFor(c => c.UserId).NotEmpty().WithMessage("UserId is required.");
        RuleFor(c => c.KdfIterations).KdfIterations();
        RuleFor(c => c.PasswordSalt).OpaqueBase64();
        RuleFor(c => c.PasswordWrappedKey).OpaqueBase64();
        RuleFor(c => c.RecoverySalt).OpaqueBase64();
        RuleFor(c => c.RecoveryWrappedKey).OpaqueBase64();
    }
}
