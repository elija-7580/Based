// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Eingeladene schreiben live mit (Elijá, 27.12.2026: „Ja, alle auf der Seite“): nur auf freigegebenen Seiten, Lesende
// nur lesend, ein Entzug trennt sofort, und niemand gibt sich als jemand anderes aus.
import { HocuspocusProvider } from "@hocuspocus/provider";
import { createPage, plainText, type Block, type Stamp, type WireRecord } from "@based/core";
import { TEXTS } from "@based/editor/headless";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { SharePrincipal } from "../src/share.js";
import { post, startApp, TOKEN } from "./helpers.js";

const OWNER: SharePrincipal = { kind: "owner" };
let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

async function setup(opts: Parameters<typeof startApp>[0] = {}) {
  const app = await startApp({ collabDebounce: 50, ...opts });
  cleanup.push(() => app.close());
  const store = app.sync.store;
  const shared = createPage(store, { title: "Team Wiki" });
  const sub = createPage(store, { title: "Onboarding", parent: shared });
  const priv = createPage(store, { title: "Diary" });
  const now = store.now();
  store.transact("t", (tx) => {
    for (const [id, parent, text] of [["s1", shared, "Hallo"], ["u1", sub, "Erster Tag"], ["p1", priv, "geheim"]] as const) tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + parent, sk: "a0", text, createdAt: now, updatedAt: now } as Block });
  });
  const open = (token: string, page: string, node?: string) => {
    const seen = { closed: 0, denied: 0 }, doc = new Y.Doc();
    const p = new HocuspocusProvider({ url: app.url.replace("http", "ws") + "/collab", name: `text:${page}`, token, document: doc, onClose: () => { seen.closed++; }, onAuthenticationFailed: () => { seen.denied++; } });
    if (node) p.setAwarenessField("node", node);
    cleanup.push(() => p.destroy());
    const text = (id: string) => doc.getMap<Y.Text>(TEXTS).get(id);
    const people = () => [...p.awareness!.getStates()].filter(([c]) => c !== doc.clientID).map(([, s]) => s as Record<string, unknown>);
    return { p, doc, seen, text, read: (id: string) => text(id)?.toString(), people };
  };
  const link = (page: string, role: "view" | "comment" | "edit", more: { expiresInDays?: number } = {}) => {
    const l = app.share.createLink("access", page, role, OWNER, more);
    return { token: l.secret!, id: l.link.id };
  };
  const person = (page: string, role: "view" | "edit" | "full", name: string) => app.share.acceptInvite(app.share.createLink("invite", page, role, OWNER).secret!, name);
  return { app, store, shared, sub, priv, open, link, person, saved: (id: string) => plainText(store.blocks.get(id)?.text) };
}
const soon = { timeout: 5000 };
const pause = (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe("Eingeladene an /collab", () => {
  it("wer bearbeiten darf, schreibt live mit; alle sehen einander mit Namen", async () => {
    const { shared, open, link, person, saved } = await setup();
    const { token } = person(shared, "edit", "ada.lovelace@example.com");
    const owner = open(TOKEN, shared, "OWNER001"), ada = open(token, shared, "ADA00001"), guest = open(link(shared, "edit").token, shared, "LINK0001");
    owner.p.setAwarenessField("person", "Elijá");
    await expect.poll(() => [owner.read("s1"), ada.read("s1"), guest.read("s1")], soon).toEqual(["Hallo", "Hallo", "Hallo"]);
    ada.text("s1")!.insert(5, " Welt");
    await expect.poll(() => [owner.read("s1"), guest.read("s1"), saved("s1")], soon).toEqual(["Hallo Welt", "Hallo Welt", "Hallo Welt"]);
    owner.text("s1")!.insert(0, "> ");
    guest.text("s1")!.insert(guest.read("s1")!.length, "!");
    await expect.poll(() => [ada.read("s1"), saved("s1")], soon).toEqual(["> Hallo Welt!", "> Hallo Welt!"]);
    await expect.poll(() => owner.people().map((s) => s.person).sort(), soon).toEqual(["Ada Lovelace", "Guest"]);
    await expect.poll(() => ada.people().map((s) => s.person).sort(), soon).toEqual(["Elijá", "Guest"]);
  });

  it.each(["view", "comment"] as const)("„%s“ liest live mit und ist zu sehen, ändert aber nichts", async (role) => {
    const { shared, open, link, saved } = await setup();
    const owner = open(TOKEN, shared, "OWNER001"), reader = open(link(shared, role).token, shared, "READER01");
    await expect.poll(() => [owner.read("s1"), reader.read("s1")], soon).toEqual(["Hallo", "Hallo"]);
    owner.text("s1")!.insert(5, " Welt");
    await expect.poll(() => reader.read("s1"), soon).toBe("Hallo Welt");
    await expect.poll(() => owner.people().map((s) => s.person), soon).toEqual(["Guest"]);
    reader.text("s1")!.insert(0, "XX");
    await pause();
    expect(owner.read("s1")).toBe("Hallo Welt");
    expect(saved("s1")).toBe("Hallo Welt");
  });

  it("nur freigegebene Seiten samt Unterseiten; Fremdes, Unbekanntes und Gelöschtes nicht", async () => {
    const { app, shared, sub, priv, open, link, store } = await setup();
    const { token } = link(shared, "edit");
    const inside = open(token, sub);
    await expect.poll(() => inside.read("u1"), soon).toBe("Erster Tag");
    const refused = [open(token, priv), open(token, "nope"), open(link(sub, "edit").token, shared)];
    await expect.poll(() => refused.map((r) => r.seen.denied > 0), soon).toEqual([true, true, true]);
    expect(refused.map((r) => r.doc.getMap(TEXTS).size)).toEqual([0, 0, 0]);
    // Der Besitzer legt die Unterseite in den Papierkorb: sofort getrennt und nicht wieder hinein.
    store.transact("t", (tx) => tx.update(sub, (b) => { b.trashedAt = store.now(); }));
    await expect.poll(() => inside.seen.closed > 0, soon).toBe(true);
    const again = open(token, sub);
    await expect.poll(() => again.seen.denied > 0, soon).toBe(true);
    // Ein bekannter Zugang ohne Recht auf die Seite ist kein Rateversuch: Er sperrt sich nicht aus.
    for (let i = 0; i < 25; i++) open(token, priv);
    await pause();
    const fine = open(token, shared);
    await expect.poll(() => fine.read("s1"), soon).toBe("Hallo");
    expect(app.collab.sessions.has(`text:${priv}`)).toBe(false);
  });

  it("Entzug trennt sofort: Link beendet, Person entfernt, Konto gelöscht", async () => {
    const { app, shared, open, link, person } = await setup();
    const l = link(shared, "edit"), ada = person(shared, "edit", "Ada"), bob = person(shared, "edit", "Bob");
    const viaLink = open(l.token, shared), a = open(ada.token, shared), b = open(bob.token, shared), owner = open(TOKEN, shared);
    await expect.poll(() => [viaLink, a, b, owner].map((x) => x.read("s1")), soon).toEqual(["Hallo", "Hallo", "Hallo", "Hallo"]);
    app.share.revokeLink(l.id, OWNER);
    await expect.poll(() => viaLink.seen.closed > 0, soon).toBe(true);
    expect(a.seen.closed).toBe(0);
    app.share.setGrant(ada.user.id, shared, null, OWNER);
    await expect.poll(() => a.seen.closed > 0, soon).toBe(true);
    expect(b.seen.closed).toBe(0);
    app.share.deleteUser(bob.user.id);
    await expect.poll(() => b.seen.closed > 0, soon).toBe(true);
    owner.text("s1")!.insert(5, " danach");
    await pause();
    expect([viaLink, a, b].map((x) => x.read("s1"))).toEqual(["Hallo", "Hallo", "Hallo"]);
    expect(owner.seen.closed).toBe(0);
  });

  it("keeps distinct grants for guests with equivalent Unicode display names", async () => {
    const { app, shared, open, person } = await setup();
    const a = person(shared, "edit", "Renée"), b = person(shared, "edit", "Rene\u0301e");
    expect(a.user.id).not.toBe(b.user.id);
    const first = open(a.token, shared), second = open(b.token, shared);
    await expect.poll(() => [first.read("s1"), second.read("s1")], soon).toEqual(["Hallo", "Hallo"]);
    app.share.setGrant(a.user.id, shared, null, OWNER);
    await expect.poll(() => first.seen.closed > 0, soon).toBe(true);
    const again = open(a.token, shared);
    await expect.poll(() => again.seen.denied > 0, soon).toBe(true);
    expect(again.doc.getMap(TEXTS).size).toBe(0);
    expect(second.seen.closed).toBe(0);
  });

  it("neue Rolle: aus Bearbeiten wird Lesen und umgekehrt, ohne neuen Link", async () => {
    const { app, shared, open, person, saved } = await setup();
    const ada = person(shared, "edit", "Ada");
    const first = open(ada.token, shared);
    await expect.poll(() => first.read("s1"), soon).toBe("Hallo");
    app.share.setGrant(ada.user.id, shared, "view", OWNER);
    await expect.poll(() => first.seen.closed > 0, soon).toBe(true);
    first.p.destroy();
    const reader = open(ada.token, shared);
    await expect.poll(() => reader.read("s1"), soon).toBe("Hallo");
    reader.text("s1")!.insert(0, "XX");
    await pause();
    expect(saved("s1")).toBe("Hallo");
    app.share.setGrant(ada.user.id, shared, "edit", OWNER);
    await expect.poll(() => reader.seen.closed > 0, soon).toBe(true);
    reader.p.destroy();
    const writer = open(ada.token, shared);
    await expect.poll(() => writer.read("s1"), soon).toBe("Hallo");
    writer.text("s1")!.insert(5, "!");
    await expect.poll(() => saved("s1"), soon).toBe("Hallo!");
  });

  it("aus dem geteilten Bereich gezogen: der Text, der im selben Push kommt, erreicht den Gast nicht mehr", async () => {
    const { app, shared, sub, open, link, store } = await setup();
    const guest = open(link(shared, "edit").token, sub);
    await expect.poll(() => guest.read("u1"), soon).toBe("Erster Tag");
    const stamp: Stamp = { millis: Date.now() + 1000, counter: 0, node: "OWNER001" };
    const moved = { kind: "block", data: { ...store.blocks.get(sub)!, parent: "w", stamp } } as WireRecord;
    const secret = { kind: "block", data: { ...store.blocks.get("u1")!, text: "jetzt privat", stamp } } as WireRecord;
    expect((await post(`${app.url}/sync/v2/push`, { deletions: [], records: [moved, secret] })).status).toBe(200);
    await expect.poll(() => guest.seen.closed > 0, soon).toBe(true);
    await pause();
    expect(guest.read("u1")).toBe("Erster Tag");
  });

  it("abgelaufener Link: die nächste Eingabe zählt nicht mehr, die Verbindung endet", async () => {
    let ahead = 0;
    const { shared, open, link, saved } = await setup({ nowMillis: () => Date.now() + ahead });
    const guest = open(link(shared, "edit", { expiresInDays: 1 }).token, shared);
    await expect.poll(() => guest.read("s1"), soon).toBe("Hallo");
    ahead = 2 * 86_400_000;
    guest.text("s1")!.insert(0, "XX");
    await expect.poll(() => guest.seen.closed > 0, soon).toBe(true);
    await pause();
    expect(saved("s1")).toBe("Hallo");
  });
});

describe("Gäste geben sich nicht als andere aus", () => {
  const change = (b: Block, text: string, node: string) => ({ deletions: [], records: [{ kind: "block", data: { ...b, text, stamp: { millis: Date.now() + 1000, counter: 0, node } } }] });

  it.each(["view", "edit"] as const)("%s: mit der Kennung des Besitzers gilt dessen Änderung trotzdem", async (role) => {
    const { app, shared, open, link, store, saved } = await setup();
    const guest = open(link(shared, role).token, shared, "OWNER001");
    await expect.poll(() => guest.read("s1"), soon).toBe("Hallo");
    await expect.poll(() => [...app.collab.hocuspocus.documents.get(`text:${shared}`)!.awareness.getStates().values()].some((s) => (s as { node?: string }).node === "OWNER001"), soon).toBe(true);
    const r = await post(`${app.url}/sync/v2/push`, change(store.blocks.get("s1")!, "vom Besitzer", "OWNER001"));
    expect(r.body?.unseen).toBeUndefined();
    await expect.poll(() => [guest.read("s1"), saved("s1")], soon).toEqual(["vom Besitzer", "vom Besitzer"]);
    await pause();
    expect(saved("s1")).toBe("vom Besitzer");
  });

  it("ein Gast, der selbst live schreibt, bekommt seinen veralteten Record nicht als neueren Stand durch", async () => {
    const { app, shared, open, link, store, saved } = await setup();
    const { token } = link(shared, "edit"), guest = open(token, shared, "LINK0001");
    await expect.poll(() => guest.read("s1"), soon).toBe("Hallo");
    guest.text("s1")!.insert(5, " Welt");
    await expect.poll(() => saved("s1"), soon).toBe("Hallo Welt");
    await post(`${app.url}/sync/v2/push`, change(store.blocks.get("s1")!, "Hallo W", "LINK0001"), { Authorization: `Bearer ${token}` });
    await pause();
    expect([guest.read("s1"), saved("s1")]).toEqual(["Hallo Welt", "Hallo Welt"]);
  });

  it("Name und Kennung kommen vom Server; fremde Schreibmarken fasst niemand an", async () => {
    const { shared, open, person } = await setup();
    const owner = open(TOKEN, shared, "OWNER001");
    owner.p.setAwarenessField("person", "Elijá");
    await expect.poll(() => owner.read("s1"), soon).toBe("Hallo");
    const mallory = open(person(shared, "edit", "Mallory").token, shared, "OWNER001");
    mallory.p.setAwarenessField("person", "Elijá");
    mallory.p.setAwarenessField("name", "Elijá");
    mallory.p.setAwarenessField("cursor", { block: "s1", from: 1, to: 2, more: "x".repeat(10) });
    mallory.p.setAwarenessField("extra", "x");
    await expect.poll(() => owner.people(), soon).toEqual([{ node: `guest-${mallory.doc.clientID}`, person: "Mallory", name: "Mallory", device: null, cursor: { block: "s1", from: 1, to: 2 } }]);
    // Die Marke des Besitzers in seinem Namen setzen oder löschen.
    const witness = open(TOKEN, shared, "OWNER002");
    await expect.poll(() => witness.people().length, soon).toBe(2);
    for (const state of [{ node: "OWNER001", person: "Falsch" }, null]) {
      sendPresence(mallory.p, `text:${shared}`, owner.doc.clientID, state);
      await pause(150);
      expect(witness.people().map((x) => x.person)).toContain("Elijá");
      expect(witness.people().map((x) => x.person)).not.toContain("Falsch");
    }
  });

  it("war der Gast mit der Kennung zuerst da, bekommt er eine andere, sobald das echte Gerät kommt", async () => {
    const { shared, open, person } = await setup();
    const mallory = open(person(shared, "edit", "Mallory").token, shared, "OWNER001");
    await expect.poll(() => mallory.read("s1"), soon).toBe("Hallo");
    const owner = open(TOKEN, shared, "OWNER001");
    await expect.poll(() => mallory.seen.closed > 0, soon).toBe(true);
    await expect.poll(() => owner.people().every((s) => s.node !== "OWNER001"), soon).toBe(true);
  });

  it("die Kennung einer fremden Datei zu tippen gibt sie nicht frei; Unlesbares wird kein Record", async () => {
    const { app, shared, priv, open, link, store, saved } = await setup();
    const hash = "ab".repeat(32), now = store.now();
    store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "f1", type: "image", parent: "b:" + priv, sk: "a1", createdAt: now, updatedAt: now, props: { asset: { id: hash, name: "x.png", mime: "image/png" } } } as unknown as Block }));
    const { token } = link(shared, "edit"), guest = open(token, shared, "LINK0001");
    await expect.poll(() => guest.read("s1"), soon).toBe("Hallo");
    guest.text("s1")!.insert(5, " " + hash);
    await expect.poll(() => saved("s1"), soon).toBe("Hallo " + hash);
    expect(app.share.canReadAsset(app.share.principal(token)!, hash)).toBe(false);
    guest.text("s1")!.delete(5, 65);
    await expect.poll(() => saved("s1"), soon).toBe("Hallo");
    guest.text("s1")!.insert(5, "?", { mention: 7 });
    await pause();
    expect(saved("s1")).toBe("Hallo");
  });

  it("ein Block einer anderen Seite im Dokument des Gastes ändert dort nichts und hält keinen Push auf", async () => {
    const { app, shared, open, link, store, saved } = await setup();
    const owner = open(TOKEN, shared, "OWNER001"), guest = open(link(shared, "edit").token, shared, "LINK0001");
    await expect.poll(() => [owner.read("s1"), guest.read("s1")], soon).toEqual(["Hallo", "Hallo"]);
    guest.doc.getMap<Y.Text>(TEXTS).set("p1", new Y.Text("überschrieben"));
    await expect.poll(() => owner.read("p1"), soon).toBe("überschrieben");
    await pause();
    expect(saved("p1")).toBe("geheim");
    await post(`${app.url}/sync/v2/push`, change(store.blocks.get("p1")!, "weiter geheim", "OWNER001"));
    await pause();
    expect(saved("p1")).toBe("weiter geheim");
    await expect.poll(() => guest.read("p1"), soon).toBeUndefined();
  });
});

/** Rohe Awareness-Nachricht (Hocuspocus: Dokumentname, Typ 1, Update mit einem Gerät und hohem Zähler). */
function sendPresence(p: HocuspocusProvider, name: string, client: number, state: unknown) {
  const varuint = (n: number) => { const out: number[] = []; while (n > 127) { out.push((n % 128) | 128); n = Math.floor(n / 128); } out.push(n); return out; };
  const string = (v: string) => { const bytes = new TextEncoder().encode(v); return [...varuint(bytes.length), ...bytes]; };
  const update = [1, ...varuint(client), ...varuint(1000), ...string(JSON.stringify(state))];
  (p.configuration.websocketProvider as unknown as { webSocket: WebSocket }).webSocket.send(new Uint8Array([...string(name), 1, ...varuint(update.length), ...update]));
}
