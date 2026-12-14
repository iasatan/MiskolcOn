import { htmlDocument, localDates, fromJsonLd, jsonLdEvents, detailSlug, collectDetails, isRelevant, relatedEventUrls } from "./shared.js";

export async function loadVisit(context) {
  const candidates = [], warnings = [];
  // RSS is not paginated and publication dates are deliberately never used as event dates.
  for (const resource of ["feed", "list"]) {
    try {
      const response = await context.request({ resource });
      if (resource === "feed") {
        const xml = new DOMParser().parseFromString(response.content, "application/xml");
        if (xml.querySelector("parsererror") || !xml.querySelector("rss")) throw new Error("Érvénytelen RSS.");
        for (const item of xml.querySelectorAll("item")) {
          const dates = localDates(item.querySelector("description")?.textContent ?? "");
          const url = item.querySelector("link")?.textContent;
          if (dates.length && url) candidates.push({ title: item.querySelector("title")?.textContent, start: dates[0], end: dates[1], url });
        }
      } else {
        const doc = htmlDocument(response.content);
        if (!doc.querySelector('[data-testid="events-page"]')) throw new Error("A forrás HTML-szerkezete megváltozott.");
        for (const card of doc.querySelectorAll(".event-card")) {
          const dates = localDates(card.querySelector(".event-card__dates")?.textContent ?? "");
          if (dates.length) candidates.push({ title: card.querySelector(".event-card__title")?.textContent, start: dates[0], end: dates[1], url: new URL(card.getAttribute("href"), context.source.url).href });
        }
        if (doc.querySelector('a[href*="page="]')) warnings.push("A lista további oldalait a robots.txt tiltja; a nyilvános RSS-t is ellenőriztük.");
      }
    } catch (error) {
      if (context.signal.aborted) throw error;
      warnings.push(`${resource}: ${error.message}`);
    }
  }
  if (!candidates.length && warnings.length) throw new Error(warnings.join(" "));
  const relevant = candidates.filter(c => isRelevant({ title: c.title, start: c.start, end: c.end, sourceUrl: c.url }, context.source, context.days))
    .map(c => ({ ...c, slug: detailSlug(c.url, context.source, "/hu/esemenyek/") }));
  warnings.push(...await collectDetails(relevant, context, (doc, candidate) => {
    const entries = jsonLdEvents(doc);
    if (!entries.length) throw new Error("Az oldalon nincs feldolgozható Event JSON-LD.");
    return entries.map(entry => {
      const raw = fromJsonLd(entry, candidate.url);
      raw.relatedUrls = relatedEventUrls(doc, context.source.url);
      if (raw.end?.slice(0, 10) > raw.start?.slice(0, 10) &&
          /\b(?:minden|négy|három|két)\s+(?:adventi\s+)?(?:szombaton|vasárnap(?:on)?|hétvégén)\b/iu.test(doc.textContent)) {
        throw new Error("Programsorozat: a dátumtartomány nem napi esemény; a közzétett alkalmakat a szervező naptárából ellenőrizzük.");
      }
      // Theatre season ranges are not continuous performances.
      if (raw.end?.slice(0, 10) > raw.start?.slice(0, 10) &&
          (raw.category === "Színház" || doc.querySelector('a[href*="mnsz.hu/hu/eloadasok"]'))) {
        throw new Error("Előadássorozat: a tényleges alkalmakat a színházi műsorból ellenőrizzük.");
      }
      return raw;
    });
  }));
  return { warnings, coverage: "A nyilvános lista és RSS által megadott dátumok; nem teljes városi naptár." };
}
