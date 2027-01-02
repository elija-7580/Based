// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Testgerüst: mehrere Fenster an einem Worker, jede Nachricht einzeln zugestellt. Ein Fenster lässt sich neu laden (Journal
// wie in main.tsx), der Worker neu starten. Genutzt von windows.test.ts und recovered.test.ts.
import { addRow, createTaskTracker, plainText, recordKey, setRelationLimitOne, type Block, type PropertyValue, type RichText, type WireRecord, type WorkspaceStore } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { expect, vi } from "vitest";
import { FakeServer } from "../../../../packages/sync/test/fake-server.js";
import { JOURNAL_PREFIX, StoreClient, type JournalStorage } from "./client.js";
import "./features.js"; // schon übersetzt, bevor ein Test läuft
import { StoreHost } from "./host.js";
import type { PageReplica } from "./pageReplica.js";
import type { Event, RequestMessage } from "./protocol.js";

/** Der Hinweis, wenn nichts beiseitegelegt ist. */
export const COPY_IT = "Changed in another window. This edit wasn’t saved. Copy your changes before reopening.";
const hosts: StoreHost[] = [];
export const stopHosts = () => hosts.splice(0).forEach((h) => h.stop());
/** Kurz warten: Der nächste Stempel ist sicher neuer. */
export const later = () => new Promise((done) => setTimeout(done, 3));

/** localStorage, das alle Fenster teilen. */
export class MemoryStorage implements JournalStorage {
  private readonly items = new Map<string, string>();
  get length() { return this.items.size; }
  key(i: number) { return [...this.items.keys()][i] ?? null; }
  getItem(k: string) { return this.items.get(k) ?? null; }
  setItem(k: string, v: string) { this.items.set(k, v); }
  removeItem(k: string) { this.items.delete(k); }
}
const APART = 1_000_000;
const turn = () => new Promise<void>((done) => setImmediate(done));
export const num = (n: number): PropertyValue => ({ number: { _0: n } }) as PropertyValue;
export const idsIn = (v: PropertyValue | undefined): string[] => (v as { relation?: { _0: string[] } } | undefined)?.relation?._0 ?? [];

/** Alles, was jemand in diesem Fenster lesen kann, je Feld: Texte, Werte, Eigenschaften, und dass es den Block gibt. */
export function contents(blocks: Iterable<Block>): Map<string, string> {
  const out = new Map<string, string>();
  for (const b of blocks) {
    out.set(`${b.id}`, "there");
    out.set(`${b.id} text`, plainText(b.text));
    for (const [k, v] of Object.entries(b.values ?? {})) out.set(`${b.id} ${k}`, JSON.stringify(idsIn(v).length ? [...idsIn(v)].sort() : v));
    for (const [k, v] of Object.entries(b.props ?? {})) if (k === "cells") (v as string[]).forEach((c, i) => out.set(`${b.id} /${i}`, plainText(c))); else out.set(`${b.id} .${k}`, JSON.stringify(v));
  }
  return out;
}
/** Dieser Block steht auf einer Seite, die es gibt: Nichts darüber fehlt oder liegt im Papierkorb. */
export const isShown = (s: WorkspaceStore, id: string, depth = 0): boolean => {
  const b = s.blocks.get(id), up = b?.parent.startsWith("d:") ? s.databases.get(b.parent.slice(2))?.blockID : b?.parent.slice(2);
  return !!b && b.trashedAt === undefined && depth < 50 && (b.parent === "w" || (up !== undefined && isShown(s, up, depth + 1)));
};
/** So steht ein Inhalt aus `contents` auf einer Seite: Zahlen und Texte einer Spalte hinter deren Namen. */
const shownOn = (lines: string[], value: string) => {
  const cell = value.startsWith('{"number":') || value.startsWith('{"text":') ? Object.values(JSON.parse(value) as Record<string, { _0: RichText | number }>)[0]!._0 : undefined;
  return lines.some((l) => (cell === undefined ? l === value : l.endsWith(`: ${typeof cell === "number" ? cell : plainText(cell)}`)));
};

