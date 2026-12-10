using System.Net;
using System.Text.RegularExpressions;

namespace Notes.Application.Features.Notes.Queries.SearchNotes;

/// <summary>
/// Plain-text start of a note body (stored as HTML), sent with list items so
/// a list can preview notes without downloading every body.
/// </summary>
public static partial class NoteExcerpt
{
    public const int MaxLength = 200;

    public static string From(string? html)
    {
        if (string.IsNullOrEmpty(html)) return "";
        var text = WebUtility.HtmlDecode(Tags().Replace(html, " "));
        text = Whitespace().Replace(text, " ").Trim();
        return text.Length <= MaxLength ? text : text[..MaxLength];
    }

    [GeneratedRegex("<[^>]*>")]
    private static partial Regex Tags();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();
}
