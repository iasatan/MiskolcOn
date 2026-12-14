import { parseICalendar } from "../lib/ical.js";
import { htmlDocument, hungarianDate, textOf } from "./shared.js";

export async function loadLibrary(context) {
  const response = await context.request({ resource: "feed" });
  const { events, warnings } = parseICalendar(response.content, context.days);
  context.emit(events.filter(e => /Miskolc/i.test(e.venue)), response.verifiedAt);
  return { warnings, coverage: "A könyvtár nyilvános iCalendar hírfolyama, a közzétett időtartományban." };
}
export async function loadTheatre(context) {
  const response = await context.request({ resource: "list" });
  const doc = htmlDocument(response.content);
  const cards = doc.querySelectorAll('article[data-mh="playCard"]');
  if (!cards.length) throw new Error("A színházi műsor nem felismerhető.");
  const warnings = [];
  for (const card of cards) {
    const meta = textOf(card, ".col-12 > span"), day = hungarianDate(meta), time = meta.match(/\b\d{2}:\d{2}\b/)?.[0];
    const link = card.querySelector('a[href*="/hu/eloadasok/"]');
    if (!day || !link) { warnings.push("Hiányos színházi műsorkártya."); continue; }
    const venue = meta.split(" - ").at(-1);
    context.emit([{
      title: link.textContent, start: day + (time ? "T" + time : ""),
      venue: `Miskolci Nemzeti Színház – ${venue}`, category: "Színház",
      description: textOf(card, ".col-lg-7 > span"), sourceUrl: link.getAttribute("href"),
      ticketUrl: card.querySelector('a[href*=".jegy.hu/program/"]')?.getAttribute("href"),
      status: /elmarad|törölve/i.test(card.textContent) ? "cancelled" : "scheduled",
    }], response.verifiedAt);
  }
  if (!context.days.every(day => [...cards].some(card => hungarianDate(textOf(card, ".col-12 > span"))?.slice(0, 7) === day.slice(0, 7)))) warnings.push("A kiválasztott hónaphoz nincs közzétett műsor a nyilvános oldalon.");
  return { warnings, coverage: "A nyilvánosan közzétett havi műsor, külön kezelve minden előadási időpontot." };
}
export async function loadOrchestra(context) {
  const response = await context.request({ resource: "list" });
  const doc = htmlDocument(response.content);
  if (!doc.querySelector("#m_list_calendar")) throw new Error("A zenekari naptár nem felismerhető.");
  const warnings = [];
  for (const row of doc.querySelectorAll("#m_list_calendar tr")) {
    const link = row.querySelector('a[href*="/esemenyek/"]'), venue = textOf(row, ".col-desc > p");
    const day = link?.getAttribute("href").match(/(\d{4}-\d{2}-\d{2})$/)?.[1];
    if (!day) { warnings.push("Dátum nélküli zenekari esemény."); continue; }
    if (!/Miskolc|Műha|Selyemréti/i.test(venue)) continue;
    const time = textOf(row, ".col-date span").match(/\d{2}:\d{2}/)?.[0];
    context.emit([{ title: textOf(row, "h6"), start: day + (time ? "T" + time : ""), venue, category: "Koncert", sourceUrl: link.getAttribute("href") }], response.verifiedAt);
  }
  return { warnings, coverage: "A zenekari koncertnaptár Miskolcon igazolható helyszínei; a vidéki vendégszereplések nélkül." };
}
export async function loadSports(context) {
  const response = await context.request({ resource: "list" });
  const doc = htmlDocument(response.content);
  const table = doc.querySelector("#upcomingGamesSection .match-table");
  if (!table) throw new Error("A DVTK mérkőzésnaptár nem felismerhető.");
  const warnings = [];
  for (const row of table.querySelectorAll("tbody tr")) {
    const cells = row.querySelectorAll("td");
    if (cells.length < 11) { warnings.push("Hiányos mérkőzésadat."); continue; }
    const venue = cells[5].textContent.trim();
    if (!/Miskolc|DVTK (Stadion|Aréna)/i.test(venue)) continue;
    const day = hungarianDate(cells[3].textContent);
    const time = cells[4].textContent.match(/\d{2}:\d{2}/)?.[0];
    const path = cells[0].getAttribute("data-jumpto");
    if (!day || !path) { warnings.push("Dátum vagy hivatkozás nélküli mérkőzés."); continue; }
    context.emit([{
      title: `${cells[7].textContent.trim()} – ${cells[10].textContent.trim()}`,
      start: day + (time ? "T" + time : ""), venue, category: "Sport",
      description: `${cells[0].querySelector("img")?.alt ?? ""} · ${cells[1].textContent.trim()}`,
      sourceUrl: new URL(path, context.source.url).href,
      ticketUrl: row.querySelector('a[href*="jegy"]')?.getAttribute("href"),
    }], response.verifiedAt);
  }
  return { warnings, coverage: "A DVTK közzétett következő mérkőzései, kizárólag igazolt miskolci helyszínen." };
}
