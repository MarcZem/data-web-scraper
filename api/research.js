const SOCIAL_WALL = /agree\s*&?\s*join linkedin|join linkedin|sign in to continue|log in to continue|login to view|please log in/i;
const CONTEXT_STOP = new Set("the and for with from at in on of inc llc company role und von der die das den dem des im am an bei mit fur zu zum zur aus nach uber".split(" "));
const MAX_SUMMARIES = 32;
const { createHash } = require("crypto");

function fold(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
function words(value) { return fold(value).match(/[\p{L}\p{N}]+/gu) || []; }
function matchingName(name, haystack) {
  const parts = words(name);
  if (parts.length < 2) return false;
  const body = new Set(words(haystack));
  return body.has(parts[0]) && body.has(parts[parts.length - 1]);
}
function contextMatch(context, haystack) {
  const tokens = [...new Set(words(context).filter((word) => word.length > 2 && !CONTEXT_STOP.has(word)))];
  if (!tokens.length) return { matched: false, partial: false, ratio: 0 };
  const body = new Set(words(haystack));
  const count = tokens.filter((word) => body.has(word)).length;
  return { matched: count >= Math.min(2, tokens.length), partial: count > 0, ratio: count / tokens.length };
}
function sanitize(value) {
  return String(value || "")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[E-Mail ausgeblendet]")
    .replace(/(?<!\d)(?:\+\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-](?:\d[\s.-]?){6,10}\d(?!\d)/g, "[Telefonnummer ausgeblendet]")
    .replace(/\b\d{1,5}\s+[\p{L}][\p{L} .'-]{1,35}\s(?:Street|St\.|Road|Rd\.|Straße|Strasse|Weg|Allee)\b/giu, "[Adresse ausgeblendet]")
    .replace(/\b[\p{L}][\p{L} .'-]{1,35}\s(?:Straße|Strasse|Weg|Allee)\s+\d{1,5}\b/giu, "[Adresse ausgeblendet]")
    .replace(/\s+/g, " ").trim();
}
function fallbackSummary(highlights, fullText, name) {
  const raw = [...(Array.isArray(highlights) ? highlights : []), fullText || ""].join(" ");
  const clean = sanitize(raw.replace(/[#*_|>]/g, " "));
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 45);
  return sentences.slice(0, 2).join(" ").slice(0, 620) || "Öffentliche Quelle mit Namensbezug zu " + name + "; bitte Originalseite prüfen.";
}
function canonicalUrl(value) {
  try { const url = new URL(value); url.hash = ""; url.search = ""; return url.href.replace(/\/$/, ""); }
  catch { return ""; }
}
function searchPlan(name, context, focus) {
  const quoted = '"' + name.replace(/["\\]/g, " ").trim() + '"';
  const anchor = [quoted, context, focus].filter(Boolean).join(" ");
  return [
    { channel: "Personenprofile", query: anchor + " official biography profile current role", category: "people", numResults: 8 },
    { channel: "Persönliche Websites", query: anchor + " personal website about biography projects", category: "personal site", numResults: 4 },
    { channel: "LinkedIn", query: anchor + " public profile and posts", includeDomains: ["linkedin.com"], numResults: 4 },
    { channel: "Instagram, Facebook, TikTok & Threads", query: anchor + " publicly shared posts interests", includeDomains: ["instagram.com", "facebook.com", "tiktok.com", "threads.net"], numResults: 4 },
    { channel: "X, Bluesky & Mastodon", query: anchor + " public posts profile", includeDomains: ["x.com", "twitter.com", "bsky.app"], numResults: 4 },
    { channel: "YouTube & Video", query: anchor + " public interview talk videos", includeDomains: ["youtube.com", "youtu.be", "vimeo.com"], numResults: 4 },
    { channel: "Podcasts", query: anchor + " podcast interview episode", includeDomains: ["spotify.com", "podcasts.apple.com", "podbean.com", "buzzsprout.com"], numResults: 4 },
    { channel: "News & Interviews", query: anchor + " interview news article public statements", category: "news", numResults: 4 },
    { channel: "Fachbeiträge & Veröffentlichungen", query: anchor + " articles publications research writing", category: "publication", numResults: 4 },
    { channel: "Reddit & öffentliche Foren", query: anchor + " public discussions posts", includeDomains: ["reddit.com", "news.ycombinator.com", "medium.com", "substack.com"], numResults: 4 },
    { channel: "GitHub & öffentliche Projekte", query: anchor + " public projects repositories", includeDomains: ["github.com"], numResults: 4 },
    { channel: "Mastodon & offene Webquellen", query: anchor + " Mastodon public profile posts events talks", numResults: 4 },
  ];
}
function followupSearchPlan(name, context) {
  if (!context) return [];
  const quotedName = '"' + name.replace(/["\\]/g, " ").trim() + '"';
  const quotedContext = '"' + context.replace(/["\\]/g, " ").trim() + '"';
  // Only spend extra searches when the broad pass could not find a direct profile.
  // The short exact-name query catches profiles whose indexed snippet omits school/company.
  return [
    { channel: "LinkedIn", query: quotedName + " " + quotedContext + " profile", includeDomains: ["linkedin.com"], numResults: 8, followup: true },
    { channel: "LinkedIn", query: quotedName + " public profile education experience", includeDomains: ["linkedin.com"], numResults: 6, followup: true },
    { channel: "Personenprofile", query: quotedName + " " + quotedContext + " profile biography", category: "people", numResults: 6, followup: true },
  ];
}

async function exaSearch(plan, name, context) {
  let response;
  for (let attempt = 0; attempt < 3; attempt++) {
    response = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "x-api-key": process.env.EXA_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: plan.query,
        type: "auto",
        category: plan.category,
        includeDomains: plan.includeDomains,
        numResults: plan.numResults,
        contents: { highlights: true, text: { maxCharacters: 1800 } },
        objective: "Find sources about the exact person named " + name + ". Use this disambiguating context: " + (context || "none provided") + ". Prefer pages containing both first and last name together with this context. " + (plan.followup ? "Do not discard a direct profile merely because the search snippet omits the context; return it for page-level verification. " : "") + "Exclude namesakes and unrelated mentions. Prioritize direct profiles, first-person public content, original interviews, and primary sources.",
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (response.status !== 429 || attempt === 2) break;
    await new Promise((resolve) => setTimeout(resolve, 900 * (attempt + 1)));
  }
  if (!response.ok) throw new Error("search_" + response.status);
  const data = await response.json();
  return (data.results || []).map((item) => {
    const url = canonicalUrl(item.url);
    const excerptRaw = (Array.isArray(item.highlights) ? item.highlights.join(" ") : "") || item.text || "";
    const searchable = [item.title, item.author, url, excerptRaw, item.text].join(" ");
    if (!url || !excerptRaw || SOCIAL_WALL.test(searchable) || !matchingName(name, searchable)) return null;
    const ctx = contextMatch(context, searchable);
    const directSubjectMatch = matchingName(name, [item.title, item.author, url].join(" "));
    return {
      id: createHash("sha1").update(url).digest("hex").slice(0, 12),
      title: String(item.title || new URL(url).hostname).slice(0, 240),
      url,
      domain: new URL(url).hostname.replace(/^www\./, ""),
      publishedDate: item.publishedDate || null,
      excerpt: sanitize(excerptRaw).slice(0, 1100),
      summary: "",
      channel: plan.channel,
      contextMatch: ctx.matched,
      contextPartial: ctx.partial,
      contextRatio: ctx.ratio,
      directSubjectMatch,
      contextVerified: ctx.matched,
      contextUnverified: false,
      author: String(item.author || "").slice(0, 160),
      _rank: Number(item.score || 0),
      _text: item.text || "",
    };
  }).filter(Boolean);
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

async function summarizeSources(sources, name, context, focus) {
  if (!sources.length) return;
  const urls = sources.map((source) => source.url);
  const task = "Write a concise 1-2 sentence summary for each page about " + name + ". " +
    (context ? "Only treat it as the intended person when it supports this context: " + context + "." : "The identity has not been disambiguated with extra context.") +
    " Keep only explicit facts useful for preparing a respectful interview, including publicly stated interests, projects, writing, talks, and work. " +
    (focus ? "Give extra weight to relevance for: " + focus + "." : "") +
    " A source may profile the person or only mention them; summarize that distinction plainly and do not present a mention as their own profile. Do not infer personality or repeat personal contact details, home addresses, health, family, or other sensitive private information. If the page does not clearly refer to this person, say so plainly.";
  try {
    const response = await fetch("https://api.exa.ai/contents", {
      method: "POST",
      headers: { "x-api-key": process.env.EXA_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ urls, summary: { query: task } }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) return;
    const data = await response.json();
    const summaries = new Map((data.results || []).map((item) => [canonicalUrl(item.url), sanitize(item.summary || "")]));
    for (const source of sources) source.summary = summaries.get(source.url) || "";
  } catch { /* use grounded excerpts as fallback */ }
  for (const source of sources) {
    if (!source.summary) source.summary = fallbackSummary([source.excerpt], source._text, name);
    if (context) {
      const pageMatch = contextMatch(context, [source.excerpt, source.summary].join(" "));
      source.contextMatch = pageMatch.matched;
      source.contextPartial = pageMatch.partial;
      source.contextRatio = Math.max(source.contextRatio, pageMatch.ratio);
      source.contextVerified = pageMatch.matched;
      source.contextUnverified = !pageMatch.partial;
    }
    delete source._text;
    delete source._rank;
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") return res.status(405).json({ error: "Nur POST ist erlaubt." });
  if (!process.env.EXA_API_KEY) return res.status(503).json({ error: "Websuche ist noch nicht konfiguriert. EXA_API_KEY fehlt in den Vercel-Umgebungsvariablen." });
  const { name, context = "", focus = "" } = req.body || {};
  if (typeof name !== "string" || name.trim().length > 120 || words(name).length < 2) {
    return res.status(400).json({ error: "Bitte Vor- und Nachnamen eingeben (z. B. Alex Beispiel)." });
  }
  const cleanName = name.trim().replace(/\s+/g, " ");
  const safeContext = typeof context === "string" ? context.trim().slice(0, 180) : "";
  const safeFocus = typeof focus === "string" ? focus.trim().slice(0, 180) : "";
  const plan = searchPlan(cleanName, safeContext, safeFocus);
  try {
    let searchedPlan = plan;
    const batches = await mapWithConcurrency(plan, 5, (item) => exaSearch(item, cleanName, safeContext));
    let candidates = [...new Map(batches.flat().map((source) => [source.url, source])).values()];
    if (safeContext && !candidates.some((source) => source.directSubjectMatch && source.domain === "linkedin.com")) {
      const followups = followupSearchPlan(cleanName, safeContext);
      const extra = await mapWithConcurrency(followups, 3, (item) => exaSearch(item, cleanName, safeContext));
      searchedPlan = [...plan, ...followups];
      candidates = [...new Map([...candidates, ...extra.flat()].map((source) => [source.url, source])).values()];
    }
    const matchingContext = safeContext ? candidates.filter((source) =>
      source.contextPartial || (source.directSubjectMatch && ["LinkedIn", "Personenprofile", "Persönliche Websites"].includes(source.channel))
    ) : candidates;
    const sources = matchingContext
      .sort((a, b) => Number(b.contextMatch) - Number(a.contextMatch) || Number(b.directSubjectMatch) - Number(a.directSubjectMatch) || b.contextRatio - a.contextRatio || b._rank - a._rank)
      .slice(0, MAX_SUMMARIES);
    await summarizeSources(sources, cleanName, safeContext, safeFocus);
    const domains = new Set(sources.map((source) => source.domain));
    const directSources = sources.filter((source) => source.directSubjectMatch);
    const confirmedDirectSources = directSources.filter((source) => source.contextVerified);
    const directDomains = new Set(confirmedDirectSources.map((source) => source.domain));
    const contextSources = sources.filter((source) => source.contextVerified);
    const contextDomains = new Set(contextSources.map((source) => source.domain));
    const status = !safeContext ? (sources.length >= 12 && domains.size >= 7 ? "ambiguous" : "context_missing")
      : confirmedDirectSources.length >= 3 && directDomains.size >= 2 ? "confirmed"
        : confirmedDirectSources.length >= 1 && contextSources.length >= 2 && contextDomains.size >= 2 ? "likely"
          : sources.length ? "partial" : candidates.length ? "context_mismatch" : "no_exact_match";
    const message = status === "confirmed" ? "Vor- und Nachname sowie der angegebene Kontext werden von mehreren direkten Profil- oder Quellenseiten gestützt."
      : status === "partial" ? "Name und Kontext passen zu einigen Treffern, aber die Quellenlage ist noch dünn. Bitte Identität anhand der Quellen prüfen."
      : status === "likely" ? "Ein direktes Profil und unabhängige öffentliche Quellen stützen den Kontext. Die Zuordnung ist sehr wahrscheinlich, aber nicht abschließend bestätigt."
      : status === "context_mismatch" ? "Es gibt Treffer mit genau diesem Namen, aber sie stützen den angegebenen Kontext nicht. Die Treffer werden deshalb ausgeblendet."
      : status === "no_exact_match" ? "Keine Quelle bestätigt Vor- und Nachnamen gemeinsam. Bitte Schreibweise und Kontext prüfen."
      : status === "ambiguous" ? "Viele Personen-Treffer passen zum Namen. Ohne Unternehmen, Stadt oder Rolle lässt sich die richtige Person nicht zuverlässig auswählen."
      : "Vor- und Nachname passen, aber ohne Unternehmen, Stadt oder Rolle ist die Person noch nicht disambiguiert.";
    return res.status(200).json({
      name: cleanName,
      context: safeContext,
      focus: safeFocus,
      identity: { status, message, exactNameMatches: candidates.length, contextMatched: contextSources.length, directMatches: directSources.length, directContextMatches: confirmedDirectSources.length, mentionOnly: sources.length - directSources.length, unverifiedDirectProfiles: directSources.filter((source) => source.contextUnverified).length, domainsChecked: domains.size, contextRequired: !safeContext && (status === "ambiguous" || candidates.length > 0) },
      channels: [...new Set(searchedPlan.map((item) => item.channel))],
      sources,
      searchedAt: new Date().toISOString(),
    });
  } catch (error) {
    const status = String(error?.message || "").match(/^search_(\d{3})$/)?.[1];
    return res.status(502).json({ error: status === "429" ? "Die Websuche ist gerade ausgelastet. Bitte versuche es später erneut." : "Websuche fehlgeschlagen. Prüfe den API-Schlüssel und versuche es erneut." });
  }
}
