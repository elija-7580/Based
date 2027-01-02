// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Angefangene Texte überleben das Ende der App (27.12.2026). Jeder Tab hält seine Entwürfe weiter in `sessionStorage`
// (composerDraft.ts); hier liegt eine Kopie in der IndexedDB dieses Geräts. IndexedDB statt localStorage: dort schreibt
// Chromium erst nach Sekunden auf die Platte, und ein gesendeter Text käme nach einem Absturz wieder.
//
// Zwei Tabs nehmen einander nichts weg: Jeder Tab hat eine Kennung und hält dazu eine Sperre, solange er lebt. Beim Start
// übernimmt ein Tab nur, was Tabs ohne Sperre hinterlassen haben. Jede Zeile gehört zur Kennung des Geräts, ein neu
// angelegter Workspace sieht also nichts vom alten. Gäste haben hier nichts, und nichts davon wird synchronisiert.
// Die Handy-Apps nehmen dasselbe (`deviceDraft`); ihre früheren Entwürfe in localStorage kommen beim ersten Start hierher.
import { workspaceKey } from "./localWorkspace.js";
import { isGuest } from "./guest.js";
import { idbMissing } from "./idbMissing.js";
import { LEFTOVER_MS, whenReleased } from "./leftoverLock.js";
import { deviceNode } from "./storage.js";

/** So heißen die Entwürfe in `sessionStorage`. */
export const DRAFT_PREFIX = workspaceKey("based:unsent:");
const DB = workspaceKey("based-unsent-drafts");
const TAB = workspaceKey("based:draft-tab");
const DEVICE = workspaceKey("based:draft-device");
/** Wann dieser Tab zuletzt etwas an seinen Entwürfen geändert hat: entscheidet, ob er oder die Kopie neuer ist. */
const CHANGED = workspaceKey("based:draft-changed");
/** Zeile je Gerät: Die Entwürfe früherer Versionen sind übernommen. Ihr Löschen in localStorage kann ein Absturz zurücknehmen. */
const MOVED = "based:moved";
/** Liegen gebliebenes, das niemand mehr geöffnet hat. */
const KEEP_MS = 30 * 86_400_000;
const TAKE_MS = 1000;

/** `text` leer: gesendet oder verworfen. Steht da, bis der Tab neu startet: Der Browser kann nach einem Absturz einen älteren Stand des Tabs zurückholen. */
export interface DraftRow { device: string; tab: string; scope: string; text: string; at: number }
export interface DraftTable {
  all(): Promise<DraftRow[]>;
  /** Alles zusammen oder nichts. */
  change(put: readonly DraftRow[], drop: readonly Pick<DraftRow, "device" | "tab" | "scope">[]): Promise<void>;
}

