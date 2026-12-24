# Notes — Gestor de Conocimiento Personal

A personal knowledge management system with a web API backend (ASP.NET Core) and a cross-platform client app (Tauri + React + Android).

## Architecture

```
notes/
├── apps/
│   ├── api/                 # .NET backend (Clean Architecture)
│   │   ├── Notes.Api/       # ASP.NET Core Web API
│   │   ├── Notes.Application/  # Use cases (MediatR + CQRS)
│   │   ├── Notes.Domain/       # Domain entities & interfaces
│   │   └── Notes.Infrastructure/ # EF Core + PostgreSQL + services
│   └── client/                 # Tauri + React client (Windows/macOS/Linux + Android)
├── tests/                   # Integration & E2E tests
├── Dockerfile               # Multi-stage Docker build for API
├── docker-compose.yml       # Local dev: PostgreSQL + API
└── .env.example             # Environment variable template
```

## Prerequisites

| Tool | Version |
|------|---------|
| .NET SDK | 10.0+ |
| Node.js | 22+ |
| pnpm | 10+ |
| Rust | stable (for client build) |
| Docker & Docker Compose | 24+ |
| PostgreSQL | 16 (via Docker) |
| JDK 17+ + Android SDK API 34 + Android NDK r28+ | (Android target only — see `apps/client/README.md#build-for-android`) |

## Quick Start (Local Development)

### 1. Clone and configure environment

```bash
git clone https://github.com/your-org/notes.git
cd notes
cp .env.example .env
# Edit .env and set a strong Jwt__Secret (at least 32 chars)
```

### 2. Start backend + database with Docker Compose

```bash
docker-compose up -d
# PostgreSQL: localhost:5432
# API:        http://localhost:8080
# Health:     http://localhost:8080/health
```

Or run the API directly with .NET CLI (requires a running PostgreSQL):

```bash
cd apps/api/Notes.Api
dotnet run --launch-profile http
# API: http://localhost:5000
```

### 3. Run backend tests

```bash
dotnet test notes.slnx
```

### 4. Run client app (development)

```bash
cd apps/client
pnpm install
pnpm tauri dev
```

To run the same project against an Android emulator or device (Android 11+, minSdk 30; JDK 17 + Android SDK API 34 + NDK r28+ required — see `apps/client/README.md#build-for-android`):

```bash
cd apps/client
pnpm tauri android dev     # live-reload on first connected device / emulator
pnpm tauri android build --debug   # debug APK at src-tauri/gen/android/app/build/outputs/apk/debug/app-debug.apk
```

### 5. Run frontend tests

```bash
cd apps/client
pnpm exec vitest run
```

## Environment Variables

Copy `.env.example` to `.env` and fill in the values.

### Core

| Variable | Description | Default |
|----------|-------------|---------|
| `POSTGRES_DB` | Database name | `notes_db` |
| `POSTGRES_USER` | Database user | `notes_user` |
| `POSTGRES_PASSWORD` | Database password | **REQUIRED** |
| `Jwt__Secret` | JWT signing key (≥32 chars) | **REQUIRED** |
| `Jwt__Issuer` | JWT issuer | `notes-api` |
| `Jwt__Audience` | JWT audience | `notes-client` |
| `VITE_API_BASE_URL` | API base URL used by the client app | `http://localhost:8080` |

### OAuth (optional — required only if social login is enabled)

| Variable | Description |
|----------|-------------|
| `OAuth__Google__ClientId` | Google OAuth 2.0 client ID |
| `OAuth__Google__ClientSecret` | Google OAuth 2.0 client secret |
| `OAuth__GitHub__ClientId` | GitHub OAuth App client ID |
| `OAuth__GitHub__ClientSecret` | GitHub OAuth App client secret |
| `OAuth__PublicBaseUrl` | **Required in production.** Public HTTPS root of the API (e.g. `https://notes-api.donduque.dev`). Needed when the API runs behind a reverse proxy that terminates TLS; without it the redirect URI sent to Google/GitHub uses `http://` and the login fails with `redirect_uri_mismatch`. Leave empty for local dev. |

#### Authorized redirect URIs to register in each provider

| Provider | URI to add in the developer console |
|----------|--------------------------------------|
| Google | `https://<your-domain>/api/auth/oauth/google/callback` |
| GitHub | `https://<your-domain>/api/auth/oauth/github/callback` |

> ⚠️ **Never commit `.env` to git.** It is already in `.gitignore`.

