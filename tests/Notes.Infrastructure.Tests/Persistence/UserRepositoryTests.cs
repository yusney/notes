using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence.Repositories;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// Tasks 4.5 & 4.6: Integration tests for UserRepository.
/// </summary>
[Collection("Postgres")]
public sealed class UserRepositoryTests
{
    private readonly PostgresFixture _fixture;

    public UserRepositoryTests(PostgresFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task AddAsync_AndGetByIdAsync_ReturnsUser()
    {
        await using var db = _fixture.CreateDbContext();
        var repo = new UserRepository(db);

        var userId = Guid.NewGuid();
        var user = User.CreateLocal(userId, new Email($"repo-{userId:N}@example.com"), "Repo User", "$2b$12$fakehash");

        await repo.AddAsync(user);
        await db.SaveChangesAsync();

        var found = await repo.GetByIdAsync(userId);
        found.Should().NotBeNull();
        found!.Id.Should().Be(userId);
        found.DisplayName.Should().Be("Repo User");
    }

    [Fact]
    public async Task GetByIdAsync_NonExistentId_ReturnsNull()
    {
        await using var db = _fixture.CreateDbContext();
        var repo = new UserRepository(db);

        var result = await repo.GetByIdAsync(Guid.NewGuid());
        result.Should().BeNull();
    }

    [Fact]
    public async Task GetByEmailAsync_ExistingEmail_ReturnsUser()
    {
        await using var db = _fixture.CreateDbContext();
        var repo = new UserRepository(db);

        var email = $"email-lookup-{Guid.NewGuid():N}@example.com";
        var user = User.CreateLocal(Guid.NewGuid(), new Email(email), "Email Lookup", "$2b$12$fakehash");

        await repo.AddAsync(user);
        await db.SaveChangesAsync();

        var found = await repo.GetByEmailAsync(email);
        found.Should().NotBeNull();
        found!.Email.Value.Should().Be(email);
    }

    [Fact]
    public async Task GetByEmailAsync_NonExistentEmail_ReturnsNull()
    {
        await using var db = _fixture.CreateDbContext();
        var repo = new UserRepository(db);

        var result = await repo.GetByEmailAsync("nobody@nowhere.com");
        result.Should().BeNull();
    }

    [Fact]
    public async Task UpdateAsync_PersistsDisplayNameChange()
    {
        // Setup: create user
        var userId = Guid.NewGuid();
        await using (var writeDb = _fixture.CreateDbContext())
        {
            var writeRepo = new UserRepository(writeDb);
            var user = User.CreateLocal(userId, new Email($"update-{userId:N}@example.com"), "Original Name", "$2b$12$fakehash");
            await writeRepo.AddAsync(user);
            await writeDb.SaveChangesAsync();
        }

        // Mutate in a second context
        await using (var updateDb = _fixture.CreateDbContext())
        {
            var updateRepo = new UserRepository(updateDb);
            var user = await updateRepo.GetByIdAsync(userId);
            user!.UpdateDisplayName("Updated Name");
            await updateRepo.UpdateAsync(user);
            await updateDb.SaveChangesAsync();
        }

        // Verify with a third clean context
        await using var readDb = _fixture.CreateDbContext();
        var readRepo = new UserRepository(readDb);
        var found = await readRepo.GetByIdAsync(userId);
        found!.DisplayName.Should().Be("Updated Name");
    }

    // ── DeleteWithAllDataAsync ────────────────────────────────────────────────

    [Fact]
    public async Task DeleteWithAllDataAsync_RemovesUserAndAllOwnedRows_KeepsOtherUsersData()
    {
        var (victimId, victimNoteId, victimTagId) = await SeedUserWithAllDataAsync("victim");
        var (otherId, otherNoteId, otherTagId) = await SeedUserWithAllDataAsync("other");

        await using (var deleteDb = _fixture.CreateDbContext())
        {
            var repo = new UserRepository(deleteDb);
            await repo.DeleteWithAllDataAsync(victimId);
            await deleteDb.SaveChangesAsync();
        }

        await using var db = _fixture.CreateDbContext();
        (await CountOwnedRowsAsync(db, victimId, victimNoteId, victimTagId)).Should().Be(0);
        (await db.Users.CountAsync(u => u.Id == victimId)).Should().Be(0);

        // 1 note, 1 tab, 1 tag, 1 note-tag link, 1 shared link, 1 refresh token, 1 reset token, 1 preferences
        (await CountOwnedRowsAsync(db, otherId, otherNoteId, otherTagId)).Should().Be(8);
        (await db.Users.CountAsync(u => u.Id == otherId)).Should().Be(1);
    }

    private async Task<(Guid UserId, Guid NoteId, Guid TagId)> SeedUserWithAllDataAsync(string label)
    {
        await using var db = _fixture.CreateDbContext();
        var userId = Guid.NewGuid();
        var user = User.CreateLocal(userId, new Email($"{label}-{userId:N}@example.com"), "Delete Me", "$2b$12$fakehash");
        var tab = new Tab(Guid.NewGuid(), userId, "General", 0);
        var tag = Tag.Create(userId, $"tag-{label}");
        var note = new Note(Guid.NewGuid(), userId, tab.Id, "Title", "Content", "en", DateTime.UtcNow);
        note.AddTag(tag);

        db.Users.Add(user);
        db.Tabs.Add(tab);
        db.Tags.Add(tag);
        db.Notes.Add(note);
        db.SharedLinks.Add(SharedLink.Create(note.Id, userId));
        db.RefreshTokens.Add(new RefreshToken(Guid.NewGuid(), userId, $"rt-{Guid.NewGuid():N}", DateTime.UtcNow));
        db.PasswordResetTokens.Add(PasswordResetToken.Create(userId).Token);
        db.UserPreferences.Add(UserPreferences.Create(userId));
        await db.SaveChangesAsync();

        return (userId, note.Id, tag.Id);
    }

    private static async Task<int> CountOwnedRowsAsync(Notes.Infrastructure.Persistence.ApplicationDbContext db, Guid userId, Guid noteId, Guid tagId)
    {
        var noteTags = await db.Database
            .SqlQuery<int>($"SELECT COUNT(*)::int AS \"Value\" FROM \"NoteTags\" WHERE \"NoteId\" = {noteId} OR \"TagId\" = {tagId}")
            .SingleAsync();

        return noteTags
            + await db.Notes.CountAsync(n => n.UserId == userId)
            + await db.Tabs.CountAsync(t => t.UserId == userId)
            + await db.Tags.CountAsync(t => t.UserId == userId)
            + await db.SharedLinks.CountAsync(s => s.UserId == userId)
            + await db.RefreshTokens.CountAsync(r => r.UserId == userId)
            + await db.PasswordResetTokens.CountAsync(p => p.UserId == userId)
            + await db.UserPreferences.CountAsync(p => p.UserId == userId);
    }
}
