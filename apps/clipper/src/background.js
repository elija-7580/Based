// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Speichern läuft hier und nicht im Popup: ein geschlossenes Popup bräche einen halben Clip ab.
import { client, hostOf, MAX_MARKDOWN, saveClip } from "./api.js";
import { extractPage } from "./extract.js";
import { dropClip, keepClip, readClip, unsentClips } from "./unsent.js";

const ext = globalThis.browser ?? globalThis.chrome;
const { local } = ext.storage;
/** Clips, die gerade unterwegs sind. Lebt nur so lange wie dieser Hintergrund; danach gelten sie als nicht gesendet. */
const sending = new Set();

// Das Token ist nur für die Erweiterung selbst lesbar, nicht für Skripte, die sie in Seiten ausführt.
void local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });

const waiting = async () => (await unsentClips(local)).filter((c) => !sending.has(c.id));

/** Ohne `tabId`: gilt für jeden Tab, bis nichts mehr wartet. */
async function showWaiting() {
  const count = (await waiting()).length;
  await ext.action.setBadgeText({ text: count ? "!" : "" });
  await ext.action.setTitle({ title: count ? "Save to Based. A clip has not been saved yet." : "Save to Based" });
}

async function read(tabId, kind) {
  let page;
  try {
    const [run] = await ext.scripting.executeScript({ target: { tabId }, func: extractPage, args: [{ limit: MAX_MARKDOWN, ...(kind ? { kind } : {}) }] });
    page = run.result;
  } catch { /* Seiten des Browsers, der Store, PDF-Anzeige */ }
  if (!/^https?:/.test(page?.url ?? "")) throw new Error("This page can’t be clipped.");
  return page;
}

async function send(entry) {
  sending.add(entry.id);
  try {
    const { server, token } = await local.get(["server", "token"]);
    if (!server || !token) throw new Error("Connect Based first. Click the toolbar button.");
    // Jeder Clip gehört zu dem Server, für den er gesichert wurde. Zu einem anderen schickt ihn nur `retry` nach einer Wahl im Popup.
    if (entry.server !== server) throw new Error(`This clip was meant for ${hostOf(entry.server)}, and you are now connected to ${hostOf(server)}.`);
    const result = await saveClip(client({ server, token }).call, entry.clip, entry.target, {
      captureID: entry.id, created: entry.created, onCreated: (id) => keepClip(local, { ...entry, created: id }),
    });
    await dropClip(local, entry.id);
    return { pending: result.pending === true, cut: entry.clip.cut };
  } catch (e) {
    const latest = await readClip(local, entry.id);
    if (latest) await keepClip(local, { ...latest, error: e.message });
    throw e;
  } finally {
    sending.delete(entry.id);
    await showWaiting();
  }
}

async function save(tabId, { title, kind, target } = {}) {
  const settings = await local.get(["server", "token", "target"]);
  if (!settings.server || !settings.token) throw new Error("Connect Based first. Click the toolbar button.");
  const page = await read(tabId, kind);
  const entry = {
    id: crypto.randomUUID(), at: Date.now(), server: settings.server, target: target ?? settings.target ?? { kind: "inbox" },
    clip: { title: title || page.title, url: page.url, markdown: page.markdown, cut: page.cut },
  };
  await keepClip(local, entry);
  try { return await send(entry); } catch (e) { return { error: e.message, kept: true }; }
}

/** `server`: der Server, den das Popup beim Klick auf „Save to Inbox“ genannt hat. */
async function retry(id, { toInbox, server }) {
  const entry = await readClip(local, id);
  if (!entry || sending.has(id)) return {};
  const next = toInbox ? { ...entry, server: server ?? entry.server, target: { kind: "inbox" }, created: undefined } : entry;
  await keepClip(local, next);
  return send(next);
}

const said = (r) => [r.pending ? "Waiting for your approval in Based" : "Saved to Based", r.cut ? "Shortened, the page is too long" : ""].filter(Boolean).join(". ");

/** Rückmeldung am Symbol, für Kontextmenü und Tastenkürzel ohne Popup. */
async function quickSave(tabId) {
  const badge = async (text, title) => {
    await ext.action.setBadgeText({ tabId, text });
    await ext.action.setTitle({ tabId, title });
  };
  await badge("…", "Saving to Based");
  try {
    const result = await save(tabId);
    if (result.error) await badge("!", `Not saved. ${result.error}`);
    else await badge(result.pending ? "?" : result.cut ? "✂" : "✓", said(result));
  } catch (e) {
    await badge("!", e.message);
  }
}

const handlers = {
  read: (m) => read(m.tabId, m.kind),
  save: (m) => save(m.tabId, m),
  waiting,
  retry: (m) => retry(m.id, { toInbox: m.toInbox === true, server: m.server }),
  discard: async (m) => { await dropClip(local, m.id); await showWaiting(); return {}; },
};

ext.runtime.onInstalled.addListener(() => {
  // Bis 0.1.0 lag der Entwurf samt Token hier.
  void local.remove("draft");
  ext.contextMenus.create({ id: "save", title: "Save to Based", contexts: ["page", "selection"] });
});
ext.runtime.onStartup.addListener(() => void showWaiting());
ext.contextMenus.onClicked.addListener((_info, tab) => { if (tab?.id !== undefined) void quickSave(tab.id); });
ext.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "save-page") return;
  const current = tab ?? (await ext.tabs.query({ active: true, currentWindow: true }))[0];
  if (current?.id !== undefined) await quickSave(current.id);
});
ext.runtime.onMessage.addListener((message, sender, reply) => {
  // Nur das Popup spricht hier, nie ein Skript in einer Seite (das trüge einen Tab).
  if (sender.id !== ext.runtime.id || sender.tab || !Object.hasOwn(handlers, message?.type)) return false;
  Promise.resolve(handlers[message.type](message)).then(reply, (e) => reply({ error: e.message }));
  return true;
});
