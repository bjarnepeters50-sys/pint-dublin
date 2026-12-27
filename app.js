"use strict";

const STORE = "pintkarte.own.v1";
const VISITS = "pintkarte.visits.v1";
const SETTINGS = "pintkarte.settings.v1";
const PROFILE = "pintkarte.profile.v1";
/* Ränge: ab so vielen Pints insgesamt */
const RANKS = [
  [0, "Wassertrinker"],
  [1, "Schaumschnupperer"],
  [5, "Sauflehrling"],
  [10, "Thekengeselle"],
  [20, "Guinness-Gelehrter"],
  [35, "Tresenfrähse"],
  [50, "Großmeister des Gerstensafts"],
  [75, "Kneipenterrorist"],
];
const CATEGORIES = [
  ["mood", "Stimmung"],
  ["pint", "Pint-Qualität"],
  ["value", "Preis-Leistung"],
  ["interior", "Einrichtung"],
];
const DUBLIN_AVG = 7.0; // GetPint-Schnitt County Dublin, Stand 22.12.2026
const OLD_DAYS = 120;
const BEERS = ["Guinness", "Lager", "Cider", "Internationales Bier"]; // wie die Auswahl in index.html
const MAX_BACKUP_BYTES = 100_000_000; // mit Fotos aus der Hall of Fame
const MAX_PRICES = 2000;
const MAX_VISITS = 1000;
const MAX_HALL = 500;
const MAX_PHOTO_CHARS = 2_000_000;
const MAX_AVATAR_CHARS = 300_000;
const MAX_PINTS = 99; // pro Pub
const JPEG_URL = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
const USERNAME = /^[\p{L}\p{N}._-]{2,20}$/u;

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const euro = (n) => "€" + n.toFixed(2).replace(".", ",");
const ageDays = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso + "T12:00:00")) / 864e5));
const ageText = (days) => (days === 0 ? "heute" : days === 1 ? "gestern" : `vor ${days} Tagen`);
const ageShort = (days) => (days < 365 ? `${Math.floor(days / 30)} Mon. alt` : `${Math.floor(days / 365)} J. alt`);
const dateDe = (iso) => iso.split("-").reverse().join(".");
const priceClass = (p) => (p <= settings.good ? "good" : p <= settings.mid ? "mid" : "bad");
const parsePrice = (s) => Math.round(parseFloat(s.replace(",", ".").replace("€", "")) * 100) / 100;
const num = (n) => n.toFixed(1).replace(".", ",");
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

let own = cleanPrices(load(STORE, []));
/* Ein kaputtes Datum kostet beim Laden nicht den ganzen Besuch, er bekommt das heutige */
let visits = cleanVisits(load(VISITS, {}), today()); // { pubId: { date, ratings: {mood: 4, ...}, note, pints } }
let settings = cleanSettings(load(SETTINGS, {})); // { mode, sort, good, mid }
let profile = cleanProfile(load(PROFILE, {})); // { name, photo }
let hall = []; // [{ id, pub, date, text, photo }], kommt aus der IndexedDB
let view = "map";
let mode = settings.mode;
let sort = settings.sort;
let position = null;
let openId = null;

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    /* bittet den Browser, die Daten nicht von selbst zu löschen */
    navigator.storage?.persist?.().catch(() => {});
    return true;
  } catch { return false; }
}

/* Echtes Kalenderdatum als JJJJ-MM-TT, "2026-02-31" zählt nicht */
function isDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T12:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

/* Speicher und Sicherungsdateien sind fremde Eingaben:
   nur übernehmen, was die App selbst so geschrieben haben kann */
function cleanPrices(list) {
  return (Array.isArray(list) ? list : [])
    .filter((o) => o && typeof o.pub === "string" && BEERS.includes(o.beer) && Number(o.price) >= 1 && Number(o.price) <= 20 && isDate(o.date) && Number.isFinite(o.ts))
    .map((o) => ({ pub: o.pub, beer: o.beer, price: Number(o.price), date: o.date, ts: o.ts }));
}
function cleanVisits(data, fallbackDate) {
  const entries = [];
  Object.entries(data && typeof data === "object" ? data : {}).forEach(([id, v]) => {
    if (!v || typeof v !== "object") return;
    const date = isDate(v.date) ? v.date : fallbackDate;
    if (!date) return;
    const ratings = {};
    CATEGORIES.forEach(([key]) => { if ([1, 2, 3, 4, 5].includes(v.ratings?.[key])) ratings[key] = v.ratings[key]; });
    /* Besuche von vor dem Pint-Zähler gelten als ein Pint */
    const pints = Number.isInteger(v.pints) && v.pints >= 0 && v.pints <= MAX_PINTS ? v.pints : 1;
    entries.push([id, { date, ratings, note: typeof v.note === "string" ? v.note.slice(0, 500) : "", pints }]);
  });
  return Object.fromEntries(entries);
}

function cleanSettings(data) {
  const limits = [Number(data?.good), Number(data?.mid)];
  const valid = limits.every((n) => n >= 1 && n <= 20) && limits[0] < limits[1];
  return {
    mode: data?.mode === "cheapest" ? "cheapest" : "guinness",
    sort: data?.sort === "near" ? "near" : "price",
    good: valid ? limits[0] : 5.5,
    mid: valid ? limits[1] : 6.5,
  };
}
function cleanProfile(data) {
  const { name, photo } = data || {};
  return {
    name: typeof name === "string" && USERNAME.test(name) ? name : "",
    photo: typeof photo === "string" && photo.length <= MAX_AVATAR_CHARS && JPEG_URL.test(photo) ? photo : "",
  };
}
function cleanHall(list) {
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && Number.isFinite(e.id) && typeof e.pub === "string" && isDate(e.date)
      && typeof e.photo === "string" && e.photo.length <= MAX_PHOTO_CHARS && JPEG_URL.test(e.photo))
    .map((e) => ({ id: e.id, pub: e.pub, date: e.date, text: typeof e.text === "string" ? e.text.slice(0, 500) : "", photo: e.photo }));
}

