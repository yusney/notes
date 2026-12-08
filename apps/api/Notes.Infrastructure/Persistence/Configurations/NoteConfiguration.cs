using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using NpgsqlTypes;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Configurations;

internal sealed class NoteConfiguration : IEntityTypeConfiguration<Note>
{
    private readonly bool _isRelational;

    public NoteConfiguration(bool isRelational = true)
    {
        _isRelational = isRelational;
    }

    internal const string SpanishSearchConfig = "notes_es";
    internal const string EnglishSearchConfig = "notes_en";

    private const string SearchText = "coalesce(\"Title\", '') || ' ' || coalesce(\"Content\", '')";

    private const string SearchVectorSql =
        "to_tsvector('" + SpanishSearchConfig + "'::regconfig, " + SearchText + ") || " +
        "to_tsvector('" + EnglishSearchConfig + "'::regconfig, " + SearchText + ")";

    public void Configure(EntityTypeBuilder<Note> builder)
    {
        builder.ToTable("Notes");

        // Number of the last change in the owner's change sequence (see
        // ApplicationDbContext.StampChanges); devices sync from it.
        builder.Property<long>(SyncColumns.ChangeSeq);
        builder.HasIndex("UserId", SyncColumns.ChangeSeq);

        builder.HasKey(n => n.Id);

        builder.Property(n => n.Id)
            .ValueGeneratedNever();

        builder.Property(n => n.UserId)
            .IsRequired();

        builder.Property(n => n.TabId)
            .IsRequired();

        builder.Property(n => n.Title)
            .HasMaxLength(200)
            .IsRequired();

        builder.Property(n => n.Content)
            .IsRequired(false);

        builder.Property(n => n.Language)
            .HasMaxLength(10)
            .IsRequired();

        builder.Property(n => n.CreatedAt)
            .IsRequired();

        builder.Property(n => n.UpdatedAt);

        // Concurrency token: an UPDATE only applies if the row still has the
        // version it was read with, so two simultaneous saves cannot both win.
        builder.Property(n => n.Version)
            .IsRequired()
            .IsConcurrencyToken();

        builder.Property(n => n.IsFavorite)
            .IsRequired()
            .HasDefaultValue(false);

        builder.Property(n => n.FavoritedAt);

        builder.Property(n => n.DeletedAt);
        builder.Property(n => n.DeletedWithTabId);

        // Notes in the trash are invisible to every query (list, search,
        // counts, export, shared links). Only the trash and the purge opt
        // out with IgnoreQueryFilters().
        builder.HasQueryFilter(n => n.DeletedAt == null);

        builder.HasIndex(n => n.DeletedAt)
            .HasDatabaseName("IX_Notes_DeletedAt");

        builder.HasIndex(n => new { n.UserId, n.IsFavorite })
            .HasDatabaseName("IX_Notes_UserId_IsFavorite");

        if (_isRelational)
        {
            // FTS: computed tsvector column indexed in Spanish and English.
            // notes_es / notes_en are text search configurations created by
            // the SpanishAccentInsensitiveSearch migration: the built-in
            // spanish/english stemmers preceded by unaccent, so accents are
            // ignored. to_tsvector(regconfig, text) is immutable, which a
            // stored generated column requires (unaccent() alone is not).
            builder.Property<NpgsqlTsVector>("SearchVector")
                .HasColumnType("tsvector")
                .HasComputedColumnSql(SearchVectorSql, stored: true);

            // GIN index on the tsvector column for fast FTS
            builder.HasIndex("SearchVector")
                .HasDatabaseName("IX_Notes_SearchVector")
                .HasMethod("GIN");
        }

        builder.HasIndex(n => n.UserId)
            .HasDatabaseName("IX_Notes_UserId");

        builder.HasIndex(n => n.TabId)
            .HasDatabaseName("IX_Notes_TabId");

        builder.HasOne<Tab>()
            .WithMany()
            .HasForeignKey(n => n.TabId)
            .OnDelete(DeleteBehavior.Cascade);

        // Many-to-many: Note <-> Tag via explicit NoteTags join table
        builder.HasMany(n => n.Tags)
            .WithMany()
            .UsingEntity(
                "NoteTags",
                l => l.HasOne(typeof(Tag)).WithMany().HasForeignKey("TagId")
                    .OnDelete(DeleteBehavior.Cascade),
                r => r.HasOne(typeof(Note)).WithMany().HasForeignKey("NoteId")
                    .OnDelete(DeleteBehavior.Cascade));
    }
}
