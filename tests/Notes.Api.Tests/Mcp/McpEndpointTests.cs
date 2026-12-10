using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using FluentAssertions;
using ModelContextProtocol.Client;
using ModelContextProtocol.Protocol;
using Notes.Api.Tests.Controllers;

namespace Notes.Api.Tests.Mcp;

/// <summary>
/// The MCP endpoint (/mcp) through a real MCP client: personal access tokens
/// only, scoped to the token owner's notes, read-only tokens cannot create.
/// </summary>
public class McpEndpointTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public McpEndpointTests(NotesApiFactory factory) => _factory = factory;

    [Fact]
    public async Task ListsTheFourTools()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        var tools = await mcp.ListToolsAsync();

        tools.Select(t => t.Name).Should().BeEquivalentTo("search_notes", "get_note", "list_spaces", "create_note");
    }

    [Fact]
    public async Task CreatesANote_ThatTheAppSees_AndReadsItBack()
    {
        var (session, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "Desde Claude",
            ["content"] = "Primera línea\n\n<b>no es HTML</b> & más",
        });

        created.IsError.Should().NotBe(true, TextOf(created));
        var noteId = JsonDocument.Parse(TextOf(created)).RootElement.GetProperty("id").GetString()!;

        var inApp = await session.GetFromJsonAsync<JsonElement>($"/api/notes/{noteId}");
        inApp.GetProperty("title").GetString().Should().Be("Desde Claude");
        inApp.GetProperty("tabId").GetString().Should().Be(tabId);
        inApp.GetProperty("content").GetString().Should()
            .Be("<p>Primera línea</p><p>&lt;b&gt;no es HTML&lt;/b&gt; &amp; más</p>");

        var read = await mcp.CallToolAsync("get_note", new Dictionary<string, object?> { ["id"] = noteId });
        read.IsError.Should().NotBe(true);
        var note = JsonDocument.Parse(TextOf(read)).RootElement;
        note.GetProperty("title").GetString().Should().Be("Desde Claude");
        note.GetProperty("content").GetString().Should().Be("Primera línea\n<b>no es HTML</b> & más");
    }

    [Fact]
    public async Task CreatesANote_FromMarkdown_WithTablesAndCodeBlocks()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "Markdown",
            ["content"] = string.Join("\n",
                "## Products",
                "",
                "| Id | Name |",
                "|----|------|",
                "| 1 | **Keyboard** |",
                "",
                "```csharp",
                "if (a < b)",
                "",
                "    Console.WriteLine(\"<x>\");",
                "```",
                "",
                "line one",
                "line two"),
        });

        created.IsError.Should().NotBe(true, TextOf(created));
        var noteId = JsonDocument.Parse(TextOf(created)).RootElement.GetProperty("id").GetString()!;

        var inApp = await session.GetFromJsonAsync<JsonElement>($"/api/notes/{noteId}");
        inApp.GetProperty("content").GetString().Should().Be(
            "<h2>Products</h2>" +
            "<table><thead><tr><th>Id</th><th>Name</th></tr></thead>" +
            "<tbody><tr><td>1</td><td><strong>Keyboard</strong></td></tr></tbody></table>" +
            // A blank line before <pre> lets the client's markdown-it keep the block whole up to </pre>.
            "\n\n<pre><code class=\"language-csharp\">if (a &lt; b)\n\n    Console.WriteLine(&quot;&lt;x&gt;&quot;);</code></pre>" +
            "<p>line one<br />line two</p>");
    }

    [Fact]
    public async Task CreatesANote_FromMarkdown_KeepingOnlySafeLinks()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "Links",
            ["content"] = "[docs](https://example.com) [bad](javascript:alert(1)) ![img](data:text/html,x)",
        });

        created.IsError.Should().NotBe(true, TextOf(created));
        var noteId = JsonDocument.Parse(TextOf(created)).RootElement.GetProperty("id").GetString()!;

        var inApp = await session.GetFromJsonAsync<JsonElement>($"/api/notes/{noteId}");
        inApp.GetProperty("content").GetString().Should().Be(
            "<p><a href=\"https://example.com\">docs</a> bad </p>");
    }

    [Fact]
    public async Task CreatesANote_InTheSpaceNamed()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var tab = await (await session.PostAsJsonAsync("/api/tabs", new { name = "Trabajo" })).Content.ReadFromJsonAsync<JsonElement>();
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "Reunión", ["content"] = "x", ["space"] = "trabajo",
        });

        created.IsError.Should().NotBe(true, TextOf(created));
        var noteId = JsonDocument.Parse(TextOf(created)).RootElement.GetProperty("id").GetString()!;
        var inApp = await session.GetFromJsonAsync<JsonElement>($"/api/notes/{noteId}");
        inApp.GetProperty("tabId").GetString().Should().Be(tab.GetProperty("id").GetString());
    }

    [Fact]
    public async Task CreateInAnUnknownSpace_IsAToolError()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "x", ["content"] = "x", ["space"] = "No existe",
        });

        created.IsError.Should().BeTrue();
        TextOf(created).Should().Contain("No existe");
    }

    [Fact]
    public async Task SearchesAndListsSpaces_OfTheTokenOwnerOnly()
    {
        var (owner, ownerTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        var (other, otherTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        await CreateNoteAsync(owner, ownerTab, "Receta de pan casero");
        await CreateNoteAsync(other, otherTab, "Receta de pan ajena");
        await using var mcp = await ConnectAsync(await CreateTokenAsync(owner, canWrite: false));

        var found = await mcp.CallToolAsync("search_notes", new Dictionary<string, object?> { ["query"] = "pan" });

        found.IsError.Should().NotBe(true, TextOf(found));
        var results = JsonDocument.Parse(TextOf(found)).RootElement;
        results.GetArrayLength().Should().Be(1);
        results[0].GetProperty("title").GetString().Should().Be("Receta de pan casero");
        results[0].GetProperty("space").GetString().Should().NotBeNullOrEmpty();

        var spaces = JsonDocument.Parse(TextOf(await mcp.CallToolAsync("list_spaces"))).RootElement;
        spaces.EnumerateArray().Select(s => s.GetProperty("id").GetString()).Should().Equal(ownerTab);
    }

    [Fact]
    public async Task GetNote_OfAnotherUser_IsNotFound()
    {
        var (owner, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var (other, otherTab) = await TrashApiTests.ClientWithTabAsync(_factory);
        var foreignId = await CreateNoteAsync(other, otherTab, "Privada");
        await using var mcp = await ConnectAsync(await CreateTokenAsync(owner, canWrite: true));

        var read = await mcp.CallToolAsync("get_note", new Dictionary<string, object?> { ["id"] = foreignId });

        read.IsError.Should().BeTrue();
        TextOf(read).Should().NotContain("Privada");
    }

    [Fact]
    public async Task ReadOnlyToken_CannotCreate()
    {
        var (session, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: false));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "No debería", ["content"] = "x",
        });

        created.IsError.Should().BeTrue();
        TextOf(created).Should().Contain("read-only");
        var notes = await session.GetStringAsync($"/api/notes?tabId={tabId}");
        notes.Should().NotContain("No debería");
    }

    [Fact]
    public async Task RecordsWhenTheTokenWasLastUsed()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var token = await CreateTokenAsync(session, canWrite: false);

        await using (var mcp = await ConnectAsync(token))
            await mcp.ListToolsAsync();

        var list = await session.GetFromJsonAsync<JsonElement>("/api/access-tokens");
        list[0].GetProperty("lastUsedAt").ValueKind.Should().Be(JsonValueKind.String);
    }

    [Fact]
    public async Task WithoutAToken_IsUnauthorized()
    {
        var resp = await PostInitializeAsync(_factory.CreateClient());
        resp.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task WithAnUnknownToken_IsUnauthorized()
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "ntk_notarealtoken");
        (await PostInitializeAsync(client)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task WithTheAppSessionToken_IsUnauthorized()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        (await PostInitializeAsync(session)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task ARevokedToken_StopsWorking()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var created = await (await session.PostAsJsonAsync("/api/access-tokens", new { name = "x", canWrite = true }))
            .Content.ReadFromJsonAsync<JsonElement>();
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", created.GetProperty("token").GetString());
        (await PostInitializeAsync(client)).StatusCode.Should().Be(HttpStatusCode.OK);

        await session.DeleteAsync($"/api/access-tokens/{created.GetProperty("id").GetString()}");

        (await PostInitializeAsync(client)).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task CreateInAnotherUsersSpace_IsAToolError_AndTheirSpaceStaysEmpty()
    {
        var (owner, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var (other, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        var foreignTab = await (await other.PostAsJsonAsync("/api/tabs", new { name = "Ajeno" })).Content.ReadFromJsonAsync<JsonElement>();
        await using var mcp = await ConnectAsync(await CreateTokenAsync(owner, canWrite: true));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "Intruso", ["content"] = "x", ["space"] = "Ajeno",
        });

        created.IsError.Should().BeTrue();
        (await other.GetStringAsync($"/api/notes?tabId={foreignTab.GetProperty("id").GetString()}"))
            .Should().NotContain("Intruso");
    }

    [Fact]
    public async Task TrashedNotesAndSpaces_AreNotReachable()
    {
        var (session, tabId) = await TrashApiTests.ClientWithTabAsync(_factory);
        var noteId = await CreateNoteAsync(session, tabId, "A la papelera");
        await session.DeleteAsync($"/api/notes/{noteId}");
        var tab = await (await session.PostAsJsonAsync("/api/tabs", new { name = "Borrado" })).Content.ReadFromJsonAsync<JsonElement>();
        await session.DeleteAsync($"/api/tabs/{tab.GetProperty("id").GetString()}");
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        (await mcp.CallToolAsync("get_note", new Dictionary<string, object?> { ["id"] = noteId })).IsError.Should().BeTrue();
        (await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "x", ["content"] = "x", ["space"] = "Borrado",
        })).IsError.Should().BeTrue();
    }

    [Fact]
    public async Task CreatedContent_CannotInjectMarkup()
    {
        var (session, _) = await TrashApiTests.ClientWithTabAsync(_factory);
        await using var mcp = await ConnectAsync(await CreateTokenAsync(session, canWrite: true));

        var created = await mcp.CallToolAsync("create_note", new Dictionary<string, object?>
        {
            ["title"] = "xss", ["content"] = "<script>alert(1)</script>\n<img src=x onerror=alert(1)>",
        });

        var noteId = JsonDocument.Parse(TextOf(created)).RootElement.GetProperty("id").GetString()!;
        var content = (await session.GetFromJsonAsync<JsonElement>($"/api/notes/{noteId}")).GetProperty("content").GetString()!;
        content.Should().Contain("&lt;script&gt;").And.Contain("&lt;img").And.NotContain("<script").And.NotContain("<img");
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private async Task<McpClient> ConnectAsync(string token)
    {
        var transport = new HttpClientTransport(
            new HttpClientTransportOptions
            {
                Endpoint = new Uri(_factory.Server.BaseAddress, "/mcp"),
                TransportMode = HttpTransportMode.StreamableHttp,
                AdditionalHeaders = new Dictionary<string, string> { ["Authorization"] = $"Bearer {token}" },
            },
            _factory.CreateClient());
        return await McpClient.CreateAsync(transport);
    }

    private static async Task<string> CreateTokenAsync(HttpClient session, bool canWrite)
    {
        var resp = await session.PostAsJsonAsync("/api/access-tokens", new { name = "test", canWrite });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString()!;
    }

    private static async Task<string> CreateNoteAsync(HttpClient client, string tabId, string title)
    {
        var resp = await client.PostAsJsonAsync("/api/notes", new { tabId, title, content = "<p>texto</p>", language = "en" });
        resp.EnsureSuccessStatusCode();
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString()!;
    }

    private static Task<HttpResponseMessage> PostInitializeAsync(HttpClient client)
    {
        const string body = """
            {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}
            """;
        var request = new HttpRequestMessage(HttpMethod.Post, "/mcp") { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        request.Headers.Accept.ParseAdd("application/json");
        request.Headers.Accept.ParseAdd("text/event-stream");
        return client.SendAsync(request);
    }

    private static string TextOf(CallToolResult result)
        => string.Join("\n", result.Content.OfType<TextContentBlock>().Select(c => c.Text));
}
