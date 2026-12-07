using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;

namespace Notes.Api.Tests.Controllers;

/// <summary>Personal access tokens: create (shown once), list and revoke.</summary>
public class AccessTokensApiTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public AccessTokensApiTests(NotesApiFactory factory) => _factory = factory;

    [Fact]
    public async Task Create_ReturnsThePlainTokenOnce_AndTheListNeverShowsIt()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);

        var resp = await client.PostAsJsonAsync("/api/access-tokens", new { name = "Claude Code", canWrite = true });

        resp.StatusCode.Should().Be(HttpStatusCode.Created);
        var created = await resp.Content.ReadFromJsonAsync<JsonElement>();
        created.GetProperty("token").GetString().Should().StartWith("ntk_");
        created.GetProperty("name").GetString().Should().Be("Claude Code");
        created.GetProperty("canWrite").GetBoolean().Should().BeTrue();

        var listJson = await client.GetStringAsync("/api/access-tokens");
        var list = JsonDocument.Parse(listJson).RootElement;
        list.GetArrayLength().Should().Be(1);
        var item = list[0];
        item.GetProperty("id").GetString().Should().Be(created.GetProperty("id").GetString());
        item.GetProperty("name").GetString().Should().Be("Claude Code");
        item.GetProperty("canWrite").GetBoolean().Should().BeTrue();
        item.TryGetProperty("token", out _).Should().BeFalse();
        item.TryGetProperty("tokenHash", out _).Should().BeFalse();
        listJson.Should().NotContain(created.GetProperty("token").GetString()!);
    }

    [Fact]
    public async Task Revoke_RemovesTheToken()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateAsync(client, "borrar");

        (await client.DeleteAsync($"/api/access-tokens/{id}")).StatusCode.Should().Be(HttpStatusCode.NoContent);

        var list = await client.GetFromJsonAsync<JsonElement>("/api/access-tokens");
        list.GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task Revoke_AnotherUsersToken_IsNotFound_AndKeepsIt()
    {
        var (owner, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var (other, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var id = await CreateAsync(owner, "mío");

        (await other.DeleteAsync($"/api/access-tokens/{id}")).StatusCode.Should().Be(HttpStatusCode.NotFound);

        (await owner.GetFromJsonAsync<JsonElement>("/api/access-tokens")).GetArrayLength().Should().Be(1);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Create_WithoutName_IsBadRequest(string name)
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var resp = await client.PostAsJsonAsync("/api/access-tokens", new { name, canWrite = false });
        resp.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Endpoints_RequireASignedInUser()
    {
        var anonymous = _factory.CreateClient();
        (await anonymous.GetAsync("/api/access-tokens")).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await anonymous.PostAsJsonAsync("/api/access-tokens", new { name = "x" })).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task AnAccessToken_DoesNotWorkOnTheRestOfTheApi()
    {
        var (client, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var created = await (await client.PostAsJsonAsync("/api/access-tokens", new { name = "x", canWrite = true }))
            .Content.ReadFromJsonAsync<JsonElement>();

        var withPat = _factory.CreateClient();
        withPat.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", created.GetProperty("token").GetString());

        foreach (var path in new[] { "/api/notes", "/api/tabs", "/api/trash", "/api/user/profile", "/api/access-tokens" })
            (await withPat.GetAsync(path)).StatusCode.Should().Be(HttpStatusCode.Unauthorized, path);
    }

    private static async Task<string> CreateAsync(HttpClient client, string name)
    {
        var resp = await client.PostAsJsonAsync("/api/access-tokens", new { name, canWrite = false });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }
}
