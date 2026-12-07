using FluentAssertions;
using Notes.Domain.Entities;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence.Repositories;

namespace Notes.Infrastructure.Tests.Persistence;

/// <summary>
/// Search understands Spanish and English (stems) and ignores accents,
/// against real PostgreSQL full-text search.
/// </summary>
[Collection("Postgres")]
public sealed class SpanishSearchTests
{
    private readonly PostgresFixture _fixture;

    public SpanishSearchTests(PostgresFixture fixture) => _fixture = fixture;

    private async Task<(Guid userId, Dictionary<string, Guid> ids)> SeedAsync(params (string title, string content)[] notes)
    {
        await using var db = _fixture.CreateDbContext();
        var userId = Guid.NewGuid();
        var tabId = Guid.NewGuid();
        db.Users.Add(User.CreateLocal(userId, new Email($"es-{userId:N}@example.com"), "Es", "$2b$12$fakehash"));
        db.Tabs.Add(new Tab(tabId, userId, "General", 0));
        var ids = new Dictionary<string, Guid>();
        foreach (var (title, content) in notes)
        {
            var note = new Note(Guid.NewGuid(), userId, tabId, title, content, "es", DateTime.UtcNow);
            db.Notes.Add(note);
            ids[title] = note.Id;
        }
        await db.SaveChangesAsync();
        return (userId, ids);
    }

    private async Task<List<Guid>> SearchAsync(Guid userId, string query)
    {
        await using var db = _fixture.CreateDbContext();
        return (await new NoteRepository(db).SearchAsync(userId, query, 0, 50)).Select(n => n.Id).ToList();
    }

    [Fact]
    public async Task SearchWithoutAccents_FindsAccentedWords()
    {
        var (userId, ids) = await SeedAsync(("Viaje", "<p>Alquilar un camión el martes</p>"), ("Otra", "<p>nada</p>"));

        (await SearchAsync(userId, "camion")).Should().Equal(ids["Viaje"]);
        (await SearchAsync(userId, "CAMIÓN")).Should().Equal(ids["Viaje"]);
    }

    [Fact]
    public async Task SearchInSingular_FindsCommonSpanishPlurals()
    {
        var (userId, ids) = await SeedAsync(
            ("Compras", "<p>Comprar manzanas y canciones nuevas</p>"),
            ("Otra", "<p>nada</p>"));

        (await SearchAsync(userId, "manzana")).Should().Equal(ids["Compras"]);
        (await SearchAsync(userId, "canción")).Should().Equal(ids["Compras"]);
    }

    [Fact]
    public async Task EnglishNotes_StillMatchByStem()
    {
        var (userId, ids) = await SeedAsync(("Workout", "<p>Went running in the park</p>"), ("Otra", "<p>nada</p>"));

        (await SearchAsync(userId, "run")).Should().Equal(ids["Workout"]);
    }
}
