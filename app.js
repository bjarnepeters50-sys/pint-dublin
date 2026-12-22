"use strict";

const STORE = "pintkarte.own.v1";
const VISITS = "pintkarte.visits.v1";
const CATEGORIES = [
  ["mood", "Stimmung"],
  ["pint", "Pint-Qualität"],
  ["value", "Preis-Leistung"],
  ["interior", "Einrichtung"],
];
const DUBLIN_AVG = 7.0; // GetPint-Schnitt County Dublin, Stand 22.12.2026
const OLD_DAYS = 120;
const BEERS = ["Guinness", "Lager", "Cider", "Anderes Bier"]; // wie die Auswahl in index.html
const MAX_BACKUP_BYTES = 1_000_000;
const MAX_PRICES = 2000;
const MAX_VISITS = 1000;

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const euro = (n) => "€" + n.toFixed(2).replace(".", ",");
const ageDays = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso + "T12:00:00")) / 864e5));
const dateDe = (iso) => iso.split("-").reverse().join(".");
const priceClass = (p) => (p <= 5.5 ? "good" : p <= 6.5 ? "mid" : "bad");
const num = (n) => n.toFixed(1).replace(".", ",");
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

let own = cleanPrices(load(STORE, []));
/* Ein kaputtes Datum kostet beim Laden nicht den ganzen Besuch, er bekommt das heutige */
let visits = cleanVisits(load(VISITS, {}), today()); // { pubId: { date, ratings: {mood: 4, ...}, note } }
let view = "all";
let mode = "guinness";
let sort = "price";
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
    entries.push([id, { date, ratings, note: typeof v.note === "string" ? v.note.slice(0, 500) : "" }]);
  });
  return Object.fromEntries(entries);
}

/* Gesamtnote = Schnitt der vergebenen Kategorien, null ohne Bewertung */
function score(visit) {
  const given = CATEGORIES.map(([key]) => visit.ratings[key]).filter(Boolean);
  return given.length ? given.reduce((a, b) => a + b, 0) / given.length : null;
}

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

const map = L.map("map", { preferCanvas: true }).setView([53.3455, -6.2655], 14);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const dots = L.layerGroup().addTo(map);
const markers = L.layerGroup().addTo(map);
let me = null;

function addMarker(pub, label, classes, rank) {
  const icon = L.divIcon({ className: "marker", iconSize: [0, 0], html: `<span class="${classes}">${label}</span>` });
  L.marker([pub.lat, pub.lon], { icon, title: pub.name, zIndexOffset: rank })
    .on("click", () => openDetail(pub.id))
    .addTo(markers);
}

function render() {
  dots.clearLayers();
  markers.clearLayers();
  const count = Object.keys(visits).length;
  $("#visitCount").textContent = count ? ` (${count})` : "";
  $("#filters").hidden = view === "visited";
  if (view === "visited") renderVisited();
  else renderPrices();
}

function renderPrices() {
  const rows = ranked();
  const priced = new Set(rows.map((r) => r.pub.id));
  const min = rows.length ? Math.min(...rows.map((r) => r.offer.price)) : 0;

  /* Akzentfarbe aus style.css, damit die Punkte beim Umfärben mitgehen */
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  PUBS.filter((p) => !priced.has(p.id)).forEach((p) => {
    const style = visits[p.id]
      ? { radius: 7, color: "#fff", weight: 2, fillColor: accent, fillOpacity: 1 }
      : { radius: 5, color: "#5f7367", weight: 1, fillOpacity: 0.6 };
    L.circleMarker([p.lat, p.lon], style).on("click", () => openDetail(p.id)).addTo(dots);
  });

  rows.forEach(({ pub, offer }) => {
    const stale = ageDays(offer.date) > OLD_DAYS ? " stale" : "";
    const seen = visits[pub.id] ? " visited" : "";
    addMarker(pub, (seen ? "✓ " : "") + euro(offer.price), priceClass(offer.price) + stale + seen, Math.round((20 - offer.price) * 100));
  });

  $("#status").textContent =
    `${rows.length} Pubs mit Preis, ${PUBS.length - rows.length} ohne (Punkte). Gestrichelt = Meldung älter als ${OLD_DAYS} Tage. Hervorgehoben = besucht.`;

  $("#list").innerHTML = rows.map(({ pub, offer, dist }) => {
    const visit = visits[pub.id];
    const note = visit ? score(visit) : null;
    return `
    <li><button class="item" data-id="${esc(pub.id)}">
      <span><strong>${esc(pub.name)}</strong>
        ${offer.price === min ? '<span class="tag best">Bestpreis</span>' : ""}
        ${visit ? `<span class="tag seen">✓ besucht${note ? ` · ${num(note)} ★` : ""}</span>` : ""}
        ${offer.mine ? '<span class="tag own">dein Preis</span>' : ""}
        ${ageDays(offer.date) > OLD_DAYS ? '<span class="tag old">alt</span>' : ""}</span>
      <span class="price ${priceClass(offer.price)}">${euro(offer.price)}<small>${esc(offer.beer)}</small></span>
      <span class="meta">${esc(pub.address || "")}${walk(dist)}</span>
    </button></li>`;
  }).join("");
}

