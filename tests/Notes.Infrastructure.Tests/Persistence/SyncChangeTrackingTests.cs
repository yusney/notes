using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// Every saved change to a user's notes, spaces or tags gets a number from
/// that user's change sequence, so a device can ask for "what changed after
/// N". Rows deleted for good leave a tombstone with their number.
/// </summary>
[Collection("Postgres")]
public sealed class SyncChangeTrackingTests
{
    private readonly PostgresFixture _fixture;

    public SyncChangeTrackingTests(PostgresFixture fixture) => _fixture = fixture;

    private sealed record Seeded(Guid UserId, Tab Tab, Note Note, Tag Tag);

    private async Task<Seeded> SeedAsync()
    {
        var userId = Guid.NewGuid();
        var tab = new Tab(Guid.NewGuid(), userId, "General", 0);
        var note = new Note(Guid.NewGuid(), userId, tab.Id, "T", "C", "en", DateTime.UtcNow);
        var tag = Tag.Create(userId, "etiqueta");
        await using var db = _fixture.CreateDbContext();
        db.Users.Add(User.CreateLocal(userId, new Email($"sync-{userId:N}@example.com"), "Sync", "$2b$12$fakehash"));
        db.Tabs.Add(tab);
        db.Notes.Add(note);
        db.Tags.Add(tag);
        await db.SaveChangesAsync();
        return new Seeded(userId, tab, note, tag);
    }

    private async Task<long> UserSeqAsync(Guid userId)
    {
        await using var db = _fixture.CreateDbContext();
        return await db.Users.Where(u => u.Id == userId).Select(u => EF.Property<long>(u, "SyncSeq")).SingleAsync();
    }

    private async Task<long> NoteSeqAsync(Guid noteId)
    {
        await using var db = _fixture.CreateDbContext();
        return await db.Notes.IgnoreQueryFilters().Where(n => n.Id == noteId)
            .Select(n => EF.Property<long>(n, "ChangeSeq")).SingleAsync();
    }

    /// <summary>Loads the note, applies <paramref name="change"/>, saves, and returns the note's new number.</summary>
    private async Task<long> ChangeNoteAsync(Guid noteId, Action<Note, ApplicationDbContext> change)
    {
        await using (var db = _fixture.CreateDbContext())
        {
            var note = await db.Notes.IgnoreQueryFilters().Include(n => n.Tags).SingleAsync(n => n.Id == noteId);
            change(note, db);
            await db.SaveChangesAsync();
        }
        return await NoteSeqAsync(noteId);
    }

    [Fact]
    public async Task CreatingRows_StampsThemWithTheUsersFirstNumber()
    {
        var s = await SeedAsync();

        var userSeq = await UserSeqAsync(s.UserId);
        userSeq.Should().BeGreaterThan(0);
        (await NoteSeqAsync(s.Note.Id)).Should().Be(userSeq);
        await using var db = _fixture.CreateDbContext();
        (await db.Tabs.Where(t => t.Id == s.Tab.Id).Select(t => EF.Property<long>(t, "ChangeSeq")).SingleAsync()).Should().Be(userSeq);
        (await db.Tags.Where(t => t.Id == s.Tag.Id).Select(t => EF.Property<long>(t, "ChangeSeq")).SingleAsync()).Should().Be(userSeq);
    }

    [Fact]
    public async Task EveryKindOfNoteChange_GetsAHigherNumber()
    {
        var s = await SeedAsync();
        var otherTab = new Tab(Guid.NewGuid(), s.UserId, "Otro", 1);
        await using (var db = _fixture.CreateDbContext())
        {
            db.Tabs.Add(otherTab);
            await db.SaveChangesAsync();
        }

        var seen = new List<long> { await NoteSeqAsync(s.Note.Id) };
        seen.Add(await ChangeNoteAsync(s.Note.Id, (n, _) => n.Update("Nuevo", "texto")));
        seen.Add(await ChangeNoteAsync(s.Note.Id, (n, _) => n.ToggleFavorite()));
        seen.Add(await ChangeNoteAsync(s.Note.Id, (n, _) => n.ChangeTab(otherTab.Id)));
        seen.Add(await ChangeNoteAsync(s.Note.Id, (n, db) => n.AddTag(db.Tags.Single(t => t.Id == s.Tag.Id))));
        seen.Add(await ChangeNoteAsync(s.Note.Id, (n, _) => n.MoveToTrash(DateTime.UtcNow)));
        seen.Add(await ChangeNoteAsync(s.Note.Id, (n, _) => n.Restore()));

        seen.Should().BeInAscendingOrder().And.OnlyHaveUniqueItems();
        (await UserSeqAsync(s.UserId)).Should().Be(seen[^1]);
    }

