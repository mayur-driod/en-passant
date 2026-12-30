# Accounts, API keys and media setup

En Passant works without any account or server configuration: games, analysis, Passbook and settings stay in the browser. Signing in is **optional**. It adds one consistent identity for Play Together display names and an optional synced copy of your game library (games, analyses, Passbook puzzles, notes, replay attempts and weekly goals), and supports four methods:

1. Email or username + password (works with zero third-party keys)
2. Google OAuth
3. GitHub OAuth
4. Email magic link (SMTP, or a local dev mailbox in development)

Play Together audio/video uses LiveKit and is also optional. This guide walks through obtaining each key, configuring local development and deploying to Vercel.

> **Never commit `.env.local` or paste secrets into issues, screenshots or chat.** `.env*` is gitignored; `.env.example` is the safe template.

---

## 1. Quick local start (password login only)

Password sign-up and sign-in need no external services.

```bash
cp .env.example .env.local
openssl rand -base64 32   # paste into AUTH_SECRET in .env.local
openssl rand -hex 32      # paste into EP_ROOM_SECRET in .env.local
npm run dev
```

Open <http://localhost:3000/login>. Create an account with a username, email and password. That is enough to test password login, username login, sign-out, and the Play display-name suggestion.

If `AUTH_SECRET` is omitted locally, the app generates one at `.data/auth-secret`. That is fine for a single local process, but **always set `AUTH_SECRET` in deployed environments** so sessions stay valid across restarts and instances.

---

## 2. Google sign-in (OAuth)

You need a Google Cloud project with an OAuth **Web application** client.

1. Go to <https://console.cloud.google.com/> and create (or select) a project.
2. Open **APIs & Services → OAuth consent screen**.
   - User type: **External**.
   - App name: `En Passant`; enter your support email and developer contact email.
   - Scopes: the defaults `openid`, `email`, `profile` are all that is needed.
   - While in **Testing**, add your own Google account under **Test users**, or click **Publish app** when ready for any Google user. Apps left in Testing only allow listed test users.
3. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**.
   - Application type: **Web application**.
   - Name: `En Passant web`.
   - **Authorized JavaScript origins**:
     - `http://localhost:3000`
     - `https://en-passaant.vercel.app` (or your custom domain)
   - **Authorized redirect URIs** (must match exactly, including `/api/auth/callback/google`):
     - `http://localhost:3000/api/auth/callback/google`
     - `https://en-passaant.vercel.app/api/auth/callback/google`
4. Click **Create**, then copy the **Client ID** and **Client secret** into `.env.local`:

```env
AUTH_GOOGLE_ID=your-client-id.apps.googleusercontent.com
AUTH_GOOGLE_SECRET=your-client-secret
```

Restart `npm run dev`. “Continue with Google” appears on `/login` only when both values are present.

If Google shows `redirect_uri_mismatch`, compare the URI in the error with the Authorized redirect URIs list — protocol, host, port and path must all match.

---

## 3. GitHub sign-in (OAuth)

1. Go to <https://github.com/settings/developers> (or your organization's **Settings → Developer settings**) → **OAuth Apps → New OAuth App**.
2. Fill in:
   - **Application name**: `En Passant`
   - **Homepage URL**: `http://localhost:3000` for local, or `https://en-passaant.vercel.app` for production.
   - **Authorization callback URL**:
     - Local: `http://localhost:3000/api/auth/callback/github`
     - Production: `https://en-passaant.vercel.app/api/auth/callback/github`
3. Register the app, copy the **Client ID**, then click **Generate a new client secret** and copy it immediately (GitHub only shows it once).
4. Add to `.env.local`:

```env
AUTH_GITHUB_ID=your-client-id
AUTH_GITHUB_SECRET=your-client-secret
```

A GitHub OAuth App has one callback URL. Create two apps (local and production) or update the URL when switching environments. Restart the dev server; “Continue with GitHub” appears on `/login` only when both values are present.

> If Google/GitHub uses the same email as an existing password or magic-link account, Auth.js will not silently link them for security. Sign in with the original method first; the error message explains this.

---

## 4. Magic-link email sign-in (SMTP)

Magic links are one-time URLs that expire after **15 minutes**. The raw token is never stored on disk — only a hash is persisted. Magic-link sign-in is shown only when SMTP is configured, or when the local dev mailbox is enabled.

Choose an SMTP provider:

### Option A — Resend (simple production setup)

1. Create an account at <https://resend.com/> and verify a sending domain (or use their onboarding sender for testing).
2. Create an API key.
3. Configure:

