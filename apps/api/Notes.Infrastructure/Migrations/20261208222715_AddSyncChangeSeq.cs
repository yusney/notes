using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Notes.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddSyncChangeSeq : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Existing users and rows all start at change number 1, so a
            // device's first sync (from 0) receives everything. New rows are
            // always numbered by ApplicationDbContext; the default only fills
            // the rows that exist when this migration runs.
            migrationBuilder.AddColumn<long>(
                name: "SyncSeq",
                table: "Users",
                type: "bigint",
                nullable: false,
                defaultValue: 1L);

            migrationBuilder.AddColumn<long>(
                name: "ChangeSeq",
                table: "Tags",
                type: "bigint",
                nullable: false,
                defaultValue: 1L);

            migrationBuilder.AddColumn<long>(
                name: "ChangeSeq",
                table: "Tabs",
                type: "bigint",
                nullable: false,
                defaultValue: 1L);

            migrationBuilder.AddColumn<long>(
                name: "ChangeSeq",
                table: "Notes",
                type: "bigint",
                nullable: false,
                defaultValue: 1L);

            migrationBuilder.CreateTable(
                name: "SyncTombstones",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    EntityType = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    EntityId = table.Column<Guid>(type: "uuid", nullable: false),
                    ChangeSeq = table.Column<long>(type: "bigint", nullable: false),
                    DeletedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SyncTombstones", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Tags_UserId_ChangeSeq",
                table: "Tags",
                columns: new[] { "UserId", "ChangeSeq" });

            migrationBuilder.CreateIndex(
                name: "IX_Tabs_UserId_ChangeSeq",
                table: "Tabs",
                columns: new[] { "UserId", "ChangeSeq" });

            migrationBuilder.CreateIndex(
                name: "IX_Notes_UserId_ChangeSeq",
                table: "Notes",
                columns: new[] { "UserId", "ChangeSeq" });

            migrationBuilder.CreateIndex(
                name: "IX_SyncTombstones_UserId_ChangeSeq",
                table: "SyncTombstones",
                columns: new[] { "UserId", "ChangeSeq" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "SyncTombstones");

            migrationBuilder.DropIndex(
                name: "IX_Tags_UserId_ChangeSeq",
                table: "Tags");

            migrationBuilder.DropIndex(
                name: "IX_Tabs_UserId_ChangeSeq",
                table: "Tabs");

            migrationBuilder.DropIndex(
                name: "IX_Notes_UserId_ChangeSeq",
                table: "Notes");

            migrationBuilder.DropColumn(
                name: "SyncSeq",
                table: "Users");

            migrationBuilder.DropColumn(
                name: "ChangeSeq",
                table: "Tags");

            migrationBuilder.DropColumn(
                name: "ChangeSeq",
                table: "Tabs");

            migrationBuilder.DropColumn(
                name: "ChangeSeq",
                table: "Notes");
        }
    }
}
