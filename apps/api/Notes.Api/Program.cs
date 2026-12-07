using System.Text;
using FluentValidation;
using Ganss.Xss;
using MediatR;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Notes.Application;
using Notes.Api.Authentication;
using Notes.Api.Mcp;
using Notes.Api.Middleware;
using Notes.Infrastructure;
using Notes.Infrastructure.Persistence;
using Scalar.AspNetCore;

// Disable the default JWT claim type mapping so that "sub", "email", etc.
// arrive in User.Claims exactly as they are in the token — no remapping to
// WS-Federation URNs (e.g. "sub" → NameIdentifier).
System.IdentityModel.Tokens.Jwt.JwtSecurityTokenHandler.DefaultInboundClaimTypeMap.Clear();

var builder = WebApplication.CreateBuilder(args);

// ── Application layer (MediatR + FluentValidation) ──────────────────────────
builder.Services.AddApplication();

// ── Infrastructure layer (DbContext + repos + services) ──────────────────────
builder.Services.AddInfrastructure(builder.Configuration);
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddHostedService<Notes.Api.BackgroundServices.TrashPurgeService>();

// ── Short-lived OAuth state and installed-client exchange code storage ───────
builder.Services.AddMemoryCache();

// ── JWT Bearer Authentication (Task 5.11) ────────────────────────────────────
// Configure JWT Bearer using IConfigureOptions<JwtBearerOptions> so that
// the signing key is resolved from IConfiguration AT REQUEST TIME — not
// captured in a closure at startup. This lets WebApplicationFactory override
// the config and have the middleware pick up the test values correctly.
builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer()
    // Personal access tokens: only the MCP endpoint's policy names this scheme,
    // so they are never accepted by the rest of the API (default is JWT).
    .AddScheme<AuthenticationSchemeOptions, PersonalAccessTokenAuthenticationHandler>(
        PersonalAccessTokenDefaults.Scheme, null);

builder.Services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
    .Configure<IConfiguration>((options, config) =>
    {
        var secret = config["Jwt:Secret"]
            ?? throw new InvalidOperationException("Jwt:Secret is missing.");
        var issuer = config["Jwt:Issuer"] ?? "notes-api";
        var audience = config["Jwt:Audience"] ?? "notes-client";

        // Disable automatic claim type mapping so "sub" stays "sub" (not
        // remapped to ClaimTypes.NameIdentifier / WS-Federation URI).
        options.MapInboundClaims = false;

        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)),
            ValidateIssuer = true,
            ValidIssuer = issuer,
            ValidateAudience = true,
            ValidAudience = audience,
            ValidateLifetime = true,
            ClockSkew = TimeSpan.Zero
        };

        // A signed, unexpired token is not enough: its user must still exist. Otherwise a
        // stale access token (e.g. on another device) could keep creating data for up to its
        // lifetime after the account was deleted.
        var existingOnTokenValidated = options.Events?.OnTokenValidated;
        options.Events ??= new JwtBearerEvents();
        options.Events.OnTokenValidated = async context =>
        {
            if (existingOnTokenValidated is not null)
                await existingOnTokenValidated(context);
            if (context.Result is not null)
                return;

            var sub = context.Principal?.FindFirst("sub")?.Value;
            var users = context.HttpContext.RequestServices
                .GetRequiredService<Notes.Application.Common.Interfaces.IUserRepository>();
            if (!Guid.TryParse(sub, out var userId)
                || !await users.ExistsAsync(userId, context.HttpContext.RequestAborted))
                context.Fail("The user of this token no longer exists.");
        };
    });

builder.Services.AddAuthorization(options =>
{
    options.AddPolicy(PersonalAccessTokenDefaults.Policy, policy => policy
        .AddAuthenticationSchemes(PersonalAccessTokenDefaults.Scheme)
        .RequireAuthenticatedUser()
        .RequireClaim(PersonalAccessTokenDefaults.ScopeClaim, PersonalAccessTokenDefaults.ReadScope));
});

// ── MCP server (/mcp) ─────────────────────────────────────────────────────────
// Stateless Streamable HTTP; tools run as the owner of the access token.
builder.Services
    .AddMcpServer()
    .WithHttpTransport(options => options.Stateless = true)
    .WithTools<NotesMcpTools>();

