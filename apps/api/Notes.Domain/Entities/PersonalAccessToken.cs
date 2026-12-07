using System.Security.Cryptography;
using System.Text;

namespace Notes.Domain.Entities;

/// <summary>
/// Personal access token for the MCP endpoint. Only the SHA-256 hash is
/// stored; the plain token is returned once on creation. Revoking a token
/// deletes it. Read-only tokens can search and read notes; tokens with
/// <see cref="CanWrite"/> can also create them.
/// </summary>
public sealed class PersonalAccessToken
{
    public const string Prefix = "ntk_";
    public const int MaxNameLength = 100;

    public Guid Id { get; }
    public Guid UserId { get; }
    public string Name { get; }
    public string TokenHash { get; }
    public bool CanWrite { get; }
    public DateTime CreatedAt { get; }
    public DateTime? LastUsedAt { get; private set; }

    // Required by EF Core for materialization — do NOT use in application code
    private PersonalAccessToken() { Name = null!; TokenHash = null!; }

    private PersonalAccessToken(Guid id, Guid userId, string name, string tokenHash, bool canWrite, DateTime createdAt)
    {
        Id = id;
        UserId = userId;
        Name = name;
        TokenHash = tokenHash;
        CanWrite = canWrite;
        CreatedAt = createdAt;
    }

    /// <summary>Creates a token. Returns the entity and the plain token (shown once).</summary>
    public static (PersonalAccessToken Token, string PlainToken) Create(Guid userId, string name, bool canWrite, DateTime now)
    {
        var trimmed = name?.Trim() ?? "";
        if (trimmed.Length == 0)
            throw new ArgumentException("Token name is required.", nameof(name));
        if (trimmed.Length > MaxNameLength)
            throw new ArgumentException($"Token name must be at most {MaxNameLength} characters.", nameof(name));

        var plain = Prefix + Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))
            .Replace('+', '-').Replace('/', '_').TrimEnd('=');

        return (new PersonalAccessToken(Guid.NewGuid(), userId, trimmed, HashOf(plain), canWrite, now), plain);
    }

    /// <summary>The stored form of a plain token: lowercase hex SHA-256.</summary>
    public static string HashOf(string plainToken)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(plainToken))).ToLowerInvariant();

    public void MarkUsed(DateTime at) => LastUsedAt = at;
}
