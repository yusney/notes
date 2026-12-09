using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Configurations;

public sealed class SyncTombstoneConfiguration : IEntityTypeConfiguration<SyncTombstone>
{
    public void Configure(EntityTypeBuilder<SyncTombstone> builder)
    {
        builder.ToTable("SyncTombstones");
        builder.HasKey(t => t.Id);
        builder.Property(t => t.Id).UseIdentityByDefaultColumn();
        builder.Property(t => t.EntityType).HasMaxLength(8).IsRequired();
        builder.Property(t => t.DeletedAt).IsRequired();
        // No FK to Users: a tombstone must not block deleting the account,
        // and it is removed with the account by the account deletion itself.
        builder.HasIndex(t => new { t.UserId, t.ChangeSeq });
    }
}
