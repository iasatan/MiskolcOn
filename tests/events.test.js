import test from "node:test";
import assert from "node:assert/strict";
import { validDay, dateParts, dayInBudapest, addDays, weekend, normalizeEvent, deduplicate, onDay, eventsOnDays, matchesFilters, priceInfo, safeUrl } from "../site/lib/events.js";
import { parseICalendar } from "../site/lib/ical.js";
import { discoverSource, pool } from "../site/lib/discovery.js";
import { readCache } from "../site/lib/storage.js";

const source = { id: "library", name: "Könyvtár", url: "https://www.rfmlib.hu" };
const verified = "2026-12-14T12:00:00Z";
const raw = { title: "Alkossunk együtt!", start: "2026-12-14T14:00", venue: "Petőfi Sándor Könyvtár", sourceUrl: "https://www.rfmlib.hu/event/alkossunk-egyutt/" };
test("processed cache accepts normalized events and explicitly reports corrupt records", () => {
  const storage = globalThis.localStorage;
  const event = normalizeEvent(raw, source, verified);
  let value = { events: [event], warnings: [], savedAt: Date.now() };
  const messages = [];
  globalThis.localStorage = { getItem: () => JSON.stringify(value) };
  try {
    assert.equal(readCache("library.2026-12-14", message => messages.push(message)).events[0].title, raw.title);
    for (const change of [{ title: null }, { sources: null }, { startTime: {} }, { relatedUrls: {} }, { sourceUrl: "javascript:alert(1)" }]) {
      value = { ...value, events: [{ ...event, ...change }] };
      assert.equal(readCache("library.2026-12-14", message => messages.push(message)), null);
    }
    assert.equal(messages.length, 5);
    assert.ok(messages.every(message => message.includes("gyorsítótár")));
  } finally {
    if (storage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = storage;
  }
});
test("date validation, leap days, month boundaries", () => {
  assert.equal(validDay("2026-99-01"), false);
  assert.equal(validDay("2026-02-29"), false);
  assert.equal(validDay("2028-02-29"), true);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});
test("Budapest date and summer/winter offsets, independent of visitor timezone", () => {
  assert.equal(dayInBudapest(new Date("2026-12-14T23:30:00Z")), "2026-12-15");
  assert.deepEqual(dateParts("2026-06-01T22:30:00Z"), { day: "2026-06-02", time: "00:30" });
  assert.deepEqual(dateParts("2026-12-14T14:00"), { day: "2026-12-14", time: "14:00" });
  assert.deepEqual(dateParts("2026-10-25T02:30:00+02:00"), { day: "2026-10-25", time: "02:30" });
  assert.deepEqual(dateParts("2026-10-25T02:30:00+01:00"), { day: "2026-10-25", time: "02:30" });
});
test("weekend uses Saturday and Sunday including current Sunday", () => {
  assert.deepEqual(weekend("2026-12-14"), ["2026-12-19", "2026-12-20"]);
  assert.deepEqual(weekend("2026-12-20"), ["2026-12-19", "2026-12-20"]);
});
test("unknown values stay unknown and malicious links are rejected", () => {
  const event = normalizeEvent(raw, source, verified);
  for (const key of ["endDate", "endTime", "description", "price", "isFree", "familyFriendly", "environment", "ticketUrl", "address"]) assert.equal(event[key], null);
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("https://user:password@example.com"), null);
  assert.equal(priceInfo("4200 Ft, 4800 Ft").isFree, false);
  assert.equal(priceInfo("Ingyenes").isFree, true);
  assert.equal(priceInfo("Adomány").isFree, null);
});
test("inclusive multi-day, exclusive all-day end, midnight end and uncertain ranges", () => {
  const event = normalizeEvent({ ...raw, start: "2026-12-13", end: "2026-12-15" }, source, verified);
  assert.equal(onDay(event, "2026-12-14"), true);
  assert.equal(onDay(event, "2026-12-16"), false);
  assert.equal(onDay({ ...event, endExclusive: true }, "2026-12-15"), false);
  assert.equal(onDay({ ...event, endTime: "00:00" }, "2026-12-15"), false);
  assert.equal(onDay({ ...event, dateUncertain: true }, "2026-12-14"), false);
});
test("deduplication combines sources but preserves separate performances and venues", () => {
  const official = normalizeEvent(raw, source, verified);
  const radar = normalizeEvent({ ...raw, title: "ALKOSSUNK EGYÜTT!", price: "4000 Ft", sourceUrl: "https://programradar.hu/e/c20357552d7476bc" }, { id: "radar", name: "Programradar", url: "https://programradar.hu" }, verified);
  const later = normalizeEvent({ ...raw, start: "2026-12-14T16:00" }, source, verified);
  const elsewhere = normalizeEvent({ ...raw, venue: "Másik helyszín" }, source, verified);
  const result = deduplicate([radar, official, later, elsewhere]);
  assert.equal(result.length, 3);
  assert.equal(result[0].sources.length, 2);
  assert.equal(result[0].price, "4000 Ft");
  assert.equal(result[0].sourceId, "library");
});
test("verified MÜHA aliases merge and cancellation survives official priority", () => {
  const a = normalizeEvent({ ...raw, title: "MAESTRO BÉRLET 3.", venue: "MÜHA - Hangversenyterem" }, { ...source, id: "mkk" }, verified);
  const b = normalizeEvent({ ...raw, title: "Maestro bérlet 3.", venue: "MÜHA - Művészetek Háza", status: "cancelled" }, { ...source, id: "radar" }, verified);
  const result = deduplicate([a, b]);
  assert.equal(result.length, 1);
  assert.equal(result[0].status, "cancelled");
});
test("multi-day programs merge by verified source identity despite conflicting advertised times", () => {
  const officialUrl = "https://miskolcikultkozpont.hu/program/miskolc-advent-2026-p1294";
  const a = normalizeEvent({ ...raw, title: "Miskolc Advent 2026", start: "2026-11-27T16:00", end: "2026-12-30", venue: "Szent István tér", sourceUrl: officialUrl }, { ...source, id: "mkk" }, verified);
  const b = normalizeEvent({ ...raw, title: "Miskolc Advent 2026", start: "2026-11-27T16:30", end: "2026-12-30", venue: "Magyarország, 3530 Miskolc, Szent István tér", sourceUrl: "https://www.visitmiskolc.hu/hu/esemenyek/miskolc-advent-2026", relatedUrls: [officialUrl] }, { ...source, id: "visit" }, verified);
  assert.equal(deduplicate([a, b]).length, 1);
  assert.equal(deduplicate([a, b])[0].startTime, "16:00");
  assert.equal(deduplicate([a, { ...b, relatedUrls: [] }]).length, 2);
});
test("time/category/keyword filters do not classify unknown properties", () => {
  const event = normalizeEvent(raw, source, verified);
  assert.equal(matchesFilters(event, { keyword: "alkossunk" }), true);
  assert.equal(matchesFilters(event, { time: "afternoon" }), true);
  assert.equal(matchesFilters(event, { time: "evening" }), false);
  assert.equal(matchesFilters(event, { price: "free" }), false);
  assert.equal(matchesFilters(event, { family: true }), false);
  assert.equal(matchesFilters(event, { environment: "indoor" }), false);
  assert.equal(matchesFilters({ ...event, startDate: "2026-12-13", endDate: "2026-12-15" }, { time: "afternoon", day: "2026-12-14" }), false);
});
test("explicit program dates and closures override duplicate broad advertised ranges", () => {
  const official = normalizeEvent({ ...raw, start: "2026-11-29T16:30", end: "2026-12-20T17:30", occurrenceDates: ["2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20"] }, { ...source, id: "mkk" }, verified);
  const broad = normalizeEvent({ ...raw, start: "2026-11-29T16:30", end: "2026-12-20T17:30" }, { ...source, id: "visit" }, verified);
  const merged = deduplicate([broad, official]);
  assert.equal(eventsOnDays(merged, ["2026-12-14"]).length, 0);
  const occurrences = eventsOnDays(merged, ["2026-12-13", "2026-12-20"]);
  assert.equal(occurrences.length, 2);
  assert.equal(occurrences[0].startDate, "2026-12-13");
  assert.equal(occurrences[0].startTime, null);
  assert.notEqual(occurrences[0].id, occurrences[1].id);
  assert.equal(occurrences[1].endTime, "17:30");
  const between = normalizeEvent({ ...raw, title: "MAESTRO BÉRLET 3.", start: "2026-12-14T19:00" }, source, verified);
  assert.deepEqual(eventsOnDays([...merged, between], ["2026-12-13", "2026-12-14", "2026-12-20"]).map(event => event.startDate), ["2026-12-13", "2026-12-14", "2026-12-20"]);
  assert.throws(() => normalizeEvent({ ...raw, occurrenceDates: ["2026-02-30"] }, source, verified), /dátum/);
  const closed = { ...official, occurrenceDates: null, excludedDates: ["2026-12-14"] };
  assert.equal(eventsOnDays(deduplicate([broad, closed]), ["2026-12-14"]).length, 0);
});
test("actual library iCalendar excerpt parses dates, escaped text and image", () => {
  const text = `BEGIN:VCALENDAR
BEGIN:VEVENT
DTSTART;TZID=Europe/Budapest:20261214T140000
DTEND;TZID=Europe/Budapest:20261214T150000
UID:5738-1797256800-1797260400@www.rfmlib.hu
SUMMARY:Alkossunk együtt!
DESCRIPTION:A foglalkozás díja: 4000 Ft/fő\\, mely tartalmazza a szükséges eszközöket.
URL:https://www.rfmlib.hu/event/alkossunk-egyutt/
LOCATION:Petőfi Sándor Könyvtár\\, Nagy Lajos király útja 16.\\, Miskolc\\, 3534
END:VEVENT
END:VCALENDAR`;
  const { events, warnings } = parseICalendar(text, ["2026-12-14"]);
  assert.equal(warnings.length, 0);
  assert.equal(events[0].end, "2026-12-14T15:00:00");
  assert.ok(events[0].venue.includes(", Miskolc,"));
});
test("recurrence handles weekly rules, EXDATE, RDATE, count and overrides", () => {
  // Synthetic recurrence data only for tests, never displayed by the application.
  const text = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:recurrence-test
SUMMARY:Recurrence test
DTSTART;TZID=Europe/Budapest:20261214T100000
DTEND;TZID=Europe/Budapest:20261214T110000
RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4
EXDATE;TZID=Europe/Budapest:20261216T100000
RDATE;TZID=Europe/Budapest:20261218T100000
URL:https://www.rfmlib.hu/
END:VEVENT
BEGIN:VEVENT
UID:recurrence-test
RECURRENCE-ID;TZID=Europe/Budapest:20261221T100000
SUMMARY:Changed recurrence
DTSTART;TZID=Europe/Budapest:20261221T120000
DTEND;TZID=Europe/Budapest:20261221T130000
STATUS:CANCELLED
URL:https://www.rfmlib.hu/
END:VEVENT
END:VCALENDAR`;
  const { events, warnings } = parseICalendar(text, ["2026-12-25"]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(events.map(e => e.start).sort(), ["2026-12-14T10:00:00", "2026-12-18T10:00:00", "2026-12-21T12:00:00", "2026-12-23T10:00:00"]);
  assert.equal(events.find(e => e.status === "cancelled").end, "2026-12-21T13:00:00");
});
test("unsupported recurrence is reported instead of inventing dates", () => {
  const { events, warnings } = parseICalendar("BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:test\nDTSTART:20261214\nRRULE:FREQ=MONTHLY;BYSETPOS=1\nEND:VEVENT\nEND:VCALENDAR", ["2026-12-14"]);
  assert.equal(events.length, 0); assert.equal(warnings.length, 1);
});
test("one failed source keeps emitted events and reports failure", async () => {
  const progress = [];
  const result = await discoverSource({ ...source, load: async context => { context.emit([raw], verified); throw new Error("Source offline"); } }, {
    days: ["2026-12-14"], signal: new AbortController().signal, request: async () => {}, maxDetails: 5, onProgress: events => progress.push(events),
  });
  assert.equal(result.events.length, 1); assert.equal(result.error, "Source offline"); assert.equal(progress.length, 1);
});
test("concurrency pool never exceeds requested capacity", async () => {
  const run = pool(3); let active = 0, peak = 0;
  await Promise.all(Array.from({ length: 12 }, () => run(async () => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 5)); active--;
  })));
  assert.equal(peak, 3);
});
