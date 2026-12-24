using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using FluentAssertions;
using Microsoft.AspNetCore.TestHost;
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
    public async Task GetProfile_LocalUser_HasPasswordTrue()
    {
        var client = await AuthenticatedClientAsync("Local User");

        var body = await client.GetFromJsonAsync<JsonElement>("/api/user/profile");

        body.GetProperty("hasPassword").GetBoolean().Should().BeTrue();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GetProfile_OAuthUser_HasPasswordReflectsWhetherAPasswordWasSet(bool setPasswordViaReset)
    {
        var client = await OAuthClientAsync(setPasswordViaReset);

        var body = await client.GetFromJsonAsync<JsonElement>("/api/user/profile");

        body.GetProperty("provider").GetString().Should().Be("Google");
        body.GetProperty("hasPassword").GetBoolean().Should().Be(setPasswordViaReset);
    }

    [Fact]
    public async Task UpdateProfile_ReturnsHasPassword()
    {
        var client = await AuthenticatedClientAsync("Before");

        var response = await client.PutAsJsonAsync("/api/user/profile", new { displayName = "After" });

        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("hasPassword").GetBoolean().Should().BeTrue();
    }

    [Fact]
    public async Task DeleteAccount_OAuthUserWithPasswordFromReset_RequiresPassword()
    {
        var client = await OAuthClientAsync(setPasswordViaReset: true);

        var withoutPassword = await client.SendAsync(new HttpRequestMessage(HttpMethod.Delete, "/api/user"));
        withoutPassword.StatusCode.Should().Be(HttpStatusCode.BadRequest);

        var withPassword = await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" }));
        withPassword.StatusCode.Should().Be(HttpStatusCode.NoContent);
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
        (await victim.PostAsJsonAsync("/api/access-tokens", new { name = "victim", canWrite = true }))
            .EnsureSuccessStatusCode();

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
    public async Task DeleteAccount_RetryAfterSuccess_Returns401()
    {
        // The first 204 can be lost on a flaky network. The retry carries a token
        // whose user no longer exists, so JWT validation rejects it with 401; the
        // client then fails to refresh and lands on the login screen.
        var (client, _) = await RegisterAsync("Retry Victim");

        (await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" })))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);
        var retry = await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" }));

        retry.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task DeletedUser_StaleAccessToken_IsRejectedWith401AndCreatesNoData()
    {
        // Another device keeps a still-valid access token after the account is deleted.
        var (client, _) = await RegisterAsync("Stale Token Victim");
        var userId = await GetUserIdAsync(client);
        (await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" })))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);

        var list = await client.GetAsync("/api/tags");
        var create = await client.PostAsJsonAsync("/api/tags", new { name = "orphan" });

        list.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        create.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        (await db.Tags.CountAsync(t => t.UserId == userId)).Should().Be(0);
    }

    [Fact]
    public async Task ExistingUser_ValidAccessToken_StillAuthenticates()
    {
        var (client, _) = await RegisterAsync("Still Here");

        var response = await client.GetAsync("/api/tags");

        response.StatusCode.Should().Be(HttpStatusCode.OK);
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

    [Fact]
    public async Task AuthenticatedRequest_WhenUserLookupFails_Returns500NotUnauthorized()
    {
        // A transient database error while checking that the token's user still exists
        // must not look like an invalid session (401 makes clients sign the user out).
        var (registered, _) = await RegisterAsync("Lookup Failure User");
        var token = registered.DefaultRequestHeaders.Authorization!.Parameter!;

        using var failingFactory = _factory.WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services =>
                services.AddScoped<IUserRepository>(sp => new ExistsThrowingUserRepository(
                    ActivatorUtilities.CreateInstance<Notes.Infrastructure.Persistence.Repositories.UserRepository>(sp)))));
        var client = failingFactory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var response = await client.GetAsync("/api/user/profile");

        response.StatusCode.Should().Be(HttpStatusCode.InternalServerError);
    }

    private sealed class ExistsThrowingUserRepository(IUserRepository inner) : IUserRepository
    {
        public Task<bool> ExistsAsync(Guid id, CancellationToken ct = default)
            => throw new InvalidOperationException("Simulated database failure.");
        public Task<User?> GetByIdAsync(Guid id, CancellationToken ct = default) => inner.GetByIdAsync(id, ct);
        public Task<User?> GetByEmailAsync(string email, CancellationToken ct = default) => inner.GetByEmailAsync(email, ct);
        public Task<User?> GetByProviderAsync(AuthProvider provider, string providerId, CancellationToken ct = default)
            => inner.GetByProviderAsync(provider, providerId, ct);
        public Task AddAsync(User user, CancellationToken ct = default) => inner.AddAsync(user, ct);
        public Task UpdateAsync(User user, CancellationToken ct = default) => inner.UpdateAsync(user, ct);
        public Task DeleteWithAllDataAsync(Guid userId, CancellationToken ct = default) => inner.DeleteWithAllDataAsync(userId, ct);
    }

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
        + await db.PersonalAccessTokens.CountAsync(t => t.UserId == userId)
        + await db.UserPreferences.CountAsync(p => p.UserId == userId);

    // ── /api/user/secret-key ──────────────────────────────────────────────────

    private const string SecretKeyUrl = "/api/user/secret-key";

    private static object NewSecretKey() => new
    {
        kdfIterations = 600_000,
        passwordSalt = "cHM=",
        passwordWrappedKey = "cHc=",
        recoverySalt = "cnM=",
        recoveryWrappedKey = "cnc="
    };

    private async Task<UserSecretKey?> StoredSecretKeyAsync(HttpClient client)
    {
        var token = client.DefaultRequestHeaders.Authorization!.Parameter!.Split('.')[1];
        var payload = JsonDocument.Parse(Microsoft.IdentityModel.Tokens.Base64UrlEncoder.Decode(token));
        var userId = Guid.Parse(payload.RootElement.GetProperty("sub").GetString()!);
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        return await db.UserSecretKeys.AsNoTracking().SingleOrDefaultAsync(k => k.UserId == userId);
    }

    [Theory]
    [InlineData("GET")]
    [InlineData("POST")]
    [InlineData("PUT")]
    public async Task SecretKey_Unauthenticated_Returns401(string method)
    {
        var request = new HttpRequestMessage(new HttpMethod(method), SecretKeyUrl);
        if (method != "GET") request.Content = JsonContent.Create(NewSecretKey());

        var response = await _factory.CreateClient().SendAsync(request);

        response.StatusCode.Should().Be(HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task GetSecretKey_None_Returns404()
    {
        var client = await AuthenticatedClientAsync();

        var response = await client.GetAsync(SecretKeyUrl);

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await StoredSecretKeyAsync(client)).Should().BeNull();
    }

    [Fact]
    public async Task CreateSecretKey_Returns201_AndOnlyTheOwnerReadsIt()
    {
        var client = await AuthenticatedClientAsync();

        var response = await client.PostAsJsonAsync(SecretKeyUrl, NewSecretKey());

        response.StatusCode.Should().Be(HttpStatusCode.Created);
        var created = await response.Content.ReadFromJsonAsync<JsonElement>();
        created.GetProperty("recoveryWrappedKey").GetString().Should().Be("cnc=");
        var read = await client.GetFromJsonAsync<JsonElement>(SecretKeyUrl);
        read.GetProperty("kdfIterations").GetInt32().Should().Be(600_000);
        read.GetProperty("passwordSalt").GetString().Should().Be("cHM=");
        read.GetProperty("passwordWrappedKey").GetString().Should().Be("cHc=");
        read.GetProperty("recoverySalt").GetString().Should().Be("cnM=");
        read.TryGetProperty("updatedAt", out _).Should().BeTrue();
        (await StoredSecretKeyAsync(client))!.PasswordWrappedKey.Should().Be("cHc=");

        var other = await AuthenticatedClientAsync();
        (await other.GetAsync(SecretKeyUrl)).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task CreateSecretKey_Twice_Returns409_WithoutOverwriting()
    {
        var client = await AuthenticatedClientAsync();
        await client.PostAsJsonAsync(SecretKeyUrl, NewSecretKey());

        var response = await client.PostAsJsonAsync(SecretKeyUrl, new
        {
            kdfIterations = 700_000,
            passwordSalt = "eA==",
            passwordWrappedKey = "eA==",
            recoverySalt = "eA==",
            recoveryWrappedKey = "eA=="
        });

        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        var stored = await StoredSecretKeyAsync(client);
        stored!.PasswordWrappedKey.Should().Be("cHc=");
        stored.RecoveryWrappedKey.Should().Be("cnc=");
    }

    [Fact]
    public async Task UpdateSecretKey_Rewraps_KeepingRecovery()
    {
        var client = await AuthenticatedClientAsync();
        await client.PostAsJsonAsync(SecretKeyUrl, NewSecretKey());

        var response = await client.PutAsJsonAsync(SecretKeyUrl, new
        {
            kdfIterations = 600_000,
            passwordSalt = "eA==",
            passwordWrappedKey = "eQ=="
        });

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        body.GetProperty("passwordWrappedKey").GetString().Should().Be("eQ==");
        body.GetProperty("recoveryWrappedKey").GetString().Should().Be("cnc=");
        var stored = await StoredSecretKeyAsync(client);
        stored!.KdfIterations.Should().Be(600_000);
        stored.PasswordSalt.Should().Be("eA==");
        stored.RecoverySalt.Should().Be("cnM=");
    }

    [Fact]
    public async Task UpdateSecretKey_DifferentIterations_Returns400_WithoutChanges()
    {
        var client = await AuthenticatedClientAsync();
        await client.PostAsJsonAsync(SecretKeyUrl, NewSecretKey());

        var response = await client.PutAsJsonAsync(SecretKeyUrl, new
        {
            kdfIterations = 700_000,
            passwordSalt = "eA==",
            passwordWrappedKey = "eQ=="
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        var stored = await StoredSecretKeyAsync(client);
        stored!.KdfIterations.Should().Be(600_000);
        stored.PasswordWrappedKey.Should().Be("cHc=");
    }

    [Fact]
    public async Task UpdateSecretKey_None_Returns404()
    {
        var client = await AuthenticatedClientAsync();

        var response = await client.PutAsJsonAsync(SecretKeyUrl, new
        {
            kdfIterations = 700_000,
            passwordSalt = "eA==",
            passwordWrappedKey = "eQ=="
        });

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await StoredSecretKeyAsync(client)).Should().BeNull();
    }

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"kdfIterations":1,"passwordSalt":"cHM=","passwordWrappedKey":"cHc=","recoverySalt":"cnM=","recoveryWrappedKey":"cnc="}""")]
    [InlineData("""{"kdfIterations":600000,"passwordSalt":"not base64!","passwordWrappedKey":"cHc=","recoverySalt":"cnM=","recoveryWrappedKey":"cnc="}""")]
    public async Task CreateSecretKey_Invalid_Returns400_AndStoresNothing(string json)
    {
        var client = await AuthenticatedClientAsync();

        var response = await client.PostAsync(SecretKeyUrl, new StringContent(json, System.Text.Encoding.UTF8, "application/json"));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await StoredSecretKeyAsync(client)).Should().BeNull();
    }

    [Fact]
    public async Task UpdateSecretKey_Invalid_Returns400_AndKeepsTheKey()
    {
        var client = await AuthenticatedClientAsync();
        await client.PostAsJsonAsync(SecretKeyUrl, NewSecretKey());

        var response = await client.PutAsJsonAsync(SecretKeyUrl, new
        {
            kdfIterations = 600_000,
            passwordSalt = "",
            passwordWrappedKey = "eQ=="
        });

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await StoredSecretKeyAsync(client))!.PasswordWrappedKey.Should().Be("cHc=");
    }

    [Fact]
    public async Task DeleteAccount_RemovesTheSecretKey()
    {
        var client = await AuthenticatedClientAsync();
        await client.PostAsJsonAsync(SecretKeyUrl, NewSecretKey());

        var response = await client.SendAsync(BuildDeleteAccountRequest(new { password = "SecurePass1!" }));

        response.StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await StoredSecretKeyAsync(client)).Should().BeNull();
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private async Task<HttpClient> OAuthClientAsync(bool setPasswordViaReset)
    {
        var userId = Guid.NewGuid();
        var email = $"google_{userId:N}@example.com";
        string accessToken;
        using (var scope = _factory.Services.CreateScope())
        {
            var user = User.CreateOAuth(userId, new Email(email), "Google User", AuthProvider.Google, $"g-{userId:N}");
            if (setPasswordViaReset)
                user.UpdatePassword(scope.ServiceProvider.GetRequiredService<IPasswordHasher>().Hash("SecurePass1!"));
            var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
            db.Users.Add(user);
            await db.SaveChangesAsync();
            accessToken = scope.ServiceProvider.GetRequiredService<IJwtService>()
                .GenerateTokenPair(userId, email).AccessToken;
        }

        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return client;
    }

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
