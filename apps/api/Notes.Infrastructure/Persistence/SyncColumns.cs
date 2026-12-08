namespace Notes.Infrastructure.Persistence;

/// <summary>Shadow columns of the per-user change sequence used by sync.</summary>
public static class SyncColumns
{
    /// <summary>On Notes, Tabs and Tags: number of the row's last change.</summary>
    public const string ChangeSeq = "ChangeSeq";

    /// <summary>On Users: last number handed out in the user's sequence.</summary>
    public const string SyncSeq = "SyncSeq";
}
