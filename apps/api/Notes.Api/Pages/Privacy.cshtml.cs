using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace Notes.Api.Pages;

[AllowAnonymous]
public class PrivacyModel : PageModel
{
    public PrivacyModel(IConfiguration configuration)
    {
        ContactEmail = configuration["Legal:ContactEmail"] ?? string.Empty;
    }

    /// <summary>Contact address for privacy and deletion requests (config <c>Legal:ContactEmail</c>).</summary>
    public string ContactEmail { get; }

    public void OnGet() { }
}
