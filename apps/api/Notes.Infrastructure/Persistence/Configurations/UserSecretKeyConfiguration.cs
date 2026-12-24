using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Notes.Domain.Entities;

namespace Notes.Infrastructure.Persistence.Configurations;

internal sealed class UserSecretKeyConfiguration : IEntityTypeConfiguration<UserSecretKey>
{
    public void Configure(EntityTypeBuilder<UserSecretKey> builder)
    {
        builder.ToTable("UserSecretKeys");

        builder.HasKey(k => k.Id);

        builder.Property(k => k.Id).ValueGeneratedNever();
        builder.Property(k => k.UserId).IsRequired();
        builder.Property(k => k.KdfIterations).IsRequired();
        builder.Property(k => k.PasswordSalt).HasMaxLength(512).IsRequired();
        builder.Property(k => k.PasswordWrappedKey).HasMaxLength(512).IsRequired();
        builder.Property(k => k.RecoverySalt).HasMaxLength(512).IsRequired();
        builder.Property(k => k.RecoveryWrappedKey).HasMaxLength(512).IsRequired();
        builder.Property(k => k.CreatedAt).IsRequired();
        builder.Property(k => k.UpdatedAt).IsRequired();

        // Unique constraint: one key per user
        builder.HasIndex(k => k.UserId)
            .IsUnique()
            .HasDatabaseName("IX_UserSecretKeys_UserId");

        builder.HasOne<User>()
            .WithOne()
            .HasForeignKey<UserSecretKey>(k => k.UserId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
