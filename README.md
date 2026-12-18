# Tambola Royale — Real-Time Multiplayer Tambola (Housie)

A production-quality, real-time multiplayer Tambola (Housie) web application built with **React + TypeScript + Vite + Tailwind CSS + Zustand** on the frontend and **Cloudflare Workers + Hono + Durable Objects (WebSocket Hibernation API) + Cloudflare D1 (SQLite)** on the backend.

---

## Architecture Overview

- **Frontend (`tambola-ui/`)**: Single Page Application built with React 19, TypeScript (strict), Tailwind CSS v4, Lucide icons, React Router, and Zustand. Served directly from **Cloudflare Workers Static Assets** (`not_found_handling: "single-page-application"`).
- **Backend API (`tambola-api/`)**: Hono REST API running on Cloudflare Workers for room creation, joining, game state, ticket inspection, and prize claims, with HMAC-SHA256 signed session tokens and rate limiting.
- **Real-Time Room Engine (`TambolaRoomDO`)**: One **Cloudflare Durable Object** instance per room (`idFromName(roomCode)`), using the **WebSocket Hibernation API** (`acceptWebSocket`) and **Durable Object Alarms** (`setAlarm`) for automatic number calling. All game mutations (start, pause, resume, number calling, prize claims, approvals) execute sequentially inside the room's Durable Object to guarantee zero race conditions.
- **Persistence (`Cloudflare D1`)**: Normalized SQLite database with foreign keys, unique constraints, and indexes storing rooms, players, tickets, ticket cells, called numbers, prize configurations, claims, winners, and audit events.

---

## Project Structure

```text
Tambola/
├── tambola-ui/               # React + Vite + Tailwind frontend
│   ├── src/
│   │   ├── components/       # BallDisplay, NumberBoard, TambolaTicket, PrizePanel, PlayersPanel, ClaimsQueue, Toast, Header
│   │   ├── lib/              # Typed REST API client, Reconnecting WebSocket client, localStorage session helpers
│   │   ├── pages/            # HomePage, CreateRoomPage, JoinRoomPage, AdminGamePage, PlayerGamePage
│   │   ├── store/            # Zustand real-time game store
│   │   ├── types/            # Frontend TypeScript contracts
│   │   └── __tests__/        # Vitest + React Testing Library tests
│   └── vite.config.ts
└── tambola-api/              # Cloudflare Workers + Hono + Durable Objects + D1
    ├── migrations/
    │   ├── 0001_initial_schema.sql
    │   └── 0002_seed_prizes.sql
    ├── src/
    │   ├── durable-objects/  # TambolaRoomDO.ts (WebSockets + Alarms + Room State)
    │   ├── lib/              # auth.ts, ticketGenerator.ts, prizeValidator.ts, db.ts, middleware.ts, rateLimit.ts
    │   ├── routes/           # rooms.ts, game.ts, tickets.ts, prizes.ts, players.ts
    │   ├── __tests__/        # Vitest unit tests
    │   ├── index.ts          # Hono entrypoint + WS upgrade + Static Assets fallback
    │   └── types.ts          # Backend & WS TypeScript contracts
    ├── README.md
    └── wrangler.jsonc
```

---

## Local Development

### 1. Install Dependencies

```bash
cd Tambola/tambola-api && npm install
cd ../tambola-ui && npm install
```

### 2. Apply Local D1 Migrations

```bash
cd Tambola/tambola-api
npm run db:migrate:local
```

### 3. Build Frontend & Run Locally with Wrangler

Build the React frontend so Workers Static Assets can serve it, or run Vite dev server alongside Wrangler:

```bash
# Terminal 1: Build UI (or run `npm run dev` in tambola-ui for Vite HMR on :5173)
cd Tambola/tambola-ui
npm run build

# Terminal 2: Start Cloudflare Worker + D1 + Durable Objects on :8787
cd Tambola/tambola-api
npm run dev
```

Open `http://127.0.0.1:8787` (or `http://127.0.0.1:5173` if running Vite dev server).

### 4. Run Automated Tests

```bash
cd Tambola/tambola-api && npm test
cd Tambola/tambola-ui && npm test
```

---

## Production Deployment to Cloudflare

### 1. Authenticate Wrangler

```bash
cd Tambola/tambola-api
npx wrangler login
```

### 2. Create Production D1 Database

```bash
npx wrangler d1 create tambola-db
```

Copy the returned `database_id` into `Tambola/tambola-api/wrangler.jsonc` under `d1_databases[0].database_id`.

### 3. Set Production Session Secret

```bash
npx wrangler secret put SESSION_SECRET
```
Enter a strong random secret (32+ characters).

### 4. Apply Production D1 Migrations

```bash
npx wrangler d1 migrations apply DB --remote
```

### 5. Build UI & Deploy Worker + Static Assets + Durable Objects

```bash
cd Tambola/tambola-ui && npm run build
cd ../tambola-api && npm run deploy
```

### 6. GitHub Automatic Deployment

1. Push the repository to GitHub.
2. In the **Cloudflare Dashboard** → **Workers & Pages** → **Create** → **Import a repository**.
3. Set the **Root directory** to `Tambola`.
4. Set **Build command** to:
   `npm --prefix tambola-ui install && npm --prefix tambola-ui run build && npm --prefix tambola-api install`
5. Set **Deploy command** to:
   `npm --prefix tambola-api run deploy`
6. Add `SESSION_SECRET` in the Worker's **Settings → Variables and Secrets**.

---

## Cloudflare Free-Tier Notes & Limitations

- **Workers Free Plan**: Includes 100,000 requests/day and Workers Static Assets hosting.
- **D1 Free Plan**: Includes 5 million rows read/day, 100,000 rows written/day, and 5 GB storage.
- **SQLite-backed Durable Objects**: Supported on the Workers Free plan (`new_sqlite_classes` in `wrangler.jsonc`), with free-tier request/duration/storage allowances. Using the **WebSocket Hibernation API** minimizes active duration billing/quota when players are idle between number calls.
- **Scale Target**: Designed for ~100 players per room and multiple independent rooms. On the free tier, daily D1 row-write quotas and DO duration limits apply; upgrading to Workers Paid ($5/mo) removes daily request caps for larger public events.
