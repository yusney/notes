using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;

namespace Notes.Api.Tests.Controllers;

/// <summary>
/// Notes created without network get their id on the device. Sending the
/// same create again (a retry after a lost response) must never duplicate
/// the note, and an id can never reach another user's note.
/// </summary>
public class NoteCreateWithIdApiTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public NoteCreateWithIdApiTests(NotesApiFactory factory) => _factory = factory;

    [Fact]
    public async Task CreatingWithADeviceId_KeepsThatId_AndReturnsVersion1()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = Guid.NewGuid().ToString();

        var resp = await PostAsync(client, id, tabId, "Sin red", "<p>hola</p>");

        resp.StatusCode.Should().Be(HttpStatusCode.Created);
        var body = await resp.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("id").GetString().Should().Be(id);
        body.GetProperty("version").GetInt32().Should().Be(1);
        body.GetProperty("created").GetBoolean().Should().BeTrue();
        var note = await client.GetFromJsonAsync<JsonElement>($"/api/notes/{id}");
        note.GetProperty("title").GetString().Should().Be("Sin red");
        note.GetProperty("content").GetString().Should().Be("<p>hola</p>");
    }

    [Fact]
    public async Task SendingTheSameCreateAgain_DoesNotDuplicate_AndReturnsTheExistingNote()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = Guid.NewGuid().ToString();
        (await PostAsync(client, id, tabId, "Primera", "<p>uno</p>")).EnsureSuccessStatusCode();
        (await client.PutAsJsonAsync($"/api/notes/{id}", new { title = "Editada", content = "<p>dos</p>", baseVersion = 1 }))
            .EnsureSuccessStatusCode();

        var resp = await PostAsync(client, id, tabId, "Reintento", "<p>viejo</p>");

        resp.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await resp.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("id").GetString().Should().Be(id);
        body.GetProperty("version").GetInt32().Should().Be(2);
        body.GetProperty("created").GetBoolean().Should().BeFalse();
        var list = await client.GetFromJsonAsync<JsonElement>($"/api/notes?tabId={tabId}");
        list.GetProperty("totalCount").GetInt32().Should().Be(1);
        var note = await client.GetFromJsonAsync<JsonElement>($"/api/notes/{id}");
        note.GetProperty("title").GetString().Should().Be("Editada");
    }

    [Fact]
    public async Task SendingTheCreateOfANoteInTheTrash_DoesNotRecreateIt()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = Guid.NewGuid().ToString();
        (await PostAsync(client, id, tabId, "Borrada", "<p>x</p>")).EnsureSuccessStatusCode();
        (await client.DeleteAsync($"/api/notes/{id}")).EnsureSuccessStatusCode();

        var resp = await PostAsync(client, id, tabId, "Borrada", "<p>x</p>");

        resp.StatusCode.Should().Be(HttpStatusCode.OK);
        (await client.GetAsync($"/api/notes/{id}")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task AnIdOfAnotherUsersNote_IsRejected_AndChangesNothing()
    {
        var (owner, ownerTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        var (other, otherTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = Guid.NewGuid().ToString();
        (await PostAsync(owner, id, ownerTab, "Privada", "<p>secreto</p>")).EnsureSuccessStatusCode();

        var resp = await PostAsync(other, id, otherTab, "Intruso", "<p>x</p>");

        resp.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await resp.Content.ReadAsStringAsync()).Should().NotContain("Privada").And.NotContain("secreto");
        var note = await owner.GetFromJsonAsync<JsonElement>($"/api/notes/{id}");
        note.GetProperty("title").GetString().Should().Be("Privada");
        (await other.GetAsync($"/api/notes/{id}")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task CreatingWithoutAnId_StillWorks_AndNowReturnsTheVersion()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);

        var resp = await client.PostAsJsonAsync("/api/notes", new { tabId, title = "T", content = "<p>c</p>", language = "en" });

        resp.StatusCode.Should().Be(HttpStatusCode.Created);
        var body = await resp.Content.ReadFromJsonAsync<JsonElement>();
        Guid.TryParse(body.GetProperty("id").GetString(), out _).Should().BeTrue();
        body.GetProperty("version").GetInt32().Should().Be(1);
    }

    [Fact]
    public async Task AnEmptyId_IsRejected()
    {
        var (client, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);

        var resp = await PostAsync(client, Guid.Empty.ToString(), tabId, "T", "<p>c</p>");

        resp.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    private static Task<HttpResponseMessage> PostAsync(HttpClient client, string id, string tabId, string title, string content)
        => client.PostAsJsonAsync("/api/notes", new { id, tabId, title, content, language = "markdown" });
}
