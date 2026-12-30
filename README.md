# En Passant

Catch what you passed by.

En Passant is a free, open-source, local-first chess coach. Import your Chess.com games (or paste a PGN), analyse them in your browser with Stockfish, and let Pip the pawn walk you through the moments you missed — in plain language.

No account required. No upload of your games. No analytics. Your games stay in this browser.

## What it does

- **Game library** — load a Chess.com player's games by month, filter by result, colour, time control, opening, date and review status.
- **Paste a PGN** — stored under a content hash on this device and reviewed like any other game. Clock annotations (`[%clk]`) are read for the clock coach.
- **On-device analysis** — Stockfish 19 Lite (single-threaded WASM) runs in a Web Worker in your tab. A quick pass covers every move, then a deeper pass revisits the moments that matter. Progress can be cancelled and resumed, and a finished analysis is cached so a game is only analysed once.
- **Review** — evaluation bar and graph, move list with book/good/inaccuracy/mistake/blunder badges, accuracy per side, opening name, and Pip's scripted explanations.
- **Coach mode (Think First)** — stops before each key moment and asks for your move. Hints go idea → piece → square. Guesses are scored by the engine on demand (best move or within 2 win% of it). After three tries, Pip reveals the move. During ASKING, arrows, evaluation, graph and badges are hidden.
- **Explore mode (Why not my move?)** — step through every move, toggle the engine's best move (`B`), flip the board (`F`), or try any legal alternative and see the win% change plus up to four plies of the reply.
- **Habit fingerprint & insights** — counts Left Behind and Passed By motifs across your last 20 analysed games (minimum 5), with accuracy trends, phase and clock stats and an opening table.
- **Passbook** — turns clear mistakes from your reviewed games into puzzles with spaced repetition (1, 3, 7, 16 and 35 days; up to 10 due puzzles a day).
- **Threat x-ray** — colour-codes your threatened pieces, their takeable pieces and contested pieces.
- **Themes** — Night study (dark) and light palettes, reduced-motion support, full keyboard play with a typed-move fallback.
- **V2 learning experience** — semantic sound cues with presets and reduced-sensory mode, first-run guidance and keyboard help, refined SVG charts (evaluation, habits, accuracy, clock, weekly progress), Replay It Out conversion practice, One Thing This Week habit goal, learning recap, adaptive Passbook ordering, confidence reflection, private lesson notes and SVG lesson-card export.
- **Play Together (V3)** — invite-only private two-player rooms with guest display names, server-authoritative chess/clocks/results, draw/resign/rematch/lock/kick/close/report controls, optional LiveKit audio/video behind a `MediaProvider` adapter (audio-only, mute, camera, device selection), and a shared post-game review with synchronized cursor/follow mode and temporary annotations. Clocks stay paused until White makes the first move. See [Play Together deployment](#play-together-deployment).
- **Optional accounts** — sign in with email/username + password, Google, GitHub or a one-time email magic link. Signing in is never required for local games, analysis or Passbook. When signed in, your saved games, analyses and Passbook sync with your account so you can open them on another device; everything still works locally without one. See [Accounts and API key setup](docs/AUTH_AND_MEDIA_SETUP.md).

## Getting started

Requires Node.js 22+ and npm.

```bash
npm install
npm run dev
```

Open <http://localhost:3000>. Try the sample game from the home page — it needs no network access.

Optional: Chess.com asks API clients to identify themselves. Copy `.env.example` to `.env.local` and set `CHESSCOM_CONTACT` to an email address or site URL. Requests are proxied through this app's own `/api/chesscom/[...path]` route.

Optional server features use `.env.local` keys documented in [docs/AUTH_AND_MEDIA_SETUP.md](docs/AUTH_AND_MEDIA_SETUP.md): Google/GitHub OAuth, SMTP magic links, `AUTH_SECRET` and LiveKit media. Password accounts work locally with no third-party keys.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Build for production |
| `npm run start` | Serve the production build |
| `npm run check` | Typecheck (`tsc --noEmit`), ESLint and Vitest unit tests |
| `npm run test` | Unit tests only |
| `npm run test:e2e` | Playwright end-to-end tests (builds and starts the app on port 3100) |
| `npm run typecheck` | TypeScript strict check |
| `npm run lint` | ESLint |

Playwright needs Chromium once: `npx playwright install chromium`.

## Tests

- **Unit tests** (`vitest`, `tests/**/*.test.ts`) cover PGN parsing, classification, accuracy, motifs and findings, coach templates and scripts, key moments, guess scoring, explore alternatives, clock parsing, x-ray, insights, passbook scheduling, the analysis runner with an injected engine, multiplayer room/clock state, auth password hashing, the JSON auth adapter, provider availability and magic-link email delivery.
- **End-to-end tests** (`e2e/*.spec.ts`) run against a production build with the Chess.com API mocked:
  - library loading, filtering, loading older months and retry after a rate limit;
  - library → analysis → coach → summary, with ASKING hiding arrows/eval bar/graph/badges and a reload reusing the cached analysis without constructing a Worker (E1–E3);
  - finishing the whole coach with the keyboard only and the typed-move input (E4);
  - PGN import and Passbook training (solve, box up, reload);
  - settings persistence, export, delete-all, legal notices and a 360 px mobile overflow check;
  - V2 sound/onboarding/help settings;
  - V3 two-browser create → invite → join → ready → play → resign → shared review flow, annotation sync and follow mode;
  - V3 clock stays at full time until White's first move, then starts Black's clock without charging White;
  - account registration, email and username sign-in, sign-out, Play display-name prefill, magic-link single use, and Google/GitHub OAuth redirects with the correct callback URLs.

## How the engine is wired

Stockfish 19 Lite lives in `public/engine/` (`stockfish-19-lite-single.js`, `.wasm` and `STOCKFISH-LICENSE.txt`). The app spawns one Worker per tab through `src/lib/engine/`, talks UCI to it, and parses MultiPV lines. Search depth is controlled by node budgets in `src/lib/config.ts` (Quick, Standard, Deep). Bump `ANALYSIS_CONFIG.version` there when rules, templates or opening data change so cached analyses are re-run.

## Project layout

```
src/
  app/               Next.js App Router pages and the Chess.com proxy route
  components/        UI primitives, board with SVG arrow/xray layers, Pip mascot, app shell
  features/          Library, review, insights, auth and sync logic
  server/            Multiplayer room service and auth store/mail/config (file-backed JSON)
  lib/               Pure TypeScript: chess analysis, coach templates, DB repositories,
                     Chess.com schemas, engine wrapper (no React or DOM outside engine/ and db/)
  store/             Zustand UI stores (settings, user, sound, toast)
public/
  engine/            Stockfish 19 Lite WASM build and licence
  sprites/           Pip sprite sheet and preview
scripts/             Sprite sheet generator and opening dataset builder
e2e/                 Playwright fixtures and specs
```

## Data & privacy

All games, analyses, puzzles and settings are stored in this browser (IndexedDB via Dexie, with a small `localStorage` mirror for the user and settings). Local-first features need no account and make no network calls beyond same-origin calls to this app's `/api/chesscom/**` proxy, which forwards to Chess.com's public API to load a player's profile, stats, archive list and monthly games.

Optional accounts (NextAuth) store a user record and linked OAuth accounts under `.data/auth.json`; passwords are stored only as scrypt hashes and magic-link tokens only as hashes. Play Together stores room state under `.data/multiplayer.json` and issues room-scoped tokens. There is no analytics, advertising tracker or AI text generation. Coach text comes only from templates filled with verified move data; if a motif cannot be proven, Pip uses a safe fallback sentence.

## Play Together deployment

V3 adds a small server-side room service under `src/server/multiplayer/` with route handlers under `src/app/api/rooms/**` and `src/app/api/games/**`.

- **Clocks** — timed rooms start with both clocks paused at full time. White's first move starts Black's clock with no time charged to White and no increment; later moves charge elapsed time and apply increment. Untimed rooms have no clocks.

- **Room/game persistence** — no database URL: stored as JSON at `.data/multiplayer.json` (override with `EP_DATA_DIR` or `EP_DATA_FILE`; `.data/` is gitignored). Accounts use `.data/auth.json` (override with `EP_AUTH_DATA_FILE`) and the optional synced library copy lives at `.data/libraries.json` (override with `EP_LIBRARY_DATA_FILE`). Set `ENPASSANT_DATABASE_URL_POOLED` (or `ENPASSANT_POSTGRES_URL`, `ENPASSANT_PRISMA_DATABASE_URL`, `DATABASE_URL` or `POSTGRES_URL`) to use Postgres for auth, rooms, reviews and account libraries across serverless instances; the pooled URL is preferred. This is a single-process JSON mode for local/persistent-volume use or a shared Postgres mode for Vercel production; the client still polls ordered full snapshots every 750 ms.
- **Room tokens** — HMAC-SHA256, short-lived (12 h), room-scoped and revocable on kick/close. Set `EP_ROOM_SECRET` (≥ 16 chars) in production. If omitted, a secret is generated at `.data/room-secret` for local/single-process use.
- **Invites** — high-entropy one-time codes; only an HMAC hash is persisted. Rotate by creating a new room.
- **Media** — audio/video uses LiveKit via `src/media/livekit.ts` behind the `MediaProvider` interface. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` on the server to issue short-lived scoped tokens. Without them, the call panel explains that media is unavailable and chess works normally. No recording or media storage is implemented.
- **Retention** — rooms expire after 24 h by default (`MULTIPLAYER_CONFIG.roomExpiryHours`), after which they are closed and no longer joinable. Reports are stored with the room state and are not exposed publicly.
- **Privacy** — accounts are optional; no telemetry, public discovery, chat or spectator mode. Display names and annotation text are rendered as plain React text with length limits. Completed games are imported into the local library only when a player chooses "Full review in library".

Relevant environment variables are documented in `.env.example`, with key-acquisition walkthroughs for Google, GitHub, SMTP, LiveKit, `AUTH_SECRET` and Vercel in [docs/AUTH_AND_MEDIA_SETUP.md](docs/AUTH_AND_MEDIA_SETUP.md).

## Licence & credits

En Passant is free software licensed under the [GNU General Public License v3.0 or later](LICENSE).

- Chess engine: [Stockfish](https://stockfishchess.org/) 19 Lite, GPL-3.0-or-later (see `public/engine/STOCKFISH-LICENSE.txt`).
- Opening names derived from the Lichess openings dataset (CC0).
- Chess rules: [chess.js](https://github.com/jhlywa/chess.js). Board: [react-chessboard](https://github.com/Clariity/react-chessboard).
- Fonts: Space Grotesk, Inter, JetBrains Mono and Pixelify Sans (SIL Open Font License).

En Passant is not affiliated with, endorsed by or sponsored by Chess.com.
