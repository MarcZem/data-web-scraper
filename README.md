# Data Web Scraper / Persona Studio

Interview research from public web sources. Enter a person's name plus optional context and interview topic; the app searches public indexed pages and returns source titles, excerpts, dates, and links.

## Scope

- Researches public web pages and public search-index results.
- Keeps source URLs next to every result so identity and claims can be checked.
- Does not log in, bypass access controls, or crawl private pages.
- Intended for interview preparation. It does not infer sensitive traits or build a psychological assessment.

The original Revel8 repository's public web retrieval idea informed this version. Its social-engineering contact, targeting, and credential-simulation code was not carried over.

## Run locally

Set `EXA_API_KEY` from your Exa account (see [Exa Search API](https://docs.exa.ai/reference/search)). Then run with Vercel's local runtime:

```sh
cp .env.example .env.local
# Put your key in .env.local
npx vercel dev
```

Open the local URL shown by Vercel. The key stays server-side and must never be placed in frontend code.

## Vercel

The project is linked to the GitHub repository `MarcZem/data-web-scraper`. Add `EXA_API_KEY` in **Project Settings → Environment Variables** for Production, Preview, and Development, then redeploy. The static UI and `/api/research` serverless function deploy together.

## Search implementation

Each request makes three Exa Search API requests with highlights and merges duplicate URLs. Search results are limited to five per query before deduplication. No fetched results are persisted by this app.
