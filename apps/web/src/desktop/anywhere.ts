// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// „Write anywhere“ (Mac-App): ein Tastenkürzel in jedem Programm öffnet ein kleines Based-Fenster. Die Hülle
// (apps/desktop/src-tauri/src/anywhere.rs) liest dabei – nur in diesem Moment – das Feld mit dem Cursor; das
// Hauptfenster schreibt mit dem Chat-Modell und dem, was das Gedächtnis über den Nutzer weiß, und die Hülle fügt
// das Ergebnis dort ein. Hier: was an das Modell geht (rein, getestet) und der Dienst im Hauptfenster.
// Opt-in: Einstellungen → Models → „Write anywhere on this Mac“.
import { isTauri } from "../desktop.js";

export const ANYWHERE_LABEL = "anywhere";
/**
 * Zur Wahl (Einstellungen → Models → Write anywhere): `id` für die Hülle, `keys` für die Anzeige. Keines trifft
 * Spotlight (⌘Space) oder ⌥Space anderer Assistenten. Das erste ist der Standard; macOS belegt es selbst, wenn mehrere
 * Tastaturbelegungen eingerichtet sind („nächste Eingabequelle“), und dann kommt es bei Based nicht an.
 */
export const ANYWHERE_SHORTCUTS = [
  { id: "Control+Alt+Space", keys: "Ctrl+Alt+Space" },
  { id: "Alt+Shift+Space", keys: "Alt+Shift+Space" },
  { id: "Control+Shift+Space", keys: "Ctrl+Shift+Space" },
  { id: "Control+Alt+B", keys: "Ctrl+Alt+B" },
] as const;

/** Das eingestellte Kürzel; Unbekanntes (ältere oder neuere Fassung) fällt auf den Standard. */
export const anywhereShortcut = (id: string | undefined): string => (ANYWHERE_SHORTCUTS.find((s) => s.id === id) ?? ANYWHERE_SHORTCUTS[0]).id;

/** Warum das Kürzel gerade nicht gilt (die Hülle konnte es nicht anmelden), für die Einstellungen. */
let shortcutError: string | undefined;
const shortcutListeners = new Set<() => void>();
export const anywhereShortcutError = {
  get: (): string | undefined => shortcutError,
  subscribe: (fn: () => void): (() => void) => {
    shortcutListeners.add(fn);
    return () => shortcutListeners.delete(fn);
  },
};
function setShortcutError(e: string | undefined) {
  if (shortcutError === e) return;
  shortcutError = e;
  for (const fn of shortcutListeners) fn();
}

export const ANYWHERE_ASK = "anywhere://ask";
export const ANYWHERE_ANSWER = "anywhere://answer";
export const ANYWHERE_CANCEL = "anywhere://cancel";
export const ANYWHERE_OPEN = "anywhere://open";

/** Läuft diese Seite als das kleine Fenster? Dann rendert main.tsx nur AnywherePanel. */
export function isAnywhereWindow(search: string = globalThis.location?.search ?? ""): boolean {
  return new URLSearchParams(search).get("window") === ANYWHERE_LABEL;
}

/** Was die Hülle beim Tastendruck gelesen hat (AnywhereContext in anywhere.rs). */
export interface AnywhereContext {
  app: string;
  title: string;
  text: string;
  selection: string;
  secure: boolean;
  /** Based selbst war vorn: nichts gelesen. */
  own?: boolean;
  /** Die Freigabe „Bedienungshilfen“ fehlt: nichts gelesen, Einfügen geht nicht. */
  needs_access?: boolean;
}

/** Dieselben Worte im kleinen Fenster und in den Einstellungen. */
export const ACCESS_HINT = "macOS needs your OK before Based can read and fill text fields. Turn on Based in System Settings → Privacy & Security → Accessibility.";
export const ACCESS_RESET_HINT = "macOS still has an older version of Based there. Reset removes it, then turn Based on again.";

export const EMPTY_CONTEXT: AnywhereContext = { app: "", title: "", text: "", selection: "", secure: false };

export interface AnywhereAsk { id: string; instruction: string; context: AnywhereContext }
export interface AnywhereAnswer { id: string; text?: string; error?: string }

/** Schnellwahl im Fenster; welche passt, hängt davon ab, was gelesen wurde. */
export const ANYWHERE_ACTIONS = [
  { id: "reply", label: "Reply", needs: "text", prompt: "Write my reply to the message in the field. Only the reply." },
  { id: "continue", label: "Continue", needs: "text", prompt: "Continue the text in the field from where it ends. Only the continuation." },
  { id: "improve", label: "Improve", needs: "selection", prompt: "Improve the writing of the selected text. Keep its meaning and language." },
  { id: "shorter", label: "Shorter", needs: "selection", prompt: "Make the selected text shorter. Keep the key points." },
] as const;

export function actionsFor(ctx: AnywhereContext): (typeof ANYWHERE_ACTIONS)[number][] {
  return ANYWHERE_ACTIONS.filter((a) => (a.needs === "selection" ? ctx.selection.trim() !== "" : ctx.text.trim() !== "" && ctx.selection.trim() === ""));
}

export const ANYWHERE_SYSTEM = "You write for the user inside another app on their Mac; your answer is pasted at their cursor. Reply only with the text to insert, as plain text without Markdown, in the language of the field or selection. No preamble, no closing remarks, no quotation marks around the answer.";