```env
EMAIL_SERVER=smtp://resend:YOUR_RESEND_API_KEY@smtp.resend.com:465
EMAIL_FROM=En Passant <no-reply@your-verified-domain.example>
```

Resend's SMTP user is the literal string `resend` and the password is your API key. During testing, Resend's shared sender only delivers to your own account email until you verify a domain.

### Option B — Gmail (personal/testing)

1. Turn on 2-Step Verification for the Google account.
2. Go to <https://myaccount.google.com/apppasswords> and create an App Password.
3. Configure (use the full Gmail address as user and the 16-character app password without spaces):

```env
EMAIL_SERVER=smtp://you@gmail.com:YOUR_APP_PASSWORD@smtp.gmail.com:465
EMAIL_FROM=En Passant <you@gmail.com>
```

### Option C — Any SMTP server using host/port variables

The app also accepts separate variables (used when `EMAIL_SERVER` is empty):

```env
EMAIL_SERVER_HOST=smtp.example.com
EMAIL_SERVER_PORT=587
EMAIL_SERVER_USER=your-smtp-user
EMAIL_SERVER_PASSWORD=your-smtp-password
EMAIL_SERVER_SECURE=false   # true for port 465, false for STARTTLS on 587
EMAIL_FROM=En Passant <no-reply@example.com>
```

