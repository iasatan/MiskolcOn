export const TIMEZONE = "Europe/Budapest";
export const CATEGORIES = ["Koncert", "Színház", "Mozi", "Családi", "Gasztronómia", "Sport", "Kiállítás", "Fesztivál", "Közösségi", "Egyéb"];
export const fold = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();

export function validDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function dayInBudapest(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  return ["year", "month", "day"].map(key => parts.find(p => p.type === key).value).join("-");
}
export function addDays(day, count) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
export function weekend(today = dayInBudapest()) {
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const saturday = addDays(today, weekday === 0 ? -1 : (6 - weekday + 7) % 7);
  return [saturday, addDays(saturday, 1)];
}

// Local source times are Budapest wall times, never the visitor's timezone.
export function dateParts(value) {
  if (typeof value !== "string") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return validDay(value) ? { day: value, time: null } : null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/);
  if (!match || !validDay(match[1]) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(match[2])) return null;
  if (!match[3]) return { day: match[1], time: match[2] };
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return {
    day: dayInBudapest(date),
    time: new Intl.DateTimeFormat("hu-HU", { timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date),
  };
}
export function safeUrl(value, base) {
  if (!value || typeof value !== "string") return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch { return null; }
}
export function categoryFor(value) {
  const text = fold(value);
  const rules = [
    ["Mozi", /mozi|filmvetites/], ["Színház", /szinhaz|musical|szinmu|balett|operett|babjatek/],
    ["Koncert", /koncert|zene|jazz|rock|hangverseny|berlet/], ["Sport", /sport|merkozes|futoverseny/],
    ["Kiállítás", /kiallitas|tarlat/], ["Gasztronómia", /gasztro|lakoma|borkostolo|forraltbor/],
    ["Családi", /csalad|gyermek|gyerek|baba mama/], ["Fesztivál", /fesztival|advent/],
    ["Közösségi", /kozosseg|klub|kulturalis|kultura|foglalkozas/],
  ];
  return rules.find(([, pattern]) => pattern.test(text))?.[0] ?? "Egyéb";
}
export function priceInfo(value) {
  const price = clean(value) || null;
  if (!price) return { price: null, isFree: null };
  if (/^(ingyenes(?:en)?(?:\s+látogatható)?|díjtalan|free)$/i.test(price) || /^0(?:[.,]0+)?(?:\s*(Ft|HUF|EUR))?$/i.test(price)) return { price, isFree: true };
  if (/\d[\d\s.,]*\s*(Ft|HUF|EUR|€)/i.test(price)) return { price, isFree: false };
  return { price, isFree: null };
}
function hash(value) {
  let n = 2166136261;
  for (const char of value) { n ^= char.charCodeAt(0); n = Math.imul(n, 16777619); }
  return (n >>> 0).toString(36);
}
export function normalizeEvent(raw, source, verifiedAt) {
  const start = dateParts(raw.start);
  const end = dateParts(raw.end);
  const title = clean(raw.title);
  const sourceUrl = safeUrl(raw.sourceUrl, source.url);
  if (!title || !start || !sourceUrl) throw new Error("Hiányos esemény: cím, érvényes dátum vagy forráshivatkozás hiányzik.");
  if (end && `${end.day}T${end.time ?? "23:59"}` < `${start.day}T${start.time ?? "00:00"}`) throw new Error("Az esemény vége korábbi, mint a kezdete.");
  for (const key of ["occurrenceDates", "excludedDates"]) {
    if (raw[key] != null && (!Array.isArray(raw[key]) || raw[key].some(day => !validDay(day)))) throw new Error("Érvénytelen programnap vagy zárvatartási dátum.");
  }
  const price = priceInfo(raw.price);
  return {
    id: `e-${hash(`${fold(title)}|${start.day}|${start.time}|${fold(raw.venue)}|${sourceUrl}`)}`,
    title, description: clean(raw.description).slice(0, 280) || null,
    startDate: start.day, startTime: start.time, endDate: end?.day ?? null, endTime: end?.time ?? null,
    timezone: TIMEZONE, venue: clean(raw.venue) || null, address: clean(raw.address) || null,
    category: CATEGORIES.includes(raw.category) ? raw.category : categoryFor(raw.category || title),
    ...price, isFree: typeof raw.isFree === "boolean" ? raw.isFree : price.isFree,
    environment: ["indoor", "outdoor"].includes(raw.environment) ? raw.environment : null,
    familyFriendly: typeof raw.familyFriendly === "boolean" ? raw.familyFriendly : null,
    imageUrl: safeUrl(raw.imageUrl, source.url), sourceUrl, ticketUrl: safeUrl(raw.ticketUrl, source.url),
    sourceName: source.name, sourceId: source.id, verifiedAt,
    relatedUrls: Array.isArray(raw.relatedUrls) ? raw.relatedUrls.map(url => safeUrl(url, source.url)).filter(Boolean) : [],
    occurrenceDates: raw.occurrenceDates ? [...raw.occurrenceDates] : null,
    excludedDates: raw.excludedDates ? [...raw.excludedDates] : [],
    status: raw.status === "cancelled" ? "cancelled" : raw.status === "postponed" ? "postponed" : "scheduled",
    endExclusive: raw.endExclusive === true,
    dateUncertain: raw.dateUncertain === true,
    sources: [{ name: source.name, url: sourceUrl, verifiedAt }],
  };
}
export function inPublishedRange(event, day) {
  if (event.dateUncertain) return false;
  const end = event.endDate ?? event.startDate;
  return event.startDate <= day && ((event.endExclusive && !event.endTime) || event.endTime === "00:00" ? end > day : end >= day);
}
export function onDay(event, day) {
  return (!event.occurrenceDates || event.occurrenceDates.includes(day)) &&
    !event.excludedDates?.includes(day) && inPublishedRange(event, day);
}
export function eventsOnDays(events, days) {
  return events.flatMap(event => {
    if (!event.occurrenceDates) return days.some(day => onDay(event, day)) ? [event] : [];
    return days.filter(day => onDay(event, day)).map(day => ({
      ...event, id: `${event.id}-${day}`, startDate: day,
      startTime: day === event.startDate ? event.startTime : null,
      endDate: day === event.endDate && event.endTime ? day : null,
      endTime: day === event.endDate ? event.endTime : null, occurrenceDates: null,
    }));
  }).sort(compareEvents);
}
function compareEvents(a, b) {
  return a.startDate.localeCompare(b.startDate) || (a.startTime ?? "99:99").localeCompare(b.startTime ?? "99:99") || a.title.localeCompare(b.title, "hu");
}
function titleKey(title) {
  return fold(title.replace(/\s*\((?:1[268]|[06])\)\s*$/g, ""));
}
function venueKey(venue) {
  return fold(venue).replace(/\bmuha\b|\bmuveszetek haza\b/g, "muha").replace(/\bhangversenyterem\b/g, "")
    .replace(/\bmuha(?:\s+muha)+\b/g, "muha").replace(/\s+miskolc$/, "").trim();
}
function sameEvent(a, b) {
  if (a.startDate !== b.startDate || titleKey(a.title) !== titleKey(b.title)) return false;
  const continuous = a.endDate > a.startDate && a.endDate === b.endDate;
  const identities = [a.sourceUrl, ...(a.relatedUrls ?? [])];
  const linked = [b.sourceUrl, ...(b.relatedUrls ?? [])].some(url => identities.includes(url));
  if (continuous && linked) return true;
  if (a.startTime !== b.startTime) return false;
  const av = venueKey(a.venue), bv = venueKey(b.venue);
  if (a.sourceUrl === b.sourceUrl && (!av || !bv)) return true;
  if (!av || !bv) return false;
  return av === bv || (Math.min(av.length, bv.length) >= 5 && (av.startsWith(bv + " ") || bv.startsWith(av + " ")));
}
export function deduplicate(events) {
  const result = [];
  // Official sources win conflicting fields; cancelled notices always survive.
  const order = { mnsz: 0, mkk: 1, library: 2, mso: 3, dvtk: 4, visit: 5, radar: 6, cinema: 7 };
  for (const event of [...events].sort((a, b) => (order[a.sourceId] ?? 10) - (order[b.sourceId] ?? 10))) {
    const found = result.find(other => sameEvent(other, event));
    if (!found) { result.push({ ...event, sources: [...event.sources] }); continue; }
    for (const key of ["description", "venue", "address", "price", "isFree", "environment", "familyFriendly", "imageUrl", "ticketUrl", "endDate", "endTime", "occurrenceDates"]) {
      if (found[key] == null && event[key] != null) found[key] = event[key];
    }
    if (found.category === "Egyéb") found.category = event.category;
    found.relatedUrls = [...new Set([...(found.relatedUrls ?? []), ...(event.relatedUrls ?? [])])];
    found.excludedDates = [...new Set([...(found.excludedDates ?? []), ...(event.excludedDates ?? [])])];
    if (event.status === "cancelled") found.status = "cancelled";
    else if (event.status === "postponed" && found.status !== "cancelled") found.status = "postponed";
    for (const src of event.sources) if (!found.sources.some(s => s.url === src.url && s.name === src.name)) found.sources.push(src);
  }
  return result.sort(compareEvents);
}
export function matchesFilters(event, filters) {
  if (filters.categories && filters.categories.size > 0 && !filters.categories.has(event.category)) return false;
  if (filters.price === "free" && event.isFree !== true) return false;
  if (filters.price === "paid" && event.isFree !== false) return false;
  if (filters.environment && event.environment !== filters.environment) return false;
  if (filters.family && event.familyFriendly !== true) return false;
  if (filters.time) {
    if (!event.startTime || (filters.day && event.startDate < filters.day)) return false;
    const hour = Number(event.startTime.slice(0, 2));
    if (filters.time === "morning" && hour >= 12) return false;
    if (filters.time === "afternoon" && (hour < 12 || hour >= 18)) return false;
    if (filters.time === "evening" && hour < 18) return false;
  }
  return !filters.keyword || fold(`${event.title} ${event.description ?? ""} ${event.venue ?? ""} ${event.address ?? ""}`).includes(fold(filters.keyword));
}