    [Fact]
    public async Task RenamingASpaceOrATag_GetsAHigherNumber()
    {
        var s = await SeedAsync();
        var before = await UserSeqAsync(s.UserId);

        await using (var db = _fixture.CreateDbContext())
        {
            (await db.Tabs.SingleAsync(t => t.Id == s.Tab.Id)).Rename("Renombrada");
            (await db.Tags.SingleAsync(t => t.Id == s.Tag.Id)).Rename("otra");
            await db.SaveChangesAsync();
        }

        var after = await UserSeqAsync(s.UserId);
        after.Should().BeGreaterThan(before);
        await using var check = _fixture.CreateDbContext();
        (await check.Tabs.Where(t => t.Id == s.Tab.Id).Select(t => EF.Property<long>(t, "ChangeSeq")).SingleAsync()).Should().Be(after);
        (await check.Tags.Where(t => t.Id == s.Tag.Id).Select(t => EF.Property<long>(t, "ChangeSeq")).SingleAsync()).Should().Be(after);
    }

    [Fact]
    public async Task DeletingForGood_LeavesATombstoneWithItsNumber()
    {
        var s = await SeedAsync();

        await using (var db = _fixture.CreateDbContext())
        {
            db.Notes.Remove(await db.Notes.SingleAsync(n => n.Id == s.Note.Id));
            db.Tags.Remove(await db.Tags.SingleAsync(t => t.Id == s.Tag.Id));
            await db.SaveChangesAsync();
        }

        var seq = await UserSeqAsync(s.UserId);
        await using var check = _fixture.CreateDbContext();
        var tombstones = await check.SyncTombstones.Where(t => t.UserId == s.UserId).ToListAsync();
        tombstones.Should().BeEquivalentTo(new[]
        {
            new { EntityType = SyncTombstone.NoteType, EntityId = s.Note.Id, ChangeSeq = seq },
            new { EntityType = SyncTombstone.TagType, EntityId = s.Tag.Id, ChangeSeq = seq },
        });
    }

    [Fact]
    public async Task AnotherUsersChanges_DoNotMoveThisUsersNumber()
    {
        var mine = await SeedAsync();
        var theirs = await SeedAsync();
        var before = await UserSeqAsync(mine.UserId);

        await ChangeNoteAsync(theirs.Note.Id, (n, _) => n.Update("Suyo", "x"));

        (await UserSeqAsync(mine.UserId)).Should().Be(before);
    }

    [Fact]
    public async Task ARejectedSave_DoesNotUseANumber()
    {
        var s = await SeedAsync();
        var before = await UserSeqAsync(s.UserId);
        await using var first = _fixture.CreateDbContext();
        await using var second = _fixture.CreateDbContext();
        var a = await first.Notes.SingleAsync(n => n.Id == s.Note.Id);
        var b = await second.Notes.SingleAsync(n => n.Id == s.Note.Id);

        a.Update("Primero", "A");
        (await first.TrySaveChangesAsync()).Should().BeTrue();
        b.Update("Segundo", "B");
        (await second.TrySaveChangesAsync()).Should().BeFalse();

        (await UserSeqAsync(s.UserId)).Should().Be(before + 1);
    }

    [Fact]
    public async Task ParallelSavesOfOneUser_GetDistinctNumbers()
    {
        var s = await SeedAsync();
        var notes = Enumerable.Range(0, 8)
            .Select(i => new Note(Guid.NewGuid(), s.UserId, s.Tab.Id, $"N{i}", "c", "en", DateTime.UtcNow))
            .ToList();
        await using (var db = _fixture.CreateDbContext())
        {
            db.Notes.AddRange(notes);
            await db.SaveChangesAsync();
        }
        var before = await UserSeqAsync(s.UserId);

        await Task.WhenAll(notes.Select(n => ChangeNoteAsync(n.Id, (note, _) => note.Update("Cambio", "x"))));

        var seqs = new List<long>();
        foreach (var n in notes) seqs.Add(await NoteSeqAsync(n.Id));
        seqs.Should().OnlyHaveUniqueItems().And.OnlyContain(v => v > before);
        (await UserSeqAsync(s.UserId)).Should().Be(before + notes.Count);
    }

    [Fact]
    public async Task DeletingATag_GivesTheNotesThatHadItAHigherNumber()
    {
        var s = await SeedAsync();
        await ChangeNoteAsync(s.Note.Id, (n, db) => n.AddTag(db.Tags.Single(t => t.Id == s.Tag.Id)));
        var before = await NoteSeqAsync(s.Note.Id);

        // Deleting only the tag (the links go by cascade in the database).
        await using (var db = _fixture.CreateDbContext())
        {
            db.Tags.Remove(await db.Tags.SingleAsync(t => t.Id == s.Tag.Id));
            await db.SaveChangesAsync();
        }

        (await NoteSeqAsync(s.Note.Id)).Should().BeGreaterThan(before).And.Be(await UserSeqAsync(s.UserId));
    }

    [Fact]
    public async Task DeletingTheAccount_RemovesItsTombstones()
    {
        var s = await SeedAsync();
        await using (var db = _fixture.CreateDbContext())
        {
            db.Notes.Remove(await db.Notes.SingleAsync(n => n.Id == s.Note.Id));
            await db.SaveChangesAsync();
        }

        await using (var db = _fixture.CreateDbContext())
        {
            db.Users.Remove(await db.Users.SingleAsync(u => u.Id == s.UserId));
            await db.SaveChangesAsync();
        }

        await using var check = _fixture.CreateDbContext();
        (await check.SyncTombstones.AnyAsync(t => t.UserId == s.UserId)).Should().BeFalse();
    }
}
