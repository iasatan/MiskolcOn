import { normalizeEvent, inPublishedRange } from "./events.js";

export function pool(limit) {
  let active = 0; const queue = [];
  function run() {
    while (active < limit && queue.length) {
      const { task, resolve, reject } = queue.shift();
      active++;
      Promise.resolve().then(task).then(resolve, reject).finally(() => { active--; run(); });
    }
  }
  return task => new Promise((resolve, reject) => { queue.push({ task, resolve, reject }); run(); });
}
export function createRequester(workerUrl, concurrency, signal) {
  const run = pool(concurrency), inFlight = new Map();
  return (source, params) => {
    const url = new URL("fetch", workerUrl.replace(/\/?$/, "/"));
    url.searchParams.set("source", source.id);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (inFlight.has(url.href)) return inFlight.get(url.href);
    const promise = run(async () => {
      signal.throwIfAborted();
      const controller = new AbortController();
      const abort = () => controller.abort(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      const timeout = setTimeout(() => controller.abort(new Error("A kérés időkorlátja lejárt.")), 30000);
      try {
        const response = await fetch(url, { signal: controller.signal, credentials: "omit", cache: "no-store" });
        if (!response.ok) throw new Error(`Forráshiba (HTTP ${response.status})${response.status === 429 ? " – próbáld meg egy perc múlva." : "."}`);
        const verifiedAt = response.headers.get("X-Verified-At");
        if (!verifiedAt || !Number.isFinite(Date.parse(verifiedAt))) throw new Error("A proxy ellenőrzési időbélyege hiányzik.");
        const content = await response.text();
        if (content.length > 2 * 1024 * 1024) throw new Error("Túl nagy forrásválasz.");
        return { content, verifiedAt, stale: response.headers.get("X-Cache") === "stale" };
      } catch (error) {
        if (signal.aborted) throw signal.reason;
        if (controller.signal.aborted) throw new Error("A kérés időkorlátja lejárt.");
        throw error;
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener("abort", abort);
      }
    });
    inFlight.set(url.href, promise);
    return promise;
  };
}
export async function discoverSource(source, options) {
  const events = [], warnings = [];
  let verifiedAt = null, stale = false;
  const context = {
    source, days: options.days, signal: options.signal, maxDetails: options.maxDetails,
    async request(params) {
      const response = await options.request(source, params);
      if (!verifiedAt || response.verifiedAt < verifiedAt) verifiedAt = response.verifiedAt;
      stale ||= response.stale;
      return response;
    },
    emit(raws, timestamp) {
      if (options.signal.aborted) return;
      for (const raw of raws) {
        try {
          const event = normalizeEvent(raw, source, timestamp);
          // Keep authoritative schedule exclusions until cross-source deduplication.
          if (options.days.some(day => inPublishedRange(event, day))) events.push(event);
        } catch (error) { warnings.push(error.message); }
      }
      options.onProgress([...events]);
    },
  };
  try {
    const result = await source.load(context);
    if (stale) warnings.push("Korábbi proxy-gyorsítótárból; a háttérben frissül, a mostani elérhetőség nem igazolt.");
    return { events, warnings: [...new Set([...warnings, ...result.warnings])], coverage: result.coverage, verifiedAt, stale };
  } catch (error) {
    if (options.signal.aborted) throw error;
    return { events, warnings, error: error.message, verifiedAt, stale };
  }
}
