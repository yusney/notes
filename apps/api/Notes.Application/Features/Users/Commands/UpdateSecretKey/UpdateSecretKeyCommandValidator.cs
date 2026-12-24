using FluentValidation;

namespace Notes.Application.Features.Users.Commands.UpdateSecretKey;

public class UpdateSecretKeyCommandValidator : AbstractValidator<UpdateSecretKeyCommand>
{
    public UpdateSecretKeyCommandValidator()
    {
        RuleFor(c => c.UserId).NotEmpty().WithMessage("UserId is required.");
        RuleFor(c => c.KdfIterations).KdfIterations();
        RuleFor(c => c.PasswordSalt).OpaqueBase64();
        RuleFor(c => c.PasswordWrappedKey).OpaqueBase64();
    }
}
