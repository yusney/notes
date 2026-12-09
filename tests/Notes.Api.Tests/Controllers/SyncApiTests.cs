using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;

namespace Notes.Api.Tests.Controllers;

/// <summary>GET /api/sync: a device's changes since the last number it saw.</summary>
public class SyncApiTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public SyncApiTests(NotesApiFactory factory) => _factory = factory;

    [Fact]
    public async Task WithoutSignIn_IsUnauthorized()
    {
        (await _factory.CreateClient().GetAsync("/api/sync")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task FirstSync_ReturnsTheNoteWithItsContent_ThenNothingAfterTheCursor()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var noteId = await TrashApiTests.CreateNoteAsync(client, tabId, "Sincronizada");

        var resp = await client.GetAsync("/api/sync?since=0");

        resp.StatusCode.Should().Be(HttpStatusCode.OK);
        var page = await resp.Content.ReadFromJsonAsync<JsonElement>();
        page.GetProperty("reset").GetBoolean().Should().BeFalse();
        page.GetProperty("hasMore").GetBoolean().Should().BeFalse();
        var note = page.GetProperty("notes").EnumerateArray().Single(n => n.GetProperty("id").GetString() == noteId);
        note.GetProperty("title").GetString().Should().Be("Sincronizada");
        note.GetProperty("content").GetString().Should().Be("texto");
        note.GetProperty("tabId").GetString().Should().Be(tabId);
        page.GetProperty("tabs").EnumerateArray().Select(t => t.GetProperty("id").GetString()).Should().Contain(tabId);

        var cursor = page.GetProperty("cursor").GetInt64();
        var next = await client.GetFromJsonAsync<JsonElement>($"/api/sync?since={cursor}");
        next.GetProperty("notes").GetArrayLength().Should().Be(0);
        next.GetProperty("cursor").GetInt64().Should().Be(cursor);
    }

    [Fact]
    public async Task ANoteMovedToTheTrash_ComesAsDeleted()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var noteId = await TrashApiTests.CreateNoteAsync(client, tabId, "Borrar");
        var cursor = (await client.GetFromJsonAsync<JsonElement>("/api/sync")).GetProperty("cursor").GetInt64();

        (await client.DeleteAsync($"/api/notes/{noteId}")).EnsureSuccessStatusCode();

        var page = await client.GetFromJsonAsync<JsonElement>($"/api/sync?since={cursor}");
        page.GetProperty("deleted").GetProperty("notes").EnumerateArray().Select(n => n.GetString()).Should().Equal(noteId);
        page.GetProperty("notes").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task ANegativeSince_IsABadRequest()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);

        (await client.GetAsync("/api/sync?since=-1")).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }
}
