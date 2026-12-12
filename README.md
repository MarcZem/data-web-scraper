# Persona Studio

A small, privacy-first professional profile builder. It creates a source-backed profile draft from text the user provides, for their own profile or a profile created with the subject's consent.

## What it does

- Accepts user-entered name, optional role, professional text, and optional source links.
- Produces a concise draft with source references, entirely in the browser.
- Includes a synthetic sample profile for a quick walkthrough.

## Data and scope

Persona Studio does not search by name, scrape LinkedIn or other social networks, fetch URLs, correlate identities, infer sensitive traits, or send/store submitted data. Links are displayed as citations only. The profile is a writing aid, not a personality assessment.

## Run locally

Open `public/index.html` in a browser, or run a static server:

```sh
python3 -m http.server 8000 --directory public
```

Then visit `http://localhost:8000`.

## Deploy

This is a static site and deploys directly to Vercel. Import the GitHub repository in Vercel; no build command or environment variables are required. `vercel.json` adds basic browser security headers.

## License

Add a license before redistributing.
