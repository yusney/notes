using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Notes.Application.Features.Sync;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence;
using Notes.Infrastructure.Persistence.Repositories;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// GET /api/sync reads: a device asks for what changed after the last change
/// number it saw and gets every change exactly once, page by page.
/// </summary>
[Collection("Postgres")]
public sealed class SyncReaderTests
{
    private readonly PostgresFixture _fixture;

    public SyncReaderTests(PostgresFixture fixture) => _fixture = fixture;

    private async Task<(Guid UserId, Tab Tab, Tag Tag)> SeedUserAsync()
    {
        var userId = Guid.NewGuid();
        var tab = new Tab(Guid.NewGuid(), userId, "General", 0);
        var tag = Tag.Create(userId, "trabajo");
        await using var db = _fixture.CreateDbContext();
        db.Users.Add(User.CreateLocal(userId, new Email($"reader-{userId:N}@example.com"), "Reader", "$2b$12$fakehash"));
        db.Tabs.Add(tab);
        db.Tags.Add(tag);
        await db.SaveChangesAsync();
        return (userId, tab, tag);
    }

    /// <summary>Adds a note in its own save (so it gets its own change number).</summary>
    private async Task<Note> AddNoteAsync(Guid userId, Guid tabId, string title, Tag? tag = null)
    {
        var note = new Note(Guid.NewGuid(), userId, tabId, title, $"<p>{title}</p>", "markdown", DateTime.UtcNow);
        await using var db = _fixture.CreateDbContext();
        if (tag is not null) note.AddTag(db.Tags.Single(t => t.Id == tag.Id));
        db.Notes.Add(note);
        await db.SaveChangesAsync();
        return note;
    }

    private async Task<SyncChangesDto> ReadAsync(Guid userId, long since, int limit = 100)
    {
        await using var db = _fixture.CreateDbContext();
        return await new SyncReader(db).GetChangesAsync(userId, since, limit);
    }

    [Fact]
    public async Task FirstSync_ReturnsNotesWithContentAndTagIds_SpacesTagsAndTheCursor()
    {
        var (userId, tab, tag) = await SeedUserAsync();
        var note = await AddNoteAsync(userId, tab.Id, "Hola", tag);

        var page = await ReadAsync(userId, since: 0);

        page.Reset.Should().BeFalse();
        page.HasMore.Should().BeFalse();
        var synced = page.Notes.Should().ContainSingle().Subject;
        synced.Id.Should().Be(note.Id);
        synced.Content.Should().Be("<p>Hola</p>");
        synced.TabId.Should().Be(tab.Id);
        synced.TagIds.Should().Equal(tag.Id);
        page.Tabs.Should().ContainSingle(t => t.Id == tab.Id && t.Name == "General");
        page.Tags.Should().ContainSingle(t => t.Id == tag.Id && t.Name == "trabajo");
        page.Deleted.Notes.Should().BeEmpty();

        // Nothing new after the cursor.
        var again = await ReadAsync(userId, page.Cursor);
        again.Notes.Should().BeEmpty();
        again.Tabs.Should().BeEmpty();
        again.Cursor.Should().Be(page.Cursor);
    }

    [Fact]
    public async Task AfterTheCursor_OnlyWhatChangedComes()
    {
        var (userId, tab, _) = await SeedUserAsync();
        var kept = await AddNoteAsync(userId, tab.Id, "Igual");
        var edited = await AddNoteAsync(userId, tab.Id, "Antes");
        var cursor = (await ReadAsync(userId, 0)).Cursor;

        await using (var db = _fixture.CreateDbContext())
        {
            (await db.Notes.SingleAsync(n => n.Id == edited.Id)).Update("Después", "<p>nuevo</p>");
            await db.SaveChangesAsync();
        }

        var page = await ReadAsync(userId, cursor);

        page.Notes.Select(n => n.Id).Should().Equal(edited.Id);
        page.Notes[0].Title.Should().Be("Después");
        page.Notes.Should().NotContain(n => n.Id == kept.Id);
        page.Cursor.Should().BeGreaterThan(cursor);
    }