export async function setup(count: number, options: { single?: boolean; propertyRecords?: boolean } = {}) {
  const windows = Array.from({ length: count }, () => ({ up: [] as RequestMessage[], down: [] as Event[], hear: new Set<(e: { data: Event }) => void>(), /** ohne Antwort, wie in leader.ts */ unacked: new Map<number, RequestMessage>() }));
  const sent = new Map<number, string[]>(), keeps = new Set<number>();
  /** Wann ein Inhalt zuletzt im Worker stand, und wann ein Fenster ihn zuletzt selbst eingegeben oder zurückgeholt hat. */
  const stored = new Map<string, number>(), entered = new Map<string, number>();
  let clock = 0;
  /** Was jedes Fenster je Feld zuletzt selbst eingegeben hat. Geleert oder gelöscht zählt nicht. */
  const latest = new Map<string, { window: number; field: string; value: string }>();
  /** Je Fenster und Feld der letzte gemeinsame Stand und alles, was seither darin stand. */
  const chains = new Map<string, readonly string[]>();
  /** Texte, die der Worker mit einer fremden Änderung zusammengeführt hat: So wie eingegeben standen sie dort nie. */
  const joined = new Set<string>();
  const safe = (i: number, k: string, v: string) => joined.has(`${i}/${k}=${v}`) || (stored.get(`${k}=${v}`) ?? -1) >= (entered.get(`${i}/${k}=${v}`) ?? 0);
  /** Wieder wie davor, und nichts dazwischen wurde gespeichert: Diese Eingabe gibt es nicht mehr. */
  const takenBack = (i: number, k: string, v: string) => { const c = chains.get(`${i}/${k}`); return !!c && c[0] === v && c.at(-1) === v && !c.slice(1, -1).some((x) => safe(i, k, x)); };
  /** Was ein Fenster aufgegeben oder versprochen hat, ohne dass es nach der Eingabe gespeichert war oder auf der genannten Seite steht. */
  const broken: string[] = [];
  /** Mit Hinweis abgelehnt: `Fenster/Record`, nur Geschriebenes. Ein abgelehntes Löschen nimmt niemandem etwas weg. */
  const refused = new Set<string>();
  /** Abgelehntes Löschen: In diesem Fenster fehlt die Zeile, sonst steht sie überall. */
  const kept = new Set<string>(), dropping = new Map<number, string[]>();
  /** Nur mit dem Rat zum Kopieren abgelehnt, und der Hinweis kam im Fenster an: Was dort stand, darf danach verschwinden. */
  const copyOnly = new Set<string>(), copyTold = windows.map(() => 0);
  const notices: string[] = [];
  /** Seiten, die ein Hinweis mit Link nennt, und in welchem Fenster er ankam. */
  const links = new Set<string>(), linksIn = windows.map(() => new Set<string>());
  /** Neu geladene Fenster: Ihr Journal kann auch ein anderes nachholen, und das zeigt dann den Hinweis. */
  const reloaded = new Set<number>();
  /** Was in welchem Fenster ankam. Nur abgeschickt zählt nicht: Ein Fenster, das vorher neu lädt, erfährt es nicht. */
  const heard = windows.map((): string[] => []);
  const tell = (i: number, message: string, page?: string) => { heard[i]!.push(message); notices.push(message); if (page) { links.add(page); linksIn[i]!.add(page); } };
  /** Hinweise an alle Fenster zählen einmal, sobald das erste sie bekommt. */
  const spread = new WeakSet<Event>();
  const db = openNodeDatabase(":memory:"), storage = new MemoryStorage();
  const openHost = () => {
    const opened = openWorkspace(db, { node: "AAAAAAAA", ...(options.propertyRecords === undefined ? {} : { propertyRecords: options.propertyRecords }) });
    const started = new StoreHost({
      post: (e) => {
        const c = structuredClone(e);
        if (c.type !== "reply") { for (const w of windows) w.down.push(c); return; }
        const from = Math.floor(c.id / APART);
        if (!c.ok) for (const key of dropping.get(c.id) ?? []) kept.add(`${from}/${key}`);
        if (!c.ok) for (const key of sent.get(c.id) ?? []) refused.add(`${from}/${key}`);
        windows[from]?.down.push({ ...c, id: c.id % APART });
      },
      open: async () => ({ ...opened, persistent: true }),
      defer: (fn) => setTimeout(fn, 0),
    });
    hosts.push(started);
    return { opened, started };
  };
  let { opened: workspace, started: host } = openHost();
  const store = () => (host as unknown as { store: WorkspaceStore }).store;
  /** Die nächste Nachricht eines Fensters kommt im Worker an. */
  const up = async (i: number) => {
    const m = windows[i]!.up.shift();
    if (!m) return;
    const edit = m.type === "applyLocal", was = edit ? contents(store().blocks.values()) : new Map<string, string>(), shown = new Set(edit ? [...store().blocks.keys()].filter((id) => isShown(store(), id)) : []);
    await host.handle(m);
    await turn();
    if (m.type !== "applyLocal") return;
    remember();
    noteJoined(m.upserts, was);
    // Nachgeholt und dabei zusammengeführt: Der fremde Text darf nicht an einem Platz verschwinden, den es nicht mehr gibt.
    if (m.lww) for (const r of m.upserts) if (r.kind === "block" && shown.has(r.data.id) && !isShown(store(), r.data.id) && plainText(store().blocks.get(r.data.id)?.text) !== plainText(r.data.text)) broken.push(`${r.data.id} is out of sight`);
  };
  const remember = () => { clock++; for (const [k, v] of contents(store().blocks.values())) stored.set(`${k}=${v}`, clock); };
  /** Zusammengeführt ist ein Text nur, wenn alles seit dem letzten gespeicherten Stand Getippte am Stück neu dazukam. Dass es schon irgendwo steht, zählt nicht. */
  const noteJoined = (upserts: readonly WireRecord[], was: ReadonlyMap<string, string>) => {
    const is = contents(store().blocks.values()), times = (text: string | undefined, words: string) => (text ?? "").split(words).length;
    for (const [k, v] of contents(upserts.flatMap((r) => (r.kind === "block" ? [r.data] : [])))) {
      if (!k.endsWith(" text")) continue;
      for (const i of windows.keys()) {
        const chain = chains.get(`${i}/${k}`) ?? [], at = chain.lastIndexOf(v);
        if (at < 1 || !is.has(k)) continue;
        const from = chain.slice(0, at).findLast((x, n) => n === 0 || safe(i, k, x))!;
        let start = 0, end = 0;
        while (start < Math.min(from.length, v.length) && from[start] === v[start]) start++;
        while (end < Math.min(from.length, v.length) - start && from.at(-1 - end) === v.at(-1 - end)) end++;
        const words = v.slice(start, v.length - end);
        if (words === "" ? is.get(k) !== was.get(k) : times(is.get(k), words) > times(was.get(k), words)) joined.add(`${i}/${k}=${v}`);
      }
    }
  };
  /** Die nächste Nachricht des Workers kommt im Fenster an. Was dabei verschwindet, muss gespeichert sein oder auf einer Seite stehen, die dieses Fenster kennt. */
  const down = async (i: number) => {
    const e = windows[i]!.down.shift();
    if (!e) return;
    const before = pages[i] ? contents(pages[i].store.blocks.values()) : new Map<string, string>(), id = e.type === "reply" ? e.id + i * APART : -1;
    windows[i]!.unacked.delete(id);
    if (e.type === "notice") { if (spread.has(e)) heard[i]!.push(e.message); else tell(i, e.message); spread.add(e); }
    windows[i]!.hear.forEach((f) => f({ data: e }));
    await turn();
    if (e.type === "reply" && !e.ok && !e.aside && (e.error === COPY_IT || keeps.has(id))) {
      if (heard[i]!.filter((n) => n === COPY_IT).length <= copyTold[i]!) broken.push(`window ${i} never hears of a refusal`);
      else { copyTold[i]!++; for (const key of sent.get(id) ?? []) copyOnly.add(`${i}/${key}`); }
    }
    if (!pages[i]) return;
    const now = contents(pages[i].store.blocks.values());
    for (const [k, v] of before) if (now.get(k) !== v && latest.get(`${i}/${k}`)?.value === v && isLost(i, k, v)) broken.push(`lost in window ${i}: ${k}=${v}`);
  };
  /** Weder gespeichert noch auf einer Seite, von der dieses Fenster weiß, und es hat auch nicht zum Kopieren geraten. Relationen zählen nicht: Sie werden je Eintrag zusammengeführt. */
  const isLost = (i: number, k: string, v: string) => {
    if (v === "" || v.startsWith("[") || safe(i, k, v) || takenBack(i, k, v) || copyOnly.has(`${i}/block:${k.split(" ")[0]}`)) return false;
    const known = reloaded.has(i) ? links : linksIn[i]!, saved = [...copies(store(), (id) => known.has(id)).flat(), ...filesOf(store(), known)];
    // Ein neuer Block ist nicht weg, wenn sein Text auf der Seite steht.
    return !shownOn(saved, v) && !(v === "there" && shownOn(saved, latest.get(`${i}/${k} text`)?.value ?? "?"));
  };
  /** Eingaben, die weder gespeichert wurden noch in ihrem Fenster oder auf einer Seite stehen. */
  const gone = () => {
    const shown = pages.map((p) => contents(p.store.blocks.values()));
    return [...latest.values()].filter(({ window: i, field: k, value: v }) => shown[i]!.get(k) !== v && isLost(i, k, v));
  };
  /** Beiseitegelegtes, über das das Fenster noch nicht entschieden hat (`sent: false`: nicht gesichert, es bleibt mit Hinweis stehen). */
  const deciding = (i: number) => [...((pages[i] as unknown as { asides?: Map<string, { sent?: boolean }> }).asides ?? new Map<string, { sent?: boolean }>())].flatMap(([key, held]) => (held.sent === false ? [] : [key]));
  const settle = async () => { while (windows.some((w) => w.up.length + w.down.length)) for (let i = 0; i < count; i++) { await up(i); while (windows[i]!.down.length) await down(i); } };
  const wait = async <T>(p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await settle(); await turn(); } return p; };
  /** Nur dieses Fenster und der Worker kommen voran; was die anderen geschickt haben, bleibt liegen. */
  const drive = async <T>(i: number, p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await up(i); while (windows[i]!.down.length) await down(i); await turn(); } return p; };
  const connect = (i: number) => {
    const w = windows[i]!, c = new StoreClient({
      postMessage: (m) => {
        if (m.type === "applyLocal") sent.set(m.id + i * APART, m.upserts.map(recordKey));
        if (m.type === "applyLocal" && m.lww && m.holds) keeps.add(m.id + i * APART);
        // Aus dem Journal nachgeholt oder zum Sichern geschickt ist nicht neu eingegeben.
        if (m.type === "applyLocal" && !m.lww) {
          dropping.set(m.id + i * APART, m.deletions);
          const blocks = (rs: WireRecord[] = []) => contents(rs.flatMap((r) => (r.kind === "block" ? [r.data] : []))), before = blocks(m.expected);
          clock++;
          const after = blocks(m.upserts), back = blocks(m.restored);
          for (const k of before.keys()) if (!after.has(k)) latest.delete(`${i}/${k}`);
          for (const [k, v] of after) if (before.get(k) !== v) {
            const chain = chains.get(`${i}/${k}`);
            // Mit einer Zeile Zurückgeholtes stand schon da: Darauf zurückzugehen nimmt nur die eigene Eingabe zurück.
            chains.set(`${i}/${k}`, [...(chain && !safe(i, k, chain.at(-1)!) ? chain : [before.get(k) ?? back.get(k) ?? ""]), v]);
            entered.set(`${i}/${k}=${v}`, clock);
            joined.delete(`${i}/${k}=${v}`);
            // Mit einer Zeile zurückgeholt ist nicht eingegeben: Es kann ein alter Wert eines anderen Fensters sein.
            if (back.get(k) === v) latest.delete(`${i}/${k}`);
            else latest.set(`${i}/${k}`, { window: i, field: k, value: v });
          }
        }
        const message = structuredClone({ ...m, id: m.id + i * APART });
        w.unacked.set(message.id, message);
        w.up.push(message);
      },
      addEventListener: (_t, f) => { w.hear.add(f); },
      removeEventListener: (_t, f) => { w.hear.delete(f); },
    });
    const show = c.showNotice.bind(c);
    c.showNotice = (...args) => { tell(i, ...args); show(...args); };
    return c;
  };
  const clients = windows.map((_, i) => connect(i));
  const pages: PageReplica[] = [];
  await wait(clients[0]!.init({}));
  const worker = store(), lose = (i: number) => { windows[i]!.up = []; windows[i]!.down = []; windows[i]!.hear.clear(); windows[i]!.unacked.clear(); };
  const { databaseID, properties } = createTaskTracker(worker, { parent: "w", title: "Tasks", undoable: false });
  if (options.single) setRelationLimitOne(worker, databaseID, properties.subtasks, true);
  // Namen für Spalten, damit eine Kopie sie nennen kann
  worker.transact("Columns", (tx) => { const d = worker.databases.get(databaseID)!; tx.put({ kind: "database", data: { ...d, properties: [...d.properties, { id: "S", name: "Amount", type: "number" }, { id: "C", name: "Count", type: "number" }, { id: "N", name: "Notes", type: "text" }, ...["W0", "W1", "W2"].map((id) => ({ id, name: id, type: "number" }))] } } as WireRecord); }, { undoable: false });
  const parents = ["Parent", "Other"].map((title) => addRow(worker, databaseID, { title })!);
  const tasks = ["One", "Two", "Three"].map((title) => addRow(worker, databaseID, { title })!);
  const page = worker.databases.get(databaseID)!.blockID;
  for (const c of clients) pages.push(await wait(c.openPage(page)));
  const stores = pages.map((p) => p.store);
  await settle();
  const t = {
    /** Der Store des Workers; nach `restart` ein neuer. */
    worker, persistence: workspace.persistence, stores, parents, tasks, databaseID, parent: properties.parent, refused, kept, copyOnly, broken, gone, notices, heard, links, db, clients, storage, up, down, settle, wait,
    /** Dieses Fenster hört zu, bis es von einer Ablehnung weiß, über die es noch nicht entschieden hat. */
    hearsRefusal: async (i: number) => { while (windows[i]!.down.length && deciding(i).length === 0) await down(i); },
    /** Dieses Fenster hört alles, was schon zu ihm unterwegs ist. */
    hears: async (i: number) => { while (windows[i]!.down.length) await down(i); },
    /** Nichts ist mehr unterwegs, und trotzdem wartet ein Fenster noch mit seiner Entscheidung. */
    undecided: () => pages.flatMap((_, i) => deciding(i).map((key) => `${i}/${key}`)),
    f1Saved: (id: string) => !(pages[1] as unknown as { inflight: Map<string, number> }).inflight.has(`block:${id}`), f1Refused: () => pages[1]!.lastError !== undefined,
    /** Ob der Worker dauerhaft speichert (sonst läuft er nur im Speicher). */
    lasting: (persistent: boolean) => { (host as unknown as { ws: { persistent: boolean } }).ws.persistent = persistent; },
    /** Nachrichten dieses Fensters, die der Worker noch nicht hat. */
    waiting: (i: number) => windows[i]!.up.length,
    /** Das Fenster ist weg, was noch unterwegs war auch. */
    drop: lose,
    /**
     * Das Fenster lädt neu, in der Reihenfolge von main.tsx: Journal beim Verlassen, dann Start, Nachholen, Seite öffnen. So
     * viele seiner letzten Nachrichten kommen im Worker noch an (`arrives`), die übrigen gehen mit ihm unter.
     */
    reload: async (i: number, arrives = 0, key = `${JOURNAL_PREFIX}${String(++clock).padStart(9, "0")}`) => {
      clients[i]!.journalUnsaved(storage, key);
      for (let n = 0; n < arrives; n++) await up(i);
      lose(i);
      reloaded.add(i);
      const c = (clients[i] = connect(i));
      await drive(i, c.init({}));
      const replayed = drive(i, c.replayJournal(storage)).then(() => undefined, (e: Error) => e);
      const failed = await replayed;
      pages[i] = await drive(i, c.openPage(page));
      stores[i] = pages[i]!.store;
      return failed;
    },
    /** Das Fenster startet neu und schickt sein Journal. Von der Antwort hört es nichts, bis jemand sie zustellt. */
    boot: async (i: number) => {
      const c = (clients[i] = connect(i));
      await drive(i, c.init({}));
      void c.replayJournal(storage).catch(() => undefined);
      await turn();
    },
    /**
     * Der Store-Tab ist weg, ein anderer übernimmt mit einem neuen Worker: Was nur im Speicher des alten stand, fehlt. Die
     * Fenster schicken Unbeantwortetes noch einmal und holen danach ihre Seiten neu (leader.ts).
     */
    failover: async () => {
      host.stop();
      ({ opened: workspace, started: host } = openHost());
      for (const w of windows) { w.up = [...w.unacked.values()].sort((a, b) => a.id - b.id); w.down = []; }
      await host.handle({ type: "init", id: count * APART } as RequestMessage);
      t.worker = store();
      t.persistence = workspace.persistence;
      for (const c of clients) void c.resync();
    },
  };
  return t;
}

