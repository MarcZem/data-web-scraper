const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/research");
const {
  matchingName,
  contextMatch,
  canonicalUrl,
  registrableDomain,
  sourceScore,
  mergeSources,
  followupEntities,
  buildFactEvidence,
  buildPersonaProfile,
  officialImageUrl,
  roleBasedEmail,
} = handler._internals;

test("full-name match requires both names close together and in order", () => {
  assert.equal(matchingName("Mira Sample", "Mira Sample — public profile"), true);
  assert.equal(matchingName("Mira Sample", "Mira A. Sample — public profile"), true);
  assert.equal(matchingName("Mira Sample", "Mira spoke at an event; several unrelated paragraphs later Sample"), false);
  assert.equal(matchingName("Mira Sample", "Sample worked with Mira"), false);
});

test("context matching distinguishes corroboration from one-word overlap", () => {
  assert.deepEqual(contextMatch("Northbridge Academy", "Mira attends Northbridge Academy"), { matched: true, partial: true, ratio: 1 });
  assert.deepEqual(contextMatch("Northbridge Academy", "Mira attends Northbridge"), { matched: false, partial: true, ratio: 0.5 });
});

test("URL canonicalization keeps content IDs but removes tracking parameters", () => {
  assert.equal(canonicalUrl("https://example.com/post?id=42&utm_source=search#top"), "https://example.com/post?id=42");
  assert.equal(registrableDomain("https://news.example.co.uk/article"), "example.co.uk");
});

test("profile assets are restricted to official images and role-based work mailboxes", () => {
  assert.equal(officialImageUrl("https://media.licdn.com/profile.jpg", "https://linkedin.com/in/mira"), "https://media.licdn.com/profile.jpg");
  assert.equal(officialImageUrl("https://unrelated.example/photo.jpg", "https://linkedin.com/in/mira"), "");
  assert.equal(officialImageUrl("http://company.example/photo.jpg", "https://company.example/about"), "");
  assert.equal(roleBasedEmail("Contact: info@company.example", "company.example"), "info@company.example");
  assert.equal(roleBasedEmail("Mira: mira@company.example", "company.example"), "");
  assert.equal(roleBasedEmail("Contact: info@gmail.com", "company.example"), "");
});

test("ranking and deduplication prefer context-confirmed direct sources", () => {
  const direct = { url: "https://linkedin.com/in/mira", domain: "linkedin.com", channel: "LinkedIn", directSubjectMatch: true, contextMatch: true, contextPartial: true, _rank: 0.1 };
  const mention = { ...direct, channel: "News & Interviews", directSubjectMatch: false, contextMatch: false, contextPartial: true, _rank: 0.9 };
  assert.ok(sourceScore(direct) > sourceScore(mention));
  assert.deepEqual(mergeSources([mention, direct]), [direct]);
});

test("follow-up entity extraction ignores the person and supplied context", () => {
  const sources = [{
    title: "Project announcement",
    summary: "Mira Sample presented an open climate project with Northbridge Research Lab.",
    excerpt: "Mira Sample at Northbridge Academy.",
    domain: "school.example",
    channel: "Personenprofile",
    directSubjectMatch: true,
    contextMatch: true,
    _rank: 0.8,
  }];
  assert.deepEqual(followupEntities(sources, "Mira Sample", "Northbridge Academy", 4), ["Northbridge Research Lab"]);
});

test("facts keep source provenance and only count independent domains", () => {
  const claim = "Mira Sample presented an open research project at Northbridge Academy.";
  const sources = [
    { id: "a", url: "https://northbridge.example/a", domain: "northbridge.example", summary: claim, contextVerified: true, directSubjectMatch: false },
    { id: "b", url: "https://news.example/b", domain: "news.example", summary: claim, contextVerified: true, directSubjectMatch: true },
    { id: "c", url: "https://linkedin.com/in/mira", domain: "linkedin.com", summary: "Unverified unrelated claim about Mira Sample.", contextVerified: false, directSubjectMatch: true },
  ];
  const facts = buildFactEvidence(sources, "Northbridge Academy");
  assert.equal(facts.length, 1);
  assert.equal(facts[0].reliability, "corroborated");
  assert.equal(facts[0].independentDomains, 2);
  assert.deepEqual(facts[0].sources.map((source) => source.id), ["a", "b"]);
});

test("persona sections include cited professional history and public posts only when identity is supported", () => {
  const sources = [
    { id: "profile", url: "https://linkedin.com/in/mira", domain: "linkedin.com", channel: "LinkedIn", directSubjectMatch: true, contextVerified: true, contextMatch: true, summary: "Mira Sample joined Northbridge Lab in 2024 after working as a researcher.", publishedDate: "2025-01-01" },
    { id: "post", url: "https://bsky.app/post/1", domain: "bsky.app", channel: "X, Bluesky & Mastodon", directSubjectMatch: false, contextVerified: true, contextMatch: true, summary: "Mira Sample publicly discussed open science and community research.", publishedDate: "2025-02-01" },
    { id: "wrong", url: "https://linkedin.com/in/other", domain: "linkedin.com", channel: "LinkedIn", directSubjectMatch: true, contextVerified: false, contextMatch: false, summary: "Former product manager since 2020." },
  ];
  const profile = buildPersonaProfile(sources, "Northbridge Lab");
  assert.equal(profile.currentActivity.length, 1);
  assert.equal(profile.careerHistory[0].sourceId, "profile");
  assert.equal(profile.publicPosts.some((item) => item.sourceId === "post"), true);
  assert.equal(profile.currentActivity.some((item) => item.sourceId === "wrong"), false);
});

