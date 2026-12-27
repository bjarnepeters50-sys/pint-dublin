"use strict";

/* ---------- Pint-Rangliste mit Freunden ----------
   Läuft über Supabase. Auf dem Server liegen nur Name, Bild, Pints und Anzahl der Pubs,
   alles andere bleibt auf dem Handy. Wer was darf, regelt datenbank.sql.
   Beide Werte dürfen öffentlich sein. Den "Secret Key" hier NIE eintragen.
   Solange sie leer sind, zeigt die App keine Rangliste. */
const SERVER = "https://aatqucreogvcnfqdqznf.supabase.co"; // Project URL, muss auch in die CSP in index.html (connect-src)
const SERVER_KEY = "sb_publishable_wSi1H5Emg9FXCeigmTgNeA_mu9UVEVy"; // Publishable Key

const FRIENDS = "pintkarte.friends.v1";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/* { id, access, refresh, expires, member, sent, list }: Anmeldung, zuletzt Gesendetes, letzte Rangliste */
let friends = cleanFriends(load(FRIENDS, {}));
let friendsNote = "";

function cleanFriends(data) {
  if (!UUID.test(data?.id) || typeof data.access !== "string" || typeof data.refresh !== "string") return {};
  return {
    id: data.id, access: data.access, refresh: data.refresh, expires: Number(data.expires) || 0,
    member: data.member === true,
    sent: data.sent && typeof data.sent === "object" ? data.sent : {},
    list: cleanMembers(data.list),
  };
}
/* Was andere eintragen, ist fremde Eingabe */
function cleanMembers(list) {
  const count = (n) => Number.isInteger(n) && n >= 0;
  return (Array.isArray(list) ? list : [])
    .filter((m) => m && UUID.test(m.id) && cleanProfile(m).name && count(m.pints) && count(m.pubs))
    .map((m) => ({ id: m.id, ...cleanProfile(m), pints: m.pints, pubs: m.pubs }));
}
function saveFriends() {
  /* ohne Fotos, sonst wird der Speicher für die eigenen Besuche knapp */
  return store(FRIENDS, { ...friends, list: friends.list?.map((m) => ({ ...m, photo: "" })) });
}