/** Was an das Modell geht: Anweisung, Programm und – als begrenzter Kontext – Markierung oder Feldtext. */
export function anywherePrompt(instruction: string, ctx: AnywhereContext): string {
  const parts = [`Instruction: ${instruction.trim()}`];
  const where = [ctx.app.trim(), ctx.title.trim()].filter(Boolean).join(" – ");
  if (where) parts.push(`App: ${where}`);
  if (ctx.selection.trim()) parts.push(`Selected text (your answer replaces it):\n${ctx.selection.trim()}`);
  else if (ctx.text.trim()) parts.push(`Text in the field so far (context only, do not repeat it):\n${ctx.text.trim()}`);
  return parts.join("\n\n");
}

/** Wonach im Gedächtnis gesucht wird. */
export const anywhereQuery = (instruction: string, ctx: AnywhereContext): string =>
  [instruction, ctx.app, ctx.title, (ctx.selection || ctx.text).slice(-1200)].join("\n");

export interface AnywhereService {
  enabled: () => boolean;
  /** Eingestelltes Kürzel (`id` aus ANYWHERE_SHORTCUTS); fehlt es, gilt der Standard. */
  shortcut?: () => string | undefined;
  subscribe: (fn: () => void) => () => void;
  /** Ein Aufruf des Chat-Modells ohne Werkzeuge; wirft, wenn keines eingerichtet ist. */
  write: (system: string, prompt: string, signal: AbortSignal) => Promise<string>;
  /** About me, Schreibstil, passende Memories – leer, wenn es nichts gibt. */
  personal: (query: string) => Promise<string>;
  /** Vor dem Senden schwärzen und in der Antwort zurücktauschen (Privacy-Redact an), sonst unverändert. */
  redact?: () => Promise<{ out: (s: string) => string; back: (s: string) => string } | undefined>;
}

/** Eine Anfrage des kleinen Fensters beantworten (rein bis auf `service`; getestet). */
export async function answerAnywhere(ask: AnywhereAsk, service: AnywhereService, signal: AbortSignal): Promise<AnywhereAnswer> {
  if (!ask.instruction.trim()) return { id: ask.id, error: "Tell Based what to write." };
  try {
    const personal = await service.personal(anywhereQuery(ask.instruction, ask.context)).catch(() => "");
    const r = await service.redact?.().catch(() => undefined);
    const system = personal.trim() ? `${ANYWHERE_SYSTEM}\n\n${personal.trim()}` : ANYWHERE_SYSTEM;
    const prompt = anywherePrompt(ask.instruction, ask.context);
    const text = (await service.write(system, r ? r.out(prompt) : prompt, signal)).trim();
    if (!text) return { id: ask.id, error: "The model returned nothing. Try again." };
    return { id: ask.id, text: r ? r.back(text) : text };
  } catch (e) {
    if (signal.aborted) return { id: ask.id, error: "Stopped." };
    return { id: ask.id, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Nacheinander an die Hülle: ab- und wieder anmelden (Workspace gewechselt) darf sich nicht überholen, sonst bliebe
 * das Kürzel abgemeldet. */
let shortcutQueue: Promise<void> = Promise.resolve();
export type EnableShortcut = (shortcut: string | null) => Promise<unknown>;
export function applyShortcut(wanted: () => string | null, enable: EnableShortcut): Promise<void> {
  shortcutQueue = shortcutQueue.then(async () => {
    try {
      await enable(wanted());
      setShortcutError(undefined);
    } catch (e) {
      setShortcutError(e instanceof Error ? e.message : String(e));
    }
  });
  return shortcutQueue;
}

const enableInShell: EnableShortcut = async (shortcut) => {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("anywhere_enable", { shortcut });
};

/** Nur im Hauptfenster der Mac-App: Tastenkürzel nach der Einstellung an-/abmelden, Anfragen beantworten. */
export function startAnywhere(service: AnywhereService): () => void {
  if (!isTauri()) return () => undefined;
  let stopped = false;
  const running = new Map<string, AbortController>();
  const unlisten: (() => void)[] = [];
  const sync = () => applyShortcut(() => (service.enabled() && !stopped ? anywhereShortcut(service.shortcut?.()) : null), enableInShell);
  void (async () => {
    try {
      const { listen, emitTo } = await import("@tauri-apps/api/event");
      unlisten.push(await listen<AnywhereAsk>(ANYWHERE_ASK, (e) => {
        const abort = new AbortController();
        running.set(e.payload.id, abort);
        void answerAnywhere(e.payload, service, abort.signal).then((a) => {
          running.delete(a.id);
          return emitTo(ANYWHERE_LABEL, ANYWHERE_ANSWER, a);
        }).catch(() => undefined);
      }));
      unlisten.push(await listen<string>(ANYWHERE_CANCEL, (e) => running.get(e.payload)?.abort()));
      if (stopped) unlisten.splice(0).forEach((f) => f());
    } catch {
      // ohne Ereignisse: kein Dienst
    }
  })();
  const off = service.subscribe(() => void sync());
  void sync();
  return () => {
    stopped = true;
    off();
    unlisten.splice(0).forEach((f) => f());
    for (const a of running.values()) a.abort();
    void sync();
  };
}
