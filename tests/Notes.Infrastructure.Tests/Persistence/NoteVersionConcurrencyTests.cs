using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// Note.Version is a concurrency token on PostgreSQL: of two saves made from
/// the same loaded version, only the first one is committed.
/// </summary>
[Collection("Postgres")]
public sealed class NoteVersionConcurrencyTests
{
    private readonly PostgresFixture _fixture;

    public NoteVersionConcurrencyTests(PostgresFixture fixture) => _fixture = fixture;

    [Fact]
    public async Task TwoSavesFromTheSameVersion_OnlyTheFirstCommits()
    {
        var userId = Guid.NewGuid();
        var tab = new Tab(Guid.NewGuid(), userId, "General", 0);
        var note = new Note(Guid.NewGuid(), userId, tab.Id, "T", "C", "en", DateTime.UtcNow);
        await using (var seed = _fixture.CreateDbContext())
        {
            seed.Users.Add(User.CreateLocal(userId, new Email($"ver-{userId:N}@example.com"), "Ver", "$2b$12$fakehash"));
            seed.Tabs.Add(tab);
            seed.Notes.Add(note);
            await seed.SaveChangesAsync();
        }

        await using var first = _fixture.CreateDbContext();
        await using var second = _fixture.CreateDbContext();
        var a = await first.Notes.SingleAsync(n => n.Id == note.Id);
        var b = await second.Notes.SingleAsync(n => n.Id == note.Id);

        a.Update("Primero", "A");
        (await first.TrySaveChangesAsync()).Should().BeTrue();

        b.Update("Segundo", "B");
        (await second.TrySaveChangesAsync()).Should().BeFalse();

        await using var check = _fixture.CreateDbContext();
        var stored = await check.Notes.SingleAsync(n => n.Id == note.Id);
        stored.Title.Should().Be("Primero");
        stored.Version.Should().Be(2);
    }
}