/* Gesamtnote = Schnitt der vergebenen Kategorien, null ohne Bewertung */
function score(visit) {
  const given = CATEGORIES.map(([key]) => visit.ratings[key]).filter(Boolean);
  return given.length ? given.reduce((a, b) => a + b, 0) / given.length : null;
}

const totalPints = () => Object.values(visits).reduce((sum, v) => sum + v.pints, 0);
const rankIndex = (pints) => RANKS.filter(([from]) => pints >= from).length - 1;
const pintWord = (n) => `${n} ${n === 1 ? "Pint" : "Pints"}`;

/* Alle Angebote eines Pubs. Ein eigener Eintrag ersetzt ältere derselben Sorte. */
function offers(pub) {
  const mine = own.filter((o) => o.pub === pub.id).map((o) => ({ ...o, source: "Du", mine: true }));
  const all = mine.sort((a, b) => b.ts - a.ts);
  if (pub.price) all.push({ price: pub.price, beer: pub.beer, date: pub.date, source: "GetPint", verified: pub.verified });
  const seen = new Set();
  return all.map((o) => {
    const replaced = seen.has(o.beer);
    seen.add(o.beer);
    return { ...o, replaced };
  });
}

function best(pub) {
  const valid = offers(pub).filter((o) => !o.replaced && (mode === "cheapest" || o.beer === "Guinness"));
  return valid.sort((a, b) => a.price - b.price)[0] || null;
}

function distance(pub) {
  if (!position) return null;
  const rad = Math.PI / 180;
  const dLat = (pub.lat - position.lat) * rad;
  const dLon = (pub.lon - position.lng) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(pub.lat * rad) * Math.cos(position.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(a));
}
/* Luftlinie * 1,3 als Umweg-Faktor, 80 m pro Minute */
const walk = (m) => (m === null ? "" : ` · ca. ${Math.max(1, Math.round((m * 1.3) / 80))} Min. zu Fuß`);

function ranked() {
  const rows = PUBS.map((pub) => ({ pub, offer: best(pub), dist: distance(pub) })).filter((r) => r.offer);
  const byPrice = (a, b) => a.offer.price - b.offer.price || b.offer.date.localeCompare(a.offer.date);
  return rows.sort(sort === "near" && position ? (a, b) => a.dist - b.dist : byPrice);
}

/* Besuchte Pubs, beste Note zuerst */
function visited() {
  return PUBS.filter((p) => visits[p.id])
    .map((pub) => ({ pub, visit: visits[pub.id], score: score(visits[pub.id]), dist: distance(pub) }))
    .sort((a, b) => (b.score || 0) - (a.score || 0) || b.visit.date.localeCompare(a.visit.date));
}

/* ---------- Listenblatt über der Karte ----------
   drei Höhen: peek = nur Titel, half = halb offen, full = bis unter die Kopfzeile */
const SHEET = ["peek", "half", "full"];
const wide = matchMedia("(min-width: 800px)"); // dort steht die Liste fest neben der Karte
let sheet = "half";

function sheetHeight(state) {
  const room = $("main").clientHeight;
  const nav = document.body.clientHeight - $("#menu").offsetTop; // so viel verdeckt die schwebende Menüleiste
  if (state === "peek") return $("#grip").offsetHeight + nav;
  return state === "half" ? Math.round((room - nav) * 0.45) + nav : room - $("header").offsetHeight;
}
function setSheet(state) {
  sheet = state;
  $("main").dataset.sheet = state;
  $("main").style.setProperty("--sheet", `${sheetHeight(state)}px`);
  $("#gripBar").setAttribute("aria-expanded", String(state === "full"));
}

let drag = null; // { y, height, moved }, solange der Finger auf dem Griff liegt
$("#grip").addEventListener("pointerdown", (e) => {
  if (wide.matches) return;
  drag = { y: e.clientY, height: $("#panel").offsetHeight, moved: false };
  e.currentTarget.setPointerCapture(e.pointerId);
});
$("#grip").addEventListener("pointermove", (e) => {
  if (!drag) return;
  const up = drag.y - e.clientY;
  if (Math.abs(up) > 6) drag.moved = true;
  if (!drag.moved) return;
  $("main").classList.add("dragging");
  const height = Math.min(sheetHeight("full"), Math.max(sheetHeight("peek"), drag.height + up));
  $("main").style.setProperty("--sheet", `${height}px`);
});
function endDrag(e) {
  if (!drag) return;
  const { height, moved } = drag;
  const up = drag.y - e.clientY;
  drag = null;
  $("main").classList.remove("dragging");
  const step = SHEET.indexOf(sheet);
  if (!moved) return setSheet(sheet === "half" ? "full" : "half"); // nur angetippt
  /* zur nächsten Höhe einrasten, ein kurzer Wisch reicht für eine Stufe */
  const nearest = SHEET.reduce((a, b) => (Math.abs(sheetHeight(b) - height - up) < Math.abs(sheetHeight(a) - height - up) ? b : a));
  if (nearest === sheet && Math.abs(up) > 40) setSheet(SHEET[Math.min(2, Math.max(0, step + Math.sign(up)))]);
  else setSheet(nearest);
}
$("#grip").addEventListener("pointerup", endDrag);
$("#grip").addEventListener("pointercancel", endDrag);
/* Tastatur: Enter oder Leertaste auf dem Griff, detail ist nur dort 0 */
$("#gripBar").addEventListener("click", (e) => { if (e.detail === 0) setSheet(sheet === "half" ? "full" : "half"); });
addEventListener("resize", () => { if (view === "map") setSheet(sheet); });

/* tolerance: kleine Punkte lassen sich auch knapp daneben noch antippen */
const map = L.map("map", { renderer: L.canvas({ tolerance: 8 }) });
map.attributionControl.setPrefix(false).setPosition("bottomleft");

