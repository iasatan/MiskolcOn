import { categoryFor, clean, normalizeEvent, onDay, safeUrl } from "../lib/events.js";

export function htmlDocument(text) {
  // Template contents stay inert: upstream images, embeds, styles and scripts never load.
  const template = document.createElement("template");
  const json = [];
  const inert = text.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_, attributes, body) => {
    if (!/type\s*=\s*["']application\/ld\+json["']/i.test(attributes)) return "";
    json.push(body);
    return '<script type="application/ld+json"></script>';
  }).replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<(?:base|link|iframe|object|embed)\b[^>]*>/gi, "")
    .replace(/\s(?:style|on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  template.innerHTML = inert;
  [...template.content.querySelectorAll('script[type="application/ld+json"]')].forEach((script, index) => { script.textContent = json[index]; });
  return template.content;
}
export const textOf = (node, selector) => clean(node.querySelector(selector)?.textContent);
export function localDates(text) {
  const numeric = [...text.matchAll(/(\d{4})[.-]\s*(\d{2})[.-]\s*(\d{2})\.?(?:\s*[|]?\s*(\d{2}:\d{2}))?/g)];
  return numeric.map(m => `${m[1]}-${m[2]}-${m[3]}${m[4] ? "T" + m[4] : ""}`);
}
export function hungarianDate(text) {
  const months = ["január", "február", "március", "április", "május", "június", "július", "augusztus", "szeptember", "október", "november", "december"];
  const match = clean(text).match(/(\d{4})\.\s*(\p{L}+)\s*(\d{1,2})\./u);
  if (!match) return null;
  const month = months.indexOf(match[2].toLowerCase()) + 1;
  return month ? `${match[1]}-${String(month).padStart(2, "0")}-${match[3].padStart(2, "0")}` : null;
}
export function jsonLdEvents(doc) {
  const events = [];
  function walk(value) {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    const types = [value["@type"]].flat();
    if (types.some(t => /^(Event|MusicEvent|TheaterEvent|ExhibitionEvent|SportsEvent|ScreeningEvent|Festival|DanceEvent|ChildrensEvent)$/.test(t))) events.push(value);
    Object.values(value).forEach(walk);
  }
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(script.textContent)); }
    catch (error) { throw new Error(`Hibás JSON-LD: ${error.message}`); }
  }
  return events;
}
export function fromJsonLd(event, url) {
  const location = Array.isArray(event.location) ? event.location[0] : event.location;
  const address = location?.address;
  const offers = Array.isArray(event.offers) ? event.offers[0] : event.offers;
  const image = Array.isArray(event.image) ? event.image[0] : event.image;
  return {
    title: event.name, description: event.description, start: event.startDate, end: event.endDate,
    venue: typeof location === "string" ? location : location?.name,
    address: typeof address === "string" ? address : address ? [address.streetAddress, address.postalCode, address.addressLocality].filter(Boolean).join(", ") : null,
    sourceUrl: url, imageUrl: typeof image === "string" ? image : image?.url,
    ticketUrl: offers?.url, price: offers?.price != null ? `${offers.price} ${offers.priceCurrency ?? ""}` : null,
    isFree: typeof event.isAccessibleForFree === "boolean" ? event.isAccessibleForFree : null,
    status: /EventCancelled/.test(event.eventStatus) ? "cancelled" : /EventPostponed|EventRescheduled/.test(event.eventStatus) ? "postponed" : "scheduled",
    category: categoryFor([event["@type"], event.keywords, event.name].flat().join(" ")),
  };
}
export function detailSlug(url, source, prefix) {
  const parsed = new URL(url, source.url);
  if (parsed.origin !== new URL(source.url).origin || !parsed.pathname.startsWith(prefix)) throw new Error("Nem engedélyezett részletoldal.");
  return decodeURIComponent(parsed.pathname.slice(prefix.length));
}
export async function collectDetails(candidates, context, parse) {
  const warnings = [];
  const unique = [...new Map(candidates.map(c => [c.url, c])).values()];
  if (unique.length > context.maxDetails) warnings.push(`Részletoldal-korlát: ${unique.length} közül ${context.maxDetails} ellenőrizhető.`);
  // Sequential per source, globally controlled by the request pool.
  for (const candidate of unique.slice(0, context.maxDetails)) {
    try {
      const response = await context.request({ resource: "detail", slug: candidate.slug });
      const raws = parse(htmlDocument(response.content), candidate);
      context.emit(raws, response.verifiedAt);
    } catch (error) {
      if (context.signal.aborted) throw error;
      warnings.push(`${candidate.title ?? candidate.slug}: ${error.message}`);
    }
  }
  return warnings;
}
export function isRelevant(raw, source, days) {
  const event = normalizeEvent(raw, source, new Date().toISOString());
  return days.some(day => onDay(event, day));
}
export function ticketLink(doc, base) {
  const link = [...doc.querySelectorAll("a[href]")].find(a => /jegyvásárlás|jegyek|ticket/i.test(a.textContent) && safeUrl(a.getAttribute("href"), base));
  return safeUrl(link?.getAttribute("href"), base);
}
export function relatedEventUrls(doc, base) {
  return [...doc.querySelectorAll("a[href]")].map(a => safeUrl(a.getAttribute("href"), base)).filter(url =>
    url && (/^https:\/\/miskolcikultkozpont\.hu\/program\//.test(url) || /^https:\/\/www\.facebook\.com\/events\/\d+/.test(url)));
}
