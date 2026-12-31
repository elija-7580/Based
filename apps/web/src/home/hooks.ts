// Kleine Hilfen der Startseite: Uhr (pausiert im Hintergrund, Akku schonen), weggelegte Auftragskarten, Bewegung.
import type { StoredChatEvent } from "@based/brain";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { StoreClient } from "../worker/client.js";

/** Aktuelle Zeit, alle `everyMs` neu; im Hintergrund-Tab angehalten. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      // Direkt nach dem ersten Zeichnen (oder einem Wechsel des Takts) stimmt die Uhr noch: nicht gleich alles neu zeichnen.
      setNow((was) => { const at = Date.now(); return at >= was && at - was < Math.min(everyMs, 1000) ? was : at; });
      timer = setInterval(() => setNow(Date.now()), everyMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
    };
    const vis = () => (document.hidden ? stop() : (stop(), start()));
    start();
    document.addEventListener("visibilitychange", vis);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", vis);
    };
  }, [everyMs]);
  return now;
}

const DISMISSED_KEY = "based.home.dismissed";
const listeners = new Set<() => void>();
let dismissed: ReadonlySet<string> = load();

function load(): ReadonlySet<string> {
  try {
    const raw = globalThis.localStorage?.getItem(DISMISSED_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

/** Auftragskarten, die der Nutzer vom Composer weggelegt hat (bleiben auf dem Bogen). */
export const dismissedCards = {
  get: (): ReadonlySet<string> => dismissed,
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  add(id: string) {
    dismissed = new Set([...dismissed, id].slice(-100));
    try {
      globalThis.localStorage?.setItem(DISMISSED_KEY, JSON.stringify([...dismissed]));
    } catch {
      // nur für diese Sitzung
    }
    for (const fn of listeners) fn();
  },
};

export const useDismissed = () => useSyncExternalStore(dismissedCards.subscribe, dismissedCards.get);

export { reducedMotion } from "../shell/motion.js";

/** „14:02“. */
export function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Uhrzeit, mit Wochentag wenn nicht heute („Mon 09:00“). */
export function when(ms: number, nowMs: number): string {
  const d = new Date(ms), n = new Date(nowMs);
  const sameDay = d.toDateString() === n.toDateString();
  return sameDay ? clock(ms) : `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${clock(ms)}`;
}

// Startseite als Liste: Einträge, die mit „e“ aus der Liste genommen wurden (Termine, Ergebnisse von Agenten). Fällige
// Zeilen werden stattdessen in ihrer Datenbank abgehakt. Nur dieses Gerät; die letzten 300 Schlüssel.
const DONE_KEY = "based.home.done";
const doneListeners = new Set<() => void>();
const storedDone = (): ReadonlySet<string> | undefined => {
  let raw: string | null;
  try {
    const storage = globalThis.localStorage;
    if (!storage) return undefined;
    raw = storage.getItem(DONE_KEY);
  } catch {
    return undefined;
  }
  // Beschädigte lokale Einstellungen können beim nächsten Befehl wie bisher neu angelegt werden.
  try {
    const keys: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set<string>();
  }
};
let done: ReadonlySet<string> = storedDone() ?? new Set<string>();
// Nur noch nicht gesicherte Änderungen gehören zum lokalen Stand. Sonst könnten alte Einträge aus einem Fenster
// wieder auftauchen, obwohl ein anderes sie bereits wiederhergestellt hat (sein storage-Ereignis steht noch aus).
// Je Schlüssel nur der letzte Befehl; auch Undo bleibt bis zum Sichern erhalten. Die sichtbare Liste bleibt auf 300 begrenzt.
const pendingDone = new Map<string, boolean>();
const withPendingDone = (stored: ReadonlySet<string>) => {
  const next = new Set(stored);
  for (const [key, hidden] of pendingDone) {
    if (hidden) next.add(key);
    else next.delete(key);
  }
  return new Set([...next].slice(-300));
};
const updateDone = (key: string, hidden: boolean) => {
  pendingDone.delete(key);
  pendingDone.set(key, hidden);
  const stored = storedDone();
  done = withPendingDone(stored ?? done);
  if (stored) {
    try {
      globalThis.localStorage.setItem(DONE_KEY, JSON.stringify([...done]));
      pendingDone.clear();
    } catch {
      // Nur für diese Sitzung, bis das Sichern wieder möglich ist.
    }
  }
  for (const fn of doneListeners) fn();
};

export const doneItems = {
  get: (): ReadonlySet<string> => done,
  subscribe: (fn: () => void) => {
    doneListeners.add(fn);
    return () => void doneListeners.delete(fn);
  },
  add: (key: string) => updateDone(key, true),
  remove: (key: string) => updateDone(key, false),
};
globalThis.window?.addEventListener("storage", (e) => {
  if (e.key !== DONE_KEY && e.key !== null) return;
  const stored = storedDone();
  if (!stored) return;
  done = withPendingDone(stored);
  for (const fn of doneListeners) fn();
});

export const useDoneItems = () => useSyncExternalStore(doneItems.subscribe, doneItems.get);

const NONE: readonly StoredChatEvent[] = [];
/** Schritte aus dem Transkript eines Laufs: der Runner sichert es nach Werkzeug-Ergebnissen, also auch während des
 *  Laufs (dann alle 2 s nachladen). */
export function useRunEvents(client: Pick<StoreClient, "chatLoad">, chatID: string | undefined, finished: boolean): readonly StoredChatEvent[] {
  const [loaded, setLoaded] = useState<{ client: unknown; chatID: string; events: readonly StoredChatEvent[] }>();
  useEffect(() => {
    if (!chatID) return;
    let live = true;
    const load = () => client.chatLoad(chatID).then((c) => { if (live) setLoaded({ client, chatID, events: c.events as StoredChatEvent[] }); }).catch(() => undefined);
    void load();
    const timer = finished ? undefined : setInterval(load, 2000);
    return () => { live = false; if (timer) clearInterval(timer); };
  }, [client, chatID, finished]);
  // Nur die Schritte dieses Laufs: bis die eigenen da sind, stünden sonst die des vorigen hier (Astra, E1-038).
  return loaded && loaded.chatID === chatID && loaded.client === client ? loaded.events : NONE;
}