/* ---------- Verbindung ---------- */
async function request(path, { method = "POST", body, token, headers } = {}) {
  const response = await fetch(SERVER + path, {
    method,
    headers: { apikey: SERVER_KEY, "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: body && JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* leere Antwort */ }
  if (!response.ok) throw Object.assign(new Error(data?.message || data?.msg || "Serverfehler"), { status: response.status });
  return data;
}

function keepSession(data) {
  friends = { ...friends, id: data.user.id, access: data.access_token, refresh: data.refresh_token, expires: Date.now() + data.expires_in * 1000 };
  saveFriends();
}
/* Gültiger Zugang. Der Schlüssel zum Erneuern gilt nur einmal, deshalb nie zwei Anfragen gleichzeitig. */
let refreshing = null;
async function token() {
  if (friends.expires > Date.now() + 60_000) return friends.access;
  refreshing ??= request("/auth/v1/token?grant_type=refresh_token", { body: { refresh_token: friends.refresh } })
    .then(keepSession)
    .catch((err) => {
      if (err.status >= 400 && err.status < 500 && err.status !== 429) {
        dropFriends("Deine Anmeldung ist abgelaufen. Tritt mit dem Code neu bei.");
      }
      throw err;
    })
    .finally(() => { refreshing = null; });
  await refreshing;
  return friends.access;
}
function dropFriends(note) {
  friends = {};
  friendsNote = note;
  saveFriends();
  renderFriends();
}

/* ---------- Eigene Zahlen senden, Rangliste holen ---------- */
const myStats = () => ({ name: profile.name, photo: profile.photo, pints: totalPints(), pubs: Object.keys(visits).length });
/* vom Foto merkt sich die App nur eine Kurzform */
const shortStats = (s) => ({ ...s, photo: `${s.photo.length}:${s.photo.slice(-40)}` });

async function pushStats() {
  if (!friends.member || !profile.name) return;
  const now = myStats();
  const short = shortStats(now);
  const changed = Object.keys(now).filter((key) => short[key] !== friends.sent[key]);
  if (!changed.length) return;
  await request(`/rest/v1/members?id=eq.${friends.id}`, {
    method: "PATCH", token: await token(), headers: { Prefer: "return=minimal" },
    body: Object.fromEntries(changed.map((key) => [key, now[key]])),
  });
  friends.sent = short;
  saveFriends();
}
async function pullFriends() {
  const list = cleanMembers(await request("/rest/v1/members?select=id,name,photo,pints,pubs", { method: "GET", token: await token() }));
  if (!friends.member) return;
  /* ohne eigene Zeile gehört man nicht mehr dazu */
  if (!list.some((m) => m.id === friends.id)) return dropFriends("Du bist nicht mehr in der Gruppe.");
  friends.list = list;
  saveFriends();
}

let syncing = false;
let syncAgain = false;
async function syncFriends() {
  if (!SERVER || !friends.member) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    await pushStats();
    await pullFriends();
    if (friends.member) friendsNote = "";
  } catch {
    if (friends.member) friendsNote = "Keine Verbindung. Du siehst den letzten Stand.";
  }
  syncing = false;
  renderFriends();
  if (syncAgain) { syncAgain = false; syncFriends(); }
}
/* app.js ruft das bei jeder Änderung am Profil, gesendet wird erst nach kurzer Pause */
let friendsTimer = 0;
function friendsChanged() {
  renderFriends();
  if (!friends.member) return;
  const short = shortStats(myStats());
  if (Object.keys(short).every((key) => short[key] === friends.sent[key])) return;
  clearTimeout(friendsTimer);
  friendsTimer = setTimeout(syncFriends, 1500);
}

/* ---------- Anzeige ---------- */
/* Die Gruppe, meiste Pints zuerst. Die eigene Zeile zeigt immer den Stand vom Handy. */
function friendRows() {
  if (!friends.member) return [];
  return [...friends.list.filter((m) => m.id !== friends.id), { id: friends.id, ...myStats() }]
    .sort((a, b) => b.pints - a.pints || b.pubs - a.pubs || a.name.localeCompare(b.name));
}
function renderFriends() {
  $("#friends").hidden = !SERVER;
  if (!SERVER) return;
  $("#friendsIntro").hidden = Boolean(friends.member);
  $("#friendsLeave").hidden = !friends.member;
  $("#friendsMsg").textContent = friendsNote;
  const rows = friendRows();
  $("#friendsList").innerHTML = rows.map((m) => {
    const place = rows.findIndex((r) => r.pints === m.pints) + 1; // gleich viele Pints, gleicher Platz
    return `
    <li class="item${m.id === friends.id ? " me" : ""}">
      <span class="lead">${m.photo ? `<img src="${esc(m.photo)}" alt="">` : esc([...m.name][0].toUpperCase())}</span>
      <span class="name"><strong>${place}. @${esc(m.name)}</strong></span>
      <span class="price">${m.pints}<small>${m.pints === 1 ? "Pint" : "Pints"}</small></span>
      <span class="meta">${esc(RANKS[rankIndex(m.pints)][1])} · ${m.pubs} ${m.pubs === 1 ? "Pub" : "Pubs"}</span>
    </li>`;
  }).join("");
}

/* ---------- Beitreten und verlassen ---------- */
$("#friendsJoin").addEventListener("click", () => {
  if (!profile.name) { // Freunde sehen den Nutzernamen, ohne geht es nicht
    friendsNote = "Leg zuerst dein Profil an, dann kannst du beitreten.";
    renderFriends();
    $("#profileEdit").click();
    return;
  }
  $("#friendsError").textContent = "";
  $("#friendsDialog").showModal();
});
$("#friendsCancel").addEventListener("click", () => $("#friendsDialog").close());

const JOIN_ERRORS = {
  "wrong code": "Der Code stimmt nicht.",
  "group full": "Die Gruppe ist voll.",
};
$("#friendsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = $("#friendsSubmit");
  if (button.disabled) return;
  button.disabled = true;
  $("#friendsError").textContent = "";
  try {
    /* anonymes Konto: keine E-Mail, kein Passwort. Bei falschem Code bleibt es für den nächsten Versuch. */
    if (!friends.id) keepSession(await request("/auth/v1/signup", { body: {} }));
    const me = myStats();
    await request("/rest/v1/rpc/join_friends", {
      token: await token(),
      body: { p_code: $("#friendsCode").value, p_name: me.name, p_photo: me.photo, p_pints: me.pints, p_pubs: me.pubs },
    });
    friends = { ...friends, member: true, sent: shortStats(me), list: [] };
    friendsNote = saveFriends() ? "" : "Speichern nicht möglich (Speicher voll oder privater Modus?).";
    $("#friendsCode").value = "";
    $("#friendsDialog").close();
    renderFriends();
    syncFriends();
  } catch (err) {
    $("#friendsError").textContent = JOIN_ERRORS[err.message]
      || (err.status === 429 ? "Zu viele Versuche. Warte eine Stunde." : "Keine Verbindung zum Server. Versuch es später noch einmal.");
  }
  button.disabled = false;
});

$("#friendsLeave").addEventListener("click", async () => {
  if (!confirm("Gruppe verlassen? Dein Name, Bild und deine Zahlen werden vom Server gelöscht. Auf dem Handy bleibt alles.")) return;
  try {
    await request("/rest/v1/rpc/leave_friends", { token: await token(), body: {} });
    dropFriends("Du hast die Gruppe verlassen.");
  } catch {
    if (!friends.member) return; // Anmeldung war schon abgelaufen, der Hinweis steht bereits da
    friendsNote = "Keine Verbindung. Du bist noch in der Gruppe.";
    renderFriends();
  }
});

document.querySelector('#menu [data-view="profile"]').addEventListener("click", syncFriends);
addEventListener("online", syncFriends);
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncFriends(); });
renderFriends();
syncFriends();
