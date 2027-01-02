// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { allowedTargets, client, COMMANDS, hostOf, MAX_MARKDOWN, meantFor, parseTargets, serverURL, tokenFor } from "./api.js";

const ext = globalThis.browser ?? globalThis.chrome;
// `session` liegt nur im Arbeitsspeicher: ein Token, das noch nicht gilt, kommt nie auf die Platte.
const { local, session } = ext.storage;
const $ = (id) => document.getElementById(id);
const TARGET_NAMES = { inbox: "Inbox", page: "Page", database: "Database" };
const CONTENT_NAMES = { selection: "Selected text", article: "Article", page: "Whole page" };
const TYPING_MS = 250;

let settings = {};
let tab;
/** Was die offene Seite hergibt; `undefined`, wenn sie sich nicht lesen lässt. */
let page;
let pageError = "";
/** Gesichert oder unterwegs: derselbe Clip geht nicht zweimal. */
let done = false;
let targetReady = false;

const say = (text, failed = false) => {
  $("status").textContent = text;
  $("status").classList.toggle("failed", failed);
};
const ask = async (message) => {
  const reply = await ext.runtime.sendMessage(message);
  if (reply?.error && !reply.kept) throw new Error(reply.error);
  return reply;
};
const allowSave = () => { $("save").disabled = done || !page || !targetReady; };
const option = (value, text) => new Option(text, value);

function show(connected) {
  $("connect").hidden = connected;
  $("clip").hidden = !connected;
  $("back").hidden = !settings.token;
  if (!connected) {
    $("server").value = settings.server ?? "";
    $(settings.server ? "token" : "server").focus();
  }
}

async function readPage(kind) {
  try {
    page = await ask({ type: "read", tabId: tab.id, kind });
    pageError = "";
  } catch (e) {
    page = undefined;
    pageError = e.message;
    say(pageError, true);
  }
  allowSave();
  if (!page) return;
  $("content").replaceChildren(...page.kinds.map((k) => option(k, CONTENT_NAMES[k])));
  $("content").value = page.kind;
  $("content-row").hidden = page.kinds.length < 2;
  $("notice").textContent = page.cut ? `This page is too long. Only the first ${MAX_MARKDOWN.toLocaleString("en-US")} characters will be saved.`
    : page.markdown ? "" : "No text found. Only the title and address will be saved.";
  $("notice").hidden = !$("notice").textContent;
}

async function loadTargets(keep) {
  const kind = $("kind").value;
  $("find-row").hidden = kind !== "page";
  $("target-row").hidden = kind === "inbox";
  $("target-label").textContent = kind === "page" ? "Below page" : "Database";
  $("target").replaceChildren();
  targetReady = kind === "inbox";
  allowSave();
  if (kind === "inbox") return;
  const query = $("find").value.trim();
  // Kennungen gelten nur auf ihrem Server: kommt die Antwort erst nach einem Wechsel, zählt sie nicht mehr.
  const { server, token } = settings;
  const current = () => settings.server === server && settings.token === token;
  try {
    const { call } = client({ server, token });
    const text = kind === "database" ? await call("list_databases", { limit: 200 })
      : query ? await call("search", { query, kind: "page", limit: 30 })
      : await call("list_pages", { limit: 100 });
    if (!current() || $("kind").value !== kind || $("find").value.trim() !== query) return;
    const found = parseTargets(text);
    const all = keep && !query && !found.some((t) => t.id === keep.id) ? [keep, ...found] : found;
    $("target").replaceChildren(...all.map((t) => option(t.id, t.name)));
    if (keep) $("target").value = keep.id;
    targetReady = all.length > 0;
    allowSave();
    if (pageError) say(pageError, true);
    else if (!done) say(all.length ? "" : query ? "No page found." : `No ${kind} in Based yet.`);
  } catch (e) {
    if (current() && $("kind").value === kind) say(e.message, true);
  }
}

async function showUnsent() {
  const clips = await ask({ type: "waiting" });
  $("unsent").hidden = clips.length === 0;
  $("unsent-list").replaceChildren(...clips.map((entry) => {
    const row = document.createElement("li"), name = document.createElement("p"), why = document.createElement("p"), actions = document.createElement("div");
    name.className = "name";
    name.textContent = name.title = entry.clip.title;
    why.className = "hint";
    const elsewhere = entry.server !== settings.server, canInbox = settings.allowed?.includes("inbox");
    why.textContent = !elsewhere ? entry.error ?? "Saving was interrupted."
      : `${meantFor(entry.server)}. ` + (canInbox && settings.server ? `“Save to Inbox” sends it to ${hostOf(settings.server)}${entry.server ? " instead" : ""}.`
        : entry.server ? "Connect to that server again to save it." : "Connect with a token that may use the Inbox to save it.");
    actions.className = "actions";
    const button = (text, style, message) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.className = style;
      b.setAttribute("aria-label", `${text}: ${entry.clip.title}`);
      b.addEventListener("click", async () => {
        for (const other of actions.children) other.disabled = true;
        say(message.type === "discard" ? "" : "Saving…");
        try {
          const result = await ask({ ...message, id: entry.id });
          say(message.type === "discard" ? "Discarded." : result.pending ? "Waiting for your approval in Based." : "Saved to Based.");
        } catch (e) { say(e.message, true); }
        await showUnsent();
      });
      return b;
    };
    actions.append(button("Discard", "ghost", { type: "discard" }));
    // Seite und Datenbank gibt es nur auf dem Server, für den der Clip gedacht war; auf einem anderen bleibt der Eingang.
    if (canInbox && (elsewhere || entry.target.kind !== "inbox")) actions.append(button("Save to Inbox", "", { type: "retry", toInbox: true, server: settings.server }));
    if (!elsewhere) actions.append(button("Try again", "", { type: "retry" }));
    row.append(name, why, actions);
    return row;
  }));
}