/* Zeigt einen Ort in der Mitte des freien Kartenteils zwischen Kopfzeile und Liste */
function showOnMap(latlng, zoom) {
  const hidden = wide.matches ? 0 : (sheetHeight("half") - $("header").offsetHeight) / 2;
  map.setView(map.unproject(map.project(latlng, zoom).add([0, hidden]), zoom), zoom);
}
setSheet(sheet);
showOnMap([53.3455, -6.2655], 14);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const dots = L.layerGroup().addTo(map);
const markers = L.layerGroup().addTo(map);
let me = null;

function addMarker(pub, label, classes, rank) {
  const icon = L.divIcon({ className: "marker", iconSize: [0, 0], html: `<span class="${classes}">${label}</span>` });
  const marker = L.marker([pub.lat, pub.lon], { icon, title: pub.name, zIndexOffset: rank })
    .on("click", () => openDetail(pub.id))
    .addTo(markers);
  /* für die Vorlesefunktion, sonst hört man nur den Preis */
  marker.getElement().setAttribute("aria-label", `${pub.name}, ${label}`);
}
function addDot(pub, style) {
  L.circleMarker([pub.lat, pub.lon], style).on("click", () => openDetail(pub.id)).addTo(dots);
}

/* Farben aus style.css, damit die Karte beim Umfärben mitgeht */
const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* Eine Listenzeile: Kreis links, Name und Zusatz in der Mitte, Wert rechts */
const initial = (name) => [...name.replace(/^the\s+/i, "")][0].toUpperCase();
function row(pub, { lead, seen = false, tags = "", meta, value, valueClass = "", sub = "" }) {
  return `
    <li><button type="button" class="item" data-id="${esc(pub.id)}">
      <span class="lead${seen ? " seen" : ""}">${esc(lead)}</span>
      <span class="name"><strong>${esc(pub.name)}</strong>${tags}</span>
      <span class="price ${valueClass}">${esc(value)}${sub ? `<small>${esc(sub)}</small>` : ""}</span>
      <span class="meta">${esc(meta)}</span>
    </button></li>`;
}

function render() {
  const count = Object.keys(visits).length;
  $("#visitCount").textContent = count ? ` (${count})` : "";
  renderPrices();
  renderVisited();
  renderProfile();
}

/* Ab dieser Zoomstufe steht jeder Preis auf der Karte. Weiter draußen würden sich
   die Schilder verdecken, dort sind mittlere und teure Pubs nur farbige Punkte. */
const LABEL_ZOOM = 15;
let allLabels = false;

function renderMarkers(rows) {
  dots.clearLayers();
  markers.clearLayers();
  allLabels = map.getZoom() >= LABEL_ZOOM;
  const priced = new Set(rows.map((r) => r.pub.id));
  const accent = cssColor("--accent");
  const muted = cssColor("--muted");
  PUBS.filter((p) => !priced.has(p.id)).forEach((p) => addDot(p, visits[p.id]
    ? { radius: 7, color: "#fff", weight: 2, fillColor: accent, fillOpacity: 1 }
    : { radius: 4, color: muted, weight: 0, fillOpacity: 0.55 }));

  rows.forEach(({ pub, offer }) => {
    const level = priceClass(offer.price);
    const seen = Boolean(visits[pub.id]);
    if (!allLabels && level !== "good" && !seen && !offer.mine) {
      addDot(pub, { radius: 6, color: cssColor("--bg"), weight: 1, fillColor: cssColor(`--${level}`), fillOpacity: 1 });
      return;
    }
    const stale = ageDays(offer.date) > OLD_DAYS ? " stale" : "";
    addMarker(pub, (seen ? "✓ " : "") + euro(offer.price), level + stale + (seen ? " visited" : ""), Math.round((20 - offer.price) * 100));
  });
}
map.on("zoomend", () => { if (map.getZoom() >= LABEL_ZOOM !== allLabels) renderMarkers(ranked()); });

/* Zeile unter dem Listentitel: Hinweis zum Standort, sonst die Anzahl */
let notice = "";
function showStatus() {
  const count = PUBS.filter((p) => best(p)).length;
  $("#status").textContent = notice || `${count} mit Preis · ${PUBS.length - count} ohne`;
  if (view === "map" && sheet === "peek") setSheet(sheet); // längerer Text braucht mehr Höhe
}

function renderPrices() {
  const rows = ranked();
  const min = rows.length ? Math.min(...rows.map((r) => r.offer.price)) : 0;
  renderMarkers(rows);
  showStatus();
  $("#list").innerHTML = rows.map(({ pub, offer, dist }) => {
    const visit = visits[pub.id];
    const note = visit ? score(visit) : null;
    return row(pub, {
      lead: visit ? "✓" : initial(pub.name),
      seen: Boolean(visit),
      tags: (offer.price === min ? ' <span class="tag best">Bestpreis</span>' : "")
        + (note ? ` <span class="tag own">${num(note)} ★</span>` : "")
        + (offer.mine ? ' <span class="tag own">dein Preis</span>' : "")
        + (ageDays(offer.date) > OLD_DAYS ? ` <span class="tag old">${ageShort(ageDays(offer.date))}</span>` : ""),
      meta: (pub.address || "") + walk(dist),
      value: euro(offer.price),
      valueClass: priceClass(offer.price),
      sub: offer.beer,
    });
  }).join("");
}

function renderVisited() {
  const rows = visited();

  const rated = rows.filter((r) => r.score);
  const avg = rated.length ? rated.reduce((a, r) => a + r.score, 0) / rated.length : null;
  $("#visitedStatus").textContent = rows.length
    ? `${rows.length} ${rows.length === 1 ? "Pub" : "Pubs"} besucht${avg ? ` · im Schnitt ${num(avg)} ★` : ""}. Beste Bewertung zuerst.`
    : "Noch kein Pub besucht. Tippe auf der Karte auf einen Pub und markiere ihn als besucht.";

  $("#visitedList").innerHTML = rows.map(({ pub, visit, score: s, dist }, i) => row(pub, {
    lead: i + 1,
    seen: true,
    meta: (visit.note || pub.address || "") + walk(dist),
    value: s ? `${num(s)} ★` : "–",
    valueClass: "stars",
    sub: dateDe(visit.date),
  })).join("");
}

