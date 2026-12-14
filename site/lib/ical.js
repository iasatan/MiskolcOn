import { addDays, dateParts, validDay } from "./events.js";

const unescapeText = text => text.replace(/\\[nN]/g, "\n").replace(/\\([,;\\])/g, "$1");
function stamp(property) {
  if (!property) return null;
  const { value, params } = property;
  if (params.TZID && params.TZID !== "Europe/Budapest") throw new Error(`Nem támogatott iCalendar időzóna: ${params.TZID}`);
  const match = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!match) throw new Error("Érvénytelen iCalendar dátum.");
  const day = `${match[1]}-${match[2]}-${match[3]}`;
  const result = match[4] ? `${day}T${match[4]}:${match[5]}:${match[6]}${match[7] ?? ""}` : day;
  if (!validDay(day) || !dateParts(result)) throw new Error("Érvénytelen iCalendar időpont.");
  return result;
}
function property(line) {
  const colon = line.indexOf(":");
  if (colon < 1) throw new Error("Érvénytelen iCalendar mező.");
  const [name, ...parameters] = line.slice(0, colon).split(";");
  const params = Object.fromEntries(parameters.map(p => { const i = p.indexOf("="); return [p.slice(0, i).toUpperCase(), p.slice(i + 1).replace(/^"|"$/g, "")]; }));
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}
export function parseICalendar(text, days) {
  if (!text.includes("BEGIN:VCALENDAR") || !text.includes("END:VCALENDAR")) throw new Error("Nem érvényes iCalendar válasz.");
  const records = []; let record = null;
  for (const line of text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/)) {
    if (line === "BEGIN:VEVENT") record = {};
    else if (line === "END:VEVENT" && record) { records.push(record); record = null; }
    else if (record && line && !line.startsWith("BEGIN:") && !line.startsWith("END:")) {
      const field = property(line);
      (record[field.name] ??= []).push(field);
    }
  }
  const events = [], warnings = [];
  const overrides = new Set(records.filter(r => r["RECURRENCE-ID"]).map(r => `${r.UID?.[0]?.value}|${stamp(r["RECURRENCE-ID"][0])}`));
  for (const r of records) {
    try {
      const start = stamp(r.DTSTART?.[0]), end = stamp(r.DTEND?.[0]);
      if (!start || !r.SUMMARY?.[0]) throw new Error("Az iCalendar eseménynek nincs dátuma vagy címe.");
      const base = {
        title: unescapeText(r.SUMMARY[0].value), description: unescapeText(r.DESCRIPTION?.[0]?.value ?? ""),
        start, end, endExclusive: start.length === 10,
        sourceUrl: r.URL?.[0]?.value, venue: unescapeText(r.LOCATION?.[0]?.value ?? ""),
        category: unescapeText(r.CATEGORIES?.[0]?.value ?? ""), imageUrl: r.ATTACH?.[0]?.value,
        status: r.STATUS?.[0]?.value === "CANCELLED" ? "cancelled" : "scheduled",
      };
      const starts = [start, ...(r.RDATE ?? []).flatMap(p => p.value.split(",").map(value => stamp({ ...p, value })))];
      if (r.RRULE) {
        const rule = Object.fromEntries(r.RRULE[0].value.split(";").map(v => v.split("=")));
        const supported = ["FREQ", "INTERVAL", "UNTIL", "COUNT", "BYDAY"];
        if (!["DAILY", "WEEKLY"].includes(rule.FREQ) || Object.keys(rule).some(k => !supported.includes(k)) ||
            (rule.BYDAY && !/^(MO|TU|WE|TH|FR|SA|SU)(,(MO|TU|WE|TH|FR|SA|SU))*$/.test(rule.BYDAY))) {
          throw new Error("Nem támogatott ismétlődési szabály; az eseményt nem találgatjuk.");
        }
        const interval = Number(rule.INTERVAL ?? 1), count = Number(rule.COUNT ?? Infinity);
        if (!Number.isInteger(interval) || interval < 1 || count < 1 || (rule.COUNT && !Number.isInteger(count))) throw new Error("Érvénytelen ismétlődési korlát.");
        const from = start.slice(0, 10), last = [...days].sort().at(-1), until = rule.UNTIL ? stamp({ value: rule.UNTIL, params: {} }) : null;
        const weekdays = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
        const baseWeekday = new Date(`${from}T12:00:00Z`).getUTCDay();
        let generated = 0;
        const span = Math.round((Date.parse(`${last}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
        if (span > 3660) throw new Error("Az ismétlődés időtartománya túl nagy.");
        for (let offset = 0; offset <= span && generated < count; offset++) {
          const day = addDays(from, offset), weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
          const weekOffset = Math.floor((offset + (baseWeekday + 6) % 7) / 7);
          const eligible = rule.FREQ === "DAILY" ? offset % interval === 0 : weekOffset % interval === 0 && (rule.BYDAY ? rule.BYDAY.split(",").includes(weekdays[weekday]) : weekday === baseWeekday);
          if (!eligible) continue;
          const occurrence = day + start.slice(10);
          if (until && occurrence > until) break;
          generated++;
          starts.push(occurrence);
        }
      }
      const excluded = new Set((r.EXDATE ?? []).flatMap(p => p.value.split(",").map(value => stamp({ ...p, value }))));
      for (const occurrence of new Set(starts)) {
        if (excluded.has(occurrence) || (!r["RECURRENCE-ID"] && overrides.has(`${r.UID?.[0]?.value}|${occurrence}`))) continue;
        const shift = Math.round((Date.parse(`${occurrence.slice(0, 10)}T12:00:00Z`) - Date.parse(`${start.slice(0, 10)}T12:00:00Z`)) / 86400000);
        events.push({ ...base, start: occurrence, end: end ? addDays(end.slice(0, 10), shift) + end.slice(10) : null });
      }
    } catch (error) { warnings.push(error.message); }
  }
  return { events, warnings };
}
