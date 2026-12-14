const SOCIAL_WALL = /agree\s*&?\s*join linkedin|join linkedin|sign in to continue|log in to continue|login to view|please log in/i;
const CONTEXT_STOP = new Set("the and for with from at in on of inc llc company role und von der die das den dem des im am an bei mit fur zu zum zur aus nach uber".split(" "));
const MAX_SOURCES = 32;
const FIRST_PASS_SUMMARIES = 24;
const { createHash } = require("crypto");

function fold(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
function words(value) { return fold(value).match(/[\p{L}\p{N}]+/gu) || []; }
function matchingName(name, haystack) {
  const parts = words(name);
  const body = words(haystack);
  if (parts.length === 1) return body.includes(parts[0]);
  if (parts.length < 1) return false;
  const firstPositions = body.flatMap((word, index) => word === parts[0] ? [index] : []);
  return firstPositions.some((start) => body.slice(start + 1, start + 6).includes(parts[parts.length - 1]));
}
function matchingPhrase(phrase, haystack) {
  const expected = words(phrase);
  const actual = words(haystack);
  if (!expected.length) return false;
  let cursor = -1;
  for (const token of expected) {
    const next = actual.findIndex((word, index) => index > cursor && word === token);
    if (next < 0 || (cursor >= 0 && next - cursor > 3)) return false;
    cursor = next;
  }
  return true;
}
function contextMatch(context, haystack) {
  const tokens = contextTokens(context);
  if (!tokens.length) return { matched: false, partial: false, ratio: 0 };
  const body = new Set(words(haystack));
  const count = tokens.filter((word) => body.has(word)).length;
  return { matched: count >= Math.min(2, tokens.length), partial: count > 0, ratio: count / tokens.length };
}
function contextTokens(context) {
  return [...new Set(words(context).filter((word) => word.length > 2 && !CONTEXT_STOP.has(word)))];
}
function extractCandidateName(firstName, source) {
  const first = words(firstName)[0];
  const namePattern = /[\p{Lu}][\p{L}\p{M}'’.-]+\s+[\p{Lu}][\p{L}\p{M}'’.-]+/gu;
  for (const text of [source.title, source.author, source.excerpt]) {
    for (const match of String(text || "").matchAll(namePattern)) {
      const candidate = match[0].trim();
      const parts = words(candidate);
      if (parts[0] === first && parts.length >= 2 && matchingName(firstName, candidate)) return candidate;
    }
  }
  return "";
}
function buildCandidates(sources, firstName) {
  const grouped = new Map();
  for (const source of sources) {
    const fullName = extractCandidateName(firstName, source);
    const key = fullName ? "name:" + fold(fullName) + "|domain:" + source.domain : "source:" + source.url;
    const candidate = grouped.get(key) || {
      id: createHash("sha1").update(key).digest("hex").slice(0, 12),
      fullName,
      name: fullName || firstName,
      title: source.title,
      domain: source.domain,
      url: source.url,
      excerpt: source.excerpt,
      sources: [],
      contextMatch: false,
    };
    candidate.sources.push({ title: source.title, domain: source.domain, url: source.url, excerpt: source.excerpt });
    candidate.contextMatch ||= source.contextMatch;
    if (!candidate.fullName && source.excerpt.length > candidate.excerpt.length) {
      candidate.title = source.title;
      candidate.domain = source.domain;
      candidate.url = source.url;
      candidate.excerpt = source.excerpt;
    }
    grouped.set(key, candidate);
  }
  return [...grouped.values()]
    .map(({ sources, ...candidate }) => ({ ...candidate, excerpt: candidate.excerpt.slice(0, 360), sourceCount: sources.length }))
    .sort((a, b) => Number(Boolean(b.fullName)) - Number(Boolean(a.fullName)) || b.sourceCount - a.sourceCount || Number(b.contextMatch) - Number(a.contextMatch))
    .slice(0, 10);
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
  try {
    const url = new URL(value);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|trk$|ref$|source$)/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.href.replace(/\/$/, "");
  }
  catch { return ""; }
}
function registrableDomain(value) {
  const labels = new URL(value).hostname.replace(/^www\./, "").split(".");
  const compoundSuffixes = new Set(["co.uk", "org.uk", "com.au", "net.au", "co.nz", "co.jp", "com.br", "com.cn", "com.sg", "co.in"]);
  const lastTwo = labels.slice(-2).join(".");
  return labels.slice(-(compoundSuffixes.has(lastTwo) ? 3 : 2)).join(".");
}
function officialImageUrl(value, pageUrl) {
  try {
    const image = new URL(value);
    const page = new URL(pageUrl);
    if (image.protocol !== "https:") return "";
    const imageDomain = registrableDomain(image.href);
    const pageDomain = registrableDomain(page.href);
    if (imageDomain !== pageDomain && !(pageDomain === "linkedin.com" && imageDomain === "licdn.com")) return "";
    return image.href;
  } catch { return ""; }
}
function roleBasedEmail(text, sourceDomain) {
  const allowedLocalParts = new Set(["info", "contact", "press", "media", "office", "hello", "team", "communications", "sekretariat"]);
  const publicMailboxDomains = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "gmx.de", "gmx.com", "web.de"]);
  const matches = String(text || "").match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) || [];
  for (const candidate of matches) {
    const [local, host] = candidate.toLowerCase().split("@");
    if (!allowedLocalParts.has(local) || publicMailboxDomains.has(host)) continue;
    try { if (registrableDomain("https://" + host) === sourceDomain) return candidate; } catch { /* ignore malformed addresses */ }
  }
  return "";
}
function sourceScore(source) {
  const channelBoost = source.channel === "Personenprofile" || source.channel === "Persönliche Websites" ? 1.5
    : source.channel === "LinkedIn" || source.channel === "Fachbeiträge & Veröffentlichungen" ? 1.2
      : source.channel === "News & Interviews" || source.channel === "Podcasts" ? 0.8 : 0;
  const ageDays = source.publishedDate ? Math.max(0, (Date.now() - Date.parse(source.publishedDate)) / 86400000) : Infinity;
  const freshness = ageDays < 365 ? 0.5 : ageDays < 1825 ? 0.2 : 0;
  return (source.directSubjectMatch ? 3 : 0) + (source.contextMatch ? 4 : source.contextPartial ? 1 : 0) + (source.entityMatch ? 1.5 : 0) + channelBoost + freshness + (source._rank || 0);
}
function mergeSources(sources) {
  const byUrl = new Map();
  for (const source of sources) {
    const previous = byUrl.get(source.url);
    if (!previous || sourceScore(source) > sourceScore(previous)) byUrl.set(source.url, source);
  }
  return [...byUrl.values()];
}
function followupEntities(sources, name, context, limit = 2) {
  const ignored = new Set([...words(name), ...words(context), "this", "that", "the", "from", "with", "über", "eine", "einer", "der", "die", "das", "ein", "zum", "beim", "nach", "about", "public", "profile", "linkedin", "instagram", "facebook", "github"]);
  const counts = new Map();
  const singleEntity = /\b[\p{Lu}][\p{L}\d&.'’–-]{3,}(?:GmbH|AG|Stiftung|Foundation|University|Universität|Gymnasium|Institute|Institut|Inc\.?|Corp\.?|Labs?)\b/gu;
  const nameSequence = /\b[\p{Lu}][\p{L}\d&.'’–-]*(?:\s+[\p{Lu}][\p{L}\d&.'’–-]*){1,3}\b/gu;
  for (const source of sources) {
    const text = [source.title, source.summary, source.excerpt, source._text].join(" ");
    const sentences = text.split(/(?<=[.!?])\s+/);
    const found = new Set(sentences.flatMap((sentence) =>
      [...sentence.matchAll(nameSequence)].map((match) => match[0]).concat([...sentence.matchAll(singleEntity)].map((match) => match[0]))
    ));
    for (const value of found) {
      const clean = value.replace(/\s+/g, " ").trim().replace(/[.,;:!?]+$/, "");
      const tokens = words(clean);
      if (tokens.length < 2 && !/(gmbh|ag|stiftung|foundation|university|universität|gymnasium|institute|institut|inc|corp|labs?)$/i.test(clean)) continue;
      if (tokens.every((token) => ignored.has(token))) continue;
      const prior = counts.get(clean) || { value: clean, domains: new Set(), score: 0 };
      prior.domains.add(source.domain);
      prior.score += sourceScore(source);
      counts.set(clean, prior);
    }
  }
  return [...counts.values()]
    .filter((entity) => entity.score > 0)
    .sort((a, b) => b.domains.size - a.domains.size || b.score - a.score)
    .slice(0, limit)
    .map((entity) => entity.value);
}
function buildFactEvidence(sources, context) {
  const grouped = new Map();
  for (const source of sources) {
    if (context && !source.contextVerified) continue;
    const sentences = String(source.summary || "").split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      const text = sentence.trim();
      if (text.length < 45 || /does not (otherwise )?profile|not a personal profile|only a brief/i.test(text)) continue;
      const key = fold(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (!key) continue;
      const prior = grouped.get(key) || { text, sources: [], domains: new Set(), directSources: 0 };
      if (!prior.sources.some((item) => item.id === source.id)) prior.sources.push({ id: source.id, url: source.url, domain: source.domain });
      prior.domains.add(source.domain);
      if (source.directSubjectMatch) prior.directSources++;
      grouped.set(key, prior);
    }
  }
  return [...grouped.values()]
    .map((fact) => ({
      text: fact.text,
      sources: fact.sources,
      independentDomains: fact.domains.size,
      reliability: fact.domains.size >= 2 ? "corroborated" : "single-source",
      directSources: fact.directSources,
    }))
    .sort((a, b) => b.independentDomains - a.independentDomains || b.directSources - a.directSources)
    .slice(0, 12);
}
function buildPersonaProfile(sources, context) {
  const eligible = sources.filter((source) => context ? source.contextVerified : source.directSubjectMatch);
  const profileChannels = new Set(["Personenprofile", "Persönliche Websites", "LinkedIn"]);
  const workChannels = new Set(["Fachbeiträge & Veröffentlichungen", "GitHub & öffentliche Projekte", "Vertiefung", "YouTube & Video", "Podcasts"]);
  const postChannels = new Set(["Instagram, Facebook, TikTok & Threads", "X, Bluesky & Mastodon", "Reddit & öffentliche Foren", "Mastodon & offene Webquellen", "LinkedIn"]);
  const newsChannels = new Set(["News & Interviews", "Podcasts", "YouTube & Video"]);
  const careerSignal = /\b(?:19|20)\d{2}\b|\b(former|previous|worked|career|since|joined|founded|appointed|ehemals|früher|arbeitete|seit|gründete|gegründet|berufliche station|war tätig)\b/i;
  const toEntry = (source) => ({
    text: source.summary || source.excerpt,
    date: source.publishedDate ? "Quelle vom " + source.publishedDate.slice(0, 10) : "",
    domain: source.domain,
    sourceId: source.id,
    sourceUrl: source.url,
    relation: source.directSubjectMatch ? "Direkte Profilquelle" : "Öffentliche Erwähnung",
  });
  const take = (predicate, limit = 5) => eligible.filter(predicate)
    .sort((a, b) => sourceScore(b) - sourceScore(a))
    .slice(0, limit)
    .map(toEntry);
  return {
    currentActivity: take((source) => source.directSubjectMatch && profileChannels.has(source.channel), 4),
    careerHistory: take((source) => source.directSubjectMatch && profileChannels.has(source.channel) && careerSignal.test(source.summary || source.excerpt), 6),
    projectsAndWork: take((source) => workChannels.has(source.channel), 6),
    publicPosts: take((source) => postChannels.has(source.channel), 6),
    talksAndInterviews: take((source) => newsChannels.has(source.channel), 6),
  };
}
function candidateSearchPlan(name, context) {
  const quotedName = '"' + name.replace(/["\\]/g, " ").trim() + '"';
  const quotedContext = '"' + context.replace(/["\\]/g, " ").trim() + '"';
  const anchor = quotedName + " " + quotedContext;
  return [
    { channel: "Personenprofile", query: anchor + " public profile biography person", category: "people", numResults: 12, candidateDiscovery: true },
    { channel: "LinkedIn", query: anchor + " public profile", includeDomains: ["linkedin.com"], numResults: 8, candidateDiscovery: true },
  ];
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
function followupSearchPlan(name, context, entities = [], needsLinkedIn = true) {
  const quotedName = '"' + name.replace(/["\\]/g, " ").trim() + '"';
  const quotedContext = context ? ' "' + context.replace(/["\\]/g, " ").trim() + '"' : "";
  const plan = [];
  if (needsLinkedIn && context) {
    plan.push(
      { channel: "LinkedIn", query: quotedName + quotedContext + " profile", includeDomains: ["linkedin.com"], numResults: 8, followup: true },
      { channel: "LinkedIn", query: quotedName + " public profile education experience", includeDomains: ["linkedin.com"], numResults: 6, followup: true },
    );
  }
  const remaining = Math.max(0, 4 - plan.length);
  for (const entity of entities.slice(0, remaining)) {
    plan.push({ channel: "Vertiefung", entity, query: quotedName + ' "' + entity.replace(/["\\]/g, " ") + '" projects events talks interview', numResults: 5, followup: true });
  }
  return plan;
}

async function exaSearch(plan, name, context) {
  const searchObjective = plan.candidateDiscovery
    ? "Find public profile and people sources that contain the exact first name " + name + " and support this identity context: " + context + ". Return plausible namesakes as separate sources; do not choose or merge a person."
    : "Find sources about the exact person named " + name + ". Use this disambiguating context: " + (context || "none provided") + ". Prefer pages containing both first and last name together with this context. " + (plan.followup ? "Do not discard a direct profile merely because the search snippet omits the context; return it for page-level verification. " : "") + "Exclude namesakes and unrelated mentions. Prioritize direct profiles, first-person public content, original interviews, and primary sources.";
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
        objective: searchObjective,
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
    const searchableParts = [item.title, item.author, url, excerptRaw, item.text].filter(Boolean);
    const searchable = searchableParts.join(" ");
    const nameMatched = searchableParts.some((part) => matchingName(name, part));
    if (!url || !excerptRaw || SOCIAL_WALL.test(searchable) || !nameMatched) return null;
    const ctx = contextMatch(context, searchable);
    if (words(name).length === 1 && !ctx.matched) return null;
    const directSubjectMatch = [item.title, item.author, url].some((part) => matchingName(name, part));
    return {
      id: createHash("sha1").update(url).digest("hex").slice(0, 12),
      title: String(item.title || new URL(url).hostname).slice(0, 240),
      url,
      domain: registrableDomain(url),
      publishedDate: item.publishedDate || null,
      excerpt: sanitize(excerptRaw).slice(0, 1100),
      summary: "",
      channel: plan.channel,
      contextMatch: ctx.matched,
      contextPartial: ctx.partial,
      contextRatio: ctx.ratio,
      directSubjectMatch,
      followupEntity: plan.entity || "",
      entityMatch: Boolean(plan.entity && matchingPhrase(plan.entity, searchable)),
      imageUrl: item.image ? officialImageUrl(item.image, url) : "",
      _workContactCandidate: directSubjectMatch && ["Personenprofile", "Persönliche Websites", "LinkedIn"].includes(plan.channel)
        ? roleBasedEmail(searchable, registrableDomain(url)) : "",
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
  const task = "Write in clear German, using 1-2 concise sentences about " + name + ". Each sentence should state one concrete, source-supported fact; preserve dates and distinguish current from past information. Avoid generic filler and do not translate official project or organization names. " +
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
      if (!pageMatch.matched) source.imageUrl = "";
      source.publicWorkContact = pageMatch.matched ? source._workContactCandidate : "";
    } else {
      source.imageUrl = "";
    }
    delete source._workContactCandidate;
    delete source._text;
    delete source._rank;
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") return res.status(405).json({ error: "Nur POST ist erlaubt." });
  const { name, context = "", focus = "" } = req.body || {};
  if (typeof name !== "string" || name.trim().length > 120 || words(name).length < 1) {
    return res.status(400).json({ error: "Bitte mindestens einen Vornamen eingeben." });
  }
  const cleanName = name.trim().replace(/\s+/g, " ");
  const safeContext = typeof context === "string" ? context.trim().slice(0, 180) : "";
  const safeFocus = typeof focus === "string" ? focus.trim().slice(0, 180) : "";
  const firstNameOnly = words(cleanName).length === 1;
  if (firstNameOnly && contextTokens(safeContext).length < 1) {
    return res.status(400).json({ error: "Bei einer Suche nur mit Vornamen ist ein Identitätshinweis erforderlich, zum Beispiel Unternehmen, Schule, Stadt oder Rolle." });
  }
  if (!process.env.EXA_API_KEY) return res.status(503).json({ error: "Websuche ist noch nicht konfiguriert. EXA_API_KEY fehlt in den Vercel-Umgebungsvariablen." });
  if (firstNameOnly) {
    const candidatePlan = candidateSearchPlan(cleanName, safeContext);
    let failedQueries = 0;
    const batches = await mapWithConcurrency(candidatePlan, 2, async (item) => {
      try { return await exaSearch(item, cleanName, safeContext); }
      catch { failedQueries++; return []; }
    });
    if (failedQueries === candidatePlan.length) return res.status(502).json({ error: "Die Websuche ist gerade nicht erreichbar. Bitte versuche es später erneut." });
    const candidates = buildCandidates(mergeSources(batches.flat()), cleanName);
    return res.status(200).json({
      mode: "candidates",
      name: cleanName,
      context: safeContext,
      identity: {
        status: candidates.length ? "ambiguous" : "no_exact_match",
        message: candidates.length
          ? "Mehrere Treffer passen zum Vornamen und Kontext. Wähle die gesuchte Person aus; erst danach wird ihr Briefing erstellt."
          : "Keine passenden Profile mit diesem Vornamen und Kontext gefunden. Prüfe den Hinweis oder ergänze einen weiteren Begriff.",
        contextRequired: true,
      },
      candidates,
    });
  }
  const plan = searchPlan(cleanName, safeContext, safeFocus);
  try {
    let searchedPlan = plan;
    let failedQueries = 0;
    const runQueries = (items, concurrency) => mapWithConcurrency(items, concurrency, async (item) => {
      try { return await exaSearch(item, cleanName, safeContext); }
      catch { failedQueries++; return []; }
    });
    const batches = await runQueries(plan, 5);
    let candidates = mergeSources(batches.flat());
    if (failedQueries === plan.length) return res.status(502).json({ error: "Die Websuche ist gerade nicht erreichbar. Bitte versuche es später erneut." });
    const matchingContext = safeContext ? candidates.filter((source) =>
      source.contextPartial || (source.directSubjectMatch && ["LinkedIn", "Personenprofile", "Persönliche Websites"].includes(source.channel))
    ) : candidates;
    const firstPass = matchingContext.sort((a, b) => sourceScore(b) - sourceScore(a)).slice(0, FIRST_PASS_SUMMARIES);

    // Second hop: follow concrete entities in first-hop excerpts, then summarize all selected pages once.
    const needsLinkedIn = safeContext && !candidates.some((source) => source.directSubjectMatch && source.domain === "linkedin.com");
    const entities = safeContext ? followupEntities(firstPass, cleanName, safeContext, 4) : [];
    const followups = followupSearchPlan(cleanName, safeContext, entities, needsLinkedIn);
    if (followups.length) {
      const extra = await runQueries(followups, 3);
      searchedPlan = [...plan, ...followups];
      candidates = mergeSources([...candidates, ...extra.flat()]);
    }
    const firstUrls = new Set(firstPass.map((source) => source.url));
    const secondPass = candidates.filter((source) =>
      !firstUrls.has(source.url) && (source.contextPartial || source.entityMatch || (source.directSubjectMatch && ["LinkedIn", "Personenprofile", "Persönliche Websites", "Vertiefung"].includes(source.channel)))
    ).sort((a, b) => sourceScore(b) - sourceScore(a)).slice(0, Math.max(0, MAX_SOURCES - firstPass.length));
    const sources = mergeSources([...firstPass, ...secondPass]).sort((a, b) => sourceScore(b) - sourceScore(a)).slice(0, MAX_SOURCES);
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
    const portraitSource = ["confirmed", "likely"].includes(status)
      ? sources.find((source) => source.directSubjectMatch && source.contextVerified && source.imageUrl && ["LinkedIn", "Personenprofile", "Persönliche Websites"].includes(source.channel))
      : null;
    const publicContacts = sources.filter((source) => source.publicWorkContact && source.contextVerified)
      .map((source) => ({ email: source.publicWorkContact, label: "Öffentliche berufliche Kontaktstelle", domain: source.domain, sourceId: source.id, url: source.url }));
    return res.status(200).json({
      name: cleanName,
      context: safeContext,
      focus: safeFocus,
      identity: { status, message, exactNameMatches: candidates.length, contextMatched: contextSources.length, directMatches: directSources.length, directContextMatches: confirmedDirectSources.length, mentionOnly: sources.length - directSources.length, unverifiedDirectProfiles: directSources.filter((source) => source.contextUnverified).length, domainsChecked: domains.size, contextRequired: !safeContext && (status === "ambiguous" || candidates.length > 0) },
      channels: [...new Set(searchedPlan.map((item) => item.channel))],
      sources,
      facts: buildFactEvidence(sources, safeContext),
      persona: buildPersonaProfile(sources, safeContext),
      profileAssets: {
        portrait: portraitSource ? { url: portraitSource.imageUrl, sourceId: portraitSource.id, sourceUrl: portraitSource.url, label: "Bild auf der zugeordneten Profilseite" } : null,
        professionalContacts: publicContacts,
      },
      searchedAt: new Date().toISOString(),
    });
  } catch (error) {
    const status = String(error?.message || "").match(/^search_(\d{3})$/)?.[1];
    return res.status(502).json({ error: status === "429" ? "Die Websuche ist gerade ausgelastet. Bitte versuche es später erneut." : "Websuche fehlgeschlagen. Prüfe den API-Schlüssel und versuche es erneut." });
  }
}

module.exports._internals = {
  matchingName,
  matchingPhrase,
  contextMatch,
  canonicalUrl,
  registrableDomain,
  sourceScore,
  mergeSources,
  followupEntities,
  followupSearchPlan,
  buildFactEvidence,
  buildPersonaProfile,
  officialImageUrl,
  roleBasedEmail,
};
