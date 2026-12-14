import test from "node:test";
import assert from "node:assert/strict";
import { allowedDestination, destinationFor, robotsPolicy, limitedBody, handleRequest } from "../worker/index.js";

const origin = "https://example.github.io";
const env = { FRONTEND_ORIGIN: origin, CLIENT_RATE: { limit: async () => ({ success: true }) }, SOURCE_RATE: { limit: async () => ({ success: true }) } };
const params = text => new URLSearchParams(text);
const ctx = { waitUntil: promise => promise };
const noCache = { match: async () => undefined, put: async () => {} };
const request = (query, options = {}) => new Request(`https://proxy.workers.dev/fetch?${query}`, { headers: { Origin: origin }, ...options });
test("fixed destinations only; reject arbitrary URLs, duplicate parameters, traversal and invalid dates", () => {
  assert.equal(destinationFor(params("source=library&resource=feed")).href, "https://www.rfmlib.hu/events/?ical=1");
  for (const query of [
    "source=visit&resource=list&url=https://localhost", "source=visit&source=dvtk&resource=list",
    "source=visit&resource=detail&slug=../admin", "source=visit&resource=detail&slug=%2fadmin",
    "source=mkk&resource=calendar&date=2026-02-30", "source=mkk&resource=calendar&date=2026-12-14&page=8",
    "source=radar&resource=detail&slug=localhost", "source=visit&resource=list&date=2026-12-14",
  ]) assert.throws(() => destinationFor(params(query)));
});
test("SSRF: private IPs, credentials, ports, schemes and lookalike domains rejected", () => {
  for (const value of ["https://127.0.0.1/", "https://[::1]/", "http://mnsz.hu/", "https://mnsz.hu:8443/", "https://mnsz.hu.evil.com/", "https://u:p@mnsz.hu/", "https://169.254.169.254/", "https://192.168.1.1/"]) assert.equal(allowedDestination(new URL(value)), false);
});
test("robots wildcard, longest match, allow tie and specific agent groups", () => {
  const robots = "User-agent: *\nDisallow: /api/\nAllow: /api/events\nDisallow: /*?*page=\nCrawl-delay: 2";
  assert.equal(robotsPolicy(robots, new URL("https://programradar.hu/api/events/abc")).allowed, true);
  assert.equal(robotsPolicy(robots, new URL("https://programradar.hu/api/private")).allowed, false);
  assert.equal(robotsPolicy(robots, new URL("https://www.visitmiskolc.hu/hu/esemenyek?page=2")).allowed, false);
  assert.equal(robotsPolicy(robots, new URL("https://programradar.hu/")).delay, 2);
  assert.equal(robotsPolicy("User-agent: *\nDisallow: /\nUser-agent: MiskolcProgramok\nAllow: /", new URL("https://mnsz.hu/")).allowed, true);
});
test("response byte limit applies to streams without Content-Length", async () => {
  const response = new Response(new Uint8Array(11));
  await assert.rejects(limitedBody(response, 10, new AbortController()), /too large/);
});
test("CORS rejects missing/wrong origin, arbitrary routes and POST", async () => {
  assert.equal((await handleRequest(new Request("https://p/fetch?source=visit&resource=list"), env, ctx, noCache)).status, 403);
  assert.equal((await handleRequest(request("source=visit&resource=list", { method: "POST" }), env, ctx, noCache)).status, 405);
  const response = await handleRequest(request("source=visit&resource=list&url=https://localhost"), env, ctx, noCache);
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
});
test("missing native rate bindings fails closed, client limit returns 429", async () => {
  assert.equal((await handleRequest(request("source=visit&resource=list"), { FRONTEND_ORIGIN: origin }, ctx, noCache)).status, 503);
  const response = await handleRequest(request("source=visit&resource=list"), { ...env, CLIENT_RATE: { limit: async () => ({ success: false }) } }, ctx, noCache);
  assert.equal(response.status, 429); assert.equal(response.headers.get("Retry-After"), "60");
});
test("fresh cache returns body with original timestamp without upstream requests", async () => {
  const verifiedAt = new Date().toISOString();
  const cache = { match: async () => new Response("real-source-content", { headers: { "X-Verified-At": verifiedAt } }) };
  const response = await handleRequest(request("source=visit&resource=list"), env, ctx, cache);
  assert.equal(await response.text(), "real-source-content");
  assert.equal(response.headers.get("X-Cache"), "hit");
  assert.equal(response.headers.get("X-Verified-At"), verifiedAt);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});
test("manual redirect is refused rather than followed to an internal destination", async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push([String(url), options.redirect]);
    if (String(url).endsWith("robots.txt")) return new Response("User-agent: *\nAllow: /", { headers: { "Content-Type": "text/plain" } });
    return new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/private" } });
  };
  try {
    const response = await handleRequest(request("source=visit&resource=list"), env, ctx, noCache);
    assert.equal(response.status, 502);
    assert.equal(seen.length, 2); assert.ok(seen.every(([, mode]) => mode === "manual"));
  } finally { globalThis.fetch = originalFetch; }
});
