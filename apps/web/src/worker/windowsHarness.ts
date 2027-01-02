// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Testgerüst: mehrere Fenster an einem Worker, jede Nachricht einzeln zugestellt. Ein Fenster lässt sich neu laden (Journal
// wie in main.tsx), der Worker neu starten. Genutzt von windows.test.ts und recovered.test.ts.
import { addRow, createTaskTracker, plainText, recordKey, type Block, type PropertyValue, type RichText, type WireRecord, type WorkspaceStore } from "@based/core";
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
/** So steht ein Inhalt aus `contents` auf einer Seite: Zahlen und Texte einer Spalte hinter deren Namen. */
const shownOn = (lines: string[], value: string) => {
  const cell = value.startsWith('{"number":') || value.startsWith('{"text":') ? Object.values(JSON.parse(value) as Record<string, { _0: RichText | number }>)[0]!._0 : undefined;
  return lines.some((l) => (cell === undefined ? l === value : l.endsWith(`: ${typeof cell === "number" ? cell : plainText(cell)}`)));
};

export async function setup(count: number) {
  const windows = Array.from({ length: count }, () => ({ up: [] as RequestMessage[], down: [] as Event[], hear: new Set<(e: { data: Event }) => void>(), /** ohne Antwort, wie in leader.ts */ unacked: new Map<number, RequestMessage>() }));
  const sent = new Map<number, string[]>();
  /** Wann ein Inhalt zuletzt im Worker stand, und wann ein Fenster ihn zuletzt selbst eingegeben oder zurückgeholt hat. */
  const stored = new Map<string, number>(), entered = new Map<string, number>();
  let clock = 0;
  /** Was jedes Fenster je Feld zuletzt selbst eingegeben hat. Geleert oder gelöscht zählt nicht. */
  const latest = new Map<string, { window: number; field: string; value: string }>();
  const safe = (i: number, k: string, v: string) => (stored.get(`${k}=${v}`) ?? -1) >= (entered.get(`${i}/${k}=${v}`) ?? 0);
  /** Was ein Fenster aufgegeben oder versprochen hat, ohne dass es nach der Eingabe gespeichert war oder auf der genannten Seite steht. */
  const broken: string[] = [];
  /** Mit Hinweis abgelehnt: `Fenster/Record`, nur Geschriebenes. Ein abgelehntes Löschen nimmt niemandem etwas weg. */
  const refused = new Set<string>();
  /** Abgelehntes Löschen: In diesem Fenster fehlt die Zeile, sonst steht sie überall. */
  const kept = new Set<string>(), dropping = new Map<number, string[]>();
  /** Nur mit dem Rat zum Kopieren abgelehnt: Was dort stand, darf danach verschwinden. */
  const copyOnly = new Set<string>();
  const notices: string[] = [];
  /** Seiten, die ein Hinweis mit Link nennt. */
  const links = new Set<string>();
  const tell = (message: string, page?: string) => { notices.push(message); if (page) links.add(page); };
  /** Ablehnungen, zu denen das Fenster noch nichts gesagt hat. */
  const untold = new Set<number>();
  const db = openNodeDatabase(":memory:"), storage = new MemoryStorage();
  const openHost = () => {
    const opened = openWorkspace(db, { node: "AAAAAAAA" });
    const started = new StoreHost({
      post: (e) => {
        const c = structuredClone(e);
        if (c.type === "notice") tell(c.message, c.page);
        if (c.type !== "reply") { for (const w of windows) w.down.push(c); return; }
        const from = Math.floor(c.id / APART);
        if (!c.ok) for (const key of dropping.get(c.id) ?? []) kept.add(`${from}/${key}`);
        if (!c.ok) for (const key of sent.get(c.id) ?? []) refused.add(`${from}/${key}`);
        if (!c.ok && !c.aside) for (const key of sent.get(c.id) ?? []) copyOnly.add(`${from}/${key}`);
        if (!c.ok && c.aside) untold.add(c.id);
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
  const up = async (i: number) => { const m = windows[i]!.up.shift(); if (m) await host.handle(m); await turn(); remember(); };
  const remember = () => { clock++; for (const [k, v] of contents(store().blocks.values())) stored.set(`${k}=${v}`, clock); };
  /** Die nächste Nachricht des Workers kommt im Fenster an. */
  const down = async (i: number) => {
    const e = windows[i]!.down.shift(), aside = e?.type === "reply" && !e.ok && e.aside, before = aside ? contents(pages[i]!.store.blocks.values()) : undefined, told = notices.length;
    if (e?.type === "reply") windows[i]!.unacked.delete(e.id + i * APART);
    if (e) windows[i]!.hear.forEach((f) => f({ data: e }));
    await turn();
    if (!before || !aside) return;
    untold.delete((e as { id: number }).id + i * APART);
    const now = contents(pages[i]!.store.blocks.values()), lines = linesOn(aside.title), gone = [...before].filter(([k, v]) => v !== "" && now.get(k) !== v && !safe(i, k, v) && !shownOn(lines, v));
    const key = recordKey(aside.record);
    if (notices.at(-1) === COPY_IT && notices.length > told) copyOnly.add(`${i}/${key}`);
    // Ist noch etwas unterwegs, entscheidet das Fenster erst danach. Ohne Hinweis darf es nur schweigen, wenn es nichts aufgibt.
    if (notices.length > told + 1 || (notices.length === told && aside.page && !deciding(i).has(key) && gone.length)) broken.push(`Fenster ${i} sagt ${notices.length - told} Hinweise`);
    for (const [k, v] of gone) broken.push(`lost in window ${i}: ${k}=${v}`);
    // Ein Versprechen ohne Verlust ist auch falsch, wenn auf der Seite fehlt, was das Fenster weiter zeigt.
    if (notices.length > told && notices.at(-1)!.includes("Your version")) for (const [k, v] of before) if (v !== "" && k.startsWith(aside.record.data.id) && !safe(i, k, v) && !shownOn(lines, v)) broken.push(`Fenster ${i} verspricht ${k}=${v}`);
  };
  /** Eingaben, die weder gespeichert wurden noch in ihrem Fenster oder auf einer Seite stehen. Zusammengeführte Texte und Relationen zählen nicht. */
  const gone = () => {
    const shown = pages.map((p) => contents(p.store.blocks.values())), saved = [...copies(store(), (id) => links.has(id)).flat(), ...filesOf(store(), links)];
    /** Ein neuer Block ist nicht weg, wenn sein Text auf der Seite steht. */
    const kept = (i: number, k: string, v: string) => shownOn(saved, v) || (v === "there" && shownOn(saved, latest.get(`${i}/${k} text`)?.value ?? "?"));
    return [...latest.values()].filter(({ window: i, field: k, value: v }) => v !== "" && !k.endsWith(" text") && !v.startsWith("[") && !safe(i, k, v) && shown[i]!.get(k) !== v && !kept(i, k, v));
  };
  /** Beiseitegelegtes, zu dem das Fenster noch nichts gesagt hat. */
  const deciding = (i: number) => (pages[i] as unknown as { asides?: Map<string, unknown> }).asides ?? new Map<string, unknown>();
  const linesOn = (title: string) => { const w = store(); return [...w.blocks.values()].filter((b) => plainText(b.text) === title).flatMap((b) => w.children("b:" + b.id).map((id) => plainText(w.blocks.get(id)?.text))); };
  const settle = async () => { while (windows.some((w) => w.up.length + w.down.length)) for (let i = 0; i < count; i++) { await up(i); while (windows[i]!.down.length) await down(i); } };
  const wait = async <T>(p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await settle(); await turn(); } return p; };
  /** Nur dieses Fenster und der Worker kommen voran; was die anderen geschickt haben, bleibt liegen. */
  const drive = async <T>(i: number, p: Promise<T>): Promise<T> => { let over = false; void p.finally(() => { over = true; }); while (!over) { await up(i); while (windows[i]!.down.length) await down(i); await turn(); } return p; };
  const connect = (i: number) => {
    const w = windows[i]!, c = new StoreClient({
      postMessage: (m) => {
        // Aus dem Journal nachgeholt ist nicht neu eingegeben.
        if (m.type === "applyLocal" && !m.lww) {
          sent.set(m.id + i * APART, m.upserts.map(recordKey));
          dropping.set(m.id + i * APART, m.deletions);
          const blocks = (rs: WireRecord[] = []) => contents(rs.flatMap((r) => (r.kind === "block" ? [r.data] : []))), before = blocks(m.expected);
          clock++;
          const after = blocks(m.upserts), back = blocks(m.restored);
          for (const k of before.keys()) if (!after.has(k)) latest.delete(`${i}/${k}`);
          for (const [k, v] of after) if (before.get(k) !== v) {
            entered.set(`${i}/${k}=${v}`, clock);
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
    c.showNotice = (...args) => { tell(...args); show(...args); };
    return c;
  };
  const clients = windows.map((_, i) => connect(i));
  const pages: PageReplica[] = [];
  await wait(clients[0]!.init({}));
  const worker = store(), lose = (i: number) => { windows[i]!.up = []; windows[i]!.down = []; windows[i]!.hear.clear(); windows[i]!.unacked.clear(); };
  const { databaseID, properties } = createTaskTracker(worker, { parent: "w", title: "Tasks", undoable: false });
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
    worker, persistence: workspace.persistence, stores, parents, tasks, databaseID, parent: properties.parent, refused, kept, copyOnly, broken, untold, gone, notices, links, db, clients, storage, up, down, settle, wait,
    /** Dieses Fenster hört zu, bis es von einer Ablehnung weiß, über die es noch nicht entschieden hat. */
    hearsRefusal: async (i: number) => { while (windows[i]!.down.length && deciding(i).size === 0) await down(i); },
    /** Dieses Fenster hört alles, was schon zu ihm unterwegs ist. */
    hears: async (i: number) => { while (windows[i]!.down.length) await down(i); },
    /** Nichts ist mehr unterwegs, und trotzdem wartet ein Fenster noch mit seiner Entscheidung. */
    undecided: () => pages.flatMap((_, i) => [...deciding(i).keys()].map((key) => `${i}/${key}`)),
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
      // Ablehnungen, die das alte Fenster nie gehört hat, kann nur noch das Nachholen nennen.
      for (const id of [...untold]) if (Math.floor(id / APART) === i) untold.delete(id);
      const c = (clients[i] = connect(i));
      await drive(i, c.init({}));
      const replayed = drive(i, c.replayJournal(storage)).then(() => undefined, (e: Error) => e);
      const failed = await replayed;
      pages[i] = await drive(i, c.openPage(page));
      stores[i] = pages[i]!.store;
      return failed;
    },
    /**
     * Der Store-Tab ist weg, ein anderer übernimmt mit einem neuen Worker: Was nur im Speicher des alten stand, fehlt. Die
     * Fenster schicken Unbeantwortetes noch einmal und holen danach ihre Seiten neu (leader.ts).
     */
    failover: async () => {
      host.stop();
      ({ opened: workspace, started: host } = openHost());
      // Was der alte noch sagen wollte, geht mit ihm unter: Es zählt, was der neue antwortet.
      untold.clear();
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
