using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Storage;
using Notes.Application.Common.Interfaces;
using Notes.Domain.Entities;
using Notes.Infrastructure.Persistence.Configurations;

namespace Notes.Infrastructure.Persistence;

public sealed class ApplicationDbContext : DbContext, IUnitOfWork
{
    public DbSet<User> Users => Set<User>();
    public DbSet<Tab> Tabs => Set<Tab>();
    public DbSet<Note> Notes => Set<Note>();
    public DbSet<Tag> Tags => Set<Tag>();
    public DbSet<UserPreferences> UserPreferences => Set<UserPreferences>();
    public DbSet<UserSecretKey> UserSecretKeys => Set<UserSecretKey>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<PasswordResetToken> PasswordResetTokens => Set<PasswordResetToken>();
    public DbSet<SharedLink> SharedLinks => Set<SharedLink>();
    public DbSet<PersonalAccessToken> PersonalAccessTokens => Set<PersonalAccessToken>();
    public DbSet<SyncTombstone> SyncTombstones => Set<SyncTombstone>();

    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options)
        : base(options) { }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.ApplyConfiguration(new UserConfiguration());
        modelBuilder.ApplyConfiguration(new TabConfiguration());
        modelBuilder.ApplyConfiguration(
            new NoteConfiguration(isRelational: Database.IsRelational()));
        modelBuilder.ApplyConfiguration(new TagConfiguration());
        modelBuilder.ApplyConfiguration(new UserPreferencesConfiguration());
        modelBuilder.ApplyConfiguration(new UserSecretKeyConfiguration());
        modelBuilder.ApplyConfiguration(new RefreshTokenConfiguration());
        modelBuilder.ApplyConfiguration(new PasswordResetTokenConfiguration());
        modelBuilder.ApplyConfiguration(new SharedLinkConfiguration());
        modelBuilder.ApplyConfiguration(new PersonalAccessTokenConfiguration());
        modelBuilder.ApplyConfiguration(new SyncTombstoneConfiguration());
    }

    public new Task<int> SaveChangesAsync(CancellationToken ct = default)
        => base.SaveChangesAsync(ct);

    // ─── Change sequence for sync ────────────────────────────────────────────
    // Each save that changes a user's notes, spaces or tags takes the next
    // number of that user's sequence (Users.SyncSeq) and stamps it on every
    // row it changes (ChangeSeq); rows deleted for good leave a SyncTombstone
    // with it. The number is taken with an UPDATE ... RETURNING inside the
    // save's transaction, so the user's row stays locked until commit: two
    // saves of the same user commit in the order of their numbers, and a
    // device that synced up to N never misses a change numbered N or lower.

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
        => SaveWithChangeSeqAsync(acceptAllChangesOnSuccess, sync: true, CancellationToken.None)
            .GetAwaiter().GetResult();

    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken ct = default)
        => SaveWithChangeSeqAsync(acceptAllChangesOnSuccess, sync: false, ct);

    private async Task<int> SaveWithChangeSeqAsync(bool acceptAllChangesOnSuccess, bool sync, CancellationToken ct)
    {
        var (changed, deletedUsers) = CollectSyncChanges();
        if (changed.Count == 0 && deletedUsers.Count == 0)
            return sync ? base.SaveChanges(acceptAllChangesOnSuccess) : await base.SaveChangesAsync(acceptAllChangesOnSuccess, ct);

        IDbContextTransaction? ownTransaction = null;
        var tombstones = new List<SyncTombstone>();
        try
        {
            var numbers = new Dictionary<Guid, long>();
            var relational = Database.IsRelational();
            if (relational && Database.CurrentTransaction is null)
                ownTransaction = sync ? Database.BeginTransaction() : await Database.BeginTransactionAsync(ct);
            // Users in a fixed order: two saves touching the same users lock them alike.
            foreach (var userId in changed.Select(c => c.UserId).Distinct().OrderBy(id => id))
                numbers[userId] = relational ? await NextSeqAsync(userId, sync, ct) : NextSeqInMemory(userId);

            var now = DateTime.UtcNow;
            foreach (var (entry, userId, type, id) in changed)
            {
                var number = numbers[userId];
                // 0: the user does not exist, so the save fails on its foreign key.
                if (number == 0) continue;
                if (entry.State == EntityState.Deleted)
                    tombstones.Add(new SyncTombstone(userId, type, id, number, now));
                else
                    entry.Property(SyncColumns.ChangeSeq).CurrentValue = number;
            }
            SyncTombstones.AddRange(tombstones);

            if (relational)
            {
                // Deleting a tag removes its links by cascade in the database,
                // without loading the notes: count it as a change of each note.
                foreach (var (entry, userId, type, id) in changed)
                {
                    if (type == SyncTombstone.TagType && entry.State == EntityState.Deleted && numbers[userId] > 0)
                        await ExecuteAsync(
                            """UPDATE "Notes" SET "ChangeSeq" = @seq WHERE "Id" IN (SELECT "NoteId" FROM "NoteTags" WHERE "TagId" = @id)""",
                            id, numbers[userId], sync, ct);
                }
                // An account deleted for good takes its deletion records with it.
                foreach (var userId in deletedUsers)
                    await ExecuteAsync("""DELETE FROM "SyncTombstones" WHERE "UserId" = @id""", userId, null, sync, ct);
            }
            else
            {
                foreach (var userId in deletedUsers)
                    SyncTombstones.RemoveRange(SyncTombstones.Where(t => t.UserId == userId));
            }

            var result = sync ? base.SaveChanges(acceptAllChangesOnSuccess) : await base.SaveChangesAsync(acceptAllChangesOnSuccess, ct);
            if (ownTransaction is not null)
            {
                if (sync) ownTransaction.Commit();
                else await ownTransaction.CommitAsync(ct);
            }
            return result;
        }
        catch
        {
            // A failed save is rolled back with its numbers; do not leave the
            // tombstones queued for a later save of this context.
            foreach (var t in tombstones)
                Entry(t).State = EntityState.Detached;
            throw;
        }
        finally
        {
            if (ownTransaction is not null)
            {
                if (sync) ownTransaction.Dispose();
                else await ownTransaction.DisposeAsync();
            }
        }
    }

    /// <summary>
    /// Notes, spaces and tags added, modified or deleted in this save, plus
    /// notes whose tags changed. A user being added gets number 1 here; a user
    /// being deleted takes everything with them, so nothing is stamped.
    /// </summary>
    private (List<(EntityEntry Entry, Guid UserId, string Type, Guid Id)> Changed, HashSet<Guid> DeletedUsers) CollectSyncChanges()
    {
        ChangeTracker.DetectChanges();
        var deletedUsers = ChangeTracker.Entries<User>()
            .Where(e => e.State == EntityState.Deleted).Select(e => e.Entity.Id).ToHashSet();
        var changed = new List<(EntityEntry, Guid, string, Guid)>();
        var notesWithTagChanges = new HashSet<Guid>();

        foreach (var entry in ChangeTracker.Entries())
        {
            if (entry.State is not (EntityState.Added or EntityState.Modified or EntityState.Deleted))
                continue;
            switch (entry.Entity)
            {
                case Note n: changed.Add((entry, n.UserId, SyncTombstone.NoteType, n.Id)); break;
                case Tab t: changed.Add((entry, t.UserId, SyncTombstone.TabType, t.Id)); break;
                case Tag t: changed.Add((entry, t.UserId, SyncTombstone.TagType, t.Id)); break;
                default:
                    if (entry.Metadata.Name == "NoteTags" && entry.State is EntityState.Added or EntityState.Deleted)
                        notesWithTagChanges.Add((Guid)entry.Property("NoteId").CurrentValue!);
                    break;
            }
        }

        // Adding or removing a tag link leaves the note itself unchanged: count it as a change of the note.
        foreach (var noteEntry in ChangeTracker.Entries<Note>())
        {
            if (noteEntry.State == EntityState.Unchanged && notesWithTagChanges.Contains(noteEntry.Entity.Id))
                changed.Add((noteEntry, noteEntry.Entity.UserId, SyncTombstone.NoteType, noteEntry.Entity.Id));
        }

        return (changed.Where(c => !deletedUsers.Contains(c.Item2)).ToList(), deletedUsers);
    }

    private async Task<long> NextSeqAsync(Guid userId, bool sync, CancellationToken ct)
    {
        // A user created in this same save starts the sequence at 1.
        var added = ChangeTracker.Entries<User>().FirstOrDefault(e => e.Entity.Id == userId && e.State == EntityState.Added);
        if (added is not null)
        {
            added.Property(SyncColumns.SyncSeq).CurrentValue = 1L;
            return 1L;
        }

        var connection = Database.GetDbConnection();
        await using var command = connection.CreateCommand();
        command.Transaction = Database.CurrentTransaction!.GetDbTransaction();
        command.CommandText = """UPDATE "Users" SET "SyncSeq" = "SyncSeq" + 1 WHERE "Id" = @id RETURNING "SyncSeq" """;
        var parameter = command.CreateParameter();
        parameter.ParameterName = "id";
        parameter.Value = userId;
        command.Parameters.Add(parameter);
        var value = sync ? command.ExecuteScalar() : await command.ExecuteScalarAsync(ct);
        // No such user: 0, and the save itself fails on the foreign key.
        return value is long seq ? seq : 0L;
    }

    /// <summary>Runs <paramref name="sql"/> (parameters @id and, if given, @seq) in the save's transaction.</summary>
    private async Task ExecuteAsync(string sql, Guid id, long? seq, bool sync, CancellationToken ct)
    {
        await using var command = Database.GetDbConnection().CreateCommand();
        command.Transaction = Database.CurrentTransaction!.GetDbTransaction();
        command.CommandText = sql;
        AddParameter(command, "id", id);
        if (seq is long value) AddParameter(command, "seq", value);
        if (sync) command.ExecuteNonQuery();
        else await command.ExecuteNonQueryAsync(ct);
    }

    private static void AddParameter(DbCommand command, string name, object value)
    {
        var parameter = command.CreateParameter();
        parameter.ParameterName = name;
        parameter.Value = value;
        command.Parameters.Add(parameter);
    }

    /// <summary>
    /// The in-memory provider (API tests) has no transactions or row locks:
    /// the user's number is read and saved like any other value.
    /// </summary>
    private long NextSeqInMemory(Guid userId)
    {
        var user = Users.Find(userId);
        if (user is null) return 0L;
        var entry = Entry(user);
        if (entry.State == EntityState.Added)
        {
            entry.Property(SyncColumns.SyncSeq).CurrentValue = 1L;
            return 1L;
        }
        var next = (long)entry.Property(SyncColumns.SyncSeq).CurrentValue! + 1;
        entry.Property(SyncColumns.SyncSeq).CurrentValue = next;
        return next;
    }

    public async Task<bool> TrySaveChangesAsync(CancellationToken ct = default)
    {
        try
        {
            await base.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            // The save ran in one transaction and was rolled back. Drop the stale pending
            // changes so later queries on this context reflect the database.
            ChangeTracker.Clear();
            return false;
        }
    }
}