/* ---------- Mein Besuch ---------- */
function renderVisit() {
  const visit = visits[openId];
  $("#visitedToggle").checked = Boolean(visit);
  $("#visitForm").hidden = !visit;
  $("#visitError").textContent = "";
  if (!visit) return;
  $("#visitDate").value = visit.date;
  $("#visitNote").value = visit.note;
  renderPints();
  renderStars();
}

function renderPints() {
  const { pints } = visits[openId];
  const total = totalPints();
  $("#pintCount").textContent = pints;
  $("#pintLess").disabled = pints <= 0;
  $("#pintMore").disabled = pints >= MAX_PINTS;
  $("#pintRank").textContent = `Insgesamt ${pintWord(total)} · ${RANKS[rankIndex(total)][1]}`;
}

function renderStars() {
  const visit = visits[openId];
  const total = score(visit);
  $("#total").textContent = total ? `Gesamt: ${num(total)} ★` : "Noch nicht bewertet";
  document.querySelectorAll("#ratings button").forEach((b) => {
    const filled = Number(b.dataset.value) <= (visit.ratings[b.dataset.key] || 0);
    b.classList.toggle("filled", filled);
    b.textContent = filled ? "★" : "☆";
    b.setAttribute("aria-pressed", String(Number(b.dataset.value) === visit.ratings[b.dataset.key]));
  });
}

function saveVisits() {
  $("#visitError").textContent = store(VISITS, visits)
    ? ""
    : "Speichern nicht möglich (privater Modus?). Der Besuch ist nach dem Neuladen weg.";
}

$("#ratings").innerHTML = CATEGORIES.map(([key, label]) => `
  <div class="rating"><span>${label}</span><span>
    ${[1, 2, 3, 4, 5].map((v) => `<button type="button" data-key="${key}" data-value="${v}" aria-label="${label}: ${v} von 5">☆</button>`).join("")}
  </span></div>`).join("");

$("#visitedToggle").addEventListener("change", (e) => {
  if (e.target.checked) {
    visits[openId] = { date: today(), ratings: {}, note: "", pints: 1 };
  } else {
    const visit = visits[openId];
    if ((score(visit) || visit.note || visit.pints > 1) && !confirm("Besuch samt Pints, Bewertung und Notiz löschen?")) {
      e.target.checked = true;
      return;
    }
    delete visits[openId];
  }
  renderVisit();
  saveVisits();
  render();
});
$("#ratings").addEventListener("click", (e) => {
  const { key, value } = e.target.dataset;
  if (!key) return;
  const ratings = visits[openId].ratings;
  /* nochmal auf denselben Stern tippen löscht die Kategorie */
  if (ratings[key] === Number(value)) delete ratings[key];
  else ratings[key] = Number(value);
  renderStars();
  saveVisits();
  render();
});
function addPints(step) {
  const visit = visits[openId];
  visit.pints = Math.min(MAX_PINTS, Math.max(0, visit.pints + step));
  renderPints();
  saveVisits();
  render();
}
$("#pintLess").addEventListener("click", () => addPints(-1));
$("#pintMore").addEventListener("click", () => addPints(1));
$("#visitDate").addEventListener("change", (e) => {
  if (!isDate(e.target.value)) return;
  visits[openId].date = e.target.value;
  saveVisits();
  render();
});
$("#visitNote").addEventListener("input", (e) => {
  visits[openId].note = e.target.value;
  saveVisits();
  renderVisited();
});
$("#removeVisit").addEventListener("click", () => {
  if (!confirm("Besuch samt Pints, Bewertung und Notiz löschen?")) return;
  delete visits[openId];
  renderVisit();
  saveVisits();
  render();
});
$("#visitForm").addEventListener("submit", (e) => e.preventDefault());

/* ---------- Detailansicht ---------- */
function openDetail(id) {
  const pub = PUBS.find((p) => p.id === id);
  if (!pub) return;
  openId = id;
  const list = offers(pub);
  const current = best(pub);
  const saving = current ? DUBLIN_AVG - current.price : 0;
  $("#detailName").textContent = pub.name;
  $("#detailBody").innerHTML = `
    <p class="meta">${esc(pub.address || "Adresse nicht hinterlegt")}${walk(distance(pub))}</p>
    ${saving > 0 ? `<p class="saving ${priceClass(current.price) === "good" ? "good" : "meta"}">${euro(saving)} unter dem Dublin-Schnitt (${euro(DUBLIN_AVG)})</p>` : ""}
    <h3>Preise im Vergleich</h3>
    <div class="card">${list.length ? list.map((o) => `
      <div class="offer${o.replaced ? " replaced" : ""}">
        <span>${esc(o.beer)}<br><span class="meta">${esc(o.source)} · ${esc(dateDe(o.date))} · ${ageText(ageDays(o.date))}${o.verified ? " · verifiziert" : ""}</span>
        ${o.mine ? `<button type="button" data-del="${esc(o.ts)}">löschen</button>` : ""}</span>
        <b class="${priceClass(o.price)}">${euro(o.price)}</b>
      </div>`).join("") : '<p class="meta">Noch kein Preis. Trag den ersten ein.</p>'}</div>
    ${pub.note ? `<p class="note">${esc(pub.note)}</p>` : ""}
    <a class="secondary" target="_blank" rel="noopener"
       href="https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${encodeURIComponent(pub.name + ", " + (pub.address || "") + " Dublin")}">Route in Google Maps</a>`;
  $("#formError").textContent = "";
  renderVisit();
  if (!$("#detail").open) {
    $("#addForm").reset();
    $("#detail").showModal();
    $("#detail").scrollTop = 0;
  }
}

