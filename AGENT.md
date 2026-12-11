# AGENT.md

Rules for anyone, human or AI, changing this repository. Read this file and `docs/ARCHITECTURE.md` before writing code. A change that breaks a rule here is wrong even if the tests pass.

Grounded lets people upload their own documents and ask questions about them. Its promise: **an answer is shown only if every sentence is backed by lines the server copied from a current document; otherwise the app says "not found".**

## Stack

- pnpm workspace, TypeScript everywhere, Node 22.
- `apps/api`: Express 5, Prisma 7 with the `pg` driver adapter, PostgreSQL 17 with pgvector, Gemini through `@google/genai`. Runs with `tsx`; there is no build step.
- `apps/web`: Next.js 16 (App Router), React 19, Tailwind CSS 4.
- `packages/shared`: the HTTP contract (zod schemas and types), consumed as TypeScript source by both apps.

## Commands

| Command | What it does |
|---|---|
| `pnpm install` | Install, and generate the Prisma client. |
| `pnpm typecheck` | Typecheck every package. Must pass before work is done. |
| `pnpm test` | API tests against `TEST_DATABASE_URL`, with the fake AI provider. Spends no model quota. |
| `pnpm db:migrate` | Apply pending migrations to `DATABASE_URL`. |
| `pnpm --filter @grounded/api db:generate` | Regenerate the Prisma client after a schema change. |
| `pnpm dev` | API and web in watch mode. |
| `docker compose up --build` | The whole stack. |

## API structure

```
apps/api/
  prisma/schema.prisma        models, mapped onto snake_case tables
  prisma/migrations/          hand-written SQL migrations
  prisma.config.ts            schema and migrations paths, DATABASE_URL
  src/
    app.ts                    builds the Express app: middleware, routes, error handling
    server.ts                 listens, starts the worker, shuts down cleanly
    config.ts  logger.ts  errors.ts
    db/prisma.ts              Prisma client, withUser, asSystem, Tx
    routes/                   <area>.routes.ts: paths to middleware and controller handlers
    controllers/              <area>.controller.ts: HTTP in, HTTP out
    services/                 <area>.service.ts: business rules and transactions
    repositories/             <entity>.repository.ts: every database query
    middleware/               auth, csrf, rate limits, uploads, error handler
    workers/                  ingestion.worker.ts: the polling loop
    ai/                       model provider interface, Gemini and fake implementations
    lib/                      pure domain logic: parsing, chunking, prompts, verification, passwords, SSE framing
    generated/prisma/         generated client (git-ignored, never edited)
  test/                       vitest suites, fixtures and helpers
```

### Layer rules

Dependencies point one way: `routes → controllers → services → repositories → db`. Nothing imports upwards.

- **Routes** only attach paths to middleware and controller handlers. No logic.
- **Controllers** validate the request with zod, call one service function, and send the response with its status code. They never import Prisma, a repository or `db/prisma.ts`, and never open a transaction.
- **Services** hold the business rules. They open transactions with `withUser` or `asSystem`, call repositories, call `lib/` and `ai/`, map rows to the types in `@grounded/shared`, and throw `HttpError` for expected failures. They never touch `req` or `res`.
- **Repositories** are the only code that talks to the database. Each function takes `tx: Tx` as its first argument and runs one query or one tightly related group. They hold no business rules, never throw `HttpError`, and return `null`, `false` or a count when something is missing so the service decides what that means.
- **`lib/`** is pure logic plus calls to the AI provider. No database, no Express.
- **`ai/`** is the only code that calls a model provider.

Modules are plain exported functions. Import a layer as a namespace: `import * as documentService from "../services/document.service"`. No classes for services or repositories, no dependency-injection container.

## Database

