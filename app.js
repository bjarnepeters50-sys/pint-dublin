"use strict";

const STORE = "pintkarte.own.v1";
const DUBLIN_AVG = 7.0; // GetPint-Schnitt County Dublin, Stand 22.12.2026
const OLD_DAYS = 120;

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const euro = (n) => "€" + n.toFixed(2).replace(".", ",");
const ageDays = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso + "T12:00:00")) / 864e5));
const dateDe = (iso) => iso.split("-").reverse().join(".");
const priceClass = (p) => (p <= 5.5 ? "good" : p <= 6.5 ? "mid" : "bad");

let own = loadOwn();
let mode = "guinness";
let sort = "price";
let position = null;
let openId = null;

function loadOwn() {
  try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; }
}
function saveOwn() {
  try {
    localStorage.setItem(STORE, JSON.stringify(own));
    return true;
  } catch { return false; }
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

const map = L.map("map", { preferCanvas: true }).setView([53.3455, -6.2655], 14);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);
const dots = L.layerGroup().addTo(map);
const prices = L.layerGroup().addTo(map);
let me = null;

function render() {
  const rows = ranked();
  const priced = new Set(rows.map((r) => r.pub.id));
  const min = rows.length ? Math.min(...rows.map((r) => r.offer.price)) : 0;

  dots.clearLayers();
  PUBS.filter((p) => !priced.has(p.id)).forEach((p) => {
    L.circleMarker([p.lat, p.lon], { radius: 5, color: "#66706a", weight: 1, fillOpacity: 0.6 })
      .on("click", () => openDetail(p.id))
      .addTo(dots);
  });

  prices.clearLayers();
  rows.forEach(({ pub, offer }) => {
    const stale = ageDays(offer.date) > OLD_DAYS ? " stale" : "";
    const icon = L.divIcon({
      className: "marker",
      iconSize: [0, 0],
      html: `<span class="${priceClass(offer.price)}${stale}">${euro(offer.price)}</span>`,
    });
    L.marker([pub.lat, pub.lon], { icon, title: pub.name, zIndexOffset: Math.round((20 - offer.price) * 100) })
      .on("click", () => openDetail(pub.id))
      .addTo(prices);
  });

  $("#status").textContent =
    `${rows.length} Pubs mit Preis, ${PUBS.length - rows.length} ohne (graue Punkte). Gestrichelt = Meldung älter als ${OLD_DAYS} Tage.`;

  $("#list").innerHTML = rows.map(({ pub, offer, dist }) => `
    <li><button class="item" data-id="${esc(pub.id)}">
      <span><strong>${esc(pub.name)}</strong>
        ${offer.price === min ? '<span class="tag best">Bestpreis</span>' : ""}
        ${offer.mine ? '<span class="tag own">dein Preis</span>' : ""}
        ${ageDays(offer.date) > OLD_DAYS ? '<span class="tag old">alt</span>' : ""}</span>
      <span class="price ${priceClass(offer.price)}">${euro(offer.price)}<small>${esc(offer.beer)}</small></span>
      <span class="meta">${esc(pub.address || "")}${walk(dist)}</span>
    </button></li>`).join("");
}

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
        <span>${esc(o.beer)}<br><span class="meta">${esc(o.source)} · ${dateDe(o.date)} · vor ${ageDays(o.date)} Tagen${o.verified ? " · verifiziert" : ""}</span>
        ${o.mine ? `<button type="button" data-del="${o.ts}">löschen</button>` : ""}</span>
        <b class="${priceClass(o.price)}">${euro(o.price)}</b>
      </div>`).join("") : '<p class="meta">Noch kein Preis. Trag den ersten ein.</p>'}
    ${pub.note ? `<p class="note">${esc(pub.note)}</p>` : ""}
    <a class="route" target="_blank" rel="noopener"
       href="https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${encodeURIComponent(pub.name + ", " + (pub.address || "") + " Dublin")}">Route in Google Maps</a>`;
  $("#formError").textContent = "";
  if (!$("#detail").open) {
    $("#addForm").reset();
    $("#detail").showModal();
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
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  own.push({ pub: openId, beer: f.beer.value, price, date, ts: now.getTime() });
  const saved = saveOwn();
  f.price.value = "";
  render();
  openDetail(openId);
  if (!saved) $("#formError").textContent = "Speichern nicht möglich (privater Modus?). Der Preis ist nach dem Neuladen weg.";
});

$("#detailBody").addEventListener("click", (e) => {
  const ts = e.target.dataset.del;
  if (!ts || !confirm("Deinen Preis löschen?")) return;
  own = own.filter((o) => String(o.ts) !== ts);
  saveOwn();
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

$("#export").addEventListener("click", async (e) => {
  const text = own.map((o) => {
    const pub = PUBS.find((p) => p.id === o.pub);
    return `${pub ? pub.name : o.pub}; ${o.beer}; ${euro(o.price)}; ${dateDe(o.date)}`;
  }).join("\n");
  try {
    if (!text) { e.target.textContent = "Noch keine eigenen Preise"; return; }
    await navigator.clipboard.writeText(text);
    e.target.textContent = "Kopiert";
  } catch { e.target.textContent = "Kopieren nicht möglich"; }
});

render();