In local development you can test real SMTP with [Mailpit](https://mailpit.axllent.org/):

```bash
docker run --rm -p 1025:1025 -p 8025:8025 axllent/mailpit
```

```env
EMAIL_SERVER=smtp://localhost:1025
EMAIL_FROM=En Passant <no-reply@localhost>
```

Open <http://localhost:8025> to read the email and click the link.

### Option D — Local dev mailbox (no SMTP needed)

In development (`NODE_ENV !== 'production'`), or in a test run with `AUTH_DEV_MAILBOX=1`, the app captures magic links instead of sending email:

- `GET /api/auth/dev-mailbox?email=you@example.com` returns recent captured messages (including the one-time URL).
- `DELETE /api/auth/dev-mailbox` clears them.
- They are also written to `.data/auth-mailbox.json`.

Example:

```bash
# Request a magic link from the UI, then:
curl 'http://localhost:3000/api/auth/dev-mailbox?email=you@example.com'
```

**Security:** `/api/auth/dev-mailbox` returns sign-in links without authentication. It is disabled automatically in production unless `AUTH_DEV_MAILBOX=1` is explicitly set. Never enable it on a public deployment.

---

## 5. LiveKit audio/video (optional)

Play Together rooms work fully without audio/video; the call panel reports that media is unavailable.

1. Create a free project at <https://cloud.livekit.io/>.
2. Copy the project **WebSocket URL** (`wss://your-project.livekit.cloud`) from the project settings.
3. Open **Keys** and copy the API key and secret (or create a new key pair).
4. Set on the server:

```env
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=APIxxxxxxxxxxxx
LIVEKIT_API_SECRET=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

The server issues short-lived, room-scoped tokens via `/api/rooms/[roomId]/media-token`; the secret stays server-side. No recording or media storage is implemented. Self-hosted LiveKit works the same way with your own URL and keys.

---

## 6. Signing secret and room secret

```bash
openssl rand -base64 32   # AUTH_SECRET (encrypts/signs session JWTs)
openssl rand -hex 32      # EP_ROOM_SECRET (HMAC for room participant tokens)
```

- `AUTH_SECRET` (≥ 16 chars, 32 bytes recommended) is required in production. Changing it signs everyone out. On Vercel, set it for Production and Preview.
- `EP_ROOM_SECRET` (≥ 16 chars) protects room tokens. Changing it invalidates active room sessions. If omitted locally, one is generated in `.data/room-secret`.

---

## 7. Vercel deployment

Add each value in **Vercel → Project → Settings → Environment Variables** (Production, and Preview if desired), then **redeploy** — environment changes do not apply to existing deployments.

Required for a usable production deployment:

| Variable | Value |
| --- | --- |
| `AUTH_SECRET` | output of `openssl rand -base64 32` |
| `EP_ROOM_SECRET` | output of `openssl rand -hex 32` |
| `CHESSCOM_CONTACT` | your email or site URL (recommended) |

Optional providers:

| Variable | Purpose |
| --- | --- |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Google sign-in |
| `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` | GitHub sign-in |
| `EMAIL_SERVER` or `EMAIL_SERVER_HOST/PORT/USER/PASSWORD/SECURE`, `EMAIL_FROM` | Magic-link email |
| `AUTH_URL` | Set to `https://en-passaant.vercel.app` (or custom domain) if magic-link URLs use the wrong host behind a proxy |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Play Together media |

Remember to add the production callback URLs in Google Cloud and GitHub:

- `https://en-passaant.vercel.app/api/auth/callback/google`
- `https://en-passaant.vercel.app/api/auth/callback/github`

Verify after deploying:

```bash
curl -s https://en-passaant.vercel.app/api/auth/providers
```

Only providers whose keys are configured should appear. Password (`credentials`) is always present.

### Production durability (PostgreSQL)

Vercel's filesystem is ephemeral and not shared between instances. Add the database variables from the Vercel Postgres integration in **Project → Settings → Environment Variables**. The app accepts `ENPASSANT_DATABASE_URL_POOLED`, `ENPASSANT_POSTGRES_URL`, `ENPASSANT_PRISMA_DATABASE_URL`, `DATABASE_URL`, and `POSTGRES_URL`. It prefers `ENPASSANT_DATABASE_URL_POOLED` for serverless traffic, then falls back through the remaining values to the first valid PostgreSQL URL.

- auth users, OAuth links and verification tokens → `auth_*` tables;
- multiplayer rooms, games, moves and reviews → `multiplayer_rooms` / `multiplayer_games` tables;
- account libraries → `account_libraries`.

Recommended setup for this project:

1. In Vercel, open **Storage → Postgres → Create** (Vercel Postgres / Neon).
2. Connect it to the En Passant project.
3. Add or verify `DATABASE_URL` (pooled connection string preferred) in Production environment variables.
4. Set `AUTH_SECRET` and `EP_ROOM_SECRET` to stable production secrets, then redeploy.

The app creates its tables lazily on first use and keeps the JSON stores when no database URL is present. Therefore local development and self-hosting still work unchanged: no `DATABASE_URL` means `.data/` JSON is used; a persistent-volume deployment can keep that mode and set `EP_DATA_DIR` to `/var/lib/en-passant` or another mounted writable path.

---

## 8. Account library sync (optional)

Signed-in players get a synced copy of their library next to the local IndexedDB one:

- The client keeps a validated snapshot of games, analyses, Passbook puzzles, lesson notes, Replay It Out attempts, weekly goals and Chess.com profiles (`src/lib/account/library.ts`, Zod-validated in both directions).
- Sync runs shortly after sign-in and whenever local library data changes (debounced; signed-out browsers never call the API). It merges by union: games are immutable and keep the newest end time, analyses prefer complete results, and mutable rows use their `updatedAt` clock — so a stale device can never clobber a newer analysis.
- Endpoints: `GET/POST/DELETE /api/account/library` (session required). `DELETE` without a query removes the whole cloud copy; `?gameId=`, `?noteId=` and `?userKey=` remove single rows so a deletion is not resurrected by the next sync.
- Server storage is per-user JSON at `.data/libraries.json` (override with `EP_DATA_DIR` or `EP_LIBRARY_DATA_FILE`) using the same atomic-rename pattern as the other stores. Settings and device preferences stay local and never sync.

## 9. How it is implemented

- `src/server/auth/store.ts` — JSON user/account/verification-token store implementing the Auth.js adapter, scrypt password hashing (random salt, constant-time compare), Zod validation, hashed magic-link tokens, atomic file writes.
- `src/server/auth/mail.ts` — Nodemailer transport (string URL or host/port env), HTML/text magic-link email, dev mailbox capture.
- `src/server/auth/config.ts` — conditional Google, GitHub, Nodemailer and Credentials providers; JWT session strategy; `/login` custom pages.
- `src/auth.ts` and `src/app/api/auth/[...nextauth]/route.ts` — NextAuth v5 handlers.
- `src/app/api/auth/register/route.ts` — Zod-validated registration with email/username conflict checks and a basic per-process rate limit.
- `src/app/login/page.tsx` + `src/features/auth/LoginView.tsx` — sign in, create account, OAuth buttons, magic-link form, account status and sign-out.
- `src/components/app-shell.tsx` — header sign-in/account/sign-out controls; `src/features/play/PlayLanding.tsx` pre-fills Play display names from the signed-in account.

Security properties:

- Passwords are hashed with scrypt and never stored or logged in plaintext.
- Session cookies are httpOnly and signed; Auth.js supplies CSRF protection for auth POSTs.
- Magic-link tokens are single-use, expire in 15 minutes, and are hashed at rest.
- No analytics or AI text generation is added; signed-out local features remain unchanged.
- Rate limiting for registration is in-memory per process, not a distributed limiter.