$("#addForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const price = parsePrice(f.price.value);
  if (!(price >= 1 && price <= 20)) {
    $("#formError").textContent = "Bitte einen Preis zwischen 1 und 20 € eingeben.";
    return;
  }
  own.push({ pub: openId, beer: f.beer.value, price, date: today(), ts: Date.now() });
  const saved = store(STORE, own);
  f.price.value = "";
  render();
  openDetail(openId);
  if (!saved) $("#formError").textContent = "Speichern nicht möglich (privater Modus?). Der Preis ist nach dem Neuladen weg.";
});

$("#detailBody").addEventListener("click", (e) => {
  const ts = e.target.dataset.del;
  if (!ts || !confirm("Deinen Preis löschen?")) return;
  own = own.filter((o) => String(o.ts) !== ts);
  store(STORE, own);
  render();
  openDetail(openId);
});

$("#list").addEventListener("click", (e) => {
  const item = e.target.closest(".item");
  if (!item) return;
  const pub = PUBS.find((p) => p.id === item.dataset.id);
  showOnMap([pub.lat, pub.lon], 16);
  openDetail(pub.id);
});

$("#visitedList").addEventListener("click", (e) => {
  const item = e.target.closest(".item");
  if (item) openDetail(item.dataset.id);
});

$("#close").addEventListener("click", () => $("#detail").close());
$("#detail").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

function setActive(attr, value) {
  document.querySelectorAll(`[data-${attr}]`).forEach((b) => {
    const on = b.dataset[attr] === value;
    b.classList.toggle("on", on);
    if (attr !== "view") b.setAttribute("aria-pressed", String(on)); // Filter: aktiver Knopf ist hörbar
  });
}
/* Menüleiste: zeigt nur die Bereiche, deren data-page zur Ansicht passt */
function showView(name) {
  view = name;
  document.body.dataset.screen = view; // style.css legt die Kopfzeile nur auf der Karte darüber
  /* die Einstellungen haben keinen eigenen Knopf unten, sie gehören zum Profil */
  const tab = view === "settings" ? "profile" : view;
  setActive("view", tab);
  document.querySelectorAll("#menu [data-view]").forEach((b) => {
    if (b.dataset.view === tab) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll("[data-page]").forEach((p) => { p.hidden = p.dataset.page !== view; });
  $("#filters").hidden = view !== "map";
  /* Leaflet misst die Karte neu, solange sie versteckt war, kannte es ihre Größe nicht */
  if (view === "map") {
    setSheet(sheet);
    map.invalidateSize();
  }
}
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
document.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
  mode = b.dataset.mode;
  if (!watching) notice = "";
  setActive("mode", mode);
  render();
}));
document.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
  sort = b.dataset.sort;
  setActive("sort", sort);
  if (!watching) notice = "";
  if (sort === "near" && !position) locate(false);
  render();
}));

let watching = false;
let centerNext = false;
function locate(center) {
  centerNext = center;
  if (watching) {
    if (center && position) showOnMap(position, 16);
    return;
  }
  watching = true;
  if (!position) notice = "Standort wird gesucht …";
  showStatus();
  map.locate({ watch: true, enableHighAccuracy: true });
}
map.on("locationfound", (e) => {
  const first = !position;
  position = e.latlng;
  notice = "";
  if (!me) me = L.circleMarker(position, { radius: 8, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1 }).addTo(map);
  me.setLatLng(position);
  if (centerNext) { showOnMap(position, 16); centerNext = false; }
  if (first || sort === "near") render();
});
map.on("locationerror", (e) => {
  map.stopLocate();
  watching = false;
  centerNext = false;
  if (position) return; // der letzte bekannte Standort gilt weiter
  notice = e.code === 1
    ? "Kein Standort. Am iPhone erlaubst du ihn unter Einstellungen › Datenschutz & Sicherheit › Ortungsdienste › Safari-Websites."
    : "Kein Standort gefunden. Versuch es gleich noch einmal.";
  /* ohne Standort ist die Liste nach Preis sortiert, dann soll auch „Preis“ markiert sein */
  sort = "price";
  setActive("sort", sort);
  render();
});
$("#locate").addEventListener("click", () => locate(true));

/* ---------- Sicherung ---------- */
const say = (text) => { $("#backupMsg").textContent = text; };

function readBackup(text) {
  const data = JSON.parse(text);
  if (data?.app !== "pintkarte") throw new Error("fremde Datei");
  const prices = cleanPrices(data.own);
  const seen = cleanVisits(data.visits);
  if (prices.length > MAX_PRICES || Object.keys(seen).length > MAX_VISITS) throw new Error("zu viele Einträge");
  /* ältere Sicherungen haben noch keine Hall of Fame */
  const pints = cleanHall(data.hall);
  if (pints.length > MAX_HALL) throw new Error("zu viele Einträge");
  return { prices, visits: seen, hall: pints, profile: cleanProfile(data.profile) };
}

$("#backupSave").addEventListener("click", async () => {
  if (!own.length && !Object.keys(visits).length && !hall.length && !profile.name) return say("Noch nichts zu sichern.");
  const json = JSON.stringify({ app: "pintkarte", version: 1, own, visits, hall, profile }, null, 1);
  const file = new File([json], `find-your-pint-sicherung-${today()}.txt`, { type: "text/plain" });
  /* Am Handy öffnet sich das Teilen-Menü (Dateien, Drive, Mail), sonst normaler Download */
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return say("Sicherung geteilt.");
    } catch (err) {
      if (err.name === "AbortError") return say("Abgebrochen, nichts gesichert.");
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  say(`Heruntergeladen: ${file.name}`);
});