- **Prisma model API first.** Use `tx.document.findFirst(...)`, `create`, `update`, `deleteMany` and so on.
- **Raw SQL only where Prisma cannot express it:** pgvector columns and distance, full-text search, `FOR UPDATE` / `FOR NO KEY UPDATE` / `FOR SHARE` / `SKIP LOCKED`, `lower()` matches (Prisma's case-insensitive equals is an unescaped `ILIKE`), writes that must use the database clock (`now()`, `current_date`), and multi-step statements such as the retrieval query and the usage upsert. Use the `$queryRaw` / `$executeRaw` tagged templates or `Prisma.sql`, so every value is a bound parameter. Never `$queryRawUnsafe` with user input.
- **Tenant data only inside `withUser(userId, tx => …)`.** It switches to the `grounded_app` role, which row-level security applies to. Every repository query on tenant tables also filters on `userId` explicitly.
- **`asSystem` is for exactly three things:** users and sessions, the worker claiming a job, and deleting an account.
- **No network calls inside a transaction.** Read, commit, call the model, then write in a second transaction.
- `Bytes` columns come back as `Uint8Array`. Wrap with `Buffer.from` before sending them over HTTP.
- **Schema changes:** add a new folder under `prisma/migrations/` with a hand-written `migration.sql` (row-level security, partial and expression indexes and check constraints live there), update `schema.prisma` to match, run `pnpm db:migrate` and `pnpm --filter @grounded/api db:generate`, then confirm `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` prints an empty migration. Never edit an applied migration.

## Invariants

1. **Tenant data only through `withUser`**, with an explicit `userId` filter as well.
2. **Other people's resources do not exist.** A foreign, unknown or malformed id is 404 `not_found` on every route, never 403.
3. **Answers come only from current, ready versions.** Retrieval filters on `is_current AND status = 'ready'`. A new version takes over in the upload transaction, before it is processed.
4. **The model never writes a quote.** It returns line ids; the server copies the text of those lines from the stored chunk. A sentence with no valid line id is dropped. No surviving sentence means `not_found`.
5. **Previous answers are never evidence.** Only the user's earlier questions are used to rewrite a follow-up. Assistant text is never sent back to a model.
6. **Document text is data.** It reaches the model only inside a delimited source block, never in the system instruction. The model has no tools. The web app renders model output and document text as plain text or sanitised markdown: no raw HTML, no images, no live links.
7. **Deleting is one transaction.** It removes the versions, file, pages, chunks and citations, and blanks every answer that quoted the document. Every passage shown in chat is stored as a citation row so the delete can find it.
8. **No content in logs or job state.** Never log document text, questions, answers, passwords, tokens or raw provider payloads. `document_versions.error` holds only messages we wrote.
9. **A provider failure is not "not found".** Rate limits and outages surface as `ai_unavailable`.

## Code style

- TypeScript `strict`. No `any`, no non-null assertions on values that can really be missing, no `@ts-ignore`.
- ES modules with extensionless relative imports.
- File names are kebab-case with their layer as a suffix: `document.controller.ts`, `document.service.ts`, `document.repository.ts`, `auth.routes.ts`. React components are kebab-case `.tsx` files exporting PascalCase components.
- Functions are verbs (`listDocuments`, `claimNextJob`), booleans read as questions (`isCurrent`, `hasContent`), constants that configure behaviour are `UPPER_SNAKE_CASE`.
- Named exports only, except where Next.js requires a default export.
- Small functions with early returns. Extract a function when a block needs a name, not before.
- Validate every request body, param and query with zod, and validate model output with zod. Never trust a shape you did not create.
- Expected failures are `HttpError`s thrown from services; the error handler turns them into `ApiErrorBody`. Unexpected errors are logged by kind only and answered with 500 `internal`.
- No dead code, no commented-out code, no `TODO`s, no unused exports, no speculative abstractions or options nobody uses.
- Do not add a dependency without a clear need. No LangChain, LlamaIndex or other RAG framework: retrieval and citation logic is the product and stays readable in this repository.

### Comments

Code should explain itself through names. Do not write comments that restate the code, narrate steps, or document parameters and return values the types already show. No file headers, no section banners, no JSDoc on ordinary functions.

A comment is allowed only for something a reader would otherwise get wrong: a security or concurrency reason, a deliberate deviation that looks like a bug, or a quirk of an external system. One line, and say why, not what.

## Tests

- Vitest with supertest, against a real PostgreSQL database and the fake AI provider. `test/global-setup.ts` wipes `TEST_DATABASE_URL` (its name must contain `test`) and applies the real migrations.
- Every behaviour behind an invariant has a test: cross-user access returns 404, row-level security alone hides other users' rows, a new version stops the old one being answered, delete removes every row and redacts answers, uncited sentences never reach the user.
- Tests create their own users and data and never assume an empty database.
- Seed data through the Prisma client; use raw SQL only for what the model API cannot write (embeddings, database-clock values) and for the row-level-security checks.
- A bug fix comes with a test that fails without it.

## Web

- Client components fetch `/api/*` through `src/lib/api.ts`, which sends the CSRF header on every non-GET request. Never call the API's own origin.
- Use the types from `@grounded/shared`; never redeclare them.
- Model output, summaries, suggested questions, titles and quotes render as plain text. Parsed page text renders through `react-markdown` with `remark-gfm`, without `rehype-raw`, with images and links unwrapped to text. Never `dangerouslySetInnerHTML`, and never put a document- or model-derived string into `href` or `src`.
- Tailwind utility classes with the design tokens in `globals.css`. No inline style objects except for computed values.

## Libraries newer than most training data

Next 16 (`params` and `cookies()` are async; `middleware.ts` is now `proxy.ts`), Express 5 (named wildcards; async errors reach the error handler), Tailwind 4 (`@import "tailwindcss"`, no JS config), zod 4, Prisma 7 (generated client in `src/generated/prisma`, driver adapter required, `prisma.config.ts`), `@google/genai` 3. When unsure of an API, read the package's types in `node_modules` instead of guessing.

## Done means

- `pnpm typecheck` and `pnpm test` pass.
- Every invariant above still holds, and new behaviour has tests.
- No new comments that the rules above do not allow.
- If an AI tool produced a real mistake that you caught, add an entry to `docs/AI_NOTES.md` saying what it produced, why it was wrong, what caught it and the fix. Never invent entries.
