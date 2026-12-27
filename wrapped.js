"use strict";

/* ---------- Dublin Wrapped ----------
   Rückblick zum Ende der Reise. Rechnet nur mit dem, was schon da ist: eigene Besuche vom Handy,
   von den Freunden Name, Bild, Pints und Anzahl der Pubs aus der Rangliste (friends.js).
   Die Sicherheitsregeln in index.html verbieten style="…" im HTML, deshalb setzt fillSlide() Größen per JavaScript. */
const WRAPPED = "pintkarte.wrapped.v1"; // { seen }
const OPENS = Date.UTC(2027, 0, 1, 12); // 1. Januar, 12 Uhr in Dublin, dort gilt im Winter UTC
const LITRES = 0.568; // ein irisches Pint
const GLASS_HEIGHT = 0.15; // Meter
const SPIRE = 120; // Meter, das höchste Denkmal in Dublin
/* zum Testen am PC: http://localhost:8765/?wrapped */
const wrappedTest = location.hostname === "localhost" && new URLSearchParams(location.search).has("wrapped");
const wrappedOpen = () => wrappedTest || Date.now() >= OPENS;

const amount = (n, one, many) => `${n.toLocaleString("de-DE")} ${n === 1 ? one : many}`;
const pintsText = (n) => amount(n, "Pint", "Pints");
const pubsText = (n) => amount(n, "Pub", "Pubs");
const wholeEuro = (n) => "€" + Math.round(n).toLocaleString("de-DE");
const dayOf = (iso, options) => new Date(iso + "T12:00:00").toLocaleDateString("de-DE", options);

/* ---------- Zahlen ---------- */
/* Guinness-Preis des Pubs, sonst ein anderer bekannter, sonst der Schnitt */
function pintPrice(id) {
  const pub = PUBS.find((p) => p.id === id);
  const known = pub ? offers(pub).filter((o) => !o.replaced) : [];
  return (known.find((o) => o.beer === "Guinness") || known[0])?.price ?? DUBLIN_AVG;
}

function wrappedData() {
  const me = myStats();
  const rows = visited();
  const group = friendRows();
  const days = {};
  Object.values(visits).filter((v) => v.pints).forEach((v) => {
    days[v.date] ??= { date: v.date, pints: 0, pubs: 0 };
    days[v.date].pints += v.pints;
    days[v.date].pubs += 1;
  });
  const calendar = Object.values(days).sort((a, b) => a.date.localeCompare(b.date));
  const total = group.reduce((sum, m) => sum + m.pints, 0);
  return {
    me, calendar, total,
    group: group.length > 1 && total ? group : [], // allein gibt es keine Gruppe
    best: calendar.reduce((a, b) => (a && a.pints >= b.pints ? a : b), null),
    /* beste Note, ohne Bewertungen der Pub mit den meisten Pints */
    pub: rows[0]?.score ? rows[0] : [...rows].sort((a, b) => b.visit.pints - a.visit.pints)[0],
    cost: Object.entries(visits).reduce((sum, [id, v]) => sum + v.pints * pintPrice(id), 0),
    photos: [...hall].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
  };
}

/* Jeder bekommt einen Titel. Reihenfolge der Gruppe: meiste Pints zuerst. */
const TITLES = ["Solides Fundament", "Stille Reserve", "Thekeninventar", "Schaumkrone", "Zweite Runde", "Gefährliches Halbwissen"];
function awards(group) {
  const open = [...group];
  const given = new Map();
  const give = (m, title, why) => {
    if (!m) return;
    given.set(m.id, { title, why });
    open.splice(open.indexOf(m), 1);
  };
  const top = (value) => [...open].sort((a, b) => value(b) - value(a))[0];
  const perPub = (m) => (m.pubs ? m.pints / m.pubs : 0);
  const last = group[group.length - 1];
  give(group[0], "Kneipenkrieger", pintsText(group[0].pints));
  if (last.pints < group[0].pints) give(last, last.pints ? "Fahrdienst" : "Leitungswasser", pintsText(last.pints));
  if (top((m) => m.pubs)?.pubs) give(top((m) => m.pubs), "Kompass ohne Norden", pubsText(top((m) => m.pubs).pubs));
  if (perPub(top(perPub) || {})) give(top(perPub), "Sitzfleisch", `${num(perPub(top(perPub)))} Pints pro Pub`);
  [...open].forEach((m, i) => give(m, TITLES[i % TITLES.length], pintsText(m.pints)));
  return group.map((m) => ({ ...m, ...given.get(m.id) }));
}