    [Fact]
    public async Task TrashedAndDeletedForGood_ComeAsDeleted()
    {
        var (userId, tab, tag) = await SeedUserAsync();
        var trashed = await AddNoteAsync(userId, tab.Id, "A la papelera");
        var purged = await AddNoteAsync(userId, tab.Id, "Borrada");
        var cursor = (await ReadAsync(userId, 0)).Cursor;

        await using (var db = _fixture.CreateDbContext())
        {
            (await db.Notes.SingleAsync(n => n.Id == trashed.Id)).MoveToTrash(DateTime.UtcNow);
            db.Notes.Remove(await db.Notes.SingleAsync(n => n.Id == purged.Id));
            db.Tags.Remove(await db.Tags.SingleAsync(t => t.Id == tag.Id));
            await db.SaveChangesAsync();
        }

        var page = await ReadAsync(userId, cursor);

        page.Notes.Should().BeEmpty();
        page.Deleted.Notes.Should().BeEquivalentTo(new[] { trashed.Id, purged.Id });
        page.Deleted.Tags.Should().Equal(tag.Id);
    }

    [Fact]
    public async Task ManyChanges_ComePageByPage_EachExactlyOnce()
    {
        var (userId, tab, _) = await SeedUserAsync();
        var created = new List<Guid>();
        for (var i = 0; i < 7; i++)
            created.Add((await AddNoteAsync(userId, tab.Id, $"N{i}")).Id);

        var received = new List<Guid>();
        long cursor = 0;
        var pages = 0;
        SyncChangesDto page;
        do
        {
            page = await ReadAsync(userId, cursor, limit: 3);
            received.AddRange(page.Notes.Select(n => n.Id));
            page.Notes.Count.Should().BeLessThanOrEqualTo(3);
            cursor = page.Cursor;
            pages++;
        } while (page.HasMore && pages < 10);

        received.Should().BeEquivalentTo(created).And.OnlyHaveUniqueItems();
        pages.Should().Be(3);
    }

    [Fact]
    public async Task OneSaveChangingManyNotes_IsNeverSplitAcrossPages()
    {
        var (userId, tab, _) = await SeedUserAsync();
        var notes = Enumerable.Range(0, 5)
            .Select(i => new Note(Guid.NewGuid(), userId, tab.Id, $"T{i}", "c", "markdown", DateTime.UtcNow))
            .ToList();
        await using (var db = _fixture.CreateDbContext())
        {
            db.Notes.AddRange(notes);
            await db.SaveChangesAsync();
        }

        var page = await ReadAsync(userId, 0, limit: 2);

        // The 5 notes share one change number: a page that stopped at 2 would
        // move the cursor past the 3 left out.
        page.Notes.Should().HaveCount(5);
        page.HasMore.Should().BeFalse();
    }

    [Fact]
    public async Task ACursorTheServerNeverHandedOut_AsksForAReset()
    {
        var (userId, tab, _) = await SeedUserAsync();
        await AddNoteAsync(userId, tab.Id, "Hola");
        var cursor = (await ReadAsync(userId, 0)).Cursor;

        var page = await ReadAsync(userId, cursor + 1000);

        page.Reset.Should().BeTrue();
        page.Notes.Should().BeEmpty();
    }

    [Fact]
    public async Task AnotherUsersChanges_NeverCome()
    {
        var (mine, myTab, _) = await SeedUserAsync();
        var (theirs, theirTab, _) = await SeedUserAsync();
        await AddNoteAsync(theirs, theirTab.Id, "Suya");

        var page = await ReadAsync(mine, 0);

        page.Notes.Should().BeEmpty();
        page.Tabs.Select(t => t.Id).Should().Equal(myTab.Id);
    }
}
