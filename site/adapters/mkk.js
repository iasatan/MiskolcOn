import { categoryFor } from "../lib/events.js";
import { htmlDocument, localDates, hungarianDate, textOf, detailSlug, collectDetails, isRelevant, ticketLink, relatedEventUrls } from "./shared.js";

export async function loadMkk(context) {
  const candidates = [], warnings = [];
  const root = await context.request({ resource: "list" });
  const doc = htmlDocument(root.content);
  if (!doc.querySelector(".js-programs-target")) throw new Error("A kulturális központ naptára nem felismerhető.");
  function parseCards(doc, verifiedAt) {
    for (const card of doc.querySelectorAll(".program-box")) {
      const link = card.querySelector('.description a[href^="/program/"]');
      const dates = localDates(textOf(card, ".description p"));
      if (!link || !dates.length) { warnings.push("Hiányos programkártya."); continue; }
      const url = new URL(link.getAttribute("href"), context.source.url).href;
      const raw = {
        title: textOf(card, "h3"), start: dates[0], end: dates[1], sourceUrl: url,
        description: card.querySelectorAll(".description p")[1]?.textContent,
        imageUrl: card.querySelector(".main-img")?.getAttribute("src"),
        category: categoryFor(`${textOf(card, ".category")} ${textOf(card, "h3")}`), environment: /Szabadtéri/.test(textOf(card, ".category")) ? "outdoor" : null,
      };
      if (isRelevant(raw, context.source, context.days)) {
        if (!raw.end || raw.end.slice(0, 10) === raw.start.slice(0, 10)) context.emit([raw], verifiedAt);
        candidates.push({ ...raw, url, slug: detailSlug(url, context.source, "/program/") });
      }
    }
  }
  parseCards(doc, root.verifiedAt);
  // This GET fragment endpoint and its date/offset parameters are used by the official calendar.
  for (const day of context.days) {
    let more = true;
    for (let page = 0; page < 8 && more; page++) {
      const response = await context.request({ resource: "calendar", date: day, page });
      const fragment = htmlDocument(response.content);
      if (!fragment.querySelector(".loader-box") && !fragment.querySelector(".program-box")) throw new Error("Érvénytelen naptárválasz.");
      parseCards(fragment, response.verifiedAt);
      more = !!fragment.querySelector(".js-delete-btn");
      if (more && page === 7) warnings.push("A naptár lapozási korlátját elértük.");
    }
  }
  warnings.push(...await collectDetails(candidates, context, (doc, candidate) => {
    const labels = [...doc.querySelectorAll(".program-page-label")];
    const venue = labels.find(l => l.querySelector(".fa-location-dot"))?.textContent;
    const price = labels.find(l => l.querySelector(".fa-ticket"))?.textContent;
    const description = textOf(doc, "#details .col-12");
    const dateWithinRange = text => {
      let day = hungarianDate(`${candidate.start.slice(0, 4)}. ${text}`);
      if (day && day < candidate.start.slice(0, 10)) day = `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`;
      if (!day || day > (candidate.end ?? candidate.start).slice(0, 10)) throw new Error("A részletes programnap nem illeszkedik a közzétett időszakhoz.");
      return day;
    };
    const headings = [...doc.querySelectorAll("#details p")].filter(p => p.querySelector("strong") && /^\p{L}+\s+\d{1,2}\.$/u.test(p.textContent.trim()));
    const occurrenceDates = headings.length >= 2 && !/nyitvatartás/i.test(description)
      ? [...new Set(headings.map(p => dateWithinRange(p.textContent.trim())))] : null;
    const excludedDates = [...description.matchAll(/(\p{L}+)\s+(\d{1,2})-én\s+minden\s+zárva/giu)]
      .map(match => dateWithinRange(`${match[1]} ${match[2]}.`));
    return [{ ...candidate, occurrenceDates, excludedDates, venue, price, relatedUrls: relatedEventUrls(doc, context.source.url), description, ticketUrl: ticketLink(doc, context.source.url) }];
  }));
  return { warnings, coverage: "Dátumra szűrt hivatalos naptár, legfeljebb 8 oldal/nap; a többnapos programok a főlistáról is érkeznek." };
}