async function run<T>(mode: IDBTransactionMode, work: (rows: IDBObjectStore) => () => T): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("drafts", { keyPath: ["device", "tab", "scope"] }); };
    r.onerror = () => reject(r.error);
    r.onsuccess = () => resolve(r.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("drafts", mode), result = work(tx.objectStore("drafts"));
      tx.oncomplete = () => resolve(result());
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

const table: DraftTable = {
  async all() {
    if (await idbMissing(DB)) return [];
    return run("readonly", (rows) => { const all = rows.getAll() as IDBRequest<DraftRow[]>; return () => all.result; });
  },
  change: (put, drop) => run("readwrite", (rows) => {
    for (const d of drop) rows.delete([d.device, d.tab, d.scope]);
    for (const row of put) rows.put(row);
    return () => undefined;
  }),
};

type Locks = Pick<LockManager, "request" | "query">;
const lockOf = (tab: string) => "based-drafts-" + tab;

/** Eigene Kennung, sobald `takeDrafts` durch ist. Vorher und ohne Sperren (alter Browser) gibt es nur den Tab. */
let mine: { tab: string; rows: DraftTable } | undefined;
const pending = new Map<string, DraftRow>();
let writing: Promise<void> | undefined;

/** Entwürfe, für die im Tab kein Platz mehr ist: Sie gelten vor dem älteren Stand, der dort noch liegt. */
export const noRoom = new Map<string, string>();

/** Ein Text, den das Neuladen verlöre. Ein geleerter Entwurf, dessen alter Stand im Tab liegen blieb, ist keiner. */
export const draftsAtRisk = (): boolean => [...noRoom.values()].some(Boolean);

/** Im Tab ablegen. `false`: kein Platz, der Text gilt nur, bis die Seite neu lädt (dann nimmt sie die Kopie vom Gerät). */
export function keepInTab(scope: string, text: string): boolean {
  noRoom.delete(scope);
  try {
    if (text) sessionStorage.setItem(DRAFT_PREFIX + scope, text);
    else sessionStorage.removeItem(DRAFT_PREFIX + scope);
    return true;
  } catch { noRoom.set(scope, text); return false; }
}

/**
 * Der Entwurf `scope` dieses Tabs ist jetzt `text`; leer heißt gesendet oder verworfen. Kehrt sofort zurück. `inTab`:
 * Er steht auch in `sessionStorage`; fehlt dort einer, ist beim nächsten Laden die Kopie hier die neuere.
 */
export function keepOnDevice(scope: string, text: string, inTab = true): void {
  const device = deviceNode.get(), at = Date.now();
  if (isGuest()) return;
  if (inTab && noRoom.size === 0) try { sessionStorage.setItem(CHANGED, String(at)); } catch { /* wie der Entwurf selbst: nur für diese Sitzung */ }
  if (!device) return;
  pending.set(scope, { device, tab: mine?.tab ?? "", scope, text, at });
  writeSoon();
}

function writeSoon() {
  if (mine && pending.size) writing ??= flush(mine).finally(() => { writing = undefined; });
}

/** Beim schnellen Tippen geht immer nur der letzte Stand auf die Platte. */
async function flush({ tab, rows }: NonNullable<typeof mine>): Promise<void> {
  while (pending.size) {
    // Was vor der eigenen Kennung kam (langsamer Start), gehört jetzt auch dazu
    const batch = [...pending.values()].map((r) => ({ ...r, tab }));
    pending.clear();
    try { await rows.change(batch, []); } catch {
      // Kein Platz oder gesperrt: mit der nächsten Eingabe noch einmal.
      for (const r of batch) if (!pending.has(r.scope)) pending.set(r.scope, r);
      return;
    }
  }
}

/** Erfüllt, sobald alles bis hierher auf dem Gerät liegt (Tests). */
export const draftsKept = async (): Promise<void> => { while (writing) await writing; };

/** Liegt der letzte Stand von `scope` auf dem Gerät? `false`: kein Platz. Vor der eigenen Kennung weiß es noch niemand. */
export const draftKept = async (scope: string): Promise<boolean> => { await draftsKept(); return !mine || !pending.has(scope); };

/** Was frühere Versionen der Handy-Apps in localStorage ablegten: Entwürfe unter der Kennung des Geräts und die angefangene Notiz. */
function earlierDrafts(device: string): { key: string; scope: string; text: string }[] {
  const at = DRAFT_PREFIX + device + ":", note = workspaceKey("based:unsent-note:") + device;
  try {
    return Object.keys(localStorage).filter((key) => key === note || key.startsWith(at))
      .map((key) => ({ key, scope: key === note ? "phone-inbox" : key.slice(at.length), text: localStorage.getItem(key) ?? "" }));
  } catch { return []; }
}

/**
 * Diese Kennung so lange halten, wie der Tab lebt. Gleich nach dem Neuladen hält sie der Vorgänger noch einen Augenblick.
 * `false`: Ein anderer Tab hält sie. Ist sie nach `wait` frei und trotzdem nicht hier, ist nur der Start langsam.
 */
async function hold(locks: Locks, tab: string, wait: number): Promise<boolean> {
  const once = (ms: number) => new Promise<boolean>((resolve) => {
    whenReleased(locks, lockOf(tab), () => { resolve(true); return new Promise<void>(() => undefined); }, ms).then(() => resolve(false), () => resolve(false));
  });
  if (await once(wait)) return true;
  const taken = (await locks.query()).held?.some((l) => l.name === lockOf(tab));
  return !taken && once(LEFTOVER_MS);
}

/** Eine neue Kennung, die niemand sonst kennt. Kommt ihre Sperre sehr spät, zählt sie ab dann, und der Start wartet nicht länger. */
async function holdNew(locks: Locks, tab: string, rows: DraftTable): Promise<boolean> {
  let late = false, timer: ReturnType<typeof setTimeout> | undefined;
  const got = new Promise<boolean>((resolve) => {
    void locks.request(lockOf(tab), () => { resolve(true); if (late) begin(tab, rows); return new Promise<void>(() => undefined); }).catch(() => resolve(false));
  });
  const over = new Promise<boolean>((resolve) => { timer = setTimeout(() => { late = true; resolve(false); }, LEFTOVER_MS); });
  try { return await Promise.race([got, over]); } finally { clearTimeout(timer); }
}

/** Ab jetzt hat der Tab seine Kennung: Was schon getippt ist, geht auch auf die Platte. */
function begin(tab: string, rows: DraftTable) {
  try { sessionStorage.setItem(TAB, tab); } catch { return; }
  mine = { tab, rows };
  writeSoon();
}

const read = (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } };

/**
 * Beim Start, vor dem ersten Zeichnen: die Entwürfe geschlossener Tabs dieses Geräts in diesen Tab holen. `copied`: Der
 * Tab ist die Kopie eines anderen, der noch läuft; `own`: nur die eigenen, ein Seitenfenster räumt nicht für die anderen auf. Was dort gerade geschieht (offene Zelle, wartende Nachricht), gehört jenem.
 */
