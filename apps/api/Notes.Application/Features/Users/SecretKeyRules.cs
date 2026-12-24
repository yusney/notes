using FluentValidation;

namespace Notes.Application.Features.Users;

/// <summary>Shared validation of the client-encrypted secret key material.</summary>
internal static class SecretKeyRules
{
    private const int MaxLength = 512;

    public static IRuleBuilderOptions<T, string> OpaqueBase64<T>(this IRuleBuilderInitial<T, string> rule)
        => rule.Cascade(CascadeMode.Stop)
            .NotEmpty().WithMessage("{PropertyName} is required.")
            .MaximumLength(MaxLength).WithMessage("{PropertyName} must be at most 512 characters.")
            .Must(IsBase64).WithMessage("{PropertyName} must be base64.");

    public static IRuleBuilderOptions<T, int> KdfIterations<T>(this IRuleBuilder<T, int> rule)
        => rule.InclusiveBetween(100_000, 10_000_000)
            .WithMessage("KdfIterations must be between 100000 and 10000000.");

    private static bool IsBase64(string value)
        => Convert.TryFromBase64String(value, new byte[value.Length], out _);
}