## Docker

### Build the API image

```bash
docker build -t notes-api .
```

### Run standalone container

```bash
docker run -p 8080:8080 \
  -e ConnectionStrings__DefaultConnection="Host=<db-host>;Port=5432;Database=notes_db;Username=notes_user;Password=<password>" \
  -e Jwt__Secret="<your-secret-at-least-32-chars>" \
  notes-api
```

### Verify health

```bash
curl http://localhost:8080/health
# → Healthy
```

## Desktop Build

### Linux (.AppImage, .deb)

```bash
cd apps/client
pnpm install
VITE_API_BASE_URL=https://api.your-domain.com pnpm tauri build
```

Artifacts: `apps/client/src-tauri/target/release/bundle/`

### Windows (.msi, .exe)

Cross-compilation requires Windows runner or a Windows machine.

```bash
VITE_API_BASE_URL=https://api.your-domain.com pnpm tauri build
```

### macOS (.dmg)

Requires macOS runner (code signing recommended for distribution).

## Code signing policy

Windows installers are signed through SignPath once the project is approved.
Free code signing provided by [SignPath.io](https://about.signpath.io),
certificate by [SignPath Foundation](https://signpath.org). See
[CODE_SIGNING.md](./CODE_SIGNING.md) for the full policy.

## CI/CD

GitHub Actions runs on every push/PR to `main`:

| Workflow | Trigger | What it does |
|----------|--------|-------------|
| `.github/workflows/ci.yml` | push / PR to `main` | Backend test + frontend type-check/unit + web build + Docker build validation; on `main`, publishes the API image to GHCR and redeploys it in Dokploy |
| `.github/workflows/release-check.yml` | PR to `main` touching the release/Android build | Runs the exact signed Android release build (`android-release-aab.yml`, shared with `release.yml`) with a throwaway key, so a broken release build fails on the PR instead of on the tag |
| `.github/workflows/build.yml` | push / PR to `main` or manual dispatch | Desktop installers (Linux .deb/.rpm/AppImage, Windows .msi/.exe, macOS universal .dmg) + Android debug APK, uploaded as workflow artifacts (30 days). Not signed for distribution. |
| `.github/workflows/release.yml` | push tag `v*` | Desktop installers for Linux / Windows / macOS + signed Android release AAB. Windows installers are signed through SignPath once it is set up ([CODE_SIGNING.md](./CODE_SIGNING.md)). Attaches all artifacts to a draft GitHub Release. See [RELEASING.md](./RELEASING.md) for the full pipeline, including first-upload to Google Play. |

## Releasing

End-to-end release process — keystore generation, GitHub Secrets,
first Play Console upload, subsequent releases, rollback, troubleshooting
— lives in **[RELEASING.md](./RELEASING.md)**.

Quick summary of the flow:

1. Bump versions in `apps/client/{package.json, src-tauri/Cargo.toml, src-tauri/tauri.conf.json}`.
2. `git tag vX.Y.Z && git push origin main vX.Y.Z`.
3. CI builds desktop + signed Android AAB, creates a draft GitHub Release.
4. First upload to Google Play must be manual (Google's policy).

## Deployment (Dokploy + VPS)

1. Push to `main` → CI tests and publishes `ghcr.io/yusney/notes/api` (`latest` and `sha-<commit>`).
2. The `Deploy API (Dokploy)` job then calls the API application's Dokploy deploy webhook, so the deploy always starts after the new image exists.
3. Dokploy pulls the image and restarts the API.

The deploy job needs one repository secret; without it the job is skipped:

| Secret | Value |
|--------|-------|
| `DOKPLOY_DEPLOY_WEBHOOK` | Webhook URL from Dokploy → **api** → **Deployments** (`https://<dokploy>/api/deploy/<token>`). It can only redeploy this application; regenerate it there if it leaks. |

To redeploy by hand, use **Deploy** in the Dokploy panel. Set production secrets in Dokploy environment panel (never in the repository).

## API Endpoints

### Auth

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/api/auth/register` | No | Register with email + password |
| POST | `/api/auth/login` | No | Login, returns JWT + refresh token |
| POST | `/api/auth/refresh` | No | Exchange refresh token for new JWT |
| GET | `/api/auth/oauth/google` | No | Redirect to Google login |
| GET | `/api/auth/oauth/google/callback` | No | Google callback (browser) |
| GET | `/api/auth/oauth/github` | No | Redirect to GitHub login |
| GET | `/api/auth/oauth/github/callback` | No | GitHub callback (browser) |
| POST | `/api/auth/oauth/client/exchange` | No | Exchange one-time code for JWT (installed client) |
| DELETE | `/api/user` | JWT | Permanently delete the account and all its data (`{ "password": "..." }` required for email/password accounts; OAuth accounts send no body) → `204` |

### Resources

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/health` | No | Health check |
| GET/POST | `/api/tabs` | JWT | Manage tabs |
| GET/POST | `/api/notes` | JWT | Manage notes |
| GET/POST | `/api/tags` | JWT | Manage tags |
| GET | `/api/app/latest-version` | — | Latest published client release `{ "version", "url" }` for the app's update check (cached 15 min), or `204` when unknown |
| GET | `/privacy` | No | Public privacy policy page (Spanish) |
| GET | `/account-deletion` | No | Public account deletion instructions page (Spanish) |
| GET/POST | `/api/access-tokens` | JWT | List or create personal access tokens (`{ "name", "canWrite" }`); the plain token is returned only on creation |
| DELETE | `/api/access-tokens/{id}` | JWT | Revoke a personal access token → `204` |
| GET/POST/PUT | `/api/user/secret-key` | JWT | Secret blocks key: the client's password-wrapped master key and its recovery copy (opaque base64). `GET` → `404` when not set up; `POST` creates it once (`409` if it exists); `PUT` replaces the password wrap |

### Secret blocks

Part of a note can be a **secret block** (lock button in the editor toolbar). Its content is encrypted in the client with AES-GCM (WebCrypto); the note stores only the ciphertext, so the API, search, shared links and MCP never see the plaintext.

- One secret password (set in Profile, separate from the account password) unlocks every block on every device. It derives a key (PBKDF2-SHA256, 600,000 iterations) that wraps a random master key; only the wrapped key is stored, at `/api/user/secret-key`.
- A recovery code, shown once at setup, can set a new password. A lost password and recovery code cannot be recovered.
- The key lives only in memory and locks 5 minutes after last use, on "Bloquear ahora" or on sign-out.
- Search does not find text inside secret blocks, and note titles are not encrypted.

### MCP server

`/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server (stateless Streamable HTTP) for using your notes from Claude Code or any MCP client.

- **Auth:** a personal access token (`Authorization: Bearer ntk_…`), created in the app under **Perfil → Tokens de acceso**. Tokens only work on `/mcp`, never on the rest of the API, and the app's JWT is not accepted on `/mcp`. Revoking a token takes effect on the next call.
- **Tools:**

  | Tool | Token | Description |
  |------|-------|-------------|
  | `search_notes` | read | Search by words in title or content (accent-insensitive, Spanish and English) |
  | `get_note` | read | Read one note; content as plain text |
  | `list_spaces` | read | List spaces with their note counts |
  | `create_note` | read-write | Create a note from Markdown (headings, lists, pipe tables, fenced code blocks; raw HTML is shown as text), optionally in a named space |

- **Connect Claude Code:**

  ```bash
  claude mcp add --transport http notes https://<api-host>/mcp --header "Authorization: Bearer ntk_…"
  ```

## API Documentation

The API exposes its full schema via OpenAPI. Documentation endpoints are **only available in `Development` mode** (see `Program.cs` → `if (app.Environment.IsDevelopment())`).

| URL (replace `<puerto>` with the one your API is listening on) | What you get |
|---|---|
| `http://localhost:<puerto>/scalar/v1` | **Interactive UI** — Scalar renders every endpoint, lets you read schemas, required fields, and fire requests directly from the browser with the chosen HTTP client (default: C# / HttpClient). Open this when you want to "see what the API has and try it". |
| `http://localhost:<puerto>/openapi/v1.json` | **Raw OpenAPI 3 spec** — the machine-readable document Scalar renders. Useful for code generators, Postman import, or `curl` smoke tests. |

**Ports depending on how you started the API:**

| Launch mode | Default port | Example URL |
|---|---|---|
| `docker-compose up -d` | `8080` | `http://localhost:8080/scalar/v1` |
| `dotnet run --project apps/api/Notes.Api --launch-profile http` | `5000` | `http://localhost:5000/scalar/v1` |

> ℹ️ Production does not expose these endpoints. To regenerate API clients in CI/prod, build the project locally with `ASPNETCORE_ENVIRONMENT=Development` and pipe `/openapi/v1.json` into your generator.

## License

MIT