export const put = (s: WorkspaceStore, id: string, column: string, n: number) => s.transact("t", (tx) => { const b = s.blocks.get(id)!; tx.put({ kind: "block", data: { ...b, values: { ...b.values, [column]: num(n) } } as Block }); });
export const cells = (s: WorkspaceStore, id: string, ...columns: string[]) => columns.map((c) => (s.blocks.get(id)?.values?.[c] as { number?: { _0: number } } | undefined)?.number?._0);

/** Beide Fenster ändern S: Das zweite wird abgelehnt. */
export async function refusedCell(count = 2) {
  const t = await setup(count), row = t.parents[0]!;
  put(t.stores[0]!, row, "S", 1);
  await t.settle();
  put(t.stores[0]!, row, "S", 5);
  put(t.stores[1]!, row, "S", 6);
  return Object.assign(t, { row, f1: t.stores[1]!, shows: (...columns: string[]) => [t.worker, ...t.stores].map((s) => cells(s, row, ...columns)) });
}
export const all = <T,>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
const recoveredPages = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt === undefined && plainText(b.text).startsWith("Recovered: "));
const linesOf = (s: WorkspaceStore, page: string) => s.children("b:" + page).map((id) => plainText(s.blocks.get(id)?.text));
/** Dateien auf den genannten Seiten, geschrieben wie in `contents`. */
const filesOf = (s: WorkspaceStore, links: ReadonlySet<string>) => recoveredPages(s).filter((b) => links.has(b.id)).flatMap((b) => s.children("b:" + b.id).flatMap((id) => { const asset = s.blocks.get(id)?.props?.asset; return asset ? [JSON.stringify(asset)] : []; }));
export const copies = (s: WorkspaceStore, which: (id: string) => boolean = () => true) => recoveredPages(s).filter((b) => which(b.id)).map((b) => linesOf(s, b.id));

