using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Notes.Application.Common.Interfaces;
using Notes.Domain.Entities;
using Notes.Domain.Enums;
using Notes.Domain.ValueObjects;
using Notes.Infrastructure.Persistence;

namespace Notes.Api.Tests.Controllers;

public class UserControllerTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public UserControllerTests(NotesApiFactory factory)
    {
        _factory = factory;
    }

    // ── GET /api/user/profile ─────────────────────────────────────────────────

    [Fact]
    public async Task GetProfile_Authenticated_Returns200WithProfile()
    {
        var client = await AuthenticatedClientAsync("Profile User");

        var response = await client.GetAsync("/api/user/profile");

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("displayName").GetString().Should().Be("Profile User");
        body.TryGetProperty("email", out _).Should().BeTrue();
    }

    [Fact]
    public async Task GetProfile_Unauthenticated_Returns401()
    {
        var response = await _factory.CreateClient().GetAsync("/api/user/profile");
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    // ── PUT /api/user/profile ─────────────────────────────────────────────────

    [Fact]
    public async Task UpdateProfile_ValidDisplayName_Returns200WithUpdatedProfile()
    {
        var client = await AuthenticatedClientAsync("Old Name");

        var response = await client.PutAsJsonAsync("/api/user/profile", new
        {
            displayName = "New Name"
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("displayName").GetString().Should().Be("New Name");
    }

    [Fact]
    public async Task UpdateProfile_EmptyDisplayName_Returns400()
    {
        var client = await AuthenticatedClientAsync("Some User");

        var response = await client.PutAsJsonAsync("/api/user/profile", new
        {
            displayName = ""
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    // ── PUT /api/user/password ────────────────────────────────────────────────

    [Fact]
    public async Task ChangePassword_CorrectCurrentPassword_Returns204()
    {
        var client = await AuthenticatedClientAsync("Pass User");

        var response = await client.PutAsJsonAsync("/api/user/password", new
        {
            currentPassword = "SecurePass1!",
            newPassword = "NewSecurePass1!"
        });

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task ChangePassword_WrongCurrentPassword_Returns400()
    {
        var client = await AuthenticatedClientAsync("Pass User 2");

        var response = await client.PutAsJsonAsync("/api/user/password", new
        {
            currentPassword = "WrongPassword1!",
            newPassword = "NewSecurePass1!"
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    // ── GET /api/user/preferences ─────────────────────────────────────────────

    [Fact]
    public async Task GetPreferences_Authenticated_Returns200WithDefaults()
    {
        var client = await AuthenticatedClientAsync("Prefs User");

        var response = await client.GetAsync("/api/user/preferences");

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.TryGetProperty("theme", out _).Should().BeTrue();
        body.TryGetProperty("sortBy", out _).Should().BeTrue();
        body.TryGetProperty("sortOrder", out _).Should().BeTrue();
    }

    [Fact]
    public async Task GetPreferences_Unauthenticated_Returns401()
    {
        var response = await _factory.CreateClient().GetAsync("/api/user/preferences");
        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    // ── PUT /api/user/preferences ─────────────────────────────────────────────

    [Fact]
    public async Task UpdatePreferences_ValidRequest_Returns200WithUpdated()
    {
        var client = await AuthenticatedClientAsync("Prefs Update User");

        var response = await client.PutAsJsonAsync("/api/user/preferences", new
        {
            theme = 1,      // Dark
            sortBy = 1,     // UpdatedAt
            sortOrder = 0   // Asc
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.TryGetProperty("theme", out _).Should().BeTrue();
    }

    // ── DELETE /api/user ──────────────────────────────────────────────────────

    [Fact]
    public async Task DeleteAccount_CorrectPassword_Returns204AndRemovesUserAndAllData()
    {
        var (victim, victimEmail) = await RegisterAsync("Delete Me");
        var victimId = await GetUserIdAsync(victim);
        await CreateNoteWithTagAndShareLinkAsync(victim);

        var (survivor, _) = await RegisterAsync("Survivor");
        var survivorId = await GetUserIdAsync(survivor);
        await CreateNoteWithTagAndShareLinkAsync(survivor);

        var response = await victim.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" }));

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);

        // Same token no longer resolves to a user
        var profile = await victim.GetAsync("/api/user/profile");
        profile.StatusCode.Should().NotBe(HttpStatusCode.OK);

        // Credentials no longer log in
        var login = await _factory.CreateClient().PostAsJsonAsync("/api/auth/login", new
        {
            email = victimEmail,
            password = "SecurePass1!"
        });
        login.IsSuccessStatusCode.Should().BeFalse();

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        (await CountUserRowsAsync(db, victimId)).Should().Be(0);
        (await db.Users.CountAsync(u => u.Id == victimId)).Should().Be(0);

        (await db.Users.CountAsync(u => u.Id == survivorId)).Should().Be(1);
        (await db.Notes.CountAsync(n => n.UserId == survivorId)).Should().Be(1);
        (await db.Tags.CountAsync(t => t.UserId == survivorId)).Should().Be(1);
        (await db.SharedLinks.CountAsync(l => l.UserId == survivorId)).Should().Be(1);
        (await db.Tabs.CountAsync(t => t.UserId == survivorId)).Should().BeGreaterThan(0);
    }

    [Fact]
    public async Task DeleteAccount_WrongPassword_Returns400AndKeepsAccount()
    {
        var (client, email) = await RegisterAsync("Keep Me");

        var response = await client.SendAsync(BuildDeleteAccountRequest(new { password = "WrongPass1!" }));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("errors").GetArrayLength().Should().BeGreaterThan(0);

        (await client.GetAsync("/api/user/profile")).StatusCode.Should().Be(HttpStatusCode.OK);
        var login = await _factory.CreateClient().PostAsJsonAsync("/api/auth/login", new
        {
            email,
            password = "SecurePass1!"
        });
        login.StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task DeleteAccount_LocalUserWithoutBody_Returns400AndKeepsAccount()
    {
        var (client, _) = await RegisterAsync("No Body");

        var response = await client.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/user"));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("errors").GetArrayLength().Should().BeGreaterThan(0);
        (await client.GetAsync("/api/user/profile")).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task DeleteAccount_OAuthUserWithEmptyBody_Returns204AndRemovesAllData()
    {
        var userId = Guid.NewGuid();
        var email = $"oauth_{userId:N}@example.com";
        string accessToken;
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            var tab = new Tab(Guid.NewGuid(), userId, "General", 0);
            var tag = Tag.Create(userId, "oauth-tag");
            var note = new Note(Guid.NewGuid(), userId, tab.Id, "OAuth note", "Content", "en", DateTime.UtcNow);
            note.AddTag(tag);
            db.Users.Add(User.CreateOAuth(userId, new Email(email), "OAuth User", AuthProvider.GitHub, $"gh-{userId:N}"));
            db.Tabs.Add(tab);
            db.Tags.Add(tag);
            db.Notes.Add(note);
            db.SharedLinks.Add(SharedLink.Create(note.Id, userId));
            db.UserPreferences.Add(UserPreferences.Create(userId));
            await db.SaveChangesAsync();

            accessToken = scope.ServiceProvider.GetRequiredService<IJwtService>()
                .GenerateTokenPair(userId, email).AccessToken;
        }

        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);

        var response = await client.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/user"));

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
        using var verifyScope = _factory.Services.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        (await CountUserRowsAsync(verifyDb, userId)).Should().Be(0);
        (await verifyDb.Users.CountAsync(u => u.Id == userId)).Should().Be(0);
    }

    [Fact]
    public async Task DeleteAccount_Success_RefreshTokenNoLongerWorks()
    {
        var client = _factory.CreateClient();
        var regResp = await client.PostAsJsonAsync("/api/auth/register", new
        {
            email = $"user_{Guid.NewGuid():N}@example.com",
            password = "SecurePass1!",
            displayName = "Refresh Victim"
        });
        var regBody = await regResp.Content.ReadFromJsonAsync<JsonElement>();
        var refreshToken = regBody.GetProperty("refreshToken").GetString()!;
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", regBody.GetProperty("accessToken").GetString()!);

        (await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" })))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);

        var refresh = await _factory.CreateClient().PostAsJsonAsync("/api/auth/refresh", new { token = refreshToken });

        refresh.IsSuccessStatusCode.Should().BeFalse();
    }

    [Fact]
    public async Task DeleteAccount_RetryAfterSuccess_Returns204()
    {
        // The first 204 can be lost on a flaky network; the retry with the
        // same token must converge instead of failing with "User not found."
        var (client, _) = await RegisterAsync("Retry Victim");

        (await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" })))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);
        var retry = await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" }));

        retry.StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task DeleteAccount_Unauthenticated_Returns401()
    {
        var response = await _factory.CreateClient()
            .SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" }));

        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    private static HttpRequestMessage BuildDeleteAccountRequest(object body) =>
        new(HttpMethod.Delete, "/api/user") { Content = JsonContent.Create(body) };

    private async Task<(HttpClient Client, string Email)> RegisterAsync(string displayName)
    {
        var client = _factory.CreateClient();
        var email = $"user_{Guid.NewGuid():N}@example.com";
        var regResp = await client.PostAsJsonAsync("/api/auth/register", new
        {
            email,
            password = "SecurePass1!",
            displayName
        });
        var regBody = await regResp.Content.ReadFromJsonAsync<JsonElement>();
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", regBody.GetProperty("accessToken").GetString()!);
        return (client, email);
    }

    private async Task<Guid> GetUserIdAsync(HttpClient client)
    {
        var email = (await client.GetFromJsonAsync<JsonElement>("/api/user/profile")).GetProperty("email").GetString()!;
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var users = await db.Users.AsNoTracking().ToListAsync();
        return users.Single(u => u.Email.Value == email).Id;
    }

    private static async Task CreateNoteWithTagAndShareLinkAsync(HttpClient client)
    {
        var tabs = await client.GetFromJsonAsync<JsonElement>("/api/tabs");
        var tabId = tabs.EnumerateArray().First().GetProperty("id").GetString();

        var noteResp = await client.PostAsJsonAsync("/api/notes", new
        {
            tabId,
            title = "Private note",
            content = "Secret content",
            language = "en",
            tagNames = new[] { "personal" }
        });
        noteResp.EnsureSuccessStatusCode();
        var noteId = (await noteResp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetString();

        var shareResp = await client.PostAsJsonAsync($"/api/notes/{noteId}/share", new { });
        shareResp.EnsureSuccessStatusCode();
    }

    private static async Task<int> CountUserRowsAsync(ApplicationDbContext db, Guid userId) =>
        await db.Notes.CountAsync(n => n.UserId == userId)
        + await db.Tabs.CountAsync(t => t.UserId == userId)
        + await db.Tags.CountAsync(t => t.UserId == userId)
        + await db.SharedLinks.CountAsync(l => l.UserId == userId)
        + await db.RefreshTokens.CountAsync(r => r.UserId == userId)
        + await db.PasswordResetTokens.CountAsync(p => p.UserId == userId)
        + await db.UserPreferences.CountAsync(p => p.UserId == userId);

    // ── Helpers ───────────────────────────────────────────────────────────────

    private async Task<HttpClient> AuthenticatedClientAsync(string displayName = "Test User")
    {
        var client = _factory.CreateClient();
        var email = $"user_{Guid.NewGuid():N}@example.com";

        var regResp = await client.PostAsJsonAsync("/api/auth/register", new
        {
            email,
            password = "SecurePass1!",
            displayName
        });
        var regBody = await regResp.Content.ReadFromJsonAsync<JsonElement>();
        var token = regBody.GetProperty("accessToken").GetString()!;
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        return client;
    }
}
