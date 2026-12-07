using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;

namespace Notes.Api.Tests.Controllers;

/// <summary>
/// GET /api/trash, POST /api/trash/restore and POST /api/trash/delete.
/// </summary>
public class TrashControllerTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public TrashControllerTests(NotesApiFactory factory) => _factory = factory;

    private static async Task<string> CreateTabAsync(HttpClient client, string name)
    {
        var resp = await client.PostAsJsonAsync("/api/tabs", new { name });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private static async Task<JsonElement> TrashAsync(HttpClient client)
    {
        var resp = await client.GetAsync("/api/trash");
        resp.StatusCode.Should().Be(HttpStatusCode.OK);
        return await resp.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static List<string?> Ids(JsonElement trash, string kind) =>
        trash.GetProperty(kind).EnumerateArray().Select(e => e.GetProperty("id").GetString()).ToList();

    private static async Task<List<string?>> LiveNoteIdsAsync(HttpClient client) =>
        (await (await client.GetAsync("/api/notes?pageSize=100")).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("items").EnumerateArray().Select(n => n.GetProperty("id").GetString()).ToList();

    private static async Task<List<JsonElement>> LiveTabsAsync(HttpClient client) =>
        (await (await client.GetAsync("/api/tabs")).Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToList();

    [Fact]
    public async Task Trash_ListsDeletedNotesAndTabs_WithRetention()
    {
        var (client, defaultTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        var lone = await TrashApiTests.CreateNoteAsync(client, defaultTab, "Sola");
        var tabId = await CreateTabAsync(client, "Viaje");
        var inside = await TrashApiTests.CreateNoteAsync(client, tabId, "Dentro");
        await client.DeleteAsync($"/api/notes/{lone}");
        await client.DeleteAsync($"/api/tabs/{tabId}");

        var trash = await TrashAsync(client);

        trash.GetProperty("retentionDays").GetInt32().Should().Be(3);
        Ids(trash, "tabs").Should().Equal(tabId);
        Ids(trash, "notes").Should().BeEquivalentTo(new[] { lone, inside });
        var tab = trash.GetProperty("tabs")[0];
        tab.GetProperty("name").GetString().Should().Be("Viaje");
        tab.GetProperty("noteCount").GetInt32().Should().Be(1);
        var insideDto = trash.GetProperty("notes").EnumerateArray().Single(n => n.GetProperty("id").GetString() == inside);
        insideDto.GetProperty("tabName").GetString().Should().Be("Viaje");
        insideDto.GetProperty("deletedWithTab").GetBoolean().Should().BeTrue();
        DateTime.Parse(insideDto.GetProperty("purgeAt").GetString()!).ToUniversalTime()
            .Should().BeCloseTo(DateTime.UtcNow.AddDays(3), TimeSpan.FromMinutes(1));
    }

    [Fact]
    public async Task RestoringATab_BringsBackAllItsNotes_ButNotNotesTrashedBefore()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var tabId = await CreateTabAsync(client, "Diez notas");
        var notes = new List<string>();
        for (var i = 0; i < 10; i++)
            notes.Add(await TrashApiTests.CreateNoteAsync(client, tabId, $"Nota {i}"));
        var earlier = await TrashApiTests.CreateNoteAsync(client, tabId, "Borrada antes");
        await client.DeleteAsync($"/api/notes/{earlier}");
        await client.DeleteAsync($"/api/tabs/{tabId}");

        var resp = await client.PostAsJsonAsync("/api/trash/restore", new { tabIds = new[] { tabId }, noteIds = Array.Empty<string>() });

        resp.StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await LiveTabsAsync(client)).Select(t => t.GetProperty("id").GetString()).Should().Contain(tabId);
        var live = await LiveNoteIdsAsync(client);
        live.Should().Contain(notes);
        live.Should().NotContain(earlier);
        Ids(await TrashAsync(client), "notes").Should().Equal(earlier);
    }

    [Fact]
    public async Task RestoringMarkedNotes_OfADeletedTab_BringsBackTheTabWithOnlyThoseNotes()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var tabId = await CreateTabAsync(client, "Parcial");
        var a = await TrashApiTests.CreateNoteAsync(client, tabId, "A");
        var b = await TrashApiTests.CreateNoteAsync(client, tabId, "B");
        var c = await TrashApiTests.CreateNoteAsync(client, tabId, "C");
        await client.DeleteAsync($"/api/tabs/{tabId}");

        var resp = await client.PostAsJsonAsync("/api/trash/restore", new { tabIds = Array.Empty<string>(), noteIds = new[] { a, b } });

        resp.StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await LiveTabsAsync(client)).Select(t => t.GetProperty("id").GetString()).Should().Contain(tabId);
        var live = await LiveNoteIdsAsync(client);
        live.Should().Contain(new[] { a, b });
        live.Should().NotContain(c);
        var trash = await TrashAsync(client);
        Ids(trash, "tabs").Should().BeEmpty();
        Ids(trash, "notes").Should().Equal(c);
    }

    [Fact]
    public async Task RestoringATab_WhoseNameWasReused_GetsADistinctName()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var tabId = await CreateTabAsync(client, "Ideas");
        await client.DeleteAsync($"/api/tabs/{tabId}");
        await CreateTabAsync(client, "Ideas");

        await client.PostAsJsonAsync("/api/trash/restore", new { tabIds = new[] { tabId }, noteIds = Array.Empty<string>() });

        var names = (await LiveTabsAsync(client)).Select(t => t.GetProperty("name").GetString()).ToList();
        names.Should().Contain("Ideas").And.Contain("Ideas (restaurado)");
    }

    [Fact]
    public async Task DeletingPermanently_RemovesFromTheTrash_AndCannotBeRestored()
    {
        var (client, defaultTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        var note = await TrashApiTests.CreateNoteAsync(client, defaultTab, "Adiós");
        var tabId = await CreateTabAsync(client, "Fuera");
        await TrashApiTests.CreateNoteAsync(client, tabId, "Dentro");
        await client.DeleteAsync($"/api/notes/{note}");
        await client.DeleteAsync($"/api/tabs/{tabId}");

        var resp = await client.PostAsJsonAsync("/api/trash/delete", new { tabIds = new[] { tabId }, noteIds = new[] { note } });

        resp.StatusCode.Should().Be(HttpStatusCode.NoContent);
        var trash = await TrashAsync(client);
        Ids(trash, "tabs").Should().BeEmpty();
        Ids(trash, "notes").Should().BeEmpty();
        await client.PostAsJsonAsync("/api/trash/restore", new { tabIds = new[] { tabId }, noteIds = new[] { note } });
        (await LiveNoteIdsAsync(client)).Should().NotContain(note);
    }

    [Fact]
    public async Task AnotherUsersTrash_CannotBeSeenRestoredOrDeleted()
    {
        var (owner, ownerTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        var note = await TrashApiTests.CreateNoteAsync(owner, ownerTab, "Privada");
        await owner.DeleteAsync($"/api/notes/{note}");
        var (intruder, _) = await TrashApiTests.ClientWithTabAsync(_factory);

        Ids(await TrashAsync(intruder), "notes").Should().BeEmpty();
        await intruder.PostAsJsonAsync("/api/trash/restore", new { tabIds = Array.Empty<string>(), noteIds = new[] { note } });
        await intruder.PostAsJsonAsync("/api/trash/delete", new { tabIds = Array.Empty<string>(), noteIds = new[] { note } });

        Ids(await TrashAsync(owner), "notes").Should().Equal(note);
    }

    [Fact]
    public async Task Trash_RequiresAuthentication()
    {
        (await _factory.CreateClient().GetAsync("/api/trash")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }
}
