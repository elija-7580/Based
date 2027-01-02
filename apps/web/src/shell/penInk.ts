// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: Tinte, die noch kein Text ist, bleibt auf diesem Gerät (localStorage), bis sie gelesen oder verworfen ist. Sie
// gehört nicht zur Seite, wird nicht synchronisiert und ändert das Datenformat nicht.
//
// Ein Eintrag je Stapel: Was schon Text ist, verschwindet für sich, auch wenn neben ihm kein Platz mehr ist. Zwei Fenster nehmen einander nichts weg: Jedes hält eine Sperre, solange es
// lebt, und übernommen wird nur, was ein geschlossenes hinterlassen hat. Der Eintrag nennt die Kennung des Geräts; ein neu
// angelegter Workspace sieht also nichts vom alten. Weg ist er mit dem Löschen der Seite, mit dem Trennen vom Server und
// nach 30 Tagen. Gäste haben hier nichts.
import type { PenBatch, PenInkSession, PenInkStore } from "@based/editor";
import type { StoreClient } from "../worker/client.js";
import { isGuest } from "./guest.js";
import { whenReleased } from "./leftoverLock.js";
import { workspaceKey } from "./localWorkspace.js";
import { deviceNode, syncConfig } from "./storage.js";

const PREFIX = workspaceKey("based.pen.ink:");
const KEEP_MS = 30 * 86_400_000;
/** Zeichen: je Eintrag und zusammen. localStorage fasst meist fünf Millionen für alles, und andere brauchen es auch. */
export const MAX_ENTRY = 400_000, MAX_ALL = 1_500_000;
/** So lange warten, bis Änderungen an den Seiten zur Ruhe kommen. */
const SWEEP_MS = 1000;

type Stroke = PenBatch["strokes"][number];
/** Punkte als ganze Zahlen hintereinander: x und y in Zehntel-Pixeln, Druck in Hundertsteln. */
interface Packed { t?: string; o?: [number, number]; r?: { model: string; text: string }; s: { w: number; m: 0 | 1; p: number[] }[] }

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pack = (b: PenBatch): Packed => ({
  ...(b.target === undefined ? {} : { t: b.target }), ...(b.origin ? { o: [Math.round(b.origin.x), Math.round(b.origin.y)] as [number, number] } : {}), ...(b.read ? { r: b.read } : {}),
  s: b.strokes.map((s) => ({ w: s.width, m: s.sim ? 1 : 0, p: s.points.flatMap((q) => [Math.round(q.x * 10), Math.round(q.y * 10), Math.round(q.p * 100)]) })),
});
/** Die Kennung gilt nur, solange der Stapel offen ist. */
function unpack(v: unknown): PenBatch | undefined {
  const b = v as Partial<Packed> | null;
  if (!b || typeof b !== "object" || !Array.isArray(b.s)) return undefined;
  const strokes = b.s.flatMap((s): Stroke[] => {
    if (!s || !finite(s.w) || !Array.isArray(s.p) || s.p.length < 3 || !s.p.every(finite)) return [];
    const points = Array.from({ length: Math.floor(s.p.length / 3) }, (_, i) => ({ x: s.p[i * 3]! / 10, y: s.p[i * 3 + 1]! / 10, p: s.p[i * 3 + 2]! / 100 }));
    return [{ width: s.w, sim: s.m === 1, points }];
  });
  if (!strokes.length) return undefined;
  const origin = Array.isArray(b.o) && finite(b.o[0]) && finite(b.o[1]) ? { x: b.o[0], y: b.o[1] } : undefined;
  const read = typeof b.r?.model === "string" && typeof b.r.text === "string" ? { model: b.r.model, text: b.r.text } : undefined;
  return { id: globalThis.crypto.randomUUID(), target: typeof b.t === "string" ? b.t : undefined, strokes, ...(origin ? { origin } : {}), ...(read ? { read } : {}) };
}
function readEntry(raw: string | null): { at: number; batches: PenBatch[] } | undefined {
  try {
    const v = JSON.parse(raw ?? "null") as { at?: unknown; b?: unknown } | null;
    if (!v || !finite(v.at) || !Array.isArray(v.b)) return undefined;
    return { at: v.at, batches: v.b.flatMap((b) => unpack(b) ?? []) };
  } catch { return undefined; }
}

