using System.ComponentModel;
using System.Security.Claims;
using MediatR;
using ModelContextProtocol;
using ModelContextProtocol.Server;
using Notes.Api.Authentication;
using Notes.Application.Features.Notes.Commands.CreateNote;
using Notes.Application.Features.Notes.Queries.GetNote;
using Notes.Application.Features.Notes.Queries.SearchNotes;
using Notes.Application.Features.Tabs.Queries.GetTabs;

namespace Notes.Api.Mcp;

/// <summary>
/// MCP tools over the signed-in user's notes. The user is the owner of the
/// personal access token; every call goes through the same MediatR handlers
/// as the app, so it only ever sees that user's notes. Spaces are tabs.
/// </summary>
[McpServerToolType]
public sealed class NotesMcpTools
{
    private const int MaxSearchResults = 50;

    private readonly IMediator _mediator;

    public NotesMcpTools(IMediator mediator) => _mediator = mediator;

    public record SpaceResult(Guid Id, string Name, int NoteCount);
    public record NoteSummaryResult(Guid Id, string Title, string Space, IReadOnlyList<string> Tags, DateTime CreatedAt, DateTime? UpdatedAt);
    public record NoteResult(Guid Id, string Title, string Space, IReadOnlyList<string> Tags, DateTime CreatedAt, DateTime? UpdatedAt, string Content);
    public record CreatedNoteResult(Guid Id, string Title, string Space);

    [McpServerTool(Name = "search_notes", ReadOnly = true)]
    [Description("Searches the user's notes by words in the title or content (accent-insensitive, Spanish and English). Returns the matching notes without their content; use get_note to read one.")]
    public async Task<List<NoteSummaryResult>> SearchNotes(
        ClaimsPrincipal user,
        [Description("Words to look for.")] string query,
        [Description("Maximum number of results, 1 to 50. Default 10.")] int limit = 10,
        CancellationToken ct = default)
    {
        var userId = UserIdOf(user);
        var spaces = await SpaceNamesAsync(userId, ct);
        var result = await _mediator.Send(
            new SearchNotesQuery(userId, query, Page: 1, PageSize: Math.Clamp(limit, 1, MaxSearchResults)), ct);
        if (!result.IsSuccess) throw new McpException(string.Join(" ", result.Errors));

        return result.Value!.Items
            .Select(n => new NoteSummaryResult(
                n.Id, n.Title, spaces.GetValueOrDefault(n.TabId, ""), n.Tags.Select(t => t.Name).ToList(), n.CreatedAt, n.UpdatedAt))
            .ToList();
    }

    [McpServerTool(Name = "get_note", ReadOnly = true)]
    [Description("Reads one note by id, with its content as plain text.")]
    public async Task<NoteResult> GetNote(
        ClaimsPrincipal user,
        [Description("The note id, as returned by search_notes.")] Guid id,
        CancellationToken ct = default)
    {
        var userId = UserIdOf(user);
        var result = await _mediator.Send(new GetNoteQuery(id, userId), ct);
        if (!result.IsSuccess) throw new McpException("Note not found.");

        var note = result.Value!;
        var spaces = await SpaceNamesAsync(userId, ct);
        return new NoteResult(
            note.Id, note.Title, spaces.GetValueOrDefault(note.TabId, ""), note.Tags.Select(t => t.Name).ToList(),
            note.CreatedAt, note.UpdatedAt, NoteText.ToText(note.Content));
    }

    [McpServerTool(Name = "list_spaces", ReadOnly = true)]
    [Description("Lists the user's spaces (groups of notes) with how many notes each holds.")]
    public async Task<List<SpaceResult>> ListSpaces(ClaimsPrincipal user, CancellationToken ct = default)
        => (await TabsAsync(UserIdOf(user), ct)).Select(t => new SpaceResult(t.Id, t.Name, t.NoteCount)).ToList();

    [McpServerTool(Name = "create_note", Destructive = false, Idempotent = false)]
    [Description("Creates a note. The content is Markdown: headings, lists, pipe tables, fenced code blocks (```csharp) and bold/italic/links. Raw HTML is shown as text. Needs a read-write access token.")]
    public async Task<CreatedNoteResult> CreateNote(
        ClaimsPrincipal user,
        [Description("Note title, up to 200 characters.")] string title,
        [Description("Note content as Markdown.")] string content,
        [Description("Name of the space to put it in (case-insensitive). Defaults to the first space.")] string? space = null,
        CancellationToken ct = default)
    {
        if (!user.HasClaim(PersonalAccessTokenDefaults.ScopeClaim, PersonalAccessTokenDefaults.WriteScope))
            throw new McpException("This access token is read-only. Create a read-write token in Notes to create notes.");

        var userId = UserIdOf(user);
        var tabs = await TabsAsync(userId, ct);
        var tab = string.IsNullOrWhiteSpace(space)
            ? tabs.OrderBy(t => t.Order).FirstOrDefault()
            : tabs.FirstOrDefault(t => string.Equals(t.Name, space.Trim(), StringComparison.OrdinalIgnoreCase));
        if (tab is null)
            throw new McpException(string.IsNullOrWhiteSpace(space)
                ? "There are no spaces yet. Create one in Notes first."
                : $"There is no space named \"{space.Trim()}\". Use list_spaces to see them.");

        var result = await _mediator.Send(
            new CreateNoteCommand(userId, tab.Id, title?.Trim() ?? "", NoteText.ToHtml(content ?? ""), "en"), ct);
        if (!result.IsSuccess) throw new McpException(string.Join(" ", result.Errors));

        return new CreatedNoteResult(result.Value!.Id, title!.Trim(), tab.Name);
    }

    private async Task<List<TabDto>> TabsAsync(Guid userId, CancellationToken ct)
    {
        var result = await _mediator.Send(new GetTabsQuery(userId), ct);
        if (!result.IsSuccess) throw new McpException(string.Join(" ", result.Errors));
        return result.Value!;
    }

    private async Task<Dictionary<Guid, string>> SpaceNamesAsync(Guid userId, CancellationToken ct)
        => (await TabsAsync(userId, ct)).ToDictionary(t => t.Id, t => t.Name);

    private static Guid UserIdOf(ClaimsPrincipal user)
        => Guid.TryParse(user.FindFirstValue("sub"), out var id)
            ? id
            : throw new McpException("Not signed in.");
}
