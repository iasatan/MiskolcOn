const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 12000;
const FRESH_MS = 10 * 60 * 1000;
const HOSTS = new Set(["www.visitmiskolc.hu", "miskolcikultkozpont.hu", "programradar.hu", "www.rfmlib.hu", "mnsz.hu", "mso.hu", "dvtk.eu"]);
const pending = new Map();
const nextRequest = new Map();
const USER_AGENT = "MiskolcProgramok/1.0";

class ProxyError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}
function validDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) return false;
  const date = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day && Number(day.slice(0, 4)) >= 2000 && Number(day.slice(0, 4)) <= 2100;
}
export function allowedDestination(url) {
  return url.protocol === "https:" && HOSTS.has(url.hostname) && !url.port && !url.username && !url.password &&
    !url.hash && !/%(?:2e|2f|5c)/i.test(url.pathname) && !url.pathname.includes("..");
}
export function destinationFor(params) {
  const source = params.get("source"), resource = params.get("resource");
  const slug = params.get("slug"), date = params.get("date"), page = params.get("page");
  if ([...params.keys()].some(key => !["source", "resource", "slug", "date", "page"].includes(key)) ||
      [...new Set(params.keys())].some(key => params.getAll(key).length !== 1)) throw new ProxyError("Invalid parameters", 400);
  if (slug != null && (!/^[a-z0-9()_-]{1,180}$/.test(slug))) throw new ProxyError("Invalid slug", 400);
  if (date != null && !validDay(date)) throw new ProxyError("Invalid date", 400);
  if (page != null && !/^[0-7]$/.test(page)) throw new ProxyError("Invalid page", 400);
  let target;
  if (source === "visit" && resource === "feed") target = "https://www.visitmiskolc.hu/hu/esemenyek/rss.xml";
  if (source === "visit" && resource === "list") target = "https://www.visitmiskolc.hu/hu/esemenyek";
  if (source === "visit" && resource === "detail" && slug) target = `https://www.visitmiskolc.hu/hu/esemenyek/${slug}`;
  if (source === "mkk" && resource === "list") target = "https://miskolcikultkozpont.hu/programok";
  if (source === "mkk" && resource === "detail" && slug) target = `https://miskolcikultkozpont.hu/program/${slug}`;
  if (source === "mkk" && resource === "calendar" && date) {
    const url = new URL("https://miskolcikultkozpont.hu/get-programs-ajax");
    url.searchParams.set("filterParams[startDate]", date);
    url.searchParams.set("filterParams[endDate]", date);
    url.searchParams.set("offset", page ?? "0");
    target = url.href;
  }
  if (source === "radar" && resource === "list") target = "https://programradar.hu/programok/miskolc";
  if (source === "radar" && resource === "detail" && /^[a-f0-9]{16}$/.test(slug ?? "")) target = `https://programradar.hu/api/events/${slug}`;
  if (source === "cinema" && resource === "calendar" && date) target = `https://programradar.hu/api/mozi?tol=${date}&ig=${date}`;
  if (source === "library" && resource === "feed") target = "https://www.rfmlib.hu/events/?ical=1";
  if (source === "mnsz" && resource === "list") target = "https://mnsz.hu/hu/musor";
  if (source === "mso" && resource === "list") target = "https://mso.hu/koncertnaptar";
  if (source === "dvtk" && resource === "list") target = "https://dvtk.eu/merkozesek";
  if (!target || (slug != null && resource !== "detail") || (date != null && resource !== "calendar") ||
      (page != null && !(source === "mkk" && resource === "calendar"))) throw new ProxyError("Unsupported source resource", 400);
  const url = new URL(target);
  if (!allowedDestination(url)) throw new ProxyError("Destination forbidden", 403);
  return url;
}

