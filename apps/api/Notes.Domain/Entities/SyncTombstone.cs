namespace Notes.Domain.Entities;

/// <summary>
/// Record that a note, space or tag was deleted for good, kept so a device
/// that syncs later learns to remove it. <see cref="ChangeSeq"/> is the
/// number the deletion got in the owner's change sequence.
/// </summary>
public sealed class SyncTombstone
{
    public const string NoteType = "note";
    public const string TabType = "tab";
    public const string TagType = "tag";

    public long Id { get; private set; }
    public Guid UserId { get; private set; }
    public string EntityType { get; private set; }
    public Guid EntityId { get; private set; }
    public long ChangeSeq { get; private set; }
    public DateTime DeletedAt { get; private set; }

    // EF Core
    private SyncTombstone() => EntityType = string.Empty;

    public SyncTombstone(Guid userId, string entityType, Guid entityId, long changeSeq, DateTime deletedAt)
    {
        UserId = userId;
        EntityType = entityType;
        EntityId = entityId;
        ChangeSeq = changeSeq;
        DeletedAt = deletedAt;
    }
}
