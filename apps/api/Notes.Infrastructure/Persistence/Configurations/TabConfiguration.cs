using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Configurations;

internal sealed class TabConfiguration : IEntityTypeConfiguration<Tab>
{
    public void Configure(EntityTypeBuilder<Tab> builder)
    {
        builder.ToTable("Tabs");

        // Number of the last change in the owner's change sequence (see
        // ApplicationDbContext.StampChanges); devices sync from it.
        builder.Property<long>(SyncColumns.ChangeSeq);
        builder.HasIndex("UserId", SyncColumns.ChangeSeq);

        builder.HasKey(t => t.Id);

        builder.Property(t => t.Id)
            .ValueGeneratedNever();

        builder.Property(t => t.UserId)
            .IsRequired();

        builder.Property(t => t.Name)
            .HasMaxLength(50)
            .IsRequired();

        builder.Property(t => t.Order)
            .IsRequired();

        builder.Property(t => t.DeletedAt);

        // Tabs in the trash are invisible to every query; see NoteConfiguration.
        builder.HasQueryFilter(t => t.DeletedAt == null);

        // Names are unique among live tabs only, so a tab in the trash does
        // not block creating a new one with the same name.
        builder.HasIndex(t => new { t.UserId, t.Name })
            .IsUnique()
            .HasFilter("\"DeletedAt\" IS NULL")
            .HasDatabaseName("IX_Tabs_UserId_Name");

        builder.HasIndex(t => t.DeletedAt)
            .HasDatabaseName("IX_Tabs_DeletedAt");

        builder.HasIndex(t => t.UserId)
            .HasDatabaseName("IX_Tabs_UserId");
    }
}