/* ---------- Bilder aus Formen ---------- */
/* Ein Glas pro Pint, die ersten "mine" leuchten. Bei sehr vielen steht ein Glas für mehrere. */
const glassesPer = (n) => Math.ceil(n / 300);
function glasses(n, mine = n) {
  const count = Math.ceil(n / glassesPer(n));
  const own = Math.ceil(mine / glassesPer(n));
  let cols = 6;
  while (Math.ceil(count / cols) * (342 / cols) * 1.5 > 300) cols += 1;
  const w = 342 / cols;
  const rows = Math.ceil(count / cols);
  return `<svg viewBox="0 0 342 ${rows * w * 1.5}" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${Array.from({ length: count }, (_, i) =>
    `<use href="#glass" ${i < own ? "" : 'class="dim" '}x="${(i % cols) * w}" y="${Math.floor(i / cols) * w * 1.5}" width="${w * 0.8}" height="${w * 1.2}"/>`).join("")}</svg>`;
}
/* Ein Glasrand pro Pub, leicht verrutscht wie auf einem echten Tisch */
function rings(n) {
  const count = Math.min(n, 80);
  const cols = Math.max(2, Math.ceil(Math.sqrt(count)));
  const cell = 342 / cols;
  const shift = (i) => (((i * 0.618) % 1) - 0.5) * cell * 0.4;
  return `<svg viewBox="0 0 342 ${Math.ceil(count / cols) * cell}" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
    <g fill="none" stroke="#7a4a10" stroke-width="${cell * 0.07}">${Array.from({ length: count }, (_, i) =>
    `<circle cx="${((i % cols) + 0.5) * cell + shift(i + 1)}" cy="${(Math.floor(i / cols) + 0.5) * cell + shift(i * 3 + 2)}" r="${cell * 0.46}"/>`).join("")}</g></svg>`;
}
/* Strichliste in Fünferpäckchen */
function tally(n) {
  const packs = Math.ceil(n / 5);
  const cols = Math.max(2, Math.ceil(Math.sqrt(packs)));
  const lines = Array.from({ length: n }, (_, i) => {
    const x = (Math.floor(i / 5) % cols) * 90 + 10;
    const y = Math.floor(i / 5 / cols) * 80 + 10;
    return i % 5 === 4 ? `M${x - 8} ${y + 42}L${x + 56} ${y + 8}` : `M${x + (i % 5) * 16} ${y + (i % 2) * 2}v48`;
  }).join("");
  return `<svg viewBox="0 0 ${cols * 90 - 22} ${Math.ceil(packs / cols) * 80 - 10}" aria-hidden="true">
    <path d="${lines}" fill="none" stroke="#06222a" stroke-width="6" stroke-linecap="round"/></svg>`;
}
/* Ein Glas pro Tag, bei mehr als sieben Tagen nur die stärksten */
function dayBars(calendar, best) {
  const days = [...calendar].sort((a, b) => b.pints - a.pints).slice(0, 7).sort((a, b) => a.date.localeCompare(b.date));
  const step = 342 / Math.max(days.length, 3);
  const start = (342 - step * days.length) / 2;
  return `<svg viewBox="0 0 342 330" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${days.map((d, i) => {
    const h = Math.max(26, (d.pints / best.pints) * 270);
    const x = start + i * step + 5;
    const middle = start + (i + 0.5) * step;
    return `<rect x="${x}" y="${304 - h}" width="${step - 10}" height="${h}" rx="6" fill="${d === best ? "#90ae97" : "#0b0f0e"}"/>
      <rect x="${x}" y="${304 - h}" width="${step - 10}" height="14" rx="6" fill="#f4ead6"/>
      <text x="${middle}" y="${294 - h}" font-size="20" font-weight="700">${d.pints}</text>
      <text x="${middle}" y="326" font-size="14">${dayOf(d.date, { day: "numeric", month: "numeric" })}</text>`;
  }).join("")}</svg>`;
}
const face = (m) => `<span class="face">${m.photo ? `<img src="${esc(m.photo)}" alt="">` : esc([...m.name][0].toUpperCase())}</span>`;

