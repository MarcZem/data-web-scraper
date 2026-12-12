const SOCIAL_WALL = /agree\s*&?\s*join linkedin|join linkedin|sign in to continue|log in to continue|login to view|please log in/i;

function cleanResult(item, channel) {
  const rawText = Array.isArray(item.highlights)
    ? item.highlights.join(" ")
    : (item.text || "");
  const text = rawText
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[E-Mail ausgeblendet]")
    .replace(/(?<!\d)(?:\+\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-](?:\d[\s.-]?){6,10}\d(?!\d)/g, "[Telefonnummer ausgeblendet]")
    .replace(/\b\d{1,5}\s+[\p{L}][\p{L} .'-]{1,35}\s(?:Street|St\.|Road|Rd\.|Straße|Strasse|Weg|Allee)\b/giu, "[Adresse ausgeblendet]")
    .replace(/\b[\p{L}][\p{L} .'-]{1,35}\s(?:Straße|Strasse|Weg|Allee)\s+\d{1,5}\b/giu, "[Adresse ausgeblendet]");
  if (!item.url || !text || SOCIAL_WALL.test(text)) return null;
  let parsed;
  try { parsed = new URL(item.url); } catch { return null; }
  if (!/^https?:$/.test(parsed.protocol)) return null;
  return {
    title: String(item.title || parsed.hostname).slice(0, 240),
    url: parsed.href,
    domain: parsed.hostname.replace(/^www\./, ""),
    publishedDate: item.publishedDate || null,
    excerpt: text.replace(/\s+/g, " ").trim().slice(0, 1200),
    channel,
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") return res.status(405).json({ error: "Nur POST ist erlaubt." });
  if (!process.env.EXA_API_KEY) return res.status(503).json({ error: "Websuche ist noch nicht konfiguriert. EXA_API_KEY fehlt in den Vercel-Umgebungsvariablen." });
  const { name, context = "", focus = "" } = req.body || {};
  if (typeof name !== "string" || name.trim().length < 2 || name.length > 120) {
    return res.status(400).json({ error: "Bitte gib einen Namen mit mindestens zwei Zeichen ein." });
  }
  const safeContext = typeof context === "string" ? context.trim().slice(0, 180) : "";
  const safeFocus = typeof focus === "string" ? focus.trim().slice(0, 180) : "";
  const subject = [name.trim(), safeContext].filter(Boolean).join(" ");
  const queries = [
    { channel: "Web & Profile", query: `${subject} public biography profile personal website` },
    { channel: "LinkedIn & berufliche Profile", query: `${subject} public LinkedIn profile and posts` },
    { channel: "Öffentliche Social Posts", query: `${subject} public posts on Instagram Facebook TikTok X Twitter Threads Bluesky Mastodon` },
    { channel: "YouTube & Podcasts", query: `${subject} YouTube videos podcast interviews talks` },
    { channel: "News, Blogs & Interviews", query: `${subject} interview article news blog public views projects` },
    { channel: "Reddit & öffentliche Foren", query: `${subject} public Reddit forum posts comments` },
    { channel: "GitHub & öffentliche Projekte", query: `${subject} GitHub public profile repositories projects` },
  ];
  try {
    const batches = await Promise.all(queries.map(async ({ channel, query }) => {
      const response = await fetch("https://api.exa.ai/search", {
        method: "POST",
        headers: { "x-api-key": process.env.EXA_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ query, type: "auto", numResults: 4, contents: { highlights: true } }),
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) throw new Error(`search_${response.status}`);
      const data = await response.json();
      return (data.results || []).map((item) => cleanResult(item, channel)).filter(Boolean);
    }));
    const seen = new Set();
    const sources = batches.flat().filter((item) => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    }).slice(0, 24);
    return res.status(200).json({ name: name.trim(), context: safeContext, focus: safeFocus, channels: queries.map((query) => query.channel), sources, searchedAt: new Date().toISOString() });
  } catch (error) {
    const message = String(error?.message || "");
    const status = message.match(/^search_(\d{3})$/)?.[1];
    return res.status(502).json({ error: status === "429" ? "Die Websuche ist gerade ausgelastet. Bitte versuche es später erneut." : "Websuche fehlgeschlagen. Prüfe den API-Schlüssel und versuche es erneut." });
  }
}