// ── Trusted reverse proxies (Cloudflare → Traefik) ──────────────────────────
// See ProxyTrust for which hops may rewrite the client identity and why.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
    ProxyTrust.Configure(options, builder.Configuration));

// ── CORS ──────────────────────────────────────────────────────────────────────
builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy =>
    {
        policy
            .WithOrigins(
                "http://localhost:1420",   // Tauri dev
                "tauri://localhost",        // Tauri production (macOS/Linux)
                "https://tauri.localhost",  // Tauri production (Windows)
                "http://tauri.localhost"    // Tauri production (Windows fallback)
            )
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials();
    });
});

// ── Health checks ─────────────────────────────────────────────────────────────
builder.Services.AddHealthChecks();

// ── Controllers ───────────────────────────────────────────────────────────────
builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.PropertyNamingPolicy =
            System.Text.Json.JsonNamingPolicy.CamelCase;
        // Serialize enums as strings ("light"/"dark") instead of integers (0/1/2)
        // Allow case-insensitive deserialization ("dark" ↔ Theme.Dark)
        options.JsonSerializerOptions.Converters.Add(
            new System.Text.Json.Serialization.JsonStringEnumConverter(
                System.Text.Json.JsonNamingPolicy.CamelCase, allowIntegerValues: true));
    });
builder.Services.AddOpenApi();

// ── Razor Pages ───────────────────────────────────────────────────────────────
builder.Services.AddRazorPages();

// ── HTML Sanitizer (shared singleton) ────────────────────────────────────────
builder.Services.AddSingleton<HtmlSanitizer>(_ =>
{
    var sanitizer = new HtmlSanitizer();
    sanitizer.AllowedTags.Clear();
    foreach (var tag in new[]
    {
        "p", "h1", "h2", "h3", "h4", "h5", "h6",
        "strong", "em", "b", "i", "ul", "ol", "li",
        "code", "pre", "blockquote", "a", "br", "hr",
        "span", "div", "table", "thead", "tbody", "tr", "th", "td", "img"
    })
    {
        sanitizer.AllowedTags.Add(tag);
    }
    return sanitizer;
});

var app = builder.Build();

// ── Middleware pipeline ────────────────────────────────────────────────────────
// UseForwardedHeaders MUST come first. Downstream middleware (rate limiter,
// auth, controllers, OAuth callback URLs) reads HttpContext.Connection's IP,
// Request.Host, and Request.Scheme — those values are only rewritten if this
// runs before them.
app.UseForwardedHeaders();
app.UseMiddleware<CloudflareClientIpMiddleware>();
app.UseMiddleware<ExceptionHandlingMiddleware>();
app.UseMiddleware<RateLimitingMiddleware>();
app.UseCors();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference(options =>
    {
        options.Title = "Notes API";
        options.Theme = ScalarTheme.DeepSpace;
        options.DefaultHttpClient = new(ScalarTarget.CSharp, ScalarClient.HttpClient);
    });
}

app.UseAuthentication();
app.UseAuthorization();

app.UseStaticFiles();
app.MapRazorPages();
app.MapHealthChecks("/health");
app.MapControllers();
app.MapMcp("/mcp").RequireAuthorization(PersonalAccessTokenDefaults.Policy);

// ── Auto-migrate on startup ───────────────────────────────────────────────────
using (var scope = app.Services.CreateScope())
{
    var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();
    var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
    if (db.Database.IsRelational())
    {
        logger.LogInformation("Checking database connection...");
        var canConnect = await db.Database.CanConnectAsync();
        if (!canConnect)
        {
            logger.LogError("Cannot connect to the database. Check the connection string.");
            throw new InvalidOperationException("Database is unreachable on startup.");
        }
        logger.LogInformation("Database connection OK. Running pending migrations...");
        await db.Database.MigrateAsync();
        logger.LogInformation("Migrations applied successfully.");
    }
}

app.Run();

// Parse a CIDR string like "1.2.3.0/24" or "2400:cb00::/32" into the components
// System.Net.IPNetwork needs. Kept local so it stays near the only consumer.
// Make Program accessible for WebApplicationFactory in integration tests
public partial class Program { }