test("handler adaptively finds a direct LinkedIn profile and verifies it from page summary", async (t) => {
  const originalFetch = global.fetch;
  const originalKey = process.env.EXA_API_KEY;
  process.env.EXA_API_KEY = "local-mock-key";
  let searchCalls = 0;
  let summaryCalls = 0;
  const schoolUrl = "https://northbridge.example/news/award";
  const linkedinUrl = "https://www.linkedin.com/in/mira-sample";
  const projectUrl = "https://researchlab.example/projects/mira";
  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith("/search")) {
      searchCalls++;
      const isFollowup = body.objective.includes("Do not discard a direct profile");
      if (!isFollowup && body.query.includes("official biography")) {
        return Response.json({ results: [{
          url: schoolUrl,
          title: "Award update",
          highlights: ["Mira Sample received an award from Northbridge Academy for a public project with Northbridge Research Lab."],
          score: 0.8,
        }] });
      }
      if (isFollowup && body.includeDomains?.includes("linkedin.com") && body.query.includes("education experience")) {
        return Response.json({ results: [{
          url: linkedinUrl,
          title: "Mira Sample | LinkedIn",
          highlights: ["Public profile and education history."],
          image: "https://media.licdn.com/profile/mira.jpg",
          score: 0.7,
        }] });
      }
      if (isFollowup && body.query.includes('"Northbridge Research Lab"')) {
        return Response.json({ results: [{
          url: projectUrl,
          title: "Research collaboration",
          highlights: ["Mira Sample worked with Northbridge Research Lab on a public project."],
          score: 0.6,
        }] });
      }
      return Response.json({ results: [] });
    }
    if (url.endsWith("/contents")) {
      summaryCalls++;
      return Response.json({ results: body.urls.map((pageUrl) => ({
        url: pageUrl,
        summary: pageUrl === linkedinUrl
          ? "Mira Sample lists Northbridge Academy in her education history."
          : pageUrl === projectUrl
            ? "Mira Sample described a project with Northbridge Research Lab."
            : "Mira Sample received a research award from Northbridge Academy and Northbridge Research Lab.",
      })) });
    }
    throw new Error("Unexpected fetch URL: " + url);
  };
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = originalKey;
  });

  const response = {
    statusCode: 0,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ method: "POST", body: { name: "Mira Sample", context: "Northbridge Academy" } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.identity.status, "likely");
  assert.equal(response.body.identity.directContextMatches, 1);
  assert.equal(response.body.sources.some((source) => source.url === linkedinUrl && source.contextVerified), true);
  assert.equal(response.body.profileAssets.portrait.url, "https://media.licdn.com/profile/mira.jpg");
  assert.equal(response.body.sources.some((source) => source.url === projectUrl && source.entityMatch), true);
  assert.equal(response.body.facts.some((fact) => fact.reliability === "single-source" && fact.sources.some((source) => source.url === schoolUrl)), true);
  assert.equal(response.body.channels.includes("LinkedIn"), true);
  assert.equal(summaryCalls, 1);
  assert.equal(searchCalls, 15); // 12 broad searches plus two LinkedIn and one entity follow-up
});

test("first-name searches require context before making any search request", async (t) => {
  const originalFetch = global.fetch;
  const originalKey = process.env.EXA_API_KEY;
  process.env.EXA_API_KEY = "local-mock-key";
  let searchCalls = 0;
  global.fetch = async () => { searchCalls++; throw new Error("A search must not run without context"); };
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = originalKey;
  });
  const response = {
    statusCode: 0,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ method: "POST", body: { name: "Olivia" } }, response);
  assert.equal(response.statusCode, 400);
  assert.match(response.body.error, /Identitätshinweis erforderlich/);
  assert.equal(searchCalls, 0);
});

test("first-name search returns distinct selectable name candidates without summarizing them together", async (t) => {
  const originalFetch = global.fetch;
  const originalKey = process.env.EXA_API_KEY;
  process.env.EXA_API_KEY = "local-mock-key";
  let searchCalls = 0;
  let summaryCalls = 0;
  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith("/search")) {
      searchCalls++;
      const results = [{
        url: "https://www.linkedin.com/in/olivia-braun",
        title: "Olivia Braun | LinkedIn",
        highlights: ["Olivia Braun studied at Alstergymnasium Henstedt-Ulzburg and shares public project updates."],
        score: 0.9,
      }, {
        url: "https://www.linkedin.com/in/olivia-brandt",
        title: "Olivia Brandt | LinkedIn",
        highlights: ["Olivia Brandt attended Alstergymnasium in Henstedt-Ulzburg and works on public education projects."],
        score: 0.8,
      }];
      return Response.json({ results: body.includeDomains?.includes("linkedin.com") ? results : results.slice(0, 1) });
    }
    if (url.endsWith("/contents")) {
      summaryCalls++;
      return Response.json({ results: [] });
    }
    throw new Error("Unexpected fetch URL: " + url);
  };
  t.after(() => {
    global.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.EXA_API_KEY;
    else process.env.EXA_API_KEY = originalKey;
  });

  const response = {
    statusCode: 0,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ method: "POST", body: { name: "Olivia", context: "Alstergymnasium Henstedt-Ulzburg" } }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.mode, "candidates");
  assert.deepEqual(response.body.candidates.filter((candidate) => candidate.fullName).map((candidate) => candidate.fullName).sort(), ["Olivia Brandt", "Olivia Braun"]);
  assert.equal(response.body.identity.status, "ambiguous");
  assert.equal(summaryCalls, 0);
  assert.equal(searchCalls, 2);
});
