using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Notes.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddUserSecretKey : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "UserSecretKeys",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<Guid>(type: "uuid", nullable: false),
                    KdfIterations = table.Column<int>(type: "integer", nullable: false),
                    PasswordSalt = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    PasswordWrappedKey = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    RecoverySalt = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    RecoveryWrappedKey = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    UpdatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_UserSecretKeys", x => x.Id);
                    table.ForeignKey(
                        name: "FK_UserSecretKeys_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_UserSecretKeys_UserId",
                table: "UserSecretKeys",
                column: "UserId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "UserSecretKeys");
        }
    }
}