$("#backupLoad").addEventListener("click", () => $("#backupFile").click());
$("#backupFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > MAX_BACKUP_BYTES) return say("Die Datei ist zu groß für eine Sicherung.");
  let backup;
  try { backup = readBackup(await file.text()); } catch { return say("Das ist keine Sicherung aus dieser App."); }
  const count = Object.keys(backup.visits).length;
  if (!confirm(`${count} Besuche, ${backup.prices.length} Preise und ${backup.hall.length} Pints der Hall of Fame${backup.profile.name ? ` sowie das Profil @${backup.profile.name}` : ""} laden? Was schon eingetragen ist, wird durch die Sicherung ersetzt.`)) return;
  const known = new Set(own.map((o) => `${o.pub}|${o.ts}`));
  own = own.concat(backup.prices.filter((o) => !known.has(`${o.pub}|${o.ts}`)));
  visits = { ...visits, ...backup.visits };
  const ids = new Set(backup.hall.map((p) => p.id));
  hall = hall.filter((p) => !ids.has(p.id)).concat(backup.hall);
  if (backup.profile.name) profile = backup.profile;
  const saved = [store(STORE, own), store(VISITS, visits), store(PROFILE, profile), await saveHall(backup.hall)].every(Boolean);
  render();
  renderHall();
  say(saved ? "Sicherung geladen." : "Geladen, aber Speichern nicht möglich (privater Modus?).");
});

$("#export").addEventListener("click", async () => {
  const name = (id) => PUBS.find((p) => p.id === id)?.name || id;
  const lines = [
    ...own.map((o) => `Preis; ${name(o.pub)}; ${o.beer}; ${euro(o.price)}; ${dateDe(o.date)}`),
    ...Object.entries(visits).map(([id, v]) => {
      const stars = CATEGORIES.filter(([key]) => v.ratings[key]).map(([key, label]) => `${label} ${v.ratings[key]}/5`);
      return ["Besuch", name(id), dateDe(v.date), pintWord(v.pints), ...stars, v.note.replace(/\s+/g, " ")].filter(Boolean).join("; ");
    }),
    ...hall.map((p) => ["Hall of Fame", name(p.pub), dateDe(p.date), p.text.replace(/\s+/g, " ")].filter(Boolean).join("; ")),
  ];
  try {
    if (!lines.length) return say("Noch keine eigenen Einträge.");
    await navigator.clipboard.writeText(lines.join("\n"));
    say("Kopiert.");
  } catch { say("Kopieren nicht möglich."); }
});

/* macht die App installierbar und startet sie auch ohne Netz */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

$("#legend").textContent = `Gestrichelt: Preis älter als ${OLD_DAYS} Tage · Grün gefüllt: besucht · Graue Punkte: kein Preis · Farbige Punkte: Preis beim Heranzoomen`;
render();

/* ---------- Suche ---------- */
const MAX_HITS = 20;
let ring = null;

/* macht "Mary Mac’s" = "mary macs" und "Sin É" = "sin e" */
const plain = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f'\u2018\u2019]/g, "").toLowerCase().trim();

/* Reihenfolge: Name beginnt so, Name enthält es, Straße passt */
function findPubs(query) {
  const q = plain(query);
  if (q.length < 2) return [];
  const rank = (pub) => {
    const name = plain(pub.name);
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    return plain(pub.address || "").includes(q) ? 2 : 3;
  };
  return PUBS.map((pub) => ({ pub, rank: rank(pub) }))
    .filter((hit) => hit.rank < 3)
    .sort((a, b) => a.rank - b.rank || a.pub.name.localeCompare(b.pub.name))
    .slice(0, MAX_HITS)
    .map((hit) => hit.pub);
}

/* Trefferliste unter einem Suchfeld, auch für die Pub-Auswahl der Hall of Fame */
function showHits(query, box) {
  box.hidden = plain(query).length < 2;
  box.innerHTML = findPubs(query).map((pub) => {
    const offer = best(pub);
    return row(pub, {
      lead: visits[pub.id] ? "✓" : initial(pub.name),
      seen: Boolean(visits[pub.id]),
      meta: (pub.address || "Adresse nicht hinterlegt") + walk(distance(pub)),
      value: offer ? euro(offer.price) : "–",
      valueClass: offer ? priceClass(offer.price) : "",
    });
  }).join("") || '<li class="empty meta">Kein Pub gefunden.</li>';
}
function setSearch(open) {
  $("#search").classList.toggle("open", open);
  $("#searchOpen").setAttribute("aria-expanded", String(open));
  if (open) {
    $("#searchInput").focus();
    return;
  }
  $("#searchInput").value = "";
  $("#searchInput").blur();
  $("#searchResults").hidden = true;
}

$("#searchOpen").addEventListener("click", () => setSearch(true));
$("#searchClose").addEventListener("click", () => setSearch(false));
$("#searchInput").addEventListener("input", (e) => showHits(e.target.value, $("#searchResults")));
$("#searchInput").addEventListener("keydown", (e) => { if (e.key === "Escape") setSearch(false); });
/* Enter auf der Tastatur nimmt den ersten Treffer */
$("#search form").addEventListener("submit", (e) => {
  e.preventDefault();
  $("#searchResults .item")?.click();
});
$("#searchResults").addEventListener("click", (e) => {
  const item = e.target.closest(".item");
  if (!item) return;
  const pub = PUBS.find((p) => p.id === item.dataset.id);
  setSearch(false);
  showView("map");
  /* Ring, damit man den Pub nach dem Schließen auf der Karte wiederfindet */
  ring?.remove();
  ring = L.circleMarker([pub.lat, pub.lon], { radius: 24, color: cssColor("--accent"), weight: 3, fill: false, interactive: false }).addTo(map);
  setSheet("half");
  showOnMap([pub.lat, pub.lon], 17);
  openDetail(pub.id);
});
/* Tippen außerhalb schließt die Suche */
document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#search")) setSearch(false); });

