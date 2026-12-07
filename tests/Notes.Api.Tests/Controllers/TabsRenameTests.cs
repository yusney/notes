using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;

namespace Notes.Api.Tests.Controllers;

/// <summary>PUT /api/tabs/{id} renames a space.</summary>
public class TabsRenameTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public TabsRenameTests(NotesApiFactory factory) => _factory = factory;

    private static async Task<string> CreateTabAsync(HttpClient client, string name)
    {
        var resp = await client.PostAsJsonAsync("/api/tabs", new { name });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private static async Task<string?> TabNameAsync(HttpClient client, string id) =>
        (await (await client.GetAsync("/api/tabs")).Content.ReadFromJsonAsync<JsonElement>())
            .EnumerateArray().Single(t => t.GetProperty("id").GetString() == id).GetProperty("name").GetString();

    [Fact]
    public async Task Rename_ChangesTheName_AndTrimsIt()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateTabAsync(client, "Viejo");

        var resp = await client.PutAsJsonAsync($"/api/tabs/{id}", new { name = "  Nuevo  " });

        resp.StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await TabNameAsync(client, id)).Should().Be("Nuevo");
    }

    [Fact]
    public async Task Rename_ToAnotherSpacesName_IsAConflict()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        await CreateTabAsync(client, "Casa");
        var id = await CreateTabAsync(client, "Trabajo");

        var resp = await client.PutAsJsonAsync($"/api/tabs/{id}", new { name = "Casa" });

        resp.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await TabNameAsync(client, id)).Should().Be("Trabajo");
    }

    [Fact]
    public async Task Rename_ToItsOwnName_IsFine()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateTabAsync(client, "Igual");

        (await client.PutAsJsonAsync($"/api/tabs/{id}", new { name = "Igual" })).StatusCode
            .Should().Be(HttpStatusCode.NoContent);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("123456789012345678901234567890123456789012345678901")]
    public async Task Rename_WithAnInvalidName_IsABadRequest(string name)
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateTabAsync(client, "Valido");

        var resp = await client.PutAsJsonAsync($"/api/tabs/{id}", new { name });

        resp.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await TabNameAsync(client, id)).Should().Be("Valido");
    }

    [Fact]
    public async Task Rename_AnotherUsersSpace_IsNotFound()
    {
        var (owner, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateTabAsync(owner, "Ajeno");
        var (intruder, _) = await TrashApiTests.ClientWithTabAsync(_factory);

        (await intruder.PutAsJsonAsync($"/api/tabs/{id}", new { name = "Mío" })).StatusCode
            .Should().Be(HttpStatusCode.NotFound);
        (await TabNameAsync(owner, id)).Should().Be("Ajeno");
    }
}
