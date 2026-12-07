using System.Net;
using System.Text.RegularExpressions;

namespace Notes.Api.Mcp;

/// <summary>Converts between the notes' HTML content and the plain text MCP clients send and read.</summary>
public static partial class NoteText
{
    /// <summary>Plain text to HTML: each non-empty line becomes an escaped paragraph.</summary>
    public static string ToHtml(string text)
        => string.Concat(
            text.Replace("\r\n", "\n").Split('\n')
                .Select(line => line.Trim())
                .Where(line => line.Length > 0)
                .Select(line => $"<p>{Escape(line)}</p>"));

    /// <summary>Escapes only the HTML-significant characters, keeping accents readable.</summary>
    private static string Escape(string text)
        => text.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");

    /// <summary>HTML to plain text: block ends become line breaks, list items get "- ", tags are dropped.</summary>
    public static string ToText(string html)
    {
        // TipTap wraps each list item in a paragraph; one line per item, not two.
        var text = ParagraphInListItem().Replace(html, "</li>");
        text = ListItemStart().Replace(text, "- ");
        text = BlockEnd().Replace(text, "\n");
        text = Tag().Replace(text, "");
        text = WebUtility.HtmlDecode(text);
        text = ExtraBlankLines().Replace(text, "\n\n");
        return text.Trim();
    }

    [GeneratedRegex(@"</p>\s*</li>", RegexOptions.IgnoreCase)]
    private static partial Regex ParagraphInListItem();

    [GeneratedRegex(@"<li[^>]*>", RegexOptions.IgnoreCase)]
    private static partial Regex ListItemStart();

    [GeneratedRegex(@"<br\s*/?>|</(p|div|li|h[1-6]|pre|blockquote|tr)>", RegexOptions.IgnoreCase)]
    private static partial Regex BlockEnd();

    [GeneratedRegex(@"<[^>]+>")]
    private static partial Regex Tag();

    [GeneratedRegex(@"\n{3,}")]
    private static partial Regex ExtraBlankLines();
}
