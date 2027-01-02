// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Dauertest für Echtzeit-Text gemischt: zwei Geräte mit, eines ohne, alle tippen in dieselben zwei Zeilen. Ihr Netz
// fällt ständig aus (auch zwischen Anfrage und Antwort), Seiten werden geschlossen und wieder geöffnet. Danach steht
// überall dasselbe, und jedes getippte Zeichen genau einmal. Jedes Tippen ist ein eigenes Schriftzeichen, damit sich
// Verlust und Verdopplung einzeln zählen lassen. Das erste Gerät hat die Seite dabei auch in zwei Fenstern offen.
// Zwischendurch ist die Platte des Servers oder eines Geräts voll. Kurz in jedem Lauf; lang mit BASED_SOAK_SECONDS=300 (und BASED_SOAK_SEED für einen anderen Ablauf).
// Geräte wie in der App: Store-Worker (StoreHost) mit Sync, dazu die Seite als Replik im Fenster mit dem Y.Doc.
import { connect as dial, createServer, type AddressInfo, type Socket } from "node:net";
import { createPage, plainText, type Block, type RecordKeyString, type WorkspaceStore } from "@based/core";
import { MemoryYDocStore, textDocName, TextSession, type CollabBinder, type CollabHandle, type WindowMessage } from "@based/editor";
import { openWorkspace } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { afterEach, expect, it, vi } from "vitest";
import { createCollab } from "../collab.js";
import { StoreClient } from "./client.js";
import { StoreHost } from "./host.js";
import { LIVE_TEXT_WAIT_MS, type Endpoint, type Event, type RequestMessage } from "./protocol.js";

// Der echte Server, ohne ihn mit den Typen der App zu prüfen
interface TestServer { share: { createLink(kind: "access", page: string, role: "edit", by: { kind: "owner" }): { secret?: string } }; sync: { store: WorkspaceStore; first(page?: string): unknown[] }; listen(port: number, host: string): Promise<{ port: number }>; close(): Promise<void> }
const { createApp } = await vi.importActual<{ createApp(opts: Record<string, unknown>): TestServer }>("../../../server/src/app.ts");
const { silentLogger } = await vi.importActual<{ silentLogger: unknown }>("../../../server/src/log.ts");
const TOKEN = "test-token-0123456789";
const SECONDS = Number(process.env.BASED_SOAK_SECONDS ?? 8);
const SEED = Number(process.env.BASED_SOAK_SEED ?? 1);
/** Anteil der Änderungen, die nicht im Fenster entstehen, sondern im Worker (Agenten). */
const AGENTS = Number(process.env.BASED_SOAK_AGENTS ?? 0.1);
/** Wie oft das Netz ausfällt: selten heißt mehr Zeit mit offener Verbindung. */
const CUTS = Number(process.env.BASED_SOAK_CUTS ?? 0.04);
/** Wie oft die Platte des Servers für eine Weile voll ist (er nimmt nichts an und muss das sagen). */
const FULL = Number(process.env.BASED_SOAK_FULL ?? 0.01);
/** Wie oft die Platte eines Geräts für eine Weile voll ist (Getipptes wartet im Worker und kommt danach in die Datei). */
const DEVICE_FULL = Number(process.env.BASED_SOAK_DEVICE_FULL ?? 0.01);
/** Zwei der drei Geräte kommen über eine Freigabe (`1`), keines (`0`), ohne Angabe beides nacheinander. */
const GUESTS = process.env.BASED_SOAK_GUESTS === undefined ? [false, true] : [process.env.BASED_SOAK_GUESTS === "1"];
/** Mit einem zweiten Fenster (`1`), ohne (`0`); ohne Angabe ohne, und ohne Eingeladene noch einmal mit. */
const WINDOWS = process.env.BASED_SOAK_WINDOWS === undefined ? undefined : process.env.BASED_SOAK_WINDOWS === "1";
/** `1`: jede Runde, in der etwas fehlt, holt die offene Seite vorweg (`first`), wie sonst nur ein neues Gerät. */
const FIRST = process.env.BASED_SOAK_FIRST === "1";
/** `1`: hinter jedem eigenen Zeichen noch ein echtes Wort, Buchstabe für Buchstabe. Nur je Buchstabe zählbar (#781). */
const WORDS = process.env.BASED_SOAK_WORDS === "1" ? ["milk", "butter", "bread", "morgen", "heute", "Einkauf", "mit", "und", "Zitrone", "and", "tea"] : [];
const LINES = ["line1", "line2"];
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

