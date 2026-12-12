# Data Web Scraper / Persona Studio

An interview-research briefing tool. Enter a person's full name and an optional identifying context; the app searches public web sources, verifies first/last-name and context matches, and returns concise source summaries with links.

## Public channels searched

Each run fans out to twelve focused Exa searches, covering people profiles, personal websites, LinkedIn, public Instagram/Facebook/TikTok/Threads/X/Bluesky/Mastodon pages, YouTube/video, podcasts, news/interviews, publications, Reddit/forums, and GitHub/projects. Search coverage depends on what Exa has indexed. Results are ranked by ordered full-name proximity, context evidence, direct profile signals, source type, and freshness, then deduplicated by canonical URL and registrable domain.

The first and last name must occur close together and in order within one source field. If context is provided, sources need evidence for it or must be direct profiles surfaced by a focused follow-up; profiles without visible context are clearly marked. A second hop follows organizations and projects found in strong first-hop evidence, with at most four additional searches. Summaries are grounded in the page excerpts; repeated identical facts are linked to each supporting source and marked corroborated only across independent domains.

The result includes a concise profile assembled from cited source summaries: current activity, explicit career-history statements, projects and publications, public posts/topics, and talks/interviews. Every entry links to its source and retains its date when available. It does not infer a complete CV from missing or ambiguous records.

Pages behind logins or access controls are not opened or bypassed. The tool does not infer sensitive traits or build a psychological assessment.

When a context-matched public profile exposes an image on its own domain (or LinkedIn's image CDN), the briefing can show that image with a link back to the profile. It may also show role-based organizational mailboxes such as `press@` or `info@` when the address is published on a directly matched profile page and uses that organization's domain. It does not collect dates of birth, personal email addresses, phone numbers, or residential addresses.

## Local checks

Run the deterministic mocked search and ranking checks without using Exa credits:

```sh
node --test
```

## Run locally

Set `EXA_API_KEY` from your Exa account and run the Vercel development server:

```sh
cp .env.example .env.local
# Put your key in .env.local
npx vercel dev
```

Open the local URL shown by Vercel. The API key remains server-side and must not be put into frontend code.

## Vercel

The GitHub repository is `MarcZem/data-web-scraper`. Set `EXA_API_KEY` under Project Settings → Environment Variables for Production, Preview, and Development. The static UI and `/api/research` serverless function deploy together.

Each run makes twelve initial Exa Search requests and makes at most four conditional follow-ups. It requests page summaries for up to 32 relevant pages. Local tests replace `fetch` with fixtures and make no Exa requests. Actual hosted usage depends on the returned results and Exa's current pricing. The app does not persist research results.
