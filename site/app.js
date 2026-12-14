import { CONFIG } from "./config.js";
import { SOURCES, UNAVAILABLE } from "./adapters/index.js";
import { CATEGORIES, TIMEZONE, addDays, dayInBudapest, deduplicate, eventsOnDays, matchesFilters, validDay, weekend, safeUrl } from "./lib/events.js";
import { createRequester, discoverSource, pool } from "./lib/discovery.js";
import { readCache, writeCache } from "./lib/storage.js";

const $ = selector => document.querySelector(selector);
const node = (tag, className, text) => { const element = document.createElement(tag); if (className) element.className = className; if (text != null) element.textContent = text; return element; };
const today = dayInBudapest();
const queryDay = new URL(location.href).searchParams.get("date");
let days = [queryDay && validDay(queryDay) ? queryDay : today];
let mode = "day", categories = new Set(), visibleLimit = 60, generation = 0, controller = null;
let states = new Map(), filteredEvents = [], renderedEvents = [];
const icons = ["♫", "◈", "▷", "♡", "♧", "⚑", "▧", "✧", "◎", "⋯"];
const dateFormat = new Intl.DateTimeFormat("hu-HU", { timeZone: TIMEZONE, month: "long", day: "numeric", weekday: "long" });
const timestampFormat = new Intl.DateTimeFormat("hu-HU", { timeZone: TIMEZONE, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const displayDay = day => dateFormat.format(new Date(`${day}T12:00:00Z`));
const displayTimestamp = timestamp => timestamp && Number.isFinite(Date.parse(timestamp)) ? timestampFormat.format(new Date(timestamp)) : "Nem ellenőrzött";

function externalLink(label, url, className) {
  const anchor = node("a", className, label);
  anchor.href = safeUrl(url) ?? "#forrasok";
  anchor.target = "_blank"; anchor.rel = "noopener noreferrer"; anchor.referrerPolicy = "no-referrer";
  return anchor;
}
function reportStorage(message) {
  $("#storage-notice").hidden = false;
  $("#storage-notice").textContent = message;
}
function filters() {
  return { categories, day: days[0], keyword: $("#keyword").value.trim(), price: $("#price").value, time: $("#time").value, environment: $("#environment").value, family: $("#family").checked };
}
function eventTime(event) {
  if (event.startDate < days[0]) return "Többnapos program";
  return event.startTime ?? "Időpont nem ismert";
}
function openDetails(event) {
  const content = $("#detail-content");
  const title = node("h2", "", event.title); title.id = "detail-title";
  const description = node("p", "", event.description ?? "Részletes leírás az eredeti forrás oldalán.");
  const data = node("dl");
  const values = [
    ["Kezdés", `${event.startDate} ${event.startTime ?? "– időpont nem ismert"}`],
    ["Befejezés", event.endDate ? `${event.endDate} ${event.endTime ?? "– időpont nem ismert"}` : "Nem ismert"],
    ["Helyszín", event.venue ?? "Nem ismert"], ["Cím", event.address ?? "Nem ismert"],
    ["Kategória", event.category], ["Ár", event.price ?? (event.isFree === true ? "Ingyenes" : "Nem ismert")],
    ["Jelleg", event.environment === "indoor" ? "Beltéri" : event.environment === "outdoor" ? "Szabadtéri" : "Nem igazolt"],
    ["Családbarát", event.familyFriendly === true ? "Igazolt" : event.familyFriendly === false ? "Nem" : "Nem igazolt"],
    ["Állapot", event.status === "cancelled" ? "Elmarad / törölve" : event.status === "postponed" ? "Halasztva / időpontváltozás" : "Közzétett esemény"],
    ["Időzóna", TIMEZONE],
  ];
  for (const [label, value] of values) data.append(node("dt", "", label), node("dd", "", value));
  const sources = node("ul");
  for (const source of event.sources) {
    const item = node("li"); item.append(externalLink(source.name, source.url), node("span", "", ` · Ellenőrzés: ${displayTimestamp(source.verifiedAt)}`)); sources.append(item);
  }
  content.replaceChildren(title, description, data, node("h3", "", "Eredeti források"), sources,
    node("p", "muted", "A többnapos dátum egy közzétett időszak, nem folyamatos nyitvatartás. A részleteket és az aktuális jegyárat a szervezőnél ellenőrizd."));
  if (event.ticketUrl && event.status !== "cancelled") content.append(externalLink("Jegyek a szolgáltatónál ↗", event.ticketUrl, "detail-ticket"));
  $("#details").showModal();
}
function eventCard(event) {
  const card = node("article", "event-card"); card.dataset.category = event.category;
  if (event.imageUrl) {
    const image = node("img", "card-image"); image.src = event.imageUrl; image.alt = ""; image.loading = "lazy"; image.decoding = "async"; image.referrerPolicy = "no-referrer"; image.width = 360; image.height = 170;
    image.addEventListener("error", () => image.replaceWith(node("div", "card-accent")), { once: true });
    card.append(image);
  } else card.append(node("div", "card-accent"));
  const body = node("div", "card-body"), top = node("div", "card-time-row");
  top.append(node("span", `event-time${eventTime(event).length > 5 ? " small" : ""}`, eventTime(event)), node("span", "tag", event.category));
  body.append(top, node("h3", "", event.title));
  const location = node("div", "event-location");
  location.append(node("span", "", "⌖"), node("span", "", event.venue ?? "Helyszín nem ismert")); body.append(location);
  if (event.description) body.append(node("p", "event-description", event.description));
  const badges = node("div", "event-badges");
  if (event.status !== "scheduled") badges.append(node("span", "tag cancelled", event.status === "cancelled" ? "Elmarad / törölve" : "Időpontváltozás"));
  if (event.endDate && event.endDate > event.startDate) badges.append(node("span", "tag", "Többnapos · ellenőrizd a napi programot"));
  if (mode === "weekend") badges.append(node("span", "tag", displayDay(event.startDate)));
  if (event.familyFriendly === true) badges.append(node("span", "tag", "Családbarát"));
  if (event.environment === "outdoor") badges.append(node("span", "tag", "Szabadtéri"));
  if (badges.childNodes.length) body.append(badges);
  body.append(node("div", `event-price${event.isFree === true ? " free" : ""}`, event.price ?? (event.isFree === true ? "Ingyenes" : "Ár nem ismert")));
  const source = node("div", "card-source", `${event.sourceName}${event.sources.length > 1 ? ` + ${event.sources.length - 1} forrás` : ""} · ${displayTimestamp(event.verifiedAt)}`);
  const actions = node("div", "card-actions");
  const details = node("button", "", "Részletek ↗"); details.type = "button"; details.addEventListener("click", () => openDetails(event)); details.setAttribute("aria-label", `${event.title} – részletek`);
  actions.append(details);
  if (event.ticketUrl && event.status !== "cancelled") actions.append(externalLink("Jegyek ↗", event.ticketUrl));
  card.append(body, source, actions);
  return card;
}
function renderSources() {
  const items = [];
  for (const source of SOURCES) {
    const state = states.get(source.id);
    const row = node("li"), top = node("div", "source-title-row");
    const labels = { pending: "Várakozik", loading: "Ellenőrzés…", success: "Ellenőrizve", partial: "Hiányos", error: "Nem elérhető", cached: "Gyorsítótár", unconfigured: "Nincs proxy" };
    top.append(externalLink(source.name, source.url), node("span", `source-state ${state.status}`, labels[state.status]));
    row.append(top);
    const count = eventsOnDays(deduplicate(state.events), days).length;
    row.append(node("p", "", `${count} program a kiválasztott időszakban${state.verifiedAt ? ` · ${displayTimestamp(state.verifiedAt)}` : ""}`));
    if (state.coverage) row.append(node("p", "", state.coverage));
    const messages = [...new Set([state.error, ...state.warnings].filter(Boolean))];
    if (messages.length) {
      const details = node("details"), summary = node("summary", "", `${messages.length} megjegyzés / hiba`), list = node("ul");
      messages.forEach(message => list.append(node("li", "", message))); details.append(summary, list); row.append(details);
    }
    items.push(row);
  }
  $("#source-list").replaceChildren(...items);
}
function render() {
  renderedEvents = eventsOnDays(deduplicate([...states.values()].flatMap(state => state.events)), days);
  filteredEvents = renderedEvents.filter(event => matchesFilters(event, filters()));
  $("#count").textContent = renderedEvents.length;
  $("#filter-count").textContent = filteredEvents.length !== renderedEvents.length ? `${filteredEvents.length} program felel meg a szűrőknek (${renderedEvents.length} felfedezett programból).` : "";
  $("#events").replaceChildren(...filteredEvents.slice(0, visibleLimit).map(eventCard));
  $("#show-more").hidden = filteredEvents.length <= visibleLimit;
  const all = [...states.values()];
  const completed = all.filter(s => !["pending", "loading"].includes(s.status)).length;
  const success = all.filter(s => s.status === "success" || (s.status === "partial" && !s.error && !s.stale)).length;
  const loading = all.some(s => ["pending", "loading"].includes(s.status));
  const incomplete = all.some(s => ["partial", "error", "cached", "unconfigured"].includes(s.status));
  $("#progress").value = completed;
  $("#refresh").disabled = loading;
  $("#progress-message").textContent = loading
    ? `${completed}/${SOURCES.length} forrás feldolgozva · ${success} sikeresen ellenőrizve. A keresés folyamatban…`
    : `${success}/${SOURCES.length} forrás sikeresen ellenőrizve · ${incomplete ? "Az adatgyűjtés hiányos." : "Az elérhető források feldolgozása befejeződött."}`;
  const times = renderedEvents.map(e => e.verifiedAt).filter(Boolean).sort();
  $("#freshness").textContent = times.length ? `Adatellenőrzések: ${displayTimestamp(times[0])} – ${displayTimestamp(times.at(-1))}. A korábbi gyorsítótár nem új ellenőrzés.` : "Még nincs ellenőrzött eseményadat. A források közzétett időtartománya eltérhet.";
  $("#empty").hidden = filteredEvents.length > 0;
  if (!filteredEvents.length) {
    $("#empty-title").textContent = loading ? "Keressük a programokat…" : renderedEvents.length ? "Nincs találat ezekkel a szűrőkkel" : incomplete ? "Nincs igazolható találat – hiányos gyűjtés" : "Nem találtunk programot erre a napra";
    $("#empty-message").textContent = loading ? "A találatok azonnal megjelennek, ahogy a források elkészülnek." : renderedEvents.length ? "Próbálj más kategóriát, vagy töröld a szűrőket." : incomplete ? "Egyes források nem elérhetők vagy nem teljesek. Ez nem jelenti azt, hogy Miskolcon nincs program." : "Az ellenőrzött nyilvános forrásokban nincs erre a napra találat. Válassz másik napot, vagy nézd meg a szervezők naptárait.";
  }
  renderSources();
}
let queued = false;
function scheduleRender() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}
function updateDates() {
  $("#date").value = days[0];
  $("#selected-date").textContent = days.map(displayDay).join(" – ");
  for (const button of document.querySelectorAll("[data-date]")) button.setAttribute("aria-pressed", String(button.dataset.date === "weekend" ? mode === "weekend" : mode !== "weekend" && days[0] === (button.dataset.date === "today" ? dayInBudapest() : addDays(dayInBudapest(), 1))));
  const url = new URL(location.href); url.searchParams.set("date", days[0]); history.replaceState(null, "", url);
}
async function load(force = false) {
  controller?.abort();
  controller = new AbortController(); const signal = controller.signal, token = ++generation;
  visibleLimit = 60;
  states = new Map(SOURCES.map(s => [s.id, { status: "pending", events: [], warnings: [] }]));
  updateDates();
  const workerUrl = CONFIG.workerUrl;
  if (!workerUrl) {
    $("#configuration").hidden = false;
    $("#configuration").textContent = "A programgyűjtés még nincs bekapcsolva. A webhely üzemeltetőjének telepítenie kell a Cloudflare Workert, majd megadnia annak URL-jét a site/config.js fájlban. Nincs beépített vagy kitalált eseménylista.";
    for (const state of states.values()) state.status = "unconfigured";
    render(); return;
  }
  let worker;
  try {
    worker = new URL(workerUrl);
    const localDevelopment = location.hostname === "127.0.0.1" && worker.hostname === "127.0.0.1" && worker.port === "8787" && worker.protocol === "http:";
    if ((!localDevelopment && worker.protocol !== "https:") || worker.username || worker.password || worker.search || worker.hash) throw new Error("HTTPS Worker URL szükséges.");
  } catch (error) {
    $("#configuration").hidden = false; $("#configuration").textContent = `Hibás proxybeállítás: ${error.message}`;
    for (const state of states.values()) state.status = "unconfigured";
    render(); return;
  }
  $("#configuration").hidden = true;
  const requestedDays = [...days], request = createRequester(worker.href, CONFIG.requestConcurrency, signal), run = pool(CONFIG.sourceConcurrency);
  for (const source of SOURCES) {
    const key = `${source.id}.${requestedDays.join("_")}`, cached = readCache(key, reportStorage);
    if (cached) states.set(source.id, { ...cached, status: "cached" });
  }
  render();
  await Promise.all(SOURCES.map(source => run(async () => {
    if (signal.aborted) return;
    const key = `${source.id}.${requestedDays.join("_")}`, state = states.get(source.id);
    if (!force && state.savedAt && Date.now() - state.savedAt < CONFIG.cacheMinutes * 60000 && !state.stale && !state.error) {
      state.status = state.warnings.length ? "partial" : "success"; scheduleRender(); return;
    }
    state.status = "loading"; scheduleRender();
    try {
      const result = await discoverSource(source, {
        days: requestedDays, signal, request, maxDetails: CONFIG.maxDetailPages,
        onProgress(events) {
          if (token !== generation) return;
          states.set(source.id, { ...state, status: "loading", events: deduplicate([...state.events, ...events]) });
          scheduleRender();
        },
      });
      if (signal.aborted || token !== generation) return;
      if (result.error && state.events.length) {
        result.events = deduplicate([...state.events, ...result.events]);
        result.warnings.push("A korábbi adatok megmaradtak; az új ellenőrzés sikertelen.");
      }
      const status = result.error ? "error" : result.warnings.length || result.stale ? "partial" : "success";
      states.set(source.id, { ...result, status });
      if (!result.error && !result.stale) writeCache(key, result, reportStorage);
      scheduleRender();
    } catch (error) {
      if (!signal.aborted && token === generation) {
        states.set(source.id, { ...state, status: "error", error: error.message }); scheduleRender();
      }
    }
  })));
}
const allCategory = node("button", "", "Összes"); allCategory.type = "button"; allCategory.dataset.category = ""; allCategory.setAttribute("aria-pressed", "true");
$("#categories").append(allCategory);
CATEGORIES.forEach((name, index) => {
  const button = node("button"); button.type = "button"; button.dataset.category = name; button.setAttribute("aria-pressed", "false");
  const icon = node("span", "cat-icon", icons[index]); icon.setAttribute("aria-hidden", "true");
  button.append(icon, document.createTextNode(name)); $("#categories").append(button);
});
$("#categories").addEventListener("click", event => {
  const button = event.target.closest("button[data-category]"); if (!button) return;
  const cat = button.dataset.category;
  if (!cat) {
    categories.clear();
    for (const item of $("#categories").querySelectorAll("button")) item.setAttribute("aria-pressed", String(item === button));
  } else {
    if (categories.has(cat)) {
      categories.delete(cat);
    } else {
      categories.add(cat);
    }
    button.setAttribute("aria-pressed", String(categories.has(cat)));
    $("#categories").querySelector("button:first-child").setAttribute("aria-pressed", String(categories.size === 0));
  }
  visibleLimit = 60;
  render();
});
for (const button of document.querySelectorAll("[data-date]")) button.addEventListener("click", () => {
  mode = button.dataset.date === "weekend" ? "weekend" : "day";
  days = mode === "weekend" ? weekend() : [addDays(dayInBudapest(), button.dataset.date === "tomorrow" ? 1 : 0)]; void load();
});
$("#date").addEventListener("change", () => {
  if (!$("#date").checkValidity() || !validDay($("#date").value)) { $("#date").reportValidity(); return; }
  mode = "day"; days = [$("#date").value]; void load();
});
$("#previous").addEventListener("click", () => { mode = "day"; days = [addDays(days[0], -1)]; void load(); });
$("#next").addEventListener("click", () => { mode = "day"; days = [addDays(days[0], 1)]; void load(); });
$("#refresh").addEventListener("click", () => void load(true));
$("#filters").addEventListener("submit", event => event.preventDefault());
$("#filters").addEventListener("input", () => { visibleLimit = 60; scheduleRender(); });
$("#filters").addEventListener("reset", () => {
  categories.clear(); visibleLimit = 60;
  for (const button of $("#categories").querySelectorAll("button")) button.setAttribute("aria-pressed", String(!button.dataset.category));
  setTimeout(render, 0);
});
$("#show-more").addEventListener("click", () => { visibleLimit += 60; render(); });
$("#close-details").addEventListener("click", () => $("#details").close());
$("#details").addEventListener("click", event => { if (event.target === $("#details")) { const bounds = $("#details").getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) $("#details").close(); } });
for (const source of UNAVAILABLE) {
  const item = node("li"); item.append(externalLink(source.name, source.url), document.createTextNode(` — ${source.reason}`)); $("#limitations").append(item);
}
void load();