interface Entry { key: string; device: string; page: string; doc: string }
function parts(key: string): Entry | undefined {
  const [device, page, owner, more] = key.slice(PREFIX.length).split(":");
  const doc = owner?.split(".")[0];
  return key.startsWith(PREFIX) && device && page && doc && more === undefined ? { key, device, page, doc } : undefined;
}
function entries(): Entry[] {
  try { return Object.keys(localStorage).flatMap((key) => parts(key) ?? []); } catch { return []; }
}
const drop = (key: string) => { try { localStorage.removeItem(key); } catch { /* dann liegt dort auch nichts */ } };

/** Dieses Fenster. Seine Sperre hält, bis es zugeht. */
const doc = Math.random().toString(36).slice(2, 12);
const lockOf = (id: string) => "based-pen-" + id;
let locked = false, count = 0;
function holdLock() {
  if (locked) return;
  locked = true;
  void globalThis.navigator?.locks?.request(lockOf(doc), () => new Promise<void>(() => undefined)).catch(() => undefined);
}

/** `batch`: der Stand, der dort liegt; `at`: wann der Stapel entstand. */
interface Slot { key: string; at: number; batch: PenBatch }
interface Live { page: string; slots: Map<string, Slot>; away: boolean; found: (b: readonly PenBatch[]) => void; cleared: () => void; reopened: () => void }
const live = new Set<Live>();

function write({ key, at, batch }: Slot): boolean {
  const raw = JSON.stringify({ at, b: [pack(batch)] });
  try {
    const others = entries().reduce((n, e) => n + (e.key === key ? 0 : localStorage.getItem(e.key)?.length ?? 0), 0);
    if (raw.length > MAX_ENTRY || others + raw.length > MAX_ALL) return false;
    localStorage.setItem(key, raw);
    return true;
  } catch { return false; }
}

/** Verwaiste Einträge in die offene Seite holen, die ältesten zuerst. Ab jetzt gehören sie ihr. */
function take(from: readonly Entry[], to: Live, newKey: () => string) {
  if (!live.has(to) || to.away) return;
  const old = from.flatMap(({ key }) => {
    try {
      const entry = readEntry(localStorage.getItem(key));
      if (entry && Date.now() - entry.at <= KEEP_MS) return [{ key, ...entry }];
    } catch { return []; }
    drop(key);
    return [];
  }).sort((a, b) => a.at - b.at);
  const batches = old.flatMap(({ key, at, batches }) => {
    drop(key);
    for (const batch of batches) {
      const slot = { key: newKey(), at, batch };
      if (write(slot)) to.slots.set(batch.id, slot);
    }
    return batches;
  });
  if (batches.length) to.found(batches);
}
function takeAll(device: string, to: Live, newKey: () => string) {
  const owned = new Set([...live].flatMap((l) => [...l.slots.values()].map((s) => s.key)));
  const free = entries().filter((e) => e.device === device && e.page === to.page && !owned.has(e.key));
  const locks = globalThis.navigator?.locks;
  for (const id of new Set(free.map((e) => e.doc))) {
    const own = free.filter((e) => e.doc === id), now = () => take(own, to, newKey);
    // Ohne Sperren (alter Browser) lässt sich ein offenes Fenster nicht erkennen.
    if (id === doc || !locks) now();
    else void whenReleased(locks, lockOf(id), async () => now()).catch(() => undefined);
  }
}

