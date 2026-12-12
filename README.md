# Data Web Scraper / Persona Studio

An interview-research briefing tool. Enter a person's full name and an optional identifying context; the app searches public web sources, verifies first/last-name and context matches, and returns concise source summaries with links.

## Public channels searched

Each run fans out to twelve focused Exa searches, covering people profiles, personal websites, LinkedIn, public Instagram/Facebook/TikTok/Threads/X/Bluesky/Mastodon pages, YouTube/video, podcasts, news/interviews, publications, Reddit/forums, and GitHub/projects. Search coverage depends on what Exa has indexed.

Exact first/last-name matches are required. If context is provided, a source must also support at least one or two distinctive context terms to appear in the results. Without context, matches are marked unverified; common names should include a company, city, or role. Source summaries are generated for relevant pages and every summary links to its source.

Pages behind logins or access controls are not opened or bypassed. The tool does not infer sensitive traits or build a psychological assessment.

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

Each run makes twelve Exa Search requests and requests summaries for up to 32 identity-matched pages. Actual usage depends on returned results and Exa's current pricing. The app does not persist research results.