const originOf = (server) => { const url = new URL(server); return `${url.protocol}//${url.hostname}/*`; };

/** Der jüngste Versuch zu verbinden. Antwortet ein älterer erst danach, zählt er nicht mehr. */
let connecting;

/** Was nicht verbunden ist, behält keinen Zugriff; der Host der bestehenden oder gerade entstehenden Verbindung schon. */
async function giveBackAccess(server) {
  if (![settings.server, connecting?.server].some((s) => s && originOf(s) === originOf(server))) await ext.permissions.remove({ origins: [originOf(server)] }).catch(() => false);
}

/** Ein gescheiterter Versuch hinterlässt weder Entwurf noch Zugriff; ein überholter ändert am jüngeren nichts. */
async function connectFailed(attempt, error) {
  const latest = connecting === attempt;
  if (latest) {
    connecting = undefined;
    await session.remove("draft");
  }
  await giveBackAccess(attempt.server);
  if (latest) say(error.message, true);
}

/** Prüft Adresse und Token am Server und merkt sich beides erst, wenn es passt. */
async function connect(attempt) {
  const { server, token } = attempt;
  say("Connecting…");
  const allowed = allowedTargets(await client({ server, token }).commands());
  if (connecting !== attempt) return giveBackAccess(server);
  if (!allowed.length) throw new Error("This token may not add anything. Allow the commands listed above for at least one destination.");
  const before = settings.server;
  // Adresse und Token wechseln zusammen und erst, wenn der neue Server geantwortet hat.
  const next = { ...settings, server, token, allowed, target: allowed.includes(settings.target?.kind) && before === server ? settings.target : { kind: allowed[0] } };
  await local.set(next);
  settings = next;
  await session.remove("draft");
  // Der alte Server braucht keinen Zugriff mehr.
  if (before) await giveBackAccess(before);
  $("token").value = "";
  await Promise.all([openClip(), showUnsent()]);
  if (!$("status").classList.contains("failed")) say("Connected.");
}

async function openClip() {
  show(true);
  $("kind").replaceChildren(...settings.allowed.map((k) => option(k, TARGET_NAMES[k])));
  $("kind").value = settings.target.kind;
  await Promise.all([page ? undefined : readPage(), loadTargets(settings.target.id ? settings.target : undefined)]);
  if (page && !$("title").value) $("title").value = page.title;
}

$("connect").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("connect-save").disabled = true;
  let attempt;
  try {
    const server = serverURL($("server").value);
    const token = tokenFor($("token").value, server, settings);
    // Die Frage des Browsers kann dieses Popup schließen. Der Entwurf bringt das nächste Öffnen hierher zurück.
    // Ohne `await`: nur direkt nach dem Klick darf gefragt werden.
    connecting = attempt = { server, token };
    void session.set({ draft: attempt });
    if (!(await ext.permissions.request({ origins: [originOf(server)] }))) throw new Error("The clipper needs access to your server to save anything.");
    await connect(attempt);
  } catch (e) {
    if (attempt) await connectFailed(attempt, e);
    else say(e.message, true);
  }
  $("connect-save").disabled = false;
});

$("content").addEventListener("change", () => void readPage($("content").value));
$("kind").addEventListener("change", () => { say(pageError, !!pageError); void loadTargets(); });
let typing;
$("find").addEventListener("input", () => {
  clearTimeout(typing);
  typing = setTimeout(() => void loadTargets(), TYPING_MS);
});
$("settings").addEventListener("click", () => { say(""); show(false); });
$("back").addEventListener("click", () => { say(pageError, !!pageError); show(true); });

$("clip").addEventListener("submit", async (event) => {
  event.preventDefault();
  if ($("save").disabled) return;
  const kind = $("kind").value, chosen = $("target").selectedOptions[0];
  const target = kind === "inbox" ? { kind } : { kind, id: chosen.value, name: chosen.text };
  done = true;
  allowSave();
  say("Saving…");
  try {
    settings = { ...settings, target };
    await local.set({ target });
    const result = await ask({ type: "save", tabId: tab.id, kind: $("content").value, title: $("title").value.trim(), target });
    if (result.error) {
      say("Not saved. Your clip is kept above.", true);
      await showUnsent();
      return;
    }
    say((result.pending ? "Waiting for your approval in Based." : "Saved to Based.")
      + (result.cut ? ` Shortened to the first ${MAX_MARKDOWN.toLocaleString("en-US")} characters.` : ""));
  } catch (e) {
    done = false;
    allowSave();
    say(e.message, true);
  }
});

$("commands").append(...Object.entries(COMMANDS).flatMap(([kind, names]) => {
  const term = document.createElement("dt"), list = document.createElement("dd");
  term.textContent = TARGET_NAMES[kind];
  list.textContent = names.join(", ");
  return [term, list];
}));

settings = await local.get(["server", "token", "target", "allowed"]);
const { draft } = await session.get("draft");
[tab] = await ext.tabs.query({ active: true, currentWindow: true });
await showUnsent();
const draftAllowed = draft !== undefined && (await ext.permissions.contains({ origins: [originOf(draft.server)] }));
// Die Frage des Browsers hat das Popup geschlossen und ist nicht mit Ja beantwortet: das Token vergessen.
if (draft && !draftAllowed) await session.remove("draft");
if (draftAllowed) {
  show(false);
  $("server").value = draft.server;
  connecting = draft;
  try { await connect(draft); } catch (e) { await connectFailed(draft, e); }
} else if (settings.server && settings.token) {
  await openClip();
  if (!$("save").disabled) $("save").focus();
} else show(false);