function renderVisited() {
  const rows = visited();
  rows.forEach(({ pub, score: s }) => addMarker(pub, s ? `★ ${num(s)}` : "✓", "visited", Math.round((s || 0) * 100)));

  const rated = rows.filter((r) => r.score);
  const avg = rated.length ? rated.reduce((a, r) => a + r.score, 0) / rated.length : null;
  $("#status").textContent = rows.length
    ? `${rows.length} ${rows.length === 1 ? "Pub" : "Pubs"} besucht${avg ? ` · im Schnitt ${num(avg)} ★` : ""}. Beste Bewertung zuerst.`
    : "Noch kein Pub besucht. Tippe unter „Alle Pubs“ auf einen Pub und markiere ihn als besucht.";

  $("#list").innerHTML = rows.map(({ pub, visit, score: s, dist }, i) => `
    <li><button class="item" data-id="${esc(pub.id)}">
      <span><strong>${i + 1}. ${esc(pub.name)}</strong></span>
      <span class="price stars">${s ? `${num(s)} ★` : "–"}<small>${esc(dateDe(visit.date))}</small></span>
      <span class="meta">${visit.note ? esc(visit.note) : esc(pub.address || "")}${walk(dist)}</span>
    </button></li>`).join("");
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
  renderStars();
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
    visits[openId] = { date: today(), ratings: {}, note: "" };
  } else {
    const visit = visits[openId];
    if ((score(visit) || visit.note) && !confirm("Besuch samt Bewertung und Notiz löschen?")) {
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
$("#visitDate").addEventListener("change", (e) => {
  if (!isDate(e.target.value)) return;
  visits[openId].date = e.target.value;
  saveVisits();
  render();
});
$("#visitNote").addEventListener("input", (e) => {
  visits[openId].note = e.target.value;
  saveVisits();
  if (view === "visited") render();
});
$("#removeVisit").addEventListener("click", () => {
  if (!confirm("Besuch samt Bewertung und Notiz löschen?")) return;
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
  $("#detailBody").innerHTML = `
    <h2>${esc(pub.name)}</h2>
    <p class="meta">${esc(pub.address || "Adresse nicht hinterlegt")}${walk(distance(pub))}</p>
    ${saving > 0 ? `<p class="good">${euro(saving)} unter dem Dublin-Schnitt (${euro(DUBLIN_AVG)})</p>` : ""}
    <h3>Preise im Vergleich</h3>
    ${list.length ? list.map((o) => `
      <div class="offer${o.replaced ? " replaced" : ""}">
        <span>${esc(o.beer)}<br><span class="meta">${esc(o.source)} · ${esc(dateDe(o.date))} · vor ${ageDays(o.date)} Tagen${o.verified ? " · verifiziert" : ""}</span>
        ${o.mine ? `<button type="button" data-del="${esc(o.ts)}">löschen</button>` : ""}</span>
        <b class="${priceClass(o.price)}">${euro(o.price)}</b>
      </div>`).join("") : '<p class="meta">Noch kein Preis. Trag den ersten ein.</p>'}
    ${pub.note ? `<p class="note">${esc(pub.note)}</p>` : ""}
    <a class="route" target="_blank" rel="noopener"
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
  const price = Math.round(parseFloat(f.price.value.replace(",", ".").replace("€", "")) * 100) / 100;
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
  map.setView([pub.lat, pub.lon], 16);
  openDetail(pub.id);
});

$("#close").addEventListener("click", () => $("#detail").close());
$("#detail").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

function setActive(attr, value) {
  document.querySelectorAll(`[data-${attr}]`).forEach((b) => b.classList.toggle("on", b.dataset[attr] === value));
}
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => {
  view = b.dataset.view;
  setActive("view", view);
  $("#panel").scrollTop = 0;
  render();
  /* Karte auf die besuchten Pubs zoomen, damit keiner außerhalb liegt */
  const spots = view === "visited" ? visited().map((r) => [r.pub.lat, r.pub.lon]) : [];
  if (spots.length) map.fitBounds(spots, { padding: [40, 40], maxZoom: 16 });
}));
document.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
  mode = b.dataset.mode;
  setActive("mode", mode);
  render();
}));
document.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
  sort = b.dataset.sort;
  setActive("sort", sort);
  if (sort === "near" && !position) locate(false);
  render();
}));

let watching = false;
let centerNext = false;
function locate(center) {
  centerNext = center;
  if (watching) {
    if (center && position) map.setView(position, 16);
    return;
  }
  watching = true;
  map.locate({ watch: true, enableHighAccuracy: true });
}
map.on("locationfound", (e) => {
  const first = !position;
  position = e.latlng;
  if (!me) me = L.circleMarker(position, { radius: 8, color: "#fff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1 }).addTo(map);
  me.setLatLng(position);
  if (centerNext) { map.setView(position, 16); centerNext = false; }
  if (first || sort === "near") render();
});
map.on("locationerror", () => {
  map.stopLocate();
  watching = false;
  $("#status").textContent = "Standort nicht verfügbar. Erlaube den Zugriff in den Browser-Einstellungen.";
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
  return { prices, visits: seen };
}

$("#backupSave").addEventListener("click", async () => {
  if (!own.length && !Object.keys(visits).length) return say("Noch nichts zu sichern.");
  const json = JSON.stringify({ app: "pintkarte", version: 1, own, visits }, null, 1);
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
  if (!confirm(`${count} Besuche und ${backup.prices.length} Preise laden? Bei Pubs, die schon eingetragen sind, gilt die Sicherung.`)) return;
  const known = new Set(own.map((o) => `${o.pub}|${o.ts}`));
  own = own.concat(backup.prices.filter((o) => !known.has(`${o.pub}|${o.ts}`)));
  visits = { ...visits, ...backup.visits };
  const saved = [store(STORE, own), store(VISITS, visits)].every(Boolean);
  render();
  say(saved ? "Sicherung geladen." : "Geladen, aber Speichern nicht möglich (privater Modus?).");
});

$("#export").addEventListener("click", async (e) => {
  const name = (id) => PUBS.find((p) => p.id === id)?.name || id;
  const lines = [
    ...own.map((o) => `Preis; ${name(o.pub)}; ${o.beer}; ${euro(o.price)}; ${dateDe(o.date)}`),
    ...Object.entries(visits).map(([id, v]) => {
      const stars = CATEGORIES.filter(([key]) => v.ratings[key]).map(([key, label]) => `${label} ${v.ratings[key]}/5`);
      return ["Besuch", name(id), dateDe(v.date), ...stars, v.note.replace(/\s+/g, " ")].filter(Boolean).join("; ");
    }),
  ];
  try {
    if (!lines.length) { e.target.textContent = "Noch keine eigenen Einträge"; return; }
    await navigator.clipboard.writeText(lines.join("\n"));
    e.target.textContent = "Kopiert";
  } catch { e.target.textContent = "Kopieren nicht möglich"; }
});

/* macht die App installierbar und startet sie auch ohne Netz */
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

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

function showHits() {
  const query = $("#searchInput").value;
  const hits = findPubs(query);
  $("#searchResults").hidden = plain(query).length < 2;
  $("#searchResults").innerHTML = hits.map((pub) => {
    const offer = best(pub);
    return `
    <li><button type="button" class="item" data-id="${esc(pub.id)}">
      <strong>${visits[pub.id] ? "✓ " : ""}${esc(pub.name)}</strong>
      <span class="price ${offer ? priceClass(offer.price) : ""}">${offer ? euro(offer.price) : "–"}</span>
      <span class="meta">${esc(pub.address || "Adresse nicht hinterlegt")}${walk(distance(pub))}</span>
    </button></li>`;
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
$("#searchInput").addEventListener("input", showHits);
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
  /* unter "Besucht" hat ein unbesuchter Pub keinen Marker */
  if (view === "visited" && !visits[pub.id]) $('[data-view="all"]').click();
  /* Ring, damit man den Pub nach dem Schließen auf der Karte wiederfindet */
  ring?.remove();
  ring = L.circleMarker([pub.lat, pub.lon], { radius: 22, color: "#023240", weight: 4, fill: false, interactive: false }).addTo(map);
  map.setView([pub.lat, pub.lon], 17);
  openDetail(pub.id);
});
/* Tippen außerhalb schließt die Suche */
document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#search")) setSearch(false); });