/** Datenbank auf einer Platte, die voll sein kann. Ein abgeschossener Server (`gone`) schreibt nichts mehr. */
function onDisk(db: ReturnType<typeof openNodeDatabase>, disk: { full: boolean }, by: { gone: boolean }) {
  return new Proxy(db, { get: (t, k) => {
    if (k === "close") return () => undefined;
    if (k === "run") return (sql: string, params?: never[]) => {
      if ((disk.full || by.gone) && /^\s*(insert|update|delete|replace)/i.test(sql)) throw new Error("database or disk is full");
      t.run(sql, params);
    };
    const v = Reflect.get(t, k) as unknown;
    return typeof v === "function" ? v.bind(t) : v;
  } });
}

async function network(target: () => number) {
  const open = new Set<Socket>();
  let down = false;
  const server = createServer((here) => {
    if (down) return void here.destroy();
    const there = dial(target(), "127.0.0.1");
    for (const [x, y] of [[here, there], [there, here]] as const) {
      open.add(x);
      x.on("error", () => y.destroy());
      x.on("close", () => { open.delete(x); y.destroy(); });
      x.pipe(y);
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const cut = () => { down = true; for (const s of open) s.destroy(); };
  cleanup.push(() => { cut(); server.close(); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, cut, restore: () => { down = false; } };
}

it.each(GUESTS.flatMap((guests) => (WINDOWS === undefined ? (guests ? [false] : [false, true]) : [WINDOWS]).map((two) => [guests, two] as const)))("Echtzeit-Text gemischt, mit Funklöchern, Eingeladene dabei: %s, zweites Fenster: %s: kein Zeichen fehlt, keines steht doppelt", async (guests, two) => {
  let state = SEED * 7919;
  const rnd = () => (state = (state * 48271) % 2147483647) / 2147483647;
  // Zwei Dateien: Mal passt in die eine noch etwas, mal in die andere
  const disks: [{ full: boolean }, { full: boolean }] = [{ full: false }, { full: false }];
  const files = [openNodeDatabase(), openNodeDatabase()] as const;
  // Nur im synthetischen Test. Beim ersten doppelten Auftreten den Schreibweg festhalten, auch wenn erst
  // viele weitere Übertragungen später klar wird, dass das Zeichen am Ende wirklich doppelt bleibt.
  const firstDouble = new Map<string, string>();
  const seen = new Uint32Array(0x9f00 - 0x4e00);
  // Je Zeichen, welcher Schreibschritt es wo entfernte. Fehlt es am Ende überall, steht hier jede Stelle, die es hatte;
  // der letzte Eintrag nennt, wo es zuletzt stand.
  const stood = new Map<string, string>(), gone = new Map<string, string[]>();
  let step = 0;
  const follow = (store: WorkspaceStore, replica: string) => {
    store.observe((change) => {
      for (const key of change.keys) {
        if (key !== "block:line1" && key !== "block:line2") continue;
        const text = plainText(store.blocks.get(key.slice(6))?.text);
        step++;
        for (let i = 0; i < text.length; i++) {
          const index = text.charCodeAt(i) - 0x4e00;
          if (index < 0 || index >= seen.length) continue;
          if (seen[index] === step && !firstDouble.has(text[i]!)) {
            firstDouble.set(text[i]!, `${step} ${replica} ${key} ${change.origin} ${change.name ?? ""}`);
          }
          seen[index] = step;
        }
        const place = `${replica} ${key}`;
        for (const c of stood.get(place) ?? "") {
          const index = c.charCodeAt(0) - 0x4e00;
          if (index < 0 || index >= seen.length || seen[index] === step) continue;
          gone.set(c, [...(gone.get(c) ?? []), `${step} ${place} ${change.origin} ${change.name ?? ""}`]);
        }
        stood.set(place, text);
      }
    });
  };
  let ahead = 0;
  const boot = async () => {
    const by = { gone: false };
    const server = createApp({ token: TOKEN, log: silentLogger, compactEvery: false, collabDebounce: 200, collabRetryMs: 500, firstPull: FIRST, db: onDisk(files[0], disks[0], by), collabDb: onDisk(files[1], disks[1], by) });
    const { first } = server.sync;
    follow(server.sync.store, "server");
    server.sync.first = (page) => { if (page) ahead++; return first.call(server.sync, page); };
    return { server, port: (await server.listen(0, "127.0.0.1")).port, kill: async () => { by.gone = true; await server.close().catch(() => undefined); } };
  };
  let running = await boot(), { server: app, port } = running;
  cleanup.push(() => app.close());
  const page = createPage(app.sync.store, { title: "Soak" });
  const now = app.sync.store.now();
  app.sync.store.transact("t", (tx) => {
    LINES.forEach((id, i) => tx.put({ kind: "block", data: { id, type: "text", parent: "b:" + page, sk: "a" + i, text: "start", createdAt: now, updatedAt: now } as Block }));
  });

  let next = 0x4e00;
  const letters = new Map<string, number>();
  const typed = new Map<string, string>(), removed = new Set<string>();
  let cuts = 0, opened = 0, fulls = 0, ownFulls = 0, kills = 0, restart: Promise<void> | undefined;
  const fillDisk = () => {
    const which = rnd(), hit = disks.filter((_, i) => which < 0.6 || (which < 0.8) === (i === 0));
    fulls++;
    for (const d of hit) d.full = true;
    const kill = rnd() < 0.4;
    void pause(200 + rnd() * 4000).then(async () => {
      const free = () => { for (const d of hit) d.full = false; };
      if (!kill || restart) return free();
      // Manchmal startet der Server neu, bevor wieder Platz ist: Was nur in seinem Speicher stand, ist weg.
      kills++;
      restart = running.kill().then(() => { for (const d of disks) d.full = false; return boot(); }).then((next) => { running = next; ({ server: app, port } = next); restart = undefined; });
      await restart;
    });
  };

  const token = (invited: boolean) => (invited ? app.share.createLink("access", page, "edit", { kind: "owner" }).secret! : TOKEN);
  const device = async (name: string, live: boolean, token: string, windows = 1) => {
    const net = await network(() => port), disk = { full: false };
    let worker!: WorkspaceStore;
    const toHost = new Set<(e: { data: RequestMessage }) => void>(), toClient = new Set<(e: { data: Event }) => void>();
    const host = new StoreHost({
      post: (e) => { const copy = structuredClone(e); setTimeout(() => toClient.forEach((f) => f({ data: copy }))); },
      open: async () => { const ws = openWorkspace(onDisk(openNodeDatabase(), disk, { gone: false }), { node: name }); worker = ws.store; follow(worker, name + "/worker"); return { ...ws, persistent: true }; },
      syncTiming: { intervalMs: 5000, waitTimeoutSeconds: 5, pushDelayMs: 300, ...(FIRST && { firstMissing: 0 }) },
      migrateDelayMs: 600_000,
    });
    let queue = Promise.resolve();
    toHost.add((e) => { queue = queue.then(() => host.handle(e.data)); });
    const others = new Set<(m: WindowMessage) => void>();
    const all: Awaited<ReturnType<typeof openWindow>>[] = [];
    for (let i = 0; i < windows; i++) all.push(await openWindow(i));
    return all;

    async function openWindow(nr: number) {
      // Antworten gehen an das Fenster, das gefragt hat (in der App: leader.ts), alles andere an alle
      const OWN = 1e9, heard = new Map<unknown, (e: { data: Event }) => void>();
      const endpoint: Endpoint<Event, RequestMessage> = {
        postMessage: (m) => { const copy = structuredClone(m); copy.id += nr * OWN; setTimeout(() => toHost.forEach((f) => f({ data: copy }))); },
        addEventListener: (_t, f) => {
          const own = (e: { data: Event }) => { if (e.data.type !== "reply") f(e); else if (Math.floor(e.data.id / OWN) === nr) f({ data: { ...e.data, id: e.data.id % OWN } }); };
          heard.set(f, own);
          toClient.add(own);
        },
        removeEventListener: (_t, f) => void toClient.delete(heard.get(f)!),
      };
      const client = new StoreClient(endpoint);
      await client.init({ sync: { url: net.url, token, collab: live } });
      await expect.poll(async () => { await client.syncNow().catch(() => undefined); return worker.blocks.has(LINES[1]!); }, { timeout: 15_000 }).toBe(true);

      // Wie `connectEditor`
      let repeat: ReturnType<typeof setTimeout> | undefined, listen: ((m: WindowMessage) => void) | undefined;
      const binder: CollabBinder = createCollab(new MemoryYDocStore(), () => ({ url: net.url, token, collab: live }), (root) => client.pendingLocal(root), textDocName, (waiting) => {
        clearTimeout(repeat);
        const report = (ms: number) => { client.liveTextWaiting(name + nr, waiting).catch(() => undefined); if (waiting) repeat = setTimeout(() => report(Math.min(ms * 2, 15_000)), ms); };
        report(1000);
      }, (texts, confirmed) => { client.liveTextSent(texts, confirmed).catch(() => undefined); }, {
        post: (m) => { const copy = structuredClone(m); for (const f of others) if (f !== listen) setTimeout(() => f(copy)); },
        onMessage: (fn) => { listen = fn; others.add(fn); },
      });
      client.onLiveText = (discard, at) => { const left = LIVE_TEXT_WAIT_MS - 1000 - (Date.now() - at); void binder.settle(discard || left <= 0, left); };
      const view = await client.openPage(page), store = view.store;
      const replica = name + "/window" + nr;
      follow(store, replica);
      let edits = 0;
      store.observe((c) => { if (c.origin === "local") edits++; });

      // Wie `useRealtime`: öffnen; geht es nicht oder wird das Dokument verworfen, nach und nach wieder versuchen.
      let on = false, gen = 0;
      let handle: CollabHandle | undefined, session: TextSession | undefined;
      const attempt = async (g: number): Promise<void> => {
        const before = edits;
        const h = await binder.open(page);
        const retry = async () => { await pause(300); if (on && g === gen) await attempt(g); };
        if (!h) return retry();
        if (!on || g !== gen) return h.release();
        if (edits !== before) { h.release(); return retry(); }
        opened++;
        handle = h;
        session = new TextSession(store, page, { doc: h.doc, role: "device", onSent: (texts, confirmed) => h.sent?.(texts, confirmed) });
        h.presence?.setLocalStateField("node", store.clock.node);
        h.onAcked?.(() => session?.confirmed());
        h.onDropped(() => { session?.close(); session = handle = undefined; if (on && g === gen) void retry(); });
      };
      const openPage = () => { if (live && !on) { on = true; void attempt(++gen).catch(() => undefined); } };
      const closePage = () => { on = false; gen++; session?.close(); handle?.release(); session = handle = undefined; };
      // `at`: das Fenster, oder der Worker selbst (Agent, Chat-Werkzeug), auch bei offener Seite
      let word: { at: WorkspaceStore; id: string; after: string; rest: string[]; done: number } | undefined;
      /** Der nächste Buchstabe des angefangenen Worts; `false`, wenn es keines gibt (oder sein Anfang nicht mehr da ist). */
      const spell = (at: WorkspaceStore) => {
        if (word?.at !== at) return false;
        const { id, after, rest, done } = word, chars = [...plainText(at.blocks.get(id)?.text)], start = chars.indexOf(after), c = rest[0];
        word = start < 0 || rest.length < 2 ? undefined : { ...word, rest: rest.slice(1), done: done + 1 };
        if (start < 0 || c === undefined) return false;
        chars.splice(start + 1 + done, 0, c);
        letters.set(c, (letters.get(c) ?? 0) + 1);
        at.transact("Typing", (tx) => tx.update(id, (b) => { b.text = chars.join(""); }));
        return true;
      };
      const type = (at: WorkspaceStore = store) => {
        if (spell(at)) return;
        const id = LINES[Math.floor(rnd() * LINES.length)]!;
        const chars = [...plainText(at.blocks.get(id)?.text)];
        const mine = chars.filter((c) => typed.has(c));
        if (rnd() < 0.08 && mine.length > 5) {
          const c = mine[Math.floor(rnd() * mine.length)]!;
          removed.add(c);
          chars.splice(chars.indexOf(c), 1);
        } else {
          const c = String.fromCharCode(next++);
          if (WORDS.length) word = { at, id, after: c, rest: [...WORDS[Math.floor(rnd() * WORDS.length)]!], done: 0 };
          typed.set(c, at === store ? replica + (session ? "/live" : "/record") : name + "/worker");
          chars.splice(Math.floor(rnd() * (chars.length + 1)), 0, c, ...(rnd() < 0.3 ? [" "] : []));
        }
        at.transact("Typing", (tx) => tx.update(id, (b) => { b.text = chars.join(""); }));
        if (at === store) handle?.presence?.setLocalStateField("cursor", { block: id, from: chars.length, to: chars.length });
      };
      cleanup.push(() => { closePage(); clearTimeout(repeat); client.dispose(); host.stop(); });
      // Ein voller Store weist Agenten ab: Ihr Zeichen gäbe es nirgends
      const agent = () => { if (!disk.full && !worker.isReadOnly) type(worker); };
      const fill = () => { ownFulls++; disk.full = true; void pause(200 + rnd() * 2500).then(() => { disk.full = false; }); };
      return { agent, fill, name, sync: () => client.syncNow().catch(() => undefined), worker, net, openPage, closePage, type, text: () => LINES.map((id) => plainText(store.blocks.get(id)?.text)) };
    }
  };
  const devices = [...await device("AAAA0001", true, TOKEN, two ? 2 : 1), ...await device("BBBB0002", true, token(guests)), ...await device("CCCC0003", false, token(guests))];

  const end = Date.now() + SECONDS * 1000;
  // Höchstens so viele Zeichen, wie es eigene gibt (danach nur noch Ausfälle).
  const work = async (d: (typeof devices)[number]) => {
    d.openPage();
    while (Date.now() < end) {
      const dice = rnd();
      if (dice < CUTS) { d.net.cut(); cuts++; void pause(100 + rnd() * 2500).then(d.net.restore); }
      else if (dice > 1 - FULL && !restart) fillDisk();
      else if (dice > 1 - FULL - DEVICE_FULL && dice <= 1 - FULL) d.fill();
      else if (dice < CUTS + 0.03) { d.closePage(); void pause(rnd() * 1500).then(() => { if (Date.now() < end) d.openPage(); }); }
      else if (next < 0x9f00) { if (rnd() < AGENTS) d.agent(); else d.type(); }
      // Schübe mit Pausen dazwischen: nur in einer Pause geht Echtzeit-Text auf (wer tippt, behält seinen Stand).
      await pause(rnd() < 0.9 ? 20 + rnd() * 120 : 500 + rnd() * 2500);
    }
  };
  await Promise.all(devices.map(work));
  await pause(4300); // alle Netze und Platten sind wieder da
  await restart;
  for (const d of devices) d.net.restore();
  const everywhere = () => [LINES.map((id) => plainText(app.sync.store.blocks.get(id)?.text)), ...devices.flatMap((d) => [d.text(), LINES.map((id) => plainText(d.worker.blocks.get(id)?.text))])];
  await expect.poll(async () => {
    for (const d of devices) await d.sync();
    return new Set(everywhere().map((t) => JSON.stringify(t))).size;
  }, { timeout: 30_000, interval: 500 }).toBe(1);
  // … und es bleibt so.
  const settled = JSON.stringify(everywhere()[0]);
  await pause(800);
  for (const d of devices) await d.sync();
  expect(new Set(everywhere().map((t) => JSON.stringify(t)))).toEqual(new Set([settled]));

  const all = [...everywhere()[0]!.join("")];
  const count = new Map<string, number>();
  for (const c of all) count.set(c, (count.get(c) ?? 0) + 1);
  const missing = [...typed].filter(([c]) => !removed.has(c) && !count.has(c)), lost = missing.map(([c, by]) => `${c} (${by})`);
  const twice = [...typed.keys()].filter((c) => (count.get(c) ?? 0) > 1);
  // Ein anderswo gelöschtes Wort, das zwei Geräte gerade ändern, holen beide zurück (wie im Modelltest)
  const doubled = twice.filter((c) => !removed.has(c));
  if (doubled.length) process.stderr.write(`live-text-soak: seed ${SEED}, guests ${guests}, windows ${two ? 2 : 1}, first duplicates ${JSON.stringify(doubled.slice(0, 10).map((c) => ({ c, typed: typed.get(c), first: firstDouble.get(c) })))}\n`);
  // Lehnte der Worker eine Eingabe ab, weil ein anderes Fenster dieselbe Stelle geändert hatte, liegt sie auf einer eigenen Seite.
  const asideOf = (c: string) => [...app.sync.store.blocks.values()].some((b) => !LINES.includes(b.id) && b.id !== page && plainText(b.text).includes(c));
  if (missing.length) process.stderr.write(`live-text-soak: seed ${SEED}, guests ${guests}, windows ${two ? 2 : 1}, lost, ${missing.filter(([c]) => asideOf(c)).length} of ${missing.length} set aside on a page, removed by ${JSON.stringify(missing.slice(0, 10).map(([c, by]) => ({ c, typed: by, aside: asideOf(c), steps: gone.get(c)?.slice(-12) ?? [] })))}\n`);
  // Gelöscht werden nur eigene Zeichen: Jeder Buchstabe der Wörter muss so oft dastehen, wie er getippt wurde
  const spelled = [...letters].map(([c, n]) => [c, (count.get(c) ?? 0) - n - LINES.length * ("start".split(c).length - 1)] as const);
  const lettersLost = spelled.reduce((sum, [, n]) => sum + Math.max(0, -n), 0), lettersDoubled = spelled.reduce((sum, [, n]) => sum + Math.max(0, n), 0);
  if (WORDS.length) process.stderr.write(`live-text-soak: seed ${SEED}, ${[...letters.values()].reduce((a, b) => a + b, 0)} letters of words, ${lettersLost} lost, ${lettersDoubled} doubled\n`);
  process.stderr.write(process.env.BASED_SOAK_SECONDS ? `live-text-soak: seed ${SEED}${guests ? " with guests" : ""}${two ? " with a second window" : ""}, ${typed.size} typed, ${removed.size} removed, ${cuts} cuts, ${fulls} full disks, ${ownFulls} on devices, ${kills} restarts on one, ${opened} live opens, ${ahead} pages ahead, ${lost.length} lost, ${doubled.length} doubled, ${twice.length - doubled.length} deleted and back twice\n` : "");
  if (FIRST) expect(ahead).toBeGreaterThan(0);
  expect({ lost, doubled, lettersLost, lettersDoubled }).toEqual({ lost: [], doubled: [], lettersLost: 0, lettersDoubled: 0 });
  expect(app.sync.store.record("block:line1" as RecordKeyString)).toBeDefined();
}, (SECONDS + 60) * 1000);
