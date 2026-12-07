using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;

namespace Notes.Api.Tests.Controllers;

/// <summary>
/// End-to-end trash behaviour through the HTTP API: deleted notes and tabs
/// disappear from every read, including public shared links.
/// </summary>
public class TrashApiTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public TrashApiTests(NotesApiFactory factory) => _factory = factory;

    [Fact]
    public async Task DeletedNote_DisappearsFromTheListAndById_AndItsSharedLinkStopsWorking()
    {
        var (client, tabId) = await ClientWithTabAsync();
        var noteId = await CreateNoteAsync(client, tabId, "Compartida");
        var share = await (await client.PostAsJsonAsync($"/api/notes/{noteId}/share", new { }))
            .Content.ReadFromJsonAsync<JsonElement>();
        var token = share.GetProperty("token").GetString()!;

        (await client.DeleteAsync($"/api/notes/{noteId}")).IsSuccessStatusCode.Should().BeTrue();

        (await client.GetAsync($"/api/notes/{noteId}")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        var list = await (await client.GetAsync("/api/notes")).Content.ReadFromJsonAsync<JsonElement>();
        list.GetProperty("items").EnumerateArray()
            .Select(n => n.GetProperty("id").GetString()).Should().NotContain(noteId);
        (await _factory.CreateClient().GetAsync($"/share/{token}")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task DeletedTab_DisappearsWithItsNotes_AndItsNameCanBeReused()
    {
        var (client, _) = await ClientWithTabAsync();
        var tab = await (await client.PostAsJsonAsync("/api/tabs", new { name = "Proyecto" }))
            .Content.ReadFromJsonAsync<JsonElement>();
        var tabId = tab.GetProperty("id").GetString()!;
        var noteId = await CreateNoteAsync(client, tabId, "Dentro");

        (await client.DeleteAsync($"/api/tabs/{tabId}")).IsSuccessStatusCode.Should().BeTrue();

        var tabs = await (await client.GetAsync("/api/tabs")).Content.ReadFromJsonAsync<JsonElement>();
        tabs.EnumerateArray().Select(t => t.GetProperty("id").GetString()).Should().NotContain(tabId);
        (await client.GetAsync($"/api/notes/{noteId}")).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await client.PostAsJsonAsync("/api/tabs", new { name = "Proyecto" })).IsSuccessStatusCode.Should().BeTrue();
    }

    internal static async Task<string> CreateNoteAsync(HttpClient client, string tabId, string title)
    {
        var resp = await client.PostAsJsonAsync("/api/notes", new { tabId, title, content = "texto", language = "en" });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    internal static async Task<(HttpClient client, string tabId)> ClientWithTabAsync(NotesApiFactory factory)
    {
        var client = factory.CreateClient();
        var registerResp = await client.PostAsJsonAsync("/api/auth/register", new
        {
            email = $"trash-{Guid.NewGuid():N}@example.com",
            password = "P@ssword123!",
            displayName = "Trash User"
        });
        var token = (await registerResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var tabs = await (await client.GetAsync("/api/tabs")).Content.ReadFromJsonAsync<JsonElement>();
        return (client, tabs.EnumerateArray().First().GetProperty("id").GetString()!);
    }

    private Task<(HttpClient client, string tabId)> ClientWithTabAsync() => ClientWithTabAsync(_factory);
}
