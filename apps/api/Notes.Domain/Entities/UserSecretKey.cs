namespace Notes.Domain.Entities;

/// <summary>
/// A user's secret key, wrapped by the client with their password and with a
/// recovery code. The server only stores this opaque material: it never sees
/// the password, the recovery code or the key itself. 1:1 with User.
/// </summary>
public sealed class UserSecretKey
{
    public Guid Id { get; }
    public Guid UserId { get; }
    public int KdfIterations { get; private set; }
    public string PasswordSalt { get; private set; } = string.Empty;
    public string PasswordWrappedKey { get; private set; } = string.Empty;
    public string RecoverySalt { get; private set; } = string.Empty;
    public string RecoveryWrappedKey { get; private set; } = string.Empty;
    public DateTime CreatedAt { get; }
    public DateTime UpdatedAt { get; private set; }

    // Required by EF Core
    private UserSecretKey() { }

    private UserSecretKey(Guid userId, int kdfIterations, string passwordSalt, string passwordWrappedKey,
        string recoverySalt, string recoveryWrappedKey)
    {
        Id = Guid.NewGuid();
        UserId = userId;
        KdfIterations = kdfIterations;
        PasswordSalt = passwordSalt;
        PasswordWrappedKey = passwordWrappedKey;
        RecoverySalt = recoverySalt;
        RecoveryWrappedKey = recoveryWrappedKey;
        CreatedAt = UpdatedAt = DateTime.UtcNow;
    }

    public static UserSecretKey Create(Guid userId, int kdfIterations, string passwordSalt, string passwordWrappedKey,
        string recoverySalt, string recoveryWrappedKey)
    {
        if (userId == Guid.Empty)
            throw new ArgumentException("UserId cannot be empty.", nameof(userId));

        return new UserSecretKey(userId, kdfIterations, passwordSalt, passwordWrappedKey, recoverySalt, recoveryWrappedKey);
    }

    /// <summary>
    /// Replaces the password-wrapped copy of the key (password change or
    /// recovery). The recovery copy is unchanged.
    /// </summary>
    public void Rewrap(int kdfIterations, string passwordSalt, string passwordWrappedKey)
    {
        KdfIterations = kdfIterations;
        PasswordSalt = passwordSalt;
        PasswordWrappedKey = passwordWrappedKey;
        UpdatedAt = DateTime.UtcNow;
    }
}
