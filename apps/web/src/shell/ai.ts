// AI-Schalter (entschieden von Elija am 12.11.2026): Alle AI-Funktionen – Chat, Hauptagent, Aufträge, Runs, Projekte,
// Coding, „Ask AI“ im Editor, Modelle und Schlüssel, MCP-Connections zu fremden Servern – hängen an einem Schalter in
// Einstellungen → Models. Standard: aus. MCP (Based als Server, lokal und über based-server), Agent Brain
// (Skills, Memories), semantische Suche und Meeting-Transkripte gehören nicht dazu und laufen immer.
//
// Zwei Build-Schalter (vite.config.ts):
//   BASED_CHANNEL=beta  → der Schalter fehlt ganz, AI bleibt aus (Beta-Tester können AI nicht einschalten).
//   BASED_AI_DEFAULT=on → Standard „an“ statt „aus“ (nur für E2E und Entwicklung).
// Die Wahl gilt pro Gerät (localStorage), wie die anderen „My settings“.

import { workspaceKey } from "./localWorkspace.js";
import { isGuest } from "./guest.js";

declare const __BASED_AI_OPTION__: boolean | undefined;
declare const __BASED_AI_DEFAULT__: boolean | undefined;

/** Darf dieser Build AI überhaupt anbieten? In Beta-Builds nein. */
export const AI_OPTION: boolean = typeof __BASED_AI_OPTION__ === "boolean" ? __BASED_AI_OPTION__ : true;
const AI_DEFAULT: boolean = typeof __BASED_AI_DEFAULT__ === "boolean" ? __BASED_AI_DEFAULT__ : false;

const KEY = workspaceKey("based.ai.enabled");
/**
 * Bis Dezember 2026 lag der Schalter unter dem Schlüssel, unter dem `chat/aiConfig.ts` die Modelle speichert: ein
 * gewähltes Modell schaltete AI beim nächsten Laden aus, der Schalter löschte Anbieter und Modellwahl. Steht dort noch
 * ein Boolean, war es der Schalter; er zieht um, bevor die Modelle ihn überschreiben.
 */
const OLD_KEY = workspaceKey("based.ai");

/** Reine Regel (getestet): AI ist an, wenn der Build sie anbietet und die gespeicherte Wahl (sonst der Standard) an ist. */
export function aiOn(option: boolean, stored: unknown, fallback: boolean): boolean {
  if (!option) return false;
  return typeof stored === "boolean" ? stored : fallback;
}

export function readStored(storage: Pick<Storage, "getItem" | "setItem"> | undefined = globalThis.localStorage): unknown {
  try {
    const raw = storage?.getItem(KEY);
    if (raw) return JSON.parse(raw) as unknown;
    const old = storage?.getItem(OLD_KEY);
    if (old !== "true" && old !== "false") return undefined;
    storage?.setItem(KEY, old);
    return old === "true";
  } catch {
    return undefined;
  }
}

const listeners = new Set<() => void>();
let cache: boolean | undefined;
/** Ein anderes Fenster hat umgeschaltet (oder den Speicher geleert): neu lesen und Bescheid geben (Astra, E15-013). */
function onStorage(e: StorageEvent) {
  if (e.key !== null && e.key !== KEY) return;
  cache = undefined;
  listeners.forEach((fn) => fn());
}

export const aiSetting = {
  /**
   * Gilt AI gerade? (für useSyncExternalStore) Im Gast-Tab nie: Chat, Agenten und Aufträge gehören dem Besitzer, und
   * die Wahl im localStorage ist die des Besitzers dieses Browsers, nicht die des Gastes.
   */
  get: (): boolean => !isGuest() && (cache ??= aiOn(AI_OPTION, readStored(), AI_DEFAULT)),
  /** Ohne Wirkung, wenn der Build keine AI anbietet. */
  set: (on: boolean) => {
    if (!AI_OPTION) return;
    cache = on;
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(on));
    } catch {
      // nur für diese Sitzung
    }
    listeners.forEach((fn) => fn());
  },
  subscribe: (fn: () => void) => {
    if (!listeners.size) globalThis.window?.addEventListener("storage", onStorage);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
      if (!listeners.size) globalThis.window?.removeEventListener("storage", onStorage);
    };
  },
};

/** Kurzform für Stellen außerhalb von React. */
export const aiEnabled = (): boolean => aiSetting.get();