/** Ein zweites Gerät am selben Server wie der Worker. `sync` gleicht erst das andere Gerät ab, dann dieses. */
export async function devices(t: Awaited<ReturnType<typeof setup>>) {
  const server = new FakeServer({ propertyRecords: t.worker.propertyRecords });
  const client = (store: WorkspaceStore, persistence: typeof t.persistence) => new SyncClient(store, persistence, { baseURL: "https://based.test/", token: server.token, fetch: server.fetch });
  const here = client(t.worker, t.persistence), b = openWorkspace(openNodeDatabase(":memory:"), { node: "BBBBBBBB", propertyRecords: t.worker.propertyRecords }), there = client(b.store, b.persistence);
  const sync = async (rounds: number) => { for (let n = 0; n < rounds; n++) { await there.syncOnce(); await here.syncOnce(); } };
  await here.syncOnce();
  await sync(1);
  return { server: server.store, b: b.store, sync };
}

/** Ein Absatz und eine einfache Tabelle auf der Seite, in jedem Fenster geladen. */
export async function onPage(count: number, extra: Partial<Block>[] = []) {
  const t = await setup(count), page = t.worker.databases.get(t.databaseID)!.blockID, at = t.worker.now();
  const blocks = [{ id: "TEXT", type: "text", text: "start" }, { id: "TABLE", type: "table", props: { tableColumns: 2 } }, { id: "ROW", type: "tableRow", parent: "b:TABLE", props: { cells: ["", ""] } }, ...extra];
  t.worker.transact("Blocks", (tx) => blocks.forEach((b, i) => tx.put({ kind: "block", data: { parent: `b:${page}`, sk: `z${i}`, createdAt: at, updatedAt: at, ...b } as Block })), { undoable: false });
  await vi.waitFor(async () => { await t.settle(); expect(t.stores.every((s) => blocks.every((b) => s.blocks.has(b.id!)))).toBe(true); });
  return t;
}
export const setProps = (s: WorkspaceStore, id: string, props: Block["props"]) => s.transact("Props", (tx) => tx.update(id, (b) => { b.props = { ...b.props, ...props }; }));
export const setCell = (s: WorkspaceStore, id: string, at: number, text: string) => setProps(s, id, { cells: s.blocks.get(id)!.props!.cells!.map((c, i) => (i === at ? text : c)) });
type Told = { worker: WorkspaceStore; notices: string[]; links: ReadonlySet<string> };
const isNamed = (t: Told, b: Block) => t.links.has(b.id) && t.notices.some((n) => n.includes(`“${plainText(b.text)}”`));
/** Alles, was auf einer Seite steht, die ein Hinweis nennt und öffnen kann. */
export const named = (t: Told) => recoveredPages(t.worker).filter((b) => isNamed(t, b)).flatMap((b) => linesOf(t.worker, b.id));
/** Seiten „Recovered: …“, von denen niemand erfährt. */
export const unnamed = (t: Told) => recoveredPages(t.worker).filter((b) => !t.links.has(b.id)).map((b) => plainText(b.text));

/** Immer dieselbe Folge zu einem Startwert (mulberry32). */
export const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
