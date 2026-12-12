const SOCIAL_WALL = /agree\s*&?\s*join linkedin|join linkedin|sign in to continue|log in to continue|login to view|please log in/i;

function cleanResult(item, topic) {
  const text = Array.isArray(item.highlights)
    ? item.highlights.join(" ")
    : (item.text || "");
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
    topic,
  };
}

export default async function handler(req, res) {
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
    { topic: "Profil & öffentliche Auftritte", query: `${subject} biography profile public interviews talks podcast` },
    { topic: "Projekte, Beiträge & Interessen", query: `${subject} projects writing publications public interests community` },
    { topic: safeFocus ? `Zum Gesprächsthema: ${safeFocus}` : "Weitere öffentliche Hinweise", query: `${subject} ${safeFocus || "articles events projects public posts"}` },
  ];
  try {
    const batches = await Promise.all(queries.map(async ({ topic, query }) => {
      const response = await fetch("https://api.exa.ai/search", {
        method: "POST",
        headers: { "x-api-key": process.env.EXA_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ query, type: "auto", numResults: 5, contents: { highlights: true } }),
        signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) throw new Error(`search_${response.status}`);
      const data = await response.json();
      return (data.results || []).map((item) => cleanResult(item, topic)).filter(Boolean);
    }));
    const seen = new Set();
    const sources = batches.flat().filter((item) => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    }).slice(0, 12);
    return res.status(200).json({ name: name.trim(), context: safeContext, focus: safeFocus, sources, searchedAt: new Date().toISOString() });
  } catch (error) {
    const message = String(error?.message || "");
    const status = message.match(/^search_(\d{3})$/)?.[1];
    return res.status(502).json({ error: status === "429" ? "Die Websuche ist gerade ausgelastet. Bitte versuche es später erneut." : "Websuche fehlgeschlagen. Prüfe den API-Schlüssel und versuche es erneut." });
  }
}
