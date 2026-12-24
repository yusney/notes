using Notes.Domain.Entities;

namespace Notes.Domain.Tests;

public class UserSecretKeyEntityTests
{
    [Fact]
    public void Create_StoresTheOpaqueMaterialAndTimestamps()
    {
        var userId = Guid.NewGuid();
        var before = DateTime.UtcNow;

        var key = UserSecretKey.Create(userId, 600_000, "ps", "pw", "rs", "rw");

        Assert.NotEqual(Guid.Empty, key.Id);
        Assert.Equal(userId, key.UserId);
        Assert.Equal(600_000, key.KdfIterations);
        Assert.Equal("ps", key.PasswordSalt);
        Assert.Equal("pw", key.PasswordWrappedKey);
        Assert.Equal("rs", key.RecoverySalt);
        Assert.Equal("rw", key.RecoveryWrappedKey);
        Assert.True(key.CreatedAt >= before);
        Assert.Equal(key.CreatedAt, key.UpdatedAt);
    }

    [Fact]
    public void Create_EmptyUserId_Throws()
    {
        Assert.Throws<ArgumentException>(() => UserSecretKey.Create(Guid.Empty, 600_000, "ps", "pw", "rs", "rw"));
    }

    [Fact]
    public void Rewrap_ReplacesPasswordMaterialAndKeepsRecovery()
    {
        var key = UserSecretKey.Create(Guid.NewGuid(), 600_000, "ps", "pw", "rs", "rw");
        var createdAt = key.CreatedAt;

        key.Rewrap(700_000, "ps2", "pw2");

        Assert.Equal(700_000, key.KdfIterations);
        Assert.Equal("ps2", key.PasswordSalt);
        Assert.Equal("pw2", key.PasswordWrappedKey);
        Assert.Equal("rs", key.RecoverySalt);
        Assert.Equal("rw", key.RecoveryWrappedKey);
        Assert.Equal(createdAt, key.CreatedAt);
        Assert.True(key.UpdatedAt >= createdAt);
    }
}