/* ---------- Die Seiten ---------- */
/* data-count zählt hoch, "fit" wird kleiner, bis es passt */
const bigNumber = (n) => `<p class="huge fit" data-count="${n}">${n.toLocaleString("de-DE")}</p>`;

function wrappedSlides(data) {
  const { me, group, total, best, pub, cost, photos } = data;
  const slides = [];
  const add = (color, html, figure = "", extra = "") => slides.push({ color, html: `<div class="text">${html}</div>${figure && `<div class="fig ${extra}">${figure}</div>`}` });

  slides.push({ color: "petrol start", html: `
    <div class="text"><h2 class="title">Dublin<br>Wrapped</h2><p>${me.name ? `@${esc(me.name)}, das war's.` : "Das war's."}</p></div>
    <div class="stout"><p class="lines">${group.length ? `${group.length} Leute.` : "Eine Stadt."}<br>Ein Getränk.<br>Keine Reue.</p>
    <p class="hint">Rechts tippen: weiter. Links: zurück.</p></div>` });

  if (group.length) {
    const height = total * GLASS_HEIGHT;
    add("sage", `<h2>Zusammen habt ihr</h2>${bigNumber(total)}<h2>${total === 1 ? "Pint" : "Pints"} getrunken.</h2>
      <p>Das sind ${num(total * LITRES)} Liter. Gestapelt ${num(height)} Meter. ${height < SPIRE ? `Der Spire hat ${SPIRE}, da geht noch was.` : "Der Spire ist damit nur noch das zweithöchste Ding in Dublin."}
      ${glassesPer(total) > 1 ? `Ein Glas steht hier für ${glassesPer(total)} Pints.` : ""}</p>`, glasses(total));
  }

  const rank = rankIndex(me.pints);
  const next = RANKS[rank + 1];
  const share = group.length ? Math.round((me.pints / total) * 100) : 0;
  add("night", `<h2>${group.length ? "Davon gehen auf dich" : "Du hast getrunken:"}</h2>${bigNumber(me.pints)}
    <h2>${!me.pints ? "Das bleibt unter uns. Fast." : group.length ? `${share} % der ganzen Runde.` : `${me.pints === 1 ? "Pint" : "Pints"}. Ganz allein.`}</h2>
    <p>Endstand: ${esc(RANKS[rank][1])}. ${next ? `Noch ${pintsText(next[0] - me.pints)} bis ${esc(next[1])}.` : "Höher geht es nicht. Sláinte!"}</p>`,
  me.pints ? glasses(group.length ? total : me.pints, me.pints) : "");

  if (me.pubs) {
    const average = me.pints / me.pubs;
    add("amber", `<h2>Glasränder hinterlassen in</h2>${bigNumber(me.pubs)}<h2>${me.pubs === 1 ? "einzigen Pub." : "verschiedenen Pubs."}</h2>
      <p>${num(average)} Pints pro Pub. ${average < 2 ? "Du bist zum Weiterziehen geboren." : average < 4 ? "Lang genug, um den Hocker anzuwärmen." : "Der Hocker trägt jetzt deinen Namen."}</p>`, rings(me.pubs));
  }

  if (best) {
    const last = data.calendar[data.calendar.length - 1];
    const morning = new Date(best.date + "T12:00:00Z");
    morning.setUTCDate(morning.getUTCDate() + 1);
    const after = data.calendar.find((d) => d.date === morning.toISOString().slice(0, 10));
    add("petrol", `<h2>Dein stärkster Tag</h2><p class="title fit mint">${dayOf(best.date, { weekday: "long" })}</p>
      <h2>${pintsText(best.pints)} in ${pubsText(best.pubs)}.</h2>
      <p>${dayOf(best.date, { day: "numeric", month: "long" })}. ${best === last ? "Danach war Schluss, und das war wohl besser so."
    : after ? `Am Tag danach: ${pintsText(after.pints)}. Respekt.` : "Am Tag danach: nichts. Verständlich."}</p>`, dayBars(data.calendar, best));
  }

  if (pub) {
    const photo = photos.find((p) => p.pub === pub.pub.id);
    add("coral", `<h2>${pub.score ? "Dein Pub der Reise" : "Hier bist du hängen geblieben"}</h2><p class="title fit">${esc(pub.pub.name)}</p>
      <div class="pair">${pub.score ? `<p><b>${num(pub.score)} ★</b>von dir</p>` : ""}<p><b>${pub.visit.pints}</b>${pub.visit.pints === 1 ? "Pint" : "Pints"} dort</p></div>`,
    photo ? `<img src="${esc(photo.photo)}" alt="Dein Foto aus diesem Pub">` : glasses(1), photo ? "" : "one");
  }

  if (me.pints) {
    const usual = me.pints * DUBLIN_AVG;
    const saved = Math.round(usual) - Math.round(cost);
    add("mint", `<h2>Auf deinem Deckel stehen rund</h2><p class="huge money fit">${wholeEuro(cost)}</p>
      <p>${saved >= 1 ? `Zum Dublin-Schnitt wären es ${wholeEuro(usual)} gewesen. Die gesparten ${wholeEuro(saved)} hast du vermutlich vertrunken.`
    : saved <= -1 ? `${wholeEuro(-saved)} mehr als zum Dublin-Schnitt. Dafür gab es die Aussicht gratis.` : "Das ist genau der Dublin-Schnitt. Langweilig, aber fair."}</p>`,
    tally(me.pints), "mat");
  }

  if (photos.length) {
    const shown = photos.slice(0, 4);
    add("night", `<h2 class="title small">Für die Ewigkeit</h2><p>${pintsText(photos.length)} hast du verewigt.</p>`,
      shown.map((p) => `<img src="${esc(p.photo)}" alt="">`).join(""), `photos n${shown.length}`);
  }

  if (group.length) {
    const winners = group.filter((m) => m.pints === group[0].pints);
    const lead = group[0].pints - group[1].pints;
    const [first, second, third] = group;
    add("teal", `<h2 class="title small">Der Tresen hat gezählt</h2>
      <p>${winners.length > 1 ? `${winners.length} Leute teilen sich Platz 1. Das ruft nach einem Stechen.` : `@${esc(first.name)} gewinnt mit ${pintsText(lead)} Vorsprung. Die Leber gratuliert nicht.`}</p>`,
    [second, first, third].filter(Boolean).map((m) => `
      <div>${face(m)}<b class="who-name">@${esc(m.name)}</b><div class="beer" data-fill="${m.pints / first.pints}"><b>${m.pints}</b>${m.pints === 1 ? "Pint" : "Pints"}</div></div>`).join(""), "podium");

    slides.push({ color: "sage", slow: true, html: `<div class="text"><h2 class="title small">Die Titel gehen an</h2></div>
      <ol class="awards">${awards(group).map((m) => `<li><span><span class="who-name">@${esc(m.name)}</span><span>${m.why}</span></span><b>${m.title}</b></li>`).join("")}</ol>` });
  }

  slides.push({ color: "night end", html: `<div class="text"><h2 class="title small">Sláinte!</h2><p>Bis zum nächsten Pint.</p></div>
    <div class="shares">${(group.length ? ["me", "group"] : ["me"]).map((kind) => `
      <div><img data-preview="${kind}" alt="${kind === "me" ? "Deine Bilanz als Bild" : "Bilanz der Gruppe als Bild"}">
      <button type="button" class="primary" data-share="${kind}">${kind === "me" ? "Meins teilen" : "Gruppe teilen"}</button></div>`).join("")}</div>
    <p id="wrappedMsg" role="status"></p>
    <button type="button" class="again" data-again>Nochmal ansehen</button>` });
  return slides;
}

/* ---------- Bilder zum Teilen, 1080 x 1920 ---------- */
function sharePainter(background) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  const box = (color, y, h) => { ctx.fillStyle = color; ctx.fillRect(0, y, 1080, h); };
  /* wird kleiner, bis es passt */
  const text = (words, x, y, size, color, { max = 920, weight = 800, align = "left" } = {}) => {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    let px = size;
    do {
      ctx.font = `${weight} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      px -= 2;
    } while (ctx.measureText(words).width > max && px > 20);
    ctx.fillText(words, x, y);
  };
  box(background, 0, 1920);
  return { canvas, box, text };
}
function paintMine({ me, pub, best }) {
  const { canvas, box, text } = sharePainter("#023240");
  text("Dublin", 80, 250, 190, "#ffffff");
  text("Wrapped", 80, 420, 190, "#ffffff");
  text(me.name ? `@${me.name}` : "Meine Bilanz", 80, 510, 50, "#c5d3d6", { weight: 500 });
  text(String(me.pints), 80, 900, 360, "#f9c280", { max: 460 });
  text(me.pints === 1 ? "Pint" : "Pints", 80, 980, 56, "#ffffff", { weight: 600 });
  text(String(me.pubs), 580, 900, 360, "#a5dbb3", { max: 420 });
  text(me.pubs === 1 ? "Pub" : "Pubs", 580, 980, 56, "#ffffff", { weight: 600 });
  box("#f4ead6", 1090, 90);
  box("#0b0f0e", 1180, 740);
  const facts = [["Rang", RANKS[rankIndex(me.pints)][1]]];
  if (pub) facts.push(["Pub der Reise", pub.pub.name]);
  if (best) facts.push(["Stärkster Tag", `${dayOf(best.date, { weekday: "long" })}, ${pintsText(best.pints)}`]);
  facts.forEach(([label, value], i) => {
    text(label, 80, 1290 + i * 170, 40, "#98a39f", { weight: 500 });
    text(value, 80, 1356 + i * 170, 64, "#ffffff", { weight: 700 });
  });
  text("Find your Pint, Dublin 2026", 80, 1850, 36, "#98a39f", { weight: 500 });
  return canvas;
}
function paintGroup({ group, total }) {
  const { canvas, box, text } = sharePainter("#90ae97");
  text("Dublin Wrapped", 80, 200, 110, "#06222a");
  text(total.toLocaleString("de-DE"), 80, 580, 430, "#06222a");
  text(`${total === 1 ? "Pint" : "Pints"} zu ${["zweit", "dritt", "viert", "fünft", "sechst", "siebt", "acht", "neunt", "zehnt"][group.length - 2] || `${group.length} Leuten`}`, 80, 690, 72, "#06222a", { weight: 700 });
  box("#f4ead6", 790, 90);
  box("#0b0f0e", 880, 1040);
  const rows = awards(group);
  const shown = rows.length > 7 ? rows.slice(0, 6) : rows;
  shown.forEach((m, i) => {
    const y = 985 + i * 122;
    text(`@${m.name}`, 80, y, 52, "#ffffff", { max: 700, weight: 700 });
    text(m.title, 80, y + 46, 36, "#98a39f", { max: 700, weight: 500 });
    text(String(m.pints), 1000, y + 24, 80, i ? "#ffffff" : "#f9c280", { max: 200, align: "right" });
  });
  if (rows.length > shown.length) text(`und ${rows.length - shown.length} weitere`, 80, 985 + shown.length * 122, 44, "#98a39f", { weight: 500 });
  text("Find your Pint, Dublin 2026", 80, 1870, 36, "#98a39f", { weight: 500 });
  return canvas;
}
/* Die Dateien entstehen vor dem Tippen, sonst öffnet das iPhone das Teilen-Menü nicht */
let shareFiles = {};
function makeShares(data) {
  shareFiles = {};
  document.querySelectorAll("#wrapped [data-preview]").forEach((img) => {
    const kind = img.dataset.preview;
    const canvas = kind === "me" ? paintMine(data) : paintGroup(data);
    img.src = canvas.toDataURL("image/jpeg", 0.85);
    canvas.toBlob((blob) => { if (blob) shareFiles[kind] = new File([blob], `dublin-wrapped-${kind === "me" ? "ich" : "gruppe"}.png`, { type: "image/png" }); }, "image/png");
  });
}
async function shareWrapped(kind) {
  const file = shareFiles[kind];
  if (!file) return;
  if (navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (err) { if (err.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  if ($("#wrappedMsg")) $("#wrappedMsg").textContent = `Heruntergeladen: ${file.name}`;
}

/* ---------- Ablauf ---------- */
let story = null; // { data, slides, index }, solange das Wrapped offen ist
const calm = matchMedia("(prefers-reduced-motion: reduce)");

function countUp(el) {
  const target = Number(el.dataset.count);
  if (calm.matches || target < 2) return;
  const start = performance.now();
  const step = (now) => {
    const part = Math.min(1, (now - start) / 900);
    el.textContent = Math.round(target * (1 - (1 - part) ** 3)).toLocaleString("de-DE");
    if (part < 1 && el.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function fillSlide(box) {
  box.querySelectorAll(".fit").forEach((el) => {
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (size > 28 && (el.scrollWidth > el.clientWidth || el.offsetHeight > size * 3.2)) {
      size -= 3;
      el.style.fontSize = `${size}px`;
    }
  });
  box.querySelectorAll("[data-fill]").forEach((el) => el.style.setProperty("--fill", el.dataset.fill));
  box.querySelectorAll("[data-count]").forEach(countUp);
}
function showSlide(index) {
  if (!story || index < 0) return;
  if (index >= story.slides.length) return;
  story.index = index;
  const slide = story.slides[index];
  const last = index === story.slides.length - 1;
  $("#wrapped").className = `${slide.color}${slide.slow ? " slow" : ""}`;
  $("#wrappedBars").innerHTML = story.slides.map((_, i) => `<i class="${i < index || (last && i === index) ? "done" : i === index ? "now" : ""}"></i>`).join("");
  $("#wrappedSlide").innerHTML = slide.html;
  $("#wrappedSlide").scrollTop = 0;
  fillSlide($("#wrappedSlide"));
  if (last) {
    makeShares(story.data);
    store(WRAPPED, { seen: true });
    renderWrapped();
  }
}

$("#wrappedShow").addEventListener("click", async (e) => {
  const button = e.currentTarget;
  if (button.disabled || !wrappedOpen()) return;
  button.disabled = true;
  button.textContent = "Wird gezapft …";
  /* erst den neuesten Stand der Freunde holen, bei schlechtem Netz geht es mit dem letzten weiter */
  await Promise.race([syncFriends(), new Promise((done) => { setTimeout(done, 4000); })]);
  button.disabled = false;
  button.textContent = "Ansehen";
  const data = wrappedData();
  story = { data, slides: wrappedSlides(data), index: 0 };
  $("#wrapped").showModal();
  showSlide(0);
});
$("#wrappedClose").addEventListener("click", () => $("#wrapped").close());
$("#wrapped").addEventListener("close", () => {
  if ($("#wrapped").open) return; // schon wieder offen
  story = null;
  $("#wrappedSlide").innerHTML = "";
});
/* linkes Drittel zurück, sonst weiter */
let pressed = 0;
$("#wrappedSlide").addEventListener("click", (e) => {
  if (e.timeStamp - pressed > 500 && e.detail) return; // war Anhalten, kein Tippen
  const button = e.target.closest("button");
  if (button?.dataset.share) return shareWrapped(button.dataset.share);
  if (button) return showSlide(0);
  const { left, width } = e.currentTarget.getBoundingClientRect();
  showSlide(story.index + (e.clientX - left < width / 3 ? -1 : 1));
});
$("#wrapped").addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight") showSlide(story.index + 1);
  if (e.key === "ArrowLeft") showSlide(story.index - 1);
});
/* Der Balken oben läuft voll, dann geht es weiter. Finger drauf hält an. */
$("#wrappedBars").addEventListener("animationend", () => showSlide(story.index + 1));
$("#wrapped").addEventListener("pointerdown", (e) => {
  pressed = e.timeStamp;
  $("#wrapped").classList.add("hold");
});
["pointerup", "pointercancel"].forEach((name) => addEventListener(name, () => $("#wrapped").classList.remove("hold")));

/* ---------- Karte im Profil ---------- */
function renderWrapped() {
  const open = wrappedOpen();
  const hours = Math.max(1, Math.ceil((OPENS - Date.now()) / 36e5));
  const days = Math.floor(hours / 24);
  const rest = [days && amount(days, "Tag", "Tagen"), hours % 24 && amount(hours % 24, "Stunde", "Stunden")].filter(Boolean).join(" und ");
  $("#wrappedCard").classList.toggle("ready", open);
  $("#wrappedShow").hidden = !open;
  $("#wrappedText").textContent = open
    ? "Eure Bilanz ist fertig gezapft."
    : `Wird noch gezapft. Fertig am 1. Januar um 12 Uhr, in ${rest}.`;
  $('#menu [data-view="profile"]').classList.toggle("news", open && !load(WRAPPED, {}).seen);
}
setInterval(renderWrapped, 60_000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) renderWrapped(); });
renderWrapped();