export function robotsPolicy(text, url) {
  const groups = []; let agents = [], rules = [], delay = 0, hasRules = false;
  function save() { if (agents.length) groups.push({ agents, rules, delay }); agents = []; rules = []; delay = 0; hasRules = false; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const match = line.match(/^([^:]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1].trim().toLowerCase(), value = match[2].trim();
    if (key === "user-agent") { if (hasRules) save(); agents.push(value.toLowerCase()); }
    else if (agents.length && ["allow", "disallow", "crawl-delay"].includes(key)) {
      hasRules = true;
      if (key === "crawl-delay") { const n = Number(value); if (Number.isFinite(n) && n >= 0) delay = Math.max(delay, n); }
      else if (value) rules.push({ allow: key === "allow", pattern: value });
    }
  }
  save();
  const name = USER_AGENT.toLowerCase();
  const specific = groups.filter(g => g.agents.some(a => a !== "*" && name.startsWith(a)));
  const selected = specific.length ? specific : groups.filter(g => g.agents.includes("*"));
  const path = url.pathname + url.search;
  let winner = null;
  for (const rule of selected.flatMap(g => g.rules)) {
    const end = rule.pattern.endsWith("$");
    const pattern = (end ? rule.pattern.slice(0, -1) : rule.pattern).split("*").map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    if (!new RegExp(`^${pattern}${end ? "$" : ""}`).test(path)) continue;
    const length = rule.pattern.replace(/[*$]/g, "").length;
    if (!winner || length > winner.length || (length === winner.length && rule.allow)) winner = { ...rule, length };
  }
  return { allowed: winner?.allow ?? true, delay: Math.max(1, ...selected.map(g => g.delay)) };
}

export async function limitedBody(response, maxBytes, controller) {
  const length = Number(response.headers.get("content-length"));
  if (length > maxBytes) { controller.abort(); throw new ProxyError("Upstream response too large", 413); }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader(), chunks = []; let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { controller.abort(); await reader.cancel(); throw new ProxyError("Upstream response too large", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength; }
  return result;
}
async function fetchBounded(url, maxBytes = MAX_BYTES) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      redirect: "manual", signal: controller.signal,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/json,application/rss+xml,text/calendar,text/plain;q=0.8" },
    });
    // No redirects are followed, even to another allowlisted host.
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ProxyError("Upstream redirect refused; source configuration needs review");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ProxyError(`Upstream HTTP ${response.status}`, response.status === 404 ? 404 : 502);
    }
    const bytes = await limitedBody(response, maxBytes, controller);
    return { bytes, type: response.headers.get("content-type") ?? "text/plain" };
  } catch (error) {
    if (error instanceof ProxyError) throw error;
    if (controller.signal.aborted) throw new ProxyError("Upstream timeout", 504);
    throw new ProxyError("Upstream connection failed");
  } finally { clearTimeout(timer); }
}
async function policyFor(url, cache) {
  const robots = new URL("/robots.txt", url);
  const key = new Request(robots);
  let response = await cache.match(key);
  if (!response) {
    let text;
    try {
      const fetched = await fetchBounded(robots, 64 * 1024);
      if (!/text\/plain/i.test(fetched.type)) throw new ProxyError("Invalid robots.txt content type", 503);
      text = new TextDecoder().decode(fetched.bytes);
    } catch (error) {
      if (!(error instanceof ProxyError) || error.status !== 404) throw error;
      text = "User-agent: *\nAllow: /";
    }
    response = new Response(text, { headers: { "Cache-Control": "public, max-age=3600", "Content-Type": "text/plain" } });
    await cache.put(key, response.clone());
  }
  const policy = robotsPolicy(await response.text(), url);
  if (!policy.allowed) throw new ProxyError("Source robots.txt forbids this resource", 403);
  return policy;
}
async function refresh(url, env, cache, key) {
  if (pending.has(url.href)) return (await pending.get(url.href)).clone();
  const task = (async () => {
    const policy = await policyFor(url, cache);
    if (policy.delay > 30) throw new ProxyError("Source crawl delay is incompatible with this service", 503);
    const allowed = await env.SOURCE_RATE.limit({ key: url.hostname });
    if (!allowed.success) throw new ProxyError("Source rate limit reached", 429);
    const now = Date.now(), scheduled = Math.max(now, nextRequest.get(url.hostname) ?? 0);
    nextRequest.set(url.hostname, scheduled + policy.delay * 1000);
    if (scheduled - now > 15000) throw new ProxyError("Source busy; retry later", 429);
    if (scheduled > now) await new Promise(resolve => setTimeout(resolve, scheduled - now));
    const { bytes, type } = await fetchBounded(url);
    if (!/(text\/(?:html|plain|calendar|xml)|application\/(?:json|rss\+xml|xml|ld\+json|octet-stream))/i.test(type)) throw new ProxyError("Unsupported upstream content type");
    const response = new Response(bytes, {
      headers: {
        "Content-Type": type, "Cache-Control": "public, max-age=86400",
        "X-Verified-At": new Date().toISOString(), "X-Source-URL": url.href,
      },
    });
    await cache.put(key, response.clone());
    return response;
  })();
  pending.set(url.href, task);
  try { return (await task).clone(); } finally { pending.delete(url.href); }
}
function cors(response, origin, cacheState) {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  headers.set("Access-Control-Expose-Headers", "X-Verified-At, X-Cache, X-Source-URL, Retry-After");
  headers.set("Vary", "Origin");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  headers.set("Cache-Control", "no-store");
  if (cacheState) headers.set("X-Cache", cacheState);
  return new Response(response.body, { status: response.status, headers });
}
export async function handleRequest(request, env, ctx, cache = caches.default) {
  const origin = request.headers.get("Origin");
  if (!env.FRONTEND_ORIGIN || /YOUR-USERNAME/.test(env.FRONTEND_ORIGIN)) return new Response("Configure FRONTEND_ORIGIN", { status: 503 });
  if (origin !== env.FRONTEND_ORIGIN) return new Response("Origin forbidden", { status: 403 });
  try {
    const incoming = new URL(request.url);
    if (!["GET", "OPTIONS"].includes(request.method)) throw new ProxyError("Method not allowed", 405);
    if (incoming.pathname !== "/fetch" || incoming.search.length > 600) throw new ProxyError("Invalid route", 400);
    const url = destinationFor(incoming.searchParams);
    if (request.method === "OPTIONS") {
      if (request.headers.get("Access-Control-Request-Method") !== "GET" || request.headers.get("Access-Control-Request-Headers")) throw new ProxyError("Invalid preflight", 403);
      return cors(new Response(null, { status: 204 }), origin);
    }
    if (!env.CLIENT_RATE || !env.SOURCE_RATE) throw new ProxyError("Rate limiting not configured", 503);
    const limited = await env.CLIENT_RATE.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" });
    if (!limited.success) throw new ProxyError("Client rate limit reached", 429);
    const key = new Request(url);
    const cached = await cache.match(key);
    if (cached) {
      const verified = Date.parse(cached.headers.get("X-Verified-At"));
      if (Number.isFinite(verified) && Date.now() - verified < FRESH_MS) return cors(cached, origin, "hit");
      // Stale content is labelled; a refresh failure never gets a new verification timestamp.
      ctx.waitUntil(refresh(url, env, cache, key).then(r => r.body?.cancel()).catch(error => console.error("Source refresh failed", url.hostname, error.message)));
      return cors(cached, origin, "stale");
    }
    return cors(await refresh(url, env, cache, key), origin, "miss");
  } catch (error) {
    const status = error instanceof ProxyError ? error.status : 500;
    if (!(error instanceof ProxyError)) console.error("Proxy failure", error.message);
    return cors(new Response(JSON.stringify({ error: error instanceof ProxyError ? error.message : "Internal proxy error" }), {
      status, headers: { "Content-Type": "application/json", ...(status === 429 ? { "Retry-After": "60" } : {}) },
    }), origin);
  }
}
export default { fetch: handleRequest };
