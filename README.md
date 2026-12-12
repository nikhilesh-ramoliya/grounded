# Grounded

Upload your own documents and ask questions about them. An answer appears only when every sentence is backed by lines copied from your current documents. Otherwise the app says "not found".

## Run it

You need Docker and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
cp .env.example .env     # then set GEMINI_API_KEY
docker compose up --build
```

Open http://localhost:3000. If that port is taken, run `WEB_PORT=3100 docker compose up --build` and open http://localhost:3100.

Without Docker, you need Node 22, pnpm 9 and PostgreSQL 17 with pgvector. Run `pnpm install`, set `GEMINI_API_KEY` and `DATABASE_URL` in `.env`, then run `pnpm dev`.

To run the tests, use `TEST_DATABASE_URL=postgres://…/grounded_test pnpm test`. The database name must contain `test`, because the tests wipe it. The tests use a fake AI provider, so they use no quota.

`render.yaml` runs both apps as one free Render web service, with a Neon database. The free plan sleeps after 15 minutes without traffic, so the first visit can take about a minute.

## How it works

Browser → Next.js → `/api` → Express API → Postgres (with pgvector) and Gemini.

- Upload: a file with the same name as an existing document asks whether it is a new version. A new version takes effect at once, so answers stop coming from the old one.
- Ingestion: prose pages use the PDF's text layer. Table and scanned pages go to Gemini for transcription. For a table page, the numbers in the transcription must match the text layer. If they don't, the page falls back to the text layer and gets a warning.
- Answering: search covers only current, ready versions. Gemini returns sentences that cite line ids. The server drops any sentence without a valid citation, then shows quotes it copied from the stored text.
- Privacy: every query on your data runs as a restricted Postgres role with row-level security. Another user's resources return 404.
- Delete: one transaction removes the file, text and search index, and blanks every answer that quoted the document.

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Key decisions

- The model cites and the server quotes. The model picks line ids and never writes evidence. The cost is more "not found" answers, which is the right failure for decisions based on these answers.
- Answers do not stream. Each sentence is checked before anything is shown.
- One Postgres database holds the data, vectors, full-text search and job queue. A delete or a version change is then one transaction.
- Row-level security is a second check. A missed filter returns nothing rather than someone else's data.
- Document text is data. It never enters the system instruction, the model has no tools, and output renders as plain text.
- Gemini, not a local model. I started with Ollama. Local models were slow, and their output wasn't good enough for this task. Gemini's free tier leaves room to test the app properly, so the app uses it. The model sits behind one interface in `ai/`, so a different provider is added there rather than spread through the code.

## Not built

- Other formats, such as DOCX and XLSX, and highlighting on the rendered PDF.
- Sharing, teams, OAuth and password reset. Each one would widen who can see a document.
- Reranking and multi-step retrieval. Measure where retrieval misses first.

## Biggest risks

- A citation can be real and still misstate a fact. Verification checks that a sentence cites real lines, not that it reads them correctly. The quote is one click away so users can check.
- Scanned pages are transcribed with nothing to check the numbers against.
- Document text goes to Google. On the free tier, Google may use submitted content, so a real launch needs a paid tier or a contract with no data retention.
- Prompt injection can push the model to refuse or to cite misleadingly. It cannot run tools or change how output renders.

## AI setup

Built with Claude Code. [AGENT.md](AGENT.md), which `CLAUDE.md` imports, holds the rules for every change. The tests pin the server-side invariants.

**Where the AI was wrong:** the code that re-checks an answer's sources locked rows in the opposite order from delete. When both ran at once, Postgres raised `40P01 deadlock detected`. The tests passed because none ran them together. An independent review caught it, and a new test reproduced the deadlock before the fix.
