# Data Web Scraper / Persona Studio

An interview-research briefing tool. Enter a person's name and optional identifying context; the app searches publicly indexed sources and shows excerpts with direct source links.

## Public channels searched

One request fans out to seven focused Exa web searches, covering:

- General web profiles and personal websites
- Public LinkedIn profiles and posts
- Publicly indexed Instagram, Facebook, TikTok, X/Twitter, Threads, Bluesky, and Mastodon posts
- YouTube videos, podcasts, and talks
- News, blogs, articles, and interviews
- Reddit and public forums
- GitHub profiles, repositories, and projects

Search coverage depends on what the provider has indexed. Pages behind logins or access controls are not opened or bypassed. Sources and excerpts are shown so the user can verify identity and context. This is a research aid, not a complete record of a person.

## Scope

The original Revel8 public-web retrieval pattern informed this version. Its social-engineering contact, targeting, and credential-simulation code was not carried over. This app is for interview preparation and summarizes public information people or publishers have shared. It does not collect private contact or home details, infer sensitive traits, assess personality, or store research results.

## Run locally

Set `EXA_API_KEY` from your Exa account (see [Exa Search API](https://docs.exa.ai/reference/search)) and run the Vercel development server:

```sh
cp .env.example .env.local
# Put your key in .env.local
npx vercel dev
```

Open the local URL shown by Vercel. The API key remains server-side and must not be put into frontend code.

## Vercel

The GitHub repository is `MarcZem/data-web-scraper`. Add `EXA_API_KEY` in **Project Settings → Environment Variables** for Production, Preview, and Development, then redeploy. The static UI and `/api/research` serverless function deploy together.

Each research run submits seven focused queries and returns up to four results per query before deduplication (maximum 24 unique results). Provider pricing and indexing limits apply. The app does not persist results.
