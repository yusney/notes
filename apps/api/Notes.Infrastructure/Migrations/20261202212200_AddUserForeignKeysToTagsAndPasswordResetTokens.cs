using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Notes.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddUserForeignKeysToTagsAndPasswordResetTokens : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Migrations run at startup in production. Before these FKs existed, deleting a user
            // could leave tags and reset tokens behind; remove those orphans so the FKs can be
            // added. NoteTags rows pointing at orphan tags go with them (FK_NoteTags_Tags_TagId
            // cascades).
            migrationBuilder.Sql(
                @"DELETE FROM ""Tags"" WHERE ""UserId"" NOT IN (SELECT ""Id"" FROM ""Users"");");
            migrationBuilder.Sql(
                @"DELETE FROM ""PasswordResetTokens"" WHERE ""UserId"" NOT IN (SELECT ""Id"" FROM ""Users"");");

            migrationBuilder.AddForeignKey(
                name: "FK_PasswordResetTokens_Users_UserId",
                table: "PasswordResetTokens",
                column: "UserId",
                principalTable: "Users",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);

            migrationBuilder.AddForeignKey(
                name: "FK_Tags_Users_UserId",
                table: "Tags",
                column: "UserId",
                principalTable: "Users",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_PasswordResetTokens_Users_UserId",
                table: "PasswordResetTokens");

            migrationBuilder.DropForeignKey(
                name: "FK_Tags_Users_UserId",
                table: "Tags");
        }
    }
}
