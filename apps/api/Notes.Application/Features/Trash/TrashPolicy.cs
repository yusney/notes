namespace Notes.Application.Features.Trash;

/// <summary>How long deleted notes and tabs stay recoverable in the trash.</summary>
public static class TrashPolicy
{
    public const int RetentionDays = 3;

    public static readonly TimeSpan Retention = TimeSpan.FromDays(RetentionDays);

    /// <summary>Items deleted before this moment are no longer recoverable.</summary>
    public static DateTime RecoverableSince(DateTime now) => now - Retention;

    public static DateTime PurgeAt(DateTime deletedAt) => deletedAt + Retention;
}
