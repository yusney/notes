using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence.Repositories;

namespace Notes.Infrastructure.Tests.Persistence;

[Collection("Postgres")]
public sealed class UserSecretKeyRepositoryTests
{
    private readonly PostgresFixture _fixture;

    public UserSecretKeyRepositoryTests(PostgresFixture fixture) => _fixture = fixture;

    private async Task<Guid> CreateUserAsync()
    {
        await using var db = _fixture.CreateDbContext();
        var userId = Guid.NewGuid();
        await db.Users.AddAsync(User.CreateLocal(userId, new Email($"key-user-{userId:N}@example.com"), "Key User", "$2b$12$fakehash"));
        await db.SaveChangesAsync();
        return userId;
    }

    private async Task AddKeyAsync(Guid userId)
    {
        await using var db = _fixture.CreateDbContext();
        await new UserSecretKeyRepository(db).AddAsync(UserSecretKey.Create(userId, 600_000, "ps", "pw", "rs", "rw"));
        await db.SaveChangesAsync();
    }

    private async Task<UserSecretKey?> FindAsync(Guid userId)
    {
        await using var db = _fixture.CreateDbContext();
        return await new UserSecretKeyRepository(db).GetByUserIdAsync(userId);
    }

    [Fact]
    public async Task AddAsync_ThenGet_ReturnsOnlyThatUsersKey()
    {
        var userId = await CreateUserAsync();
        var otherId = await CreateUserAsync();
        await AddKeyAsync(userId);

        var found = await FindAsync(userId);
        found.Should().NotBeNull();
        found!.PasswordWrappedKey.Should().Be("pw");
        found.RecoveryWrappedKey.Should().Be("rw");
        (await FindAsync(otherId)).Should().BeNull();
    }

    [Fact]
    public async Task Rewrap_IsPersisted()
    {
        var userId = await CreateUserAsync();
        await AddKeyAsync(userId);

        await using (var db = _fixture.CreateDbContext())
        {
            var key = await new UserSecretKeyRepository(db).GetByUserIdAsync(userId);
            key!.Rewrap(700_000, "ps2", "pw2");
            await db.SaveChangesAsync();
        }

        var updated = await FindAsync(userId);
        updated!.KdfIterations.Should().Be(700_000);
        updated.PasswordWrappedKey.Should().Be("pw2");
        updated.RecoveryWrappedKey.Should().Be("rw");
    }

    [Fact]
    public async Task SecondKeyForSameUser_IsRejectedByTheDatabase()
    {
        var userId = await CreateUserAsync();
        await AddKeyAsync(userId);

        var act = () => AddKeyAsync(userId);

        await act.Should().ThrowAsync<DbUpdateException>();
    }

    [Fact]
    public async Task DeleteWithAllData_RemovesTheKey()
    {
        var userId = await CreateUserAsync();
        await AddKeyAsync(userId);

        await using (var db = _fixture.CreateDbContext())
        {
            await new UserRepository(db).DeleteWithAllDataAsync(userId);
            await db.SaveChangesAsync();
        }

        (await FindAsync(userId)).Should().BeNull();
    }
}
