using System.Net;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Notes.Api.Tests.Pages;

/// <summary>
/// Public legal pages required by Google Play: privacy policy and account deletion.
/// Both must be reachable anonymously and show the contact email from configuration.
/// </summary>
public class LegalPagesTests : IClassFixture<NotesApiFactory>
{
    private readonly NotesApiFactory _factory;

    public LegalPagesTests(NotesApiFactory factory) => _factory = factory;

    private string ContactEmail =>
        _factory.Services.GetRequiredService<IConfiguration>()["Legal:ContactEmail"]!;

    [Fact]
    public void Configuration_HasLegalContactEmail()
    {
        ContactEmail.Should().Be("donduque.dev@gmail.com");
    }

    [Fact]
    public async Task PrivacyPage_Anonymous_Returns200HtmlWithPolicyContent()
    {
        var response = await _factory.CreateClient().GetAsync("/privacy");
        var html = await response.Content.ReadAsStringAsync();

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentType!.MediaType.Should().Be("text/html");
        html.Should().Contain("Política de privacidad");
        html.Should().Contain("Datos que recopilamos");
        html.Should().Contain("Terceros");
        html.Should().Contain("Conservación");
        html.Should().Contain("/account-deletion");
        html.Should().Contain(ContactEmail);
    }

    [Fact]
    public async Task AccountDeletionPage_Anonymous_Returns200HtmlWithDeletionInstructions()
    {
        var response = await _factory.CreateClient().GetAsync("/account-deletion");
        var html = await response.Content.ReadAsStringAsync();

        response.StatusCode.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentType!.MediaType.Should().Be("text/html");
        html.Should().Contain("Eliminar tu cuenta");
        html.Should().Contain("Eliminar cuenta");
        html.Should().Contain("Qué se elimina");
        html.Should().Contain("Solicitar la eliminación por correo");
        html.Should().Contain(ContactEmail);
    }

    [Theory]
    [InlineData("/privacy")]
    [InlineData("/account-deletion")]
    public async Task LegalPages_UseMinimalSpanishLayoutWithoutSharePageParts(string path)
    {
        var html = await _factory.CreateClient().GetStringAsync(path);

        html.Should().Contain("<html lang=\"es\">");
        html.Should().NotContain("highlight");
        html.Should().NotContain("hljs");
        html.Should().NotContain("copy-btn");
        html.Should().NotContain("og:type");
        html.Should().NotContain("Created with");
        html.Should().NotContain("href=\"#\"");
    }

    [Fact]
    public async Task SharePageLayout_StillHasShareScriptsAndFooter()
    {
        // The share pages keep the original _Layout unchanged.
        var response = await _factory.CreateClient().GetAsync("/S/NotFound");
        var html = await response.Content.ReadAsStringAsync();

        html.Should().Contain("<html lang=\"en\">");
        html.Should().Contain("highlight.min.js");
        html.Should().Contain("<meta property=\"og:type\" content=\"article\" />");
        html.Should().Contain("Created with <a href=\"#\">Notes</a>");
        html.Should().Contain("copy-btn");
    }
}
