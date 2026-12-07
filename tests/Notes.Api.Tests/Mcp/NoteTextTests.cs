using FluentAssertions;
using Notes.Api.Mcp;

namespace Notes.Api.Tests.Mcp;

public class NoteTextTests
{
    [Fact]
    public void ToText_TurnsBlocksIntoLines_ListsIntoDashes_AndDecodesEntities()
    {
        const string html = "<h2>Compras</h2><ul><li><p>pan &amp; leche</p></li><li>café</li></ul><p>una<br>dos</p><p></p><p></p><p>fin</p>";

        NoteText.ToText(html).Should().Be("Compras\n- pan & leche\n- café\nuna\ndos\n\nfin");
    }

    [Fact]
    public void ToHtml_SkipsBlankLines_AndEscapesMarkupButNotAccents()
    {
        NoteText.ToHtml("  título  \r\n\r\n<script>\"x\"</script>").Should()
            .Be("<p>título</p><p>&lt;script&gt;&quot;x&quot;&lt;/script&gt;</p>");
    }

    [Fact]
    public void ToHtml_OfEmptyText_IsEmpty()
    {
        NoteText.ToHtml(" \n ").Should().BeEmpty();
    }
}
