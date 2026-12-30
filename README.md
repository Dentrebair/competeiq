# REAL-LEAD

Competitor intelligence for online stores. It follows the Shopify stores an owner picks, and tells them when a price, sale, product or stock level changes in a way that matters, with one thing to do about it.

Several invited brands share one app. Each has its own login and sees only its own data.

## How the pieces fit

```
worker (Railway) ── starts a check ──> Apify ── finished ──> /api/webhooks/apify ──> job queue
  └─ compares with the last check ─> Gemini explains ─> Supabase ─> email and Slack
                                                          │
browser <──────────── Supabase Realtime ──────────────────┘
  app ── adds a job to the queue ──> worker
```

- **The app** (Next.js) is what owners see. It reads and writes as the signed-in owner, so the database's own rules keep brands apart.
- **The worker** (`worker/`) does all the checking, comparing and sending.
- **Supabase** holds the data, the logins and the job queue.

## Running it

Node 22.12 or newer is needed.

```bash
nvm use 22
npm install
cp .env.local.example .env.local   # then fill it in, the file says what each setting is for
npm run dev                        # the app, on http://localhost:3000
npm run dev:worker                 # the worker, in a second terminal
```

These settings decide which database is used. If they point at the live one, local changes are real changes.

There is no sign-up page. Logins are made by hand in Supabase, then linked to a brand ([pilot guide](docs/pilot-guide.md)).

## Database

Run every numbered file in `supabase/` in order, in the Supabase SQL editor. Each can be run again safely, but after re-running an older one, run every later one too. An older file on its own takes back permissions the later ones gave.

## Checks

```bash
npm test                  # unit tests
npm run test:queue        # database tests, on a throwaway local Postgres 16 or newer
npm run test:migrations   # every database file, applied twice
npx tsc --noEmit && npm run lint
```

`npm run eval:drafts` tries example drafts on the live AI model, which costs money.

## Docs

- [Pilot guide](docs/pilot-guide.md): adding a brand, watching how it goes, limits, ending a pilot
- [CONTEXT.md](CONTEXT.md): the words this project uses, and what they mean
- [Decision records](docs/adr): why things are the way they are
- [CLAUDE.md](CLAUDE.md): the working notes, in detail