/* ---------- Hall of Fame ---------- */
/* Fotos sind zu groß für localStorage (rund 5 MB), deshalb IndexedDB */
async function hallStore(access, work) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("pintkarte.hall", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("pints", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("pints", access);
      const req = work(tx.objectStore("pints"));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
async function saveHall(pints) {
  if (!pints.length) return true;
  try {
    await hallStore("readwrite", (pintStore) => { pints.forEach((p) => pintStore.put(p)); });
    navigator.storage?.persist?.().catch(() => {});
    return true;
  } catch { return false; }
}

function renderHall() {
  const rows = [...hall].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  $("#hallStatus").textContent = rows.length
    ? `${rows.length} ${rows.length === 1 ? "Pint" : "Pints"} verewigt. Neueste zuerst.`
    : "Noch leer. Verewige dein erstes legendäres Pint.";
  $("#hallList").innerHTML = rows.map((p) => {
    const name = esc(PUBS.find((pub) => pub.id === p.pub)?.name || "Unbekannter Pub");
    return `
    <li class="pint">
      <img src="${esc(p.photo)}" alt="Pint: ${name}">
      <div>
        <button type="button" class="pub" data-id="${esc(p.pub)}">${name}</button>
        <p class="meta">${esc(dateDe(p.date))}</p>
        ${p.text ? `<p class="text">${esc(p.text)}</p>` : ""}
        <button type="button" class="edit pill" data-edit="${esc(p.id)}">Bearbeiten</button>
      </div>
    </li>`;
  }).join("");
  renderProfile(); // zählt die Einträge und nutzt das neueste Foto als Titelbild
}

/* Verkleinert auf höchstens max px, mit square als mittiges Quadrat.
   Dabei fallen auch die GPS-Daten des Fotos weg. */
async function shrinkPhoto(file, max = 1200, square = false) {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const side = Math.min(image.width, image.height);
  const width = square ? side : image.width;
  const height = square ? side : image.height;
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(image, (image.width - width) / 2, (image.height - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.8);
}

let draft = null; // der Eintrag, der gerade im Dialog offen ist
function showPhoto() {
  $("#hallPreview").hidden = !draft.photo;
  if (draft.photo) $("#hallPreview").src = draft.photo;
  $("#hallPick").textContent = draft.photo ? "Anderes Foto" : "Foto auswählen";
}
function openHall(entry) {
  draft = { id: null, pub: "", date: today(), text: "", photo: "", ...entry };
  $("#hallTitle").textContent = draft.id ? "Pint bearbeiten" : "Pint verewigen";
  $("#hallPub").value = PUBS.find((p) => p.id === draft.pub)?.name || "";
  $("#hallDate").value = draft.date;
  $("#hallText").value = draft.text;
  $("#hallHits").hidden = true;
  $("#hallError").textContent = "";
  $("#hallDelete").hidden = !draft.id;
  showPhoto();
  $("#hallDialog").showModal();
  $("#hallDialog").scrollTop = 0;
}

$("#hallAdd").addEventListener("click", () => openHall());
$("#hallFromPub").addEventListener("click", () => openHall({ pub: openId }));
$("#hallCancel").addEventListener("click", () => $("#hallDialog").close());
$("#hallList").addEventListener("click", (e) => {
  const { id, edit } = e.target.dataset;
  if (id) openDetail(id);
  if (edit) openHall(hall.find((p) => String(p.id) === edit));
});

$("#hallPick").addEventListener("click", () => $("#hallPhoto").click());
$("#hallPhoto").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const target = draft;
  $("#hallError").textContent = "";
  try {
    target.photo = await shrinkPhoto(file);
    if (target === draft) showPhoto();
  } catch {
    if (target === draft) $("#hallError").textContent = "Dieses Bild kann der Browser nicht öffnen. Nimm ein JPG oder PNG.";
  }
});

$("#hallPub").addEventListener("input", (e) => {
  draft.pub = "";
  showHits(e.target.value, $("#hallHits"));
});
$("#hallHits").addEventListener("click", (e) => {
  const item = e.target.closest(".item");
  if (!item) return;
  draft.pub = item.dataset.id;
  $("#hallPub").value = PUBS.find((p) => p.id === draft.pub).name;
  $("#hallHits").hidden = true;
});

$("#hallForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const date = $("#hallDate").value;
  const problem = !draft.photo ? "Es fehlt noch ein Foto."
    : !draft.pub ? "Wähle den Pub aus der Trefferliste."
    : !isDate(date) ? "Bitte ein gültiges Datum eingeben."
    : !draft.id && hall.length >= MAX_HALL ? `Mehr als ${MAX_HALL} Pints passen nicht hinein.` : "";
  $("#hallError").textContent = problem;
  if (problem) return;
  const entry = { ...draft, id: draft.id || Date.now(), date, text: $("#hallText").value.trim() };
  draft.id = entry.id; // doppeltes Tippen auf Speichern legt so keinen zweiten Eintrag an
  if (!(await saveHall([entry]))) {
    $("#hallError").textContent = "Speichern nicht möglich (Speicher voll oder privater Modus?).";
    return;
  }
  hall = hall.filter((p) => p.id !== entry.id).concat(entry);
  renderHall();
  $("#hallDialog").close();
  $("#detail").close();
  showView("hall");
});
$("#hallDelete").addEventListener("click", async () => {
  if (!confirm("Diesen Pint samt Foto löschen?")) return;
  const { id } = draft;
  try {
    await hallStore("readwrite", (pintStore) => pintStore.delete(id));
  } catch {
    $("#hallError").textContent = "Löschen nicht möglich.";
    return;
  }
  hall = hall.filter((p) => p.id !== id);
  renderHall();
  $("#hallDialog").close();
});

renderHall();
hallStore("readonly", (pintStore) => pintStore.getAll()).then((saved) => {
  hall = cleanHall(saved);
  renderHall();
}).catch(() => { $("#hallStatus").textContent = "Die Hall of Fame lässt sich nicht laden (privater Modus?)."; });