export async function takeDrafts(o: { locks?: Locks | undefined; rows?: DraftTable; now?: number; own?: boolean } = {}): Promise<{ copied: boolean }> {
  const locks = "locks" in o ? o.locks : globalThis.navigator?.locks, rows = o.rows ?? table, now = o.now ?? Date.now(), device = deviceNode.get();
  const none = { copied: false };
  if (isGuest()) return none;
  try {
    // Ein anderer Workspace auf diesem Gerät: was der Tab noch vom alten hat, gehört nicht hierher.
    const was = sessionStorage.getItem(DEVICE);
    if (was && device && was !== device) for (const key of Object.keys(sessionStorage)) if (key.startsWith(DRAFT_PREFIX)) sessionStorage.removeItem(key);
    if (device) sessionStorage.setItem(DEVICE, device);
  } catch { return none; }
  if (!locks || (rows === table && typeof indexedDB === "undefined")) return none;
  const before = read(TAB);
  let tab = before, copied = false;
  // Beim Neuladen ist es die eigene Sperre von eben; sonst (Tab dupliziert) hält sie ein anderer, und man wartet nicht darauf.
  const again = (performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload";
  if (!tab || !(await hold(locks, tab, again ? 2000 : 300))) {
    copied = !!before;
    tab = crypto.randomUUID();
    if (!(await holdNew(locks, tab, rows))) return { copied };
  }
  try { sessionStorage.setItem(TAB, tab); } catch { return none; }
  const own = tab;
  if (device) await atMost(TAKE_MS, (late) => locks.request("based-drafts-take", async () => {
    const all = await rows.all();
    const alive = new Set((await locks.query()).held?.map((l) => l.name));
    const put: DraftRow[] = [], drop: DraftRow[] = [], taken: DraftRow[] = [];
    const changed = Number(read(CHANGED) ?? 0);
    // Wie von einem geschlossenen Tab, aber nur einmal: Sonst käme ein gesendeter Text aus localStorage wieder.
    const earlier = o.own ? [] : earlierDrafts(device);
    if (earlier.length && !all.some((r) => r.device === device && r.scope === MOVED)) {
      const moved = earlier.filter((e) => e.text).map(({ scope, text }) => ({ device, tab: MOVED, scope, text, at: now - 1 }));
      put.push({ device, tab: "", scope: MOVED, text: "", at: now }, ...moved);
      all.push(...moved);
    }
    for (const r of all.sort((a, b) => b.at - a.at)) {
      if (now - r.at > KEEP_MS) { drop.push(r); continue; }
      if (r.device !== device || r.scope === MOVED) continue;
      const here = read(DRAFT_PREFIX + r.scope);
      if (r.tab === own) {
        // Der Tab selbst ist meist mindestens so neu: Fehlt der Text hier, ist er gesendet oder verworfen.
        if (r.at > changed) taken.push(r);
        if (!r.text || (r.at <= changed && here === null)) drop.push(r);
        continue;
      }
      if (o.own || alive.has(lockOf(r.tab))) continue;
      if (!r.text) { drop.push(r); continue; }
      const newer = taken.find((t) => t.scope === r.scope)?.text ?? here;
      if (newer === null) { taken.push(r); drop.push(r); put.push({ ...r, tab: own }); }
      // Ein früherer Stand desselben Texts ist kein eigener Entwurf. Ein anderer wartet, bis dieser gesendet ist.
      else if (newer.includes(r.text)) drop.push(r);
    }
    if (late()) return;
    const gone = new Set(drop.map((r) => JSON.stringify([r.device, r.tab, r.scope])));
    const left = put.filter((r) => r.tab !== MOVED || !gone.has(JSON.stringify([r.device, r.tab, r.scope])));
    if (left.length || drop.length) await rows.change(left, drop);
    try { for (const e of earlier) localStorage.removeItem(e.key); } catch { /* Beim nächsten Start noch einmal. */ }
    const stored = taken.map((r) => keepInTab(r.scope, r.text));
    if (taken.length && stored.every(Boolean)) sessionStorage.setItem(CHANGED, String(Math.max(changed, ...taken.map((r) => r.at))));
  }).catch(() => undefined));
  begin(own, rows);
  return { copied };
}

/** Der Start wartet nie lange auf diese Datei; kommt sie zu spät, bleibt alles liegen und kommt beim nächsten Mal. */
async function atMost(ms: number, work: (late: () => boolean) => Promise<unknown>): Promise<void> {
  let over = false, timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work(() => over), new Promise((done) => { timer = setTimeout(() => { over = true; done(undefined); }, ms); })]);
  clearTimeout(timer);
}
