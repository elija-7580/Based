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
const storedDone = (): ReadonlySet<string> => {
  try {
    const raw = globalThis.localStorage?.getItem(DONE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set<string>();
  }
};
let done = storedDone();
const setDone = (next: string[]) => {
  done = new Set(next.slice(-300));
  try {
    globalThis.localStorage?.setItem(DONE_KEY, JSON.stringify([...done]));
  } catch {
    // nur für diese Sitzung
  }
  for (const fn of doneListeners) fn();
};

export const doneItems = {
  get: (): ReadonlySet<string> => done,
  subscribe: (fn: () => void) => {
    doneListeners.add(fn);
    return () => void doneListeners.delete(fn);
  },
  // Frisch gelesen: ein zweites Fenster kann inzwischen auch etwas ausgeblendet haben.
  add: (key: string) => setDone([...new Set([...storedDone(), ...done, key])]),
  remove: (key: string) => setDone([...storedDone()].filter((k) => k !== key)),
};
globalThis.window?.addEventListener("storage", (e) => {
  if (e.key !== DONE_KEY && e.key !== null) return;
  done = storedDone();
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