/* ---------- Einstellungen ---------- */
const settingsForm = $("#settingsForm");
function fillSettings() {
  settingsForm.mode.value = settings.mode;
  settingsForm.sort.value = settings.sort;
  settingsForm.good.value = settings.good.toFixed(2).replace(".", ",");
  settingsForm.mid.value = settings.mid.toFixed(2).replace(".", ",");
}
settingsForm.addEventListener("submit", (e) => e.preventDefault());
settingsForm.addEventListener("change", () => {
  const good = parsePrice(settingsForm.good.value);
  const mid = parsePrice(settingsForm.mid.value);
  if (!(good >= 1 && mid <= 20 && good < mid)) {
    $("#settingsMsg").textContent = "Nicht gespeichert: „Günstig“ muss unter „Mittel“ liegen, beide zwischen 1 und 20 €.";
    return;
  }
  settings = cleanSettings({ mode: settingsForm.mode.value, sort: settingsForm.sort.value, good, mid });
  fillSettings();
  $("#settingsMsg").textContent = store(SETTINGS, settings) ? "Gespeichert." : "Speichern nicht möglich (privater Modus?).";
  render();
});
fillSettings();
setActive("mode", mode);
setActive("sort", sort);
if (sort === "near") locate(false);

/* ---------- Profil ---------- */
/* Rundes Bild: Foto, sonst der erste Buchstabe, sonst ein Bier */
function showAvatar(box, { name, photo }) {
  if (photo) {
    const img = document.createElement("img");
    img.src = photo;
    img.alt = "Profilbild";
    box.replaceChildren(img);
  } else {
    box.textContent = name ? [...name][0].toUpperCase() : "🍺";
  }
}

function renderProfile() {
  const pints = totalPints();
  const index = rankIndex(pints);
  const next = RANKS[index + 1];
  const rows = visited();
  const rated = rows.filter((r) => r.score);
  const latest = [...hall].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0];
  const cheapest = [...own].sort((a, b) => a.price - b.price)[0];
  const pubName = (id) => PUBS.find((p) => p.id === id)?.name || "Unbekannter Pub";

  $("#cover").hidden = !latest;
  if (latest && $("#cover").src !== latest.photo) $("#cover").src = latest.photo;
  showAvatar($("#avatar"), profile);
  $("#profileName").textContent = profile.name ? `@${profile.name}` : "Noch kein Profil";
  $("#profileEdit").textContent = profile.name ? "Profil bearbeiten" : "Profil anlegen";

  $("#rankName").textContent = RANKS[index][1];
  $("#rankBar").max = next ? next[0] - RANKS[index][0] : 1;
  $("#rankBar").value = next ? pints - RANKS[index][0] : 1;
  $("#rankNext").textContent = next
    ? `Noch ${pintWord(next[0] - pints)} bis ${next[1]}`
    : "Höchster Rang erreicht. Sláinte!";
  $("#rankList").innerHTML = RANKS.map(([from, name], i) => `
    <li class="${i === index ? "now" : i < index ? "done" : ""}"><span>${i <= index ? "✓ " : ""}${esc(name)}</span><span>${i ? `ab ${pintWord(from)}` : "Start"}</span></li>`).join("");

  $("#tilePints").textContent = pints;
  $("#tilePubs").textContent = rows.length;
  $("#tileHall").textContent = hall.length;
  $("#tileStars").textContent = rated.length ? num(rated.reduce((sum, r) => sum + r.score, 0) / rated.length) : "–";

  const facts = [
    ["Lieblingspub", rated.length ? rated[0].pub.name : "–"],
    ["Erster Besuch am", rows.length ? dateDe(rows.map((r) => r.visit.date).sort()[0]) : "–"],
    ["Pints pro Pub", rows.length ? num(pints / rows.length) : "–"],
    ["Günstigster eigener Preis", cheapest ? `${euro(cheapest.price)} · ${pubName(cheapest.pub)}` : "–"],
    ["Dublin entdeckt", `${rows.length} von ${PUBS.length} Pubs`],
  ];
  $("#facts").innerHTML = facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join("");
  window.friendsChanged?.(); // Rangliste in friends.js, lädt erst nach dieser Datei
}

let profileDraft = null;
function showProfileDraft() {
  showAvatar($("#profilePreview"), { name: $("#profileInput").value.replace(/^@/, ""), photo: profileDraft.photo });
  $("#profileNoPhoto").hidden = !profileDraft.photo;
}
$("#profileEdit").addEventListener("click", () => {
  profileDraft = { ...profile };
  $("#profileInput").value = profile.name;
  $("#profileError").textContent = "";
  showProfileDraft();
  $("#profileDialog").showModal();
});
$("#profileCancel").addEventListener("click", () => $("#profileDialog").close());
$("#profileInput").addEventListener("input", showProfileDraft);
$("#profilePick").addEventListener("click", () => $("#profilePhoto").click());
$("#profileNoPhoto").addEventListener("click", () => {
  profileDraft.photo = "";
  showProfileDraft();
});
$("#profilePhoto").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const target = profileDraft;
  $("#profileError").textContent = "";
  try {
    target.photo = await shrinkPhoto(file, 320, true);
    if (target === profileDraft) showProfileDraft();
  } catch {
    if (target === profileDraft) $("#profileError").textContent = "Dieses Bild kann der Browser nicht öffnen. Nimm ein JPG oder PNG.";
  }
});
$("#profileForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("#profileInput").value.trim().replace(/^@/, "").normalize("NFC");
  if (!USERNAME.test(name)) {
    $("#profileError").textContent = "2 bis 20 Zeichen, nur Buchstaben, Zahlen, Punkt, Binde- und Unterstrich.";
    return;
  }
  const entry = { name, photo: profileDraft.photo };
  if (!store(PROFILE, entry)) {
    $("#profileError").textContent = "Speichern nicht möglich (Speicher voll oder privater Modus?).";
    return;
  }
  profile = entry;
  renderProfile();
  $("#profileDialog").close();
});
