using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;

namespace Notes.Api.Tests.Controllers;

/// <summary>
/// Optimistic concurrency on note saves: each note has a version; a save that
/// names an outdated base version is rejected with 409 and the current note.
/// Saves without a base version (older clients) keep working.
/// </summary>
public class NoteConflictApiTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public NoteConflictApiTests(NotesApiFactory factory) => _factory = factory;

    [Fact]
    public async Task ANewNote_StartsAtVersion1_InTheNoteAndInTheList()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateAsync(client, tabId);

        (await GetAsync(client, id)).GetProperty("version").GetInt32().Should().Be(1);
        var list = await client.GetFromJsonAsync<JsonElement>($"/api/notes?tabId={tabId}");
        list.GetProperty("items")[0].GetProperty("version").GetInt32().Should().Be(1);
    }

    [Fact]
    public async Task SavingFromTheCurrentVersion_SucceedsAndReturnsTheNextVersion()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateAsync(client, tabId);

        var resp = await client.PutAsJsonAsync($"/api/notes/{id}", new { title = "T", content = "<p>dos</p>", baseVersion = 1 });

        resp.StatusCode.Should().Be(HttpStatusCode.OK);
        (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("version").GetInt32().Should().Be(2);
        var note = await GetAsync(client, id);
        note.GetProperty("version").GetInt32().Should().Be(2);
        note.GetProperty("content").GetString().Should().Be("<p>dos</p>");
    }

    [Fact]
    public async Task SavingFromAnOldVersion_IsAConflict_ThatReturnsTheCurrentNote_AndChangesNothing()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateAsync(client, tabId);
        // Another device saves first.
        (await client.PutAsJsonAsync($"/api/notes/{id}", new { title = "Otro", content = "<p>del otro</p>", baseVersion = 1 }))
            .EnsureSuccessStatusCode();

        var resp = await client.PutAsJsonAsync($"/api/notes/{id}", new { title = "Mío", content = "<p>mío</p>", baseVersion = 1 });

        resp.StatusCode.Should().Be(HttpStatusCode.Conflict);
        var current = (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("current");
        current.GetProperty("version").GetInt32().Should().Be(2);
        current.GetProperty("title").GetString().Should().Be("Otro");
        current.GetProperty("content").GetString().Should().Be("<p>del otro</p>");
        current.GetProperty("updatedAt").ValueKind.Should().Be(JsonValueKind.String);

        var note = await GetAsync(client, id);
        note.GetProperty("title").GetString().Should().Be("Otro");
        note.GetProperty("version").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task SavingWithoutABaseVersion_StillWorks_AndAdvancesTheVersion()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateAsync(client, tabId);

        var resp = await client.PutAsJsonAsync($"/api/notes/{id}", new { title = "T", content = "<p>sin versión</p>" });

        resp.IsSuccessStatusCode.Should().BeTrue();
        (await GetAsync(client, id)).GetProperty("version").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task SavingAnotherUsersNote_IsStillNotFound()
    {
        var (owner, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var (other, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateAsync(owner, tabId);

        var resp = await other.PutAsJsonAsync($"/api/notes/{id}", new { title = "x", content = "x", baseVersion = 1 });

        resp.StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    private static async Task<string> CreateAsync(HttpClient client, string tabId)
    {
        var resp = await client.PostAsJsonAsync("/api/notes", new { tabId, title = "T", content = "<p>uno</p>", language = "en" });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private static Task<JsonElement> GetAsync(HttpClient client, string id)
        => client.GetFromJsonAsync<JsonElement>($"/api/notes/{id}");
}
