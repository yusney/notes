using System.Net;
using Markdig;
using System.Text.RegularExpressions;

namespace Notes.Api.Mcp;

/// <summary>Converts between the notes' HTML content and the Markdown MCP clients send and the plain text they read.</summary>
public static partial class NoteText
{
    /// <summary>
    /// CommonMark plus pipe tables. Raw HTML in the input is escaped, never rendered,
    /// and a single line break stays a line break, as it did for plain text.
    /// </summary>
    private static readonly MarkdownPipeline Markdown = new MarkdownPipelineBuilder()
        .UsePipeTables()
        .UseSoftlineBreakAsHardlineBreak()
        .DisableHtml()
        .Build();

    /// <summary>Markdown to the HTML the editor stores: headings, lists, tables, code blocks and inline styles.</summary>
    public static string ToHtml(string markdown)
    {
        var html = Markdig.Markdown.ToHtml(markdown.Replace("\r\n", "\n"), Markdown);
        // Text inside the HTML has '<' and '>' escaped, so a newline after a tag sits between two tags or follows a <br />.
        html = NewlineBetweenTags().Replace(html, "");
        html = TrailingCodeNewline().Replace(html, "</code></pre>");
        return html.Trim();
    }

    [GeneratedRegex(@"(?<=>)\n+(?=<)|(?<=<br />)\n")]
    private static partial Regex NewlineBetweenTags();

    [GeneratedRegex(@"\n</code></pre>")]
    private static partial Regex TrailingCodeNewline();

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
