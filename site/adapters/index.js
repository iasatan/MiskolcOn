import { loadVisit } from "./visit.js";
import { loadMkk } from "./mkk.js";
import { loadRadar, loadCinema } from "./radar.js";
import { loadLibrary, loadTheatre, loadOrchestra, loadSports } from "./official.js";

export const SOURCES = [
  { id: "library", name: "II. Rákóczi Ferenc Könyvtár", url: "https://www.rfmlib.hu", load: loadLibrary },
  { id: "mnsz", name: "Miskolci Nemzeti Színház", url: "https://mnsz.hu", load: loadTheatre },
  { id: "mkk", name: "Miskolci Kulturális Központ", url: "https://miskolcikultkozpont.hu", load: loadMkk },
  { id: "visit", name: "VisitMiskolc", url: "https://www.visitmiskolc.hu", load: loadVisit },
  { id: "radar", name: "Programradar", url: "https://programradar.hu", load: loadRadar },
  { id: "cinema", name: "Programradar · moziműsor", url: "https://programradar.hu", load: loadCinema },
  { id: "mso", name: "Miskolci Szimfonikus Zenekar", url: "https://mso.hu", load: loadOrchestra },
  { id: "dvtk", name: "DVTK", url: "https://dvtk.eu", load: loadSports },
];
export const UNAVAILABLE = [
  { name: "Jegy.hu közvetlen naptár", url: "https://www.jegy.hu/city/miskolc", reason: "A közvetlen listából nem igazolt teljes, dátumhoz kötött adatstruktúra. Jegylinkek a hivatalos műsorokból; további események a Programradarból." },
  { name: "Cine-Mis", url: "https://www.cinemis.hu/", reason: "A közvetlen oldal és robots.txt a vizsgálat során hálózati hibával volt elérhetetlen; nincs igazolt közvetlen adapter." },
  { name: "Herman Ottó Múzeum / galériák", url: "https://hermuz.hu/", reason: "A közvetlen hozzáférés 403-as választ adott. Nem kerüljük meg; a gyűjtőnaptárakban közzétett programok jelenhetnek meg." },
  { name: "Helynekem, Rockwell és közösségi programok", url: "https://programradar.hu/programok/miskolc", reason: "A Programradarban közzétett alkalmakból. Közösségi médiát, bejelentkezést és nem igazolt API-t nem használunk." },
];
