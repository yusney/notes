namespace Notes.Domain.Entities;

/// <summary>
/// Core domain entity representing a personal knowledge note.
/// Belongs to a User and a Tab.
/// </summary>
public sealed class Note
{
    private const int MaxTitleLength = 200;
    private const int MaxContentBytes = 100 * 1024; // 100 KB

    public Guid Id { get; }
    public Guid UserId { get; }
    public Guid TabId { get; private set; }
    public string Title { get; private set; }
    public string Content { get; private set; }
    public string Language { get; private set; }
    public DateTime CreatedAt { get; }
    public DateTime? UpdatedAt { get; private set; }

    /// <summary>
    /// Content version: starts at 1 and goes up by one on every title or
    /// content change. Clients send the version their edit is based on, so a
    /// save made from an outdated copy is detected instead of overwriting.
    /// </summary>
    public int Version { get; private set; } = 1;
    public bool IsFavorite { get; private set; }
    public DateTime? FavoritedAt { get; private set; }

    /// <summary>When the note was moved to the trash; null while it is live.</summary>
    public DateTime? DeletedAt { get; private set; }

    /// <summary>
    /// Set when the note went to the trash together with its tab, so that
    /// restoring the tab brings back exactly those notes.
    /// </summary>
    public Guid? DeletedWithTabId { get; private set; }

    private readonly List<Tag> _tags = new();
    public IReadOnlyCollection<Tag> Tags => _tags.AsReadOnly();

    public Note(
        Guid id,
        Guid userId,
        Guid tabId,
        string title,
        string content,
        string language,
        DateTime createdAt)
    {
        ValidateTitle(title);
        ValidateContent(content);
        ValidateLanguage(language);

        Id = id;
        UserId = userId;
        TabId = tabId;
        Title = title;
        Content = content;
        Language = language;
        CreatedAt = createdAt;
    }

    /// <summary>
    /// Moves the note to the trash. A note that is already there keeps its
    /// original deletion time and is not re-linked to its tab.
    /// </summary>
    public void MoveToTrash(DateTime now, bool deletedWithTab = false)
    {
        if (DeletedAt is not null) return;
        DeletedAt = now;
        DeletedWithTabId = deletedWithTab ? TabId : null;
    }

    public void Restore()
    {
        DeletedAt = null;
        DeletedWithTabId = null;
    }

    /// <summary>
    /// Keeps the note in the trash but no longer tied to its tab: used when
    /// the tab comes back through some of its other notes, so restoring or
    /// deleting the tab later does not drag this note along.
    /// </summary>
    public void DetachFromTrashedTab()
    {
        DeletedWithTabId = null;
    }

    public void Update(string title, string content)
    {
        ValidateTitle(title);
        ValidateContent(content);

        Title = title;
        Content = content;
        UpdatedAt = DateTime.UtcNow;
        Version++;
    }

    public void ChangeTab(Guid newTabId)
    {
        TabId = newTabId;
        UpdatedAt = DateTime.UtcNow;
    }

    public void ToggleFavorite() => SetFavorite(!IsFavorite);

    /// <summary>Marks or unmarks the note; setting the current value changes nothing.</summary>
    public void SetFavorite(bool isFavorite)
    {
        if (isFavorite == IsFavorite) return;
        IsFavorite = isFavorite;
        FavoritedAt = isFavorite ? DateTime.UtcNow : null;
    }

    public void AddTag(Tag tag)
    {
        if (!_tags.Any(t => t.Id == tag.Id))
            _tags.Add(tag);
    }

    public void RemoveTag(Tag tag)
    {
        _tags.RemoveAll(t => t.Id == tag.Id);
    }

    public void ClearTags()
    {
        _tags.Clear();
    }

    // ── Validation helpers ───────────────────────────────────────────────────

    private static void ValidateTitle(string title)
    {
        if (string.IsNullOrWhiteSpace(title))
            throw new ArgumentException("Title cannot be empty.", nameof(title));

        if (title.Length > MaxTitleLength)
            throw new ArgumentException(
                $"Title cannot exceed {MaxTitleLength} characters.", nameof(title));
    }

    private static void ValidateContent(string content)
    {
        // Content may be empty, but must not exceed 100 KB (char count approximation for ASCII).
        // For multi-byte text a byte-level check would be used at the application layer.
        if (content is not null && content.Length > MaxContentBytes)
            throw new ArgumentException(
                $"Content cannot exceed {MaxContentBytes} characters.", nameof(content));
    }

    private static void ValidateLanguage(string language)
    {
        if (string.IsNullOrWhiteSpace(language))
            throw new ArgumentException("Language cannot be empty.", nameof(language));
    }
}
