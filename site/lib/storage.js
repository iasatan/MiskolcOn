import { validDay, safeUrl } from "./events.js";

const PREFIX = "miskolc.events.v3.";
const MAX_AGE = 7 * 86400000;
export function readCache(key, report) {
  try {
    const text = localStorage.getItem(PREFIX + key);
    if (!text) return null;
    const value = JSON.parse(text);
    if (!Array.isArray(value.events) || !Array.isArray(value.warnings) || !Number.isFinite(value.savedAt) ||
        value.events.some(event => !event || typeof event.title !== "string" || !validDay(event.startDate) ||
          (event.startTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(event.startTime)) ||
          !safeUrl(event.sourceUrl) || !Array.isArray(event.sources) || !Array.isArray(event.relatedUrls) ||
          (event.occurrenceDates !== null && (!Array.isArray(event.occurrenceDates) || event.occurrenceDates.some(day => !validDay(day)))) ||
          !Array.isArray(event.excludedDates) || event.excludedDates.some(day => !validDay(day)) ||
          event.sources.some(source => !source || !safeUrl(source.url) || typeof source.name !== "string"))) throw new Error("Sérült helyi gyorsítótár.");
    if (Date.now() - value.savedAt > MAX_AGE) { localStorage.removeItem(PREFIX + key); return null; }
    return value;
  } catch (error) { report(`A helyi gyorsítótár nem olvasható: ${error.message}`); return null; }
}
export function writeCache(key, value, report) {
  try {
    const keys = Object.keys(localStorage).filter(k => k.startsWith(PREFIX));
    const records = keys.map(k => ({ key: k, savedAt: JSON.parse(localStorage.getItem(k)).savedAt ?? 0 })).sort((a, b) => a.savedAt - b.savedAt);
    for (const record of records.slice(0, Math.max(0, records.length - 55))) localStorage.removeItem(record.key);
    localStorage.setItem(PREFIX + key, JSON.stringify({ ...value, savedAt: Date.now() }));
  } catch (error) { report(`A helyi gyorsítótár nem menthető: ${error.message}`); }
}
