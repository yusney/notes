using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Notes.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddTrash : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Tabs_UserId_Name",
                table: "Tabs");

            migrationBuilder.AddColumn<DateTime>(
                name: "DeletedAt",
                table: "Tabs",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "DeletedAt",
                table: "Notes",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "DeletedWithTabId",
                table: "Notes",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Tabs_DeletedAt",
                table: "Tabs",
                column: "DeletedAt");

            migrationBuilder.CreateIndex(
                name: "IX_Tabs_UserId_Name",
                table: "Tabs",
                columns: new[] { "UserId", "Name" },
                unique: true,
                filter: "\"DeletedAt\" IS NULL");

            migrationBuilder.CreateIndex(
                name: "IX_Notes_DeletedAt",
                table: "Notes",
                column: "DeletedAt");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Tabs_DeletedAt",
                table: "Tabs");

            migrationBuilder.DropIndex(
                name: "IX_Tabs_UserId_Name",
                table: "Tabs");

            migrationBuilder.DropIndex(
                name: "IX_Notes_DeletedAt",
                table: "Notes");

            migrationBuilder.DropColumn(
                name: "DeletedAt",
                table: "Tabs");

            migrationBuilder.DropColumn(
                name: "DeletedAt",
                table: "Notes");

            migrationBuilder.DropColumn(
                name: "DeletedWithTabId",
                table: "Notes");

            migrationBuilder.CreateIndex(
                name: "IX_Tabs_UserId_Name",
                table: "Tabs",
                columns: new[] { "UserId", "Name" },
                unique: true);
        }
    }
}
