import { addDays, categoryFor, dayInBudapest } from "../lib/events.js";
import { htmlDocument, hungarianDate, textOf, collectDetails, isRelevant } from "./shared.js";

export async function loadRadar(context) {
  const response = await context.request({ resource: "list" });
  const doc = htmlDocument(response.content);
  const article = doc.querySelector("article.ssr");
  if (!article || !/Miskolc/.test(article.textContent)) throw new Error("A Programradar miskolci listája nem felismerhető.");
  const abbreviations = ["jan", "feb", "márc", "ápr", "máj", "jún", "júl", "aug", "szept", "okt", "nov", "dec"];
  const candidates = []; let year = null;
  for (const block of article.children) {
    if (block.tagName === "H2") {
      const date = hungarianDate(`${block.textContent.trim()} 01.`);
      year = date?.slice(0, 4) ?? year;
    }
    if (block.tagName !== "UL") continue;
    for (const li of block.querySelectorAll("li")) {
      const link = li.querySelector('a[href^="/e/"]'), meta = textOf(li, "small");
      const match = meta.match(/—\s*(\p{L}+)\s+(\d{1,2})\.(?:\s+(\d{2}:\d{2}))?\s*·\s*(.*)/u);
      if (!link || !match || !year) continue;
      const month = abbreviations.indexOf(match[1]) + 1;
      if (!month) continue;
      const raw = { title: link.textContent, start: `${year}-${String(month).padStart(2, "0")}-${match[2].padStart(2, "0")}${match[3] ? "T" + match[3] : ""}`, venue: match[4], sourceUrl: new URL(link.getAttribute("href"), context.source.url).href };
      if (isRelevant(raw, context.source, context.days)) candidates.push({ ...raw, url: raw.sourceUrl, slug: link.getAttribute("href").slice(3) });
    }
  }
  // Use the date-specific JSON detail contract; listing excerpts alone cannot confirm cancellation.
  const warnings = [];
  if (candidates.length > context.maxDetails) warnings.push("Részletoldal-korlát; az adatgyűjtés hiányos.");
  for (const candidate of candidates.slice(0, context.maxDetails)) {
    try {
      const detail = await context.request({ resource: "detail", slug: candidate.slug });
      const { event } = JSON.parse(detail.content);
      if (!event || event.id !== candidate.slug || !event.start) throw new Error("Megváltozott Programradar adatstruktúra.");
      if ((event.city_text || event.geo_place) !== "Miskolc" || event.hidden || event.dedup_hidden) continue;
      if (event.missing_since || event.eltunt) { warnings.push(`${event.title}: a forrásból eltűnt, nem igazolható.`); continue; }
      const raw = {
        title: event.title, description: event.lead, start: event.start + (event.time ? "T" + event.time.slice(0, 5) : ""),
        end: event.end !== event.start ? event.end : null, venue: event.venue_text, sourceUrl: candidate.url,
        imageUrl: event.img, category: categoryFor(event.cat), price: event.cost,
        status: event.lemondva || event.elmaradt ? "cancelled" : "scheduled",
      };
      if (raw.end && raw.category === "Színház") { warnings.push(`${raw.title}: nem igazolt napi előadássorozat.`); continue; }
      context.emit([raw], detail.verifiedAt);
    } catch (error) {
      if (context.signal.aborted) throw error;
      warnings.push(`${candidate.title}: ${error.message}`);
    }
  }
  if (context.days.some(day => day < dayInBudapest() || day > addDays(dayInBudapest(), 62))) warnings.push("A nyilvános lista csak a következő körülbelül két hónapot fedi le; a kért dátum lefedettsége korlátozott.");
  return { warnings, coverage: "Legfeljebb 200 listaelem a következő két hónapból, igazolt részletadatokkal." };
}

export async function loadCinema(context) {
  const warnings = [];
  for (const day of context.days) {
    const response = await context.request({ resource: "calendar", date: day });
    const data = JSON.parse(response.content);
    if (data.tol !== day || data.ig !== day || !Array.isArray(data.mozik) || !Array.isArray(data.filmek) || !Array.isArray(data.vetitesek)) throw new Error("A moziműsor adatstruktúrája megváltozott.");
    const cinemas = new Map(data.mozik.filter(m => m.telepules === "Miskolc").map(m => [m.id, m]));
    const films = new Map(data.filmek.map(f => [f.id, f]));
    for (const screening of data.vetitesek) {
      const cinema = cinemas.get(screening.m), film = films.get(screening.f);
      if (!cinema) continue;
      if (!film || !screening.t) { warnings.push("Hiányos vetítési adat."); continue; }
      context.emit([{
        title: film.cim, start: screening.t, venue: cinema.nev + (screening.r ? ` – ${screening.r}` : ""),
        category: "Mozi", sourceUrl: `https://programradar.hu/mozi/film/${film.id}`,
        ticketUrl: screening.j, imageUrl: film.plakat_url,
        // A film's running time is not the verified end of a cinema screening.
      }], response.verifiedAt);
    }
    if (!data.vetitesek.length) warnings.push("Erre a napra még nincs közzétett moziműsor; ez nem igazolja, hogy nincs vetítés.");
  }
  return { warnings, coverage: "Programradar nyilvános mozi API; csak a Miskolcként megjelölt mozik, minden közzétett vetítés." };
}