/** Ablage für die Seite `page`; ohne Gerätekennung und für Gäste keine. */
export function penInk(page: string): PenInkStore | undefined {
  const device = deviceNode.get();
  if (isGuest() || !device) return undefined;
  const newKey = () => `${PREFIX}${device}:${page}:${doc}.${++count}`;
  const here = (but?: Live) => [...live].find((l) => l !== but && l.page === page && !l.away);
  return {
    open({ found, cleared, reopened }): PenInkSession {
      holdLock();
      // Liest die verlassene Seite noch, hört sie auf und gibt ihre Tinte her.
      for (const l of [...live]) if (l.page === page && l.away) l.reopened();
      const me: Live = { page, slots: new Map(), away: false, found, cleared, reopened };
      live.add(me);
      // Nicht mitten im Öffnen: Die Blöcke der Seite stehen erst danach.
      void Promise.resolve().then(() => takeAll(device, me, newKey));
      return {
        save(batches) {
          if (!live.has(me)) return false;
          const ids = new Set(batches.map((b) => b.id));
          for (const [id, { key }] of [...me.slots]) if (!ids.has(id)) { drop(key); me.slots.delete(id); }
          let kept = true;
          for (const batch of batches) {
            const old = me.slots.get(batch.id);
            if (old?.batch === batch) continue;
            const next = { key: old?.key ?? newKey(), at: old?.at ?? Date.now(), batch };
            if (write(next)) me.slots.set(batch.id, next);
            else kept = false;
          }
          return kept;
        },
        away(on) {
          me.away = on;
          return here(me) !== undefined;
        },
        close() {
          live.delete(me);
          // Dieselbe Seite steht hier noch einmal offen: dort weiter.
          const other = here();
          if (other) takeAll(device, other, newKey);
        },
      };
    },
    keep(batches) {
      holdLock();
      const made = batches.map((batch) => ({ key: newKey(), at: Date.now(), batch }));
      if (!made.every(write)) {
        for (const { key } of made) drop(key);
        throw new Error("There is no room for this handwriting on this device.");
      }
      const open = here();
      if (open) takeAll(device, open, newKey);
    },
  };
}

/** Alles vergessen: beim Trennen vom Server. */
export function clearPenInk(pages?: ReadonlySet<string>): void {
  for (const e of entries()) if (!pages || pages.has(e.page)) drop(e.key);
  for (const l of [...live]) if (!pages || pages.has(l.page)) { l.slots.clear(); l.cleared(); }
}

/**
 * Altes wegräumen und mitgehen, wenn jemand trennt oder eine Seite endgültig löscht. Lädt mit dem Editor nach dem ersten
 * Bild (pageParts.tsx): Der Workspace kann dann schon offen sein, der Server aber auch noch nicht gelesen.
 */
export function connectPenInk(client: Pick<StoreClient, "command" | "getState" | "subscribe">): () => void {
  if (isGuest()) return () => undefined;
  const device = deviceNode.get();
  for (const e of entries()) {
    const at = readEntry((() => { try { return localStorage.getItem(e.key); } catch { return null; } })())?.at;
    if ((device && e.device !== device) || at === undefined || Date.now() - at > KEEP_MS) drop(e.key);
  }
  let server = syncConfig.saved();
  const offSync = syncConfig.subscribe(() => {
    const now = syncConfig.saved();
    if (server && !now) clearPenInk();
    server = now;
  });
  let titles: unknown, timer: ReturnType<typeof setTimeout> | undefined;
  const sweep = async () => {
    const known = client.getState().titles, pages = [...new Set([...entries(), ...live].map((e) => e.page))].filter((id) => !known.has(id));
    const deleted = await Promise.all(pages.map((id) => client.command<boolean>({ op: "pageDeleted", id }).catch(() => false)));
    const gone = new Set(pages.filter((_, i) => deleted[i] === true));
    if (gone.size) clearPenInk(gone);
  };
  const look = () => {
    const state = client.getState();
    if (!state.ready || state.titles === titles) return;
    titles = state.titles;
    clearTimeout(timer);
    timer = setTimeout(() => void sweep(), SWEEP_MS);
  };
  const offState = client.subscribe(look);
  look();
  return () => { clearTimeout(timer); offSync(); offState(); };
}
