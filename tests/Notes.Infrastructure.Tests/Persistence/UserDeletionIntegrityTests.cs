using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence;
using Notes.Infrastructure.Persistence.Repositories;
using Npgsql;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// Data integrity around account deletion on real PostgreSQL:
/// FK cascades from Users to Tags / PasswordResetTokens, the migration that adds them
/// (including the cleanup of pre-existing orphan rows), and concurrent deletions.
/// </summary>
[Collection("Postgres")]
public sealed class UserDeletionIntegrityTests
{
    private const string MigrationBeforeUserForeignKeys = "20260508124527_AddUserPreferencesAndNoteFavorite";

    private readonly PostgresFixture _fixture;

    public UserDeletionIntegrityTests(PostgresFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task DeletingUserRow_CascadesToTagsAndPasswordResetTokens()
    {
        var userId = Guid.NewGuid();
        await using (var seed = _fixture.CreateDbContext())
        {
            seed.Users.Add(User.CreateLocal(userId, new Email($"cascade-{userId:N}@example.com"), "Cascade", "$2b$12$fakehash"));
            seed.Tags.Add(Tag.Create(userId, "cascade-tag"));
            seed.PasswordResetTokens.Add(PasswordResetToken.Create(userId).Token);
            seed.PersonalAccessTokens.Add(PersonalAccessToken.Create(userId, "cascade", false, DateTime.UtcNow).Token);
            await seed.SaveChangesAsync();
        }

        await using var db = _fixture.CreateDbContext();
        await db.Database.ExecuteSqlAsync($"DELETE FROM \"Users\" WHERE \"Id\" = {userId}");

        (await db.Tags.CountAsync(t => t.UserId == userId)).Should().Be(0);
        (await db.PasswordResetTokens.CountAsync(p => p.UserId == userId)).Should().Be(0);
        (await db.PersonalAccessTokens.CountAsync(t => t.UserId == userId)).Should().Be(0);
    }

    [Fact]
    public async Task InsertingTagOrResetTokenForMissingUser_IsRejectedByForeignKey()
    {
        var missingUserId = Guid.NewGuid();

        await using (var db = _fixture.CreateDbContext())
        {
            db.Tags.Add(Tag.Create(missingUserId, "orphan"));
            var act = () => db.SaveChangesAsync();
            await act.Should().ThrowAsync<DbUpdateException>();
        }

        await using (var db = _fixture.CreateDbContext())
        {
            db.PasswordResetTokens.Add(PasswordResetToken.Create(missingUserId).Token);
            var act = () => db.SaveChangesAsync();
            await act.Should().ThrowAsync<DbUpdateException>();
        }
    }

    [Fact]
    public async Task Migration_DeletesPreExistingOrphansThenAddsForeignKeys()
    {
        var builder = new NpgsqlConnectionStringBuilder(_fixture.ConnectionString)
        {
            Database = $"migration_{Guid.NewGuid():N}"
        };
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql(builder.ConnectionString)
            .Options;

        var ownerId = Guid.NewGuid();
        var orphanOwnerId = Guid.NewGuid();
        Guid keptTagId, orphanTagId, noteId;

        // Schema as it was before the FKs existed, with orphan rows left by old deletions.
        await using (var db = new ApplicationDbContext(options))
        {
            await db.GetService<IMigrator>().MigrateAsync(MigrationBeforeUserForeignKeys);

            var keptTag = Tag.Create(ownerId, "kept");
            var orphanTag = Tag.Create(orphanOwnerId, "orphan");

            db.PasswordResetTokens.Add(PasswordResetToken.Create(ownerId).Token);
            db.PasswordResetTokens.Add(PasswordResetToken.Create(orphanOwnerId).Token);
            await db.SaveChangesAsync();

            // Users, Tags, Tabs and Notes are written with SQL: the current
            // model has columns (e.g. DeletedAt, ChangeSeq, SyncSeq) that this
            // older schema does not.
            await db.Database.ExecuteSqlAsync(
                $"INSERT INTO \"Users\" (\"Id\", \"Email\", \"DisplayName\", \"PasswordHash\", \"Provider\", \"CreatedAt\") VALUES ({ownerId}, {$"owner-{ownerId:N}@example.com"}, 'Owner', '$2b$12$fakehash', 'Local', {DateTime.UtcNow})");
            await db.Database.ExecuteSqlAsync(
                $"INSERT INTO \"Tags\" (\"Id\", \"UserId\", \"Name\", \"CreatedAt\") VALUES ({keptTag.Id}, {ownerId}, {keptTag.Name}, {DateTime.UtcNow})");
            await db.Database.ExecuteSqlAsync(
                $"INSERT INTO \"Tags\" (\"Id\", \"UserId\", \"Name\", \"CreatedAt\") VALUES ({orphanTag.Id}, {orphanOwnerId}, {orphanTag.Name}, {DateTime.UtcNow})");
            var tabId = Guid.NewGuid();
            noteId = Guid.NewGuid();
            await db.Database.ExecuteSqlAsync(
                $"INSERT INTO \"Tabs\" (\"Id\", \"UserId\", \"Name\", \"Order\") VALUES ({tabId}, {ownerId}, 'General', 0)");
            await db.Database.ExecuteSqlAsync(
                $"INSERT INTO \"Notes\" (\"Id\", \"UserId\", \"TabId\", \"Title\", \"Content\", \"Language\", \"CreatedAt\") VALUES ({noteId}, {ownerId}, {tabId}, 'Title', 'Content', 'en', {DateTime.UtcNow})");
            await db.Database.ExecuteSqlAsync(
                $"INSERT INTO \"NoteTags\" (\"NoteId\", \"TagId\") VALUES ({noteId}, {keptTag.Id}), ({noteId}, {orphanTag.Id})");

            (keptTagId, orphanTagId) = (keptTag.Id, orphanTag.Id);
        }

        try
        {
            await using var db = new ApplicationDbContext(options);
            await db.Database.MigrateAsync();

            (await db.Database.GetPendingMigrationsAsync()).Should().BeEmpty();
            (await db.Tags.Select(t => t.Id).ToListAsync()).Should().BeEquivalentTo(new[] { keptTagId });
            (await db.PasswordResetTokens.Select(p => p.UserId).ToListAsync()).Should().BeEquivalentTo(new[] { ownerId });
            var noteTagIds = await db.Database
                .SqlQuery<Guid>($"SELECT \"TagId\" AS \"Value\" FROM \"NoteTags\" WHERE \"NoteId\" = {noteId}")
                .ToListAsync();
            noteTagIds.Should().BeEquivalentTo(new[] { keptTagId });
            noteTagIds.Should().NotContain(orphanTagId);
        }
        finally
        {
            await using var db = new ApplicationDbContext(options);
            await db.Database.EnsureDeletedAsync();
        }
    }

    [Fact]
    public async Task ConcurrentDeletes_LoserTrySaveReturnsFalse_AndUserNoLongerExists()
    {
        var userId = Guid.NewGuid();
        await using (var seed = _fixture.CreateDbContext())
        {
            var tab = new Tab(Guid.NewGuid(), userId, "General", 0);
            var tag = Tag.Create(userId, "race");
            var note = new Note(Guid.NewGuid(), userId, tab.Id, "Title", "Content", "en", DateTime.UtcNow);
            note.AddTag(tag);
            seed.Users.Add(User.CreateLocal(userId, new Email($"race-{userId:N}@example.com"), "Race", "$2b$12$fakehash"));
            seed.Tabs.Add(tab);
            seed.Tags.Add(tag);
            seed.Notes.Add(note);
            await seed.SaveChangesAsync();
        }

        // Both requests load and mark the same rows before either commits.
        await using var winnerDb = _fixture.CreateDbContext();
        await using var loserDb = _fixture.CreateDbContext();
        await new UserRepository(winnerDb).DeleteWithAllDataAsync(userId);
        await new UserRepository(loserDb).DeleteWithAllDataAsync(userId);

        (await winnerDb.TrySaveChangesAsync()).Should().BeTrue();
        (await loserDb.TrySaveChangesAsync()).Should().BeFalse();

        (await new UserRepository(loserDb).ExistsAsync(userId)).Should().BeFalse();
    }

    [Fact]
    public async Task ExistsAsync_ReturnsTrueOnlyForExistingUser()
    {
        var userId = Guid.NewGuid();
        await using (var seed = _fixture.CreateDbContext())
        {
            seed.Users.Add(User.CreateLocal(userId, new Email($"exists-{userId:N}@example.com"), "Exists", "$2b$12$fakehash"));
            await seed.SaveChangesAsync();
        }

        await using var db = _fixture.CreateDbContext();
        var repo = new UserRepository(db);

        (await repo.ExistsAsync(userId)).Should().BeTrue();
        (await repo.ExistsAsync(Guid.NewGuid())).Should().BeFalse();
    }
}
