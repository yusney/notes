using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence.Repositories;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// The purge deletes for good what has been in the trash longer than the
/// retention, against real PostgreSQL (FKs, NoteTags, shared links).
/// </summary>
[Collection("Postgres")]
public sealed class TrashPurgeTests
{
    private readonly PostgresFixture _fixture;

    public TrashPurgeTests(PostgresFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task Purge_RemovesOnlyWhatIsPastTheCutoff_WithTagsLinksAndTabNotes()
    {
        var now = DateTime.UtcNow;
        var cutoff = now.AddDays(-3);
        var old = now.AddDays(-4);
        var userId = Guid.NewGuid();
        var liveTab = new Tab(Guid.NewGuid(), userId, "Viva", 0);
        var oldTab = new Tab(Guid.NewGuid(), userId, "Vieja", 1);
        var tag = Tag.Create(userId, "etiqueta");

        var live = new Note(Guid.NewGuid(), userId, liveTab.Id, "Viva", "c", "en", now);
        var recent = new Note(Guid.NewGuid(), userId, liveTab.Id, "Reciente", "c", "en", now);
        var expired = new Note(Guid.NewGuid(), userId, liveTab.Id, "Vencida", "c", "en", now);
        var inOldTab = new Note(Guid.NewGuid(), userId, oldTab.Id, "En pestaña vieja", "c", "en", now);
        expired.AddTag(tag);
        recent.MoveToTrash(now.AddDays(-1));
        expired.MoveToTrash(old);
        oldTab.MoveToTrash(old);
        inOldTab.MoveToTrash(old, deletedWithTab: true);

        await using (var db = _fixture.CreateDbContext())
        {
            db.Users.Add(User.CreateLocal(userId, new Email($"purge-{userId:N}@example.com"), "Purge", "$2b$12$fakehash"));
            db.Tabs.AddRange(liveTab, oldTab);
            db.Tags.Add(tag);
            db.Notes.AddRange(live, recent, expired, inOldTab);
            db.SharedLinks.Add(SharedLink.Create(expired.Id, userId));
            await db.SaveChangesAsync();
        }

        await using (var db = _fixture.CreateDbContext())
        {
            var removed = await new TrashRepository(db).PurgeAsync(cutoff);
            removed.Should().Be(3, "the expired note, the old tab and its note");
        }

        await using (var db = _fixture.CreateDbContext())
        {
            (await db.Notes.IgnoreQueryFilters().Where(n => n.UserId == userId).Select(n => n.Id).ToListAsync())
                .Should().BeEquivalentTo(new[] { live.Id, recent.Id });
            (await db.Tabs.IgnoreQueryFilters().Where(t => t.UserId == userId).Select(t => t.Id).ToListAsync())
                .Should().Equal(liveTab.Id);
            (await db.SharedLinks.AnyAsync(l => l.NoteId == expired.Id)).Should().BeFalse();
            (await db.Tags.AnyAsync(t => t.Id == tag.Id)).Should().BeTrue("tags themselves are kept");
        }
    }
}
