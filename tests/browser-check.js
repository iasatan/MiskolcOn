import { SOURCES } from "/adapters/index.js";
import { htmlDocument, hungarianDate } from "/adapters/shared.js";
import { discoverSource } from "/lib/discovery.js";
import { deduplicate } from "/lib/events.js";

const results = [];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const verifiedAt = "2026-12-14T12:00:00Z";
async function check(name, action) {
  try { await action(); results.push({ name, passed: true }); }
  catch (error) { results.push({ name, passed: false, error: error.message }); }
}
async function run(id, day, responseFor) {
  return discoverSource(SOURCES.find(s => s.id === id), {
    days: [day], signal: new AbortController().signal, maxDetails: 8, onProgress: () => {},
    request: async (_, params) => ({ content: responseFor(params), verifiedAt, stale: false }),
  });
}
await check("inert HTML retains JSON-LD but strips scripts, styles, embeds and handlers", () => {
  const doc = htmlDocument('<style>body{display:none}</style><base href="https://example.com/"><iframe src="https://example.com/"></iframe><script>alert(1)</script><script type="application/ld+json">{"@type":"Event","name":"Alkossunk együtt!"}</script><h3 style="color:red" onclick="alert(1)">Alkossunk együtt!</h3>');
  assert(doc.querySelectorAll("script").length === 1, "Executable script retained");
  assert(!doc.querySelector("style,iframe,base,[style],[onclick]"), "Active markup retained");
  assert(JSON.parse(doc.querySelector("script").textContent).name === "Alkossunk együtt!", "JSON-LD corrupted");
});
await check("DVTK line-break date parses and away matches are excluded", async () => {
  assert(hungarianDate("2026. december17. csütörtök") === "2026-12-17", "Line-break date not parsed");
  const row = (venue, home, away) => `<tr><td data-jumpto="/merkozesek/pre/29142-merkozes-DVTK_Jegesmedvek-Corona_Brasov-jegkorong"><img alt="jégkorong"></td><td>ERSTE Liga</td><td>23.</td><td>2026. december<br>17. csütörtök</td><td>18:30</td><td>${venue}</td><td></td><td>${home}</td><td></td><td></td><td>${away}</td><td></td></tr>`;
  const result = await run("dvtk", "2026-12-17", () => `<div id="upcomingGamesSection"><table class="match-table"><tbody>${row("Miskolci Jégcsarnok", "DVTK Jegesmedvék", "Corona Brasov")}</tbody></table></div>`);
  assert(result.events.length === 1, "Home match missing");
  assert(result.events[0].title === "DVTK Jegesmedvék – Corona Brasov", "Incorrect team columns");
  const away = await run("dvtk", "2026-12-17", () => `<div id="upcomingGamesSection"><table class="match-table"><tbody>${row("Szekszárd", "Szekszárd", "DVTK HUNTHERM")}</tbody></table></div>`);
  assert(away.events.length === 0, "Away match included");
});
await check("theatre adapter uses actual occurrence, not production season range", async () => {
  const result = await run("mnsz", "2026-12-15", () => '<article data-mh="playCard"><div class="col-12"><span>2026. december 15. kedd - 10:00 - KAMARASZÍNHÁZ</span><a href="https://mnsz.hu/hu/eloadasok/nyolckor-a-barkan">Nyolckor a bárkán</a></div><div class="col-lg-7"><span>mese</span></div></article>');
  assert(result.events.length === 1 && result.events[0].startTime === "10:00", "Occurrence not parsed");
  assert(result.events[0].familyFriendly === null, "Family suitability invented");
  const anotherDay = await run("mnsz", "2026-12-14", () => '<article data-mh="playCard"><div class="col-12"><span>2026. december 15. kedd - 10:00 - KAMARASZÍNHÁZ</span><a href="https://mnsz.hu/hu/eloadasok/nyolckor-a-barkan">Nyolckor a bárkán</a></div></article>');
  assert(anotherDay.events.length === 0, "Production invented on another day");
});
await check("Programradar detail confirms date and cancellation", async () => {
  const result = await run("radar", "2026-12-14", params => params.resource === "list"
    ? '<article class="ssr"><h2>Miskolc programok</h2><h2>2026. december</h2><ul><li><a href="/e/c20357552d7476bc">Alkossunk együtt!</a><small>— dec 14. 14:00 · Petőfi Sándor Könyvtár, Miskolc</small></li></ul></article>'
    : JSON.stringify({ event: { id: "c20357552d7476bc", title: "Alkossunk együtt!", start: "2026-12-14", end: "2026-12-14", time: "14:00", city_text: "Miskolc", venue_text: "Petőfi Sándor Könyvtár", cat: "kultúra", lemondva: true } }));
  assert(result.events.length === 1, "Detail not parsed");
  assert(result.events[0].status === "cancelled", "Cancellation ignored");
});
await check("cinema adapter emits every time, excludes other towns, never invents an end time", async () => {
  const result = await run("cinema", "2026-12-14", () => JSON.stringify({
    tol: "2026-12-14", ig: "2026-12-14",
    mozik: [{ id: 10, nev: "Cinema City Miskolc", telepules: "Miskolc" }, { id: 8, nev: "Cinema City Győr", telepules: "Győr" }],
    filmek: [{ id: 49, cim: "Karácsonyra megjövök", hossz_perc: 95 }],
    vetitesek: [{ f: 49, m: 10, t: "2026-12-14T14:30:00+01:00" }, { f: 49, m: 10, t: "2026-12-14T16:45:00+01:00" }, { f: 49, m: 8, t: "2026-12-14T14:30:00+01:00" }],
  }));
  assert(deduplicate(result.events).length === 2, "Screenings lost or wrong town");
  assert(result.events.every(e => e.endTime === null && e.isFree === null), "Unknown field fabricated");
});
await check("source format changes produce explicit errors", async () => {
  const result = await run("mnsz", "2026-12-14", () => "<h1>Service unavailable</h1>");
  assert(result.error && result.events.length === 0, "Error turned into empty success");
});
await check("MKK explicit program days and closure dates are not continuous daily events", async () => {
  const card = '<div class="program-box"><h3>Diósgyőri Advent 2026</h3><div class="description"><a href="/program/diosgyori-advent-2026-p1332">Részletek</a><p>2026.11.29. - 2026.12.20.</p></div></div>';
  const responseFor = params => params.resource === "list" ? `<div class="js-programs-target">${card}</div>` : params.resource === "calendar" ? '<div class="loader-box"></div>' : '<div id="details"><div class="col-12"><p><strong>november 29.</strong></p><p><strong>december 6.</strong></p><p><strong>december 13.</strong></p><p><strong>december 20.</strong></p></div></div>';
  const series = await run("mkk", "2026-12-14", responseFor);
  const { eventsOnDays } = await import("/lib/events.js");
  assert(!series.error && series.warnings.length === 0, "Schedule parsing failed");
  assert(eventsOnDays(deduplicate(series.events), ["2026-12-14"]).length === 0, "Off-day invented");
  assert(eventsOnDays(deduplicate(series.events), ["2026-12-13"]).length === 1, "Published day lost");
  const closed = await run("mkk", "2026-12-14", params => params.resource === "detail" ? '<div id="details"><div class="col-12">DECEMBER 14-ÉN MINDEN ZÁRVA!</div></div>' : responseFor(params));
  assert(eventsOnDays(deduplicate(closed.events), ["2026-12-14"]).length === 0, "Explicit closure ignored");
});
window.__browserResults = results;
document.querySelector("#results").textContent = JSON.stringify(results, null, 2);
