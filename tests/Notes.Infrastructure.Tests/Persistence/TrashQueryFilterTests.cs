using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence.Repositories;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// Notes and tabs in the trash must not show up in any read: by id, list,
/// search, counts, export. Runs against real PostgreSQL (query filters and
/// the filtered unique index are database behaviour).
/// </summary>
[Collection("Postgres")]
public sealed class TrashQueryFilterTests
{
    private readonly PostgresFixture _fixture;

    public TrashQueryFilterTests(PostgresFixture fixture) => _fixture = fixture;

    private async Task<(Guid userId, Guid tabId, Guid liveId, Guid trashedId)> SeedAsync()
    {
        await using var db = _fixture.CreateDbContext();
        var userId = Guid.NewGuid();
        var tabId = Guid.NewGuid();
        db.Users.Add(User.CreateLocal(userId, new Email($"trash-{userId:N}@example.com"), "Trash", "$2b$12$fakehash"));
        db.Tabs.Add(new Tab(tabId, userId, "Trabajo", 0));
        var live = new Note(Guid.NewGuid(), userId, tabId, "Viva", "alpha content", "en", DateTime.UtcNow);
        var trashed = new Note(Guid.NewGuid(), userId, tabId, "Borrada", "alpha content", "en", DateTime.UtcNow);
        trashed.MoveToTrash(DateTime.UtcNow);
        db.Notes.AddRange(live, trashed);
        await db.SaveChangesAsync();
        return (userId, tabId, live.Id, trashed.Id);
    }

    [Fact]
    public async Task TrashedNote_IsHiddenFromEveryNoteRead()
    {
        var (userId, tabId, liveId, trashedId) = await SeedAsync();
        await using var db = _fixture.CreateDbContext();
        var repo = new NoteRepository(db);

        (await repo.GetByIdAsync(trashedId)).Should().BeNull();
        (await repo.SearchAsync(userId, "", 0, 50)).Select(n => n.Id).Should().Equal(liveId);
        (await repo.SearchAsync(userId, "alpha", 0, 50)).Select(n => n.Id).Should().Equal(liveId);
        (await repo.CountSearchAsync(userId, "")).Should().Be(1);
        (await repo.GetAllForUserAsync(userId)).Select(n => n.Id).Should().Equal(liveId);
        (await repo.CountByTabAsync(userId))[tabId].Should().Be(1);
    }

    [Fact]
    public async Task TrashedTab_IsHidden_AndItsNameCanBeReused()
    {
        var (userId, tabId, _, _) = await SeedAsync();
        await using (var db = _fixture.CreateDbContext())
        {
            var tab = await db.Tabs.SingleAsync(t => t.Id == tabId);
            tab.MoveToTrash(DateTime.UtcNow);
            await db.SaveChangesAsync();
        }

        await using (var db = _fixture.CreateDbContext())
        {
            var repo = new TabRepository(db);
            (await repo.GetByIdAsync(tabId)).Should().BeNull();
            (await repo.GetByUserIdAsync(userId)).Should().BeEmpty();
            (await repo.CountByUserIdAsync(userId)).Should().Be(0);

            db.Tabs.Add(new Tab(Guid.NewGuid(), userId, "Trabajo", 0));
            var act = () => db.SaveChangesAsync();
            await act.Should().NotThrowAsync("a trashed tab must not block its name");
        }
    }

    [Fact]
    public async Task IgnoreQueryFilters_StillSeesTheTrash()
    {
        var (userId, _, _, trashedId) = await SeedAsync();
        await using var db = _fixture.CreateDbContext();

        var trashed = await db.Notes.IgnoreQueryFilters()
            .Where(n => n.UserId == userId && n.DeletedAt != null)
            .Select(n => n.Id)
            .ToListAsync();

        trashed.Should().Equal(trashedId);
    }

    [Fact]
    public async Task DeletingTheAccount_AlsoRemovesItsTrash()
    {
        var (userId, tabId, _, _) = await SeedAsync();
        await using (var db = _fixture.CreateDbContext())
        {
            (await db.Tabs.SingleAsync(t => t.Id == tabId)).MoveToTrash(DateTime.UtcNow);
            await db.SaveChangesAsync();
        }

        await using (var db = _fixture.CreateDbContext())
        {
            var repo = new UserRepository(db);
            await repo.DeleteWithAllDataAsync(userId);
            var tracked = db.ChangeTracker.Entries()
                .Where(e => e.State == EntityState.Deleted)
                .Select(e => e.Entity)
                .ToList();
            tracked.OfType<Note>().Should().HaveCount(2, "live and trashed notes are removed explicitly");
            tracked.OfType<Tab>().Should().ContainSingle(t => t.Id == tabId);
        }
    }
}
