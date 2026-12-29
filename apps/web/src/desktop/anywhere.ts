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
  /** Die Markierung ist länger als `selection`: das Ergebnis darf sie nicht ersetzen (nur kopieren). */
  selection_cut?: boolean;
  secure: boolean;
  /** Based selbst war vorn: nichts gelesen. */
  own?: boolean;
  /** Die Freigabe „Bedienungshilfen“ fehlt: nichts gelesen, Einfügen geht nicht. */
  needs_access?: boolean;
}

/** Wie das Einfügen ausging (Inserted in anywhere.rs). `moved`: ein anderes Feld oder eine andere Markierung ist aktiv. */
export type AnywhereInserted = "done" | "moved" | "failed";

/** Dieselben Worte im kleinen Fenster und in den Einstellungen. */
export const ACCESS_HINT = "macOS needs your OK before Based can read and fill text fields. Turn on Based in System Settings → Privacy & Security → Accessibility.";
export const ACCESS_RESET_HINT = "macOS still has an older version of Based there. Reset removes it, then turn Based on again.";

export const EMPTY_CONTEXT: AnywhereContext = { app: "", title: "", text: "", selection: "", secure: false };

/** So viel vom Feld und vom Fenstertitel geht höchstens an das Modell (die Hülle kürzt das Feld schon ebenso). */
const MAX_TEXT = 4000, MAX_TITLE = 200;
/** Eine Markierung wird ersetzt, also geht sie ganz an das Modell oder gar nicht (MAX_SELECTION in der Hülle). */
const MAX_SELECTION = 24_000;
export const CUT_HINT = "The selection is too long to replace. Select less text, or write something new and copy it.";

/**
 * Was von einem Kontext gelten darf: aus einem Passwortfeld, aus Based selbst und ohne Freigabe kein Inhalt. Die Hülle
 * liest dort nichts; hier steht es noch einmal, weil von hier aus gesendet wird. Vom Feld zählt das Ende.
 */
export function readable(ctx: AnywhereContext): AnywhereContext {
  if (ctx.secure || ctx.own || ctx.needs_access) return { ...ctx, title: "", text: "", selection: "" };
  return {
    ...ctx, title: ctx.title.slice(0, MAX_TITLE), text: ctx.text.slice(-MAX_TEXT), selection: ctx.selection.slice(-MAX_SELECTION),
    ...(ctx.selection.length > MAX_SELECTION ? { selection_cut: true } : {}),
  };
}

export interface AnywhereAsk { id: string; instruction: string; context: AnywhereContext }
export interface AnywhereAnswer { id: string; text?: string; error?: string }

/** Schnellwahl im Fenster; welche passt, hängt davon ab, was gelesen wurde. */
export const ANYWHERE_ACTIONS = [
  { id: "reply", label: "Reply", needs: "text", prompt: "Write my reply to the message in the field. Only the reply." },
  { id: "continue", label: "Continue", needs: "text", prompt: "Continue the text in the field from where it ends. Only the continuation." },
  { id: "improve", label: "Improve", needs: "selection", prompt: "Improve the writing of the selected text. Keep its meaning and language." },
  { id: "shorter", label: "Shorter", needs: "selection", prompt: "Make the selected text shorter. Keep the key points." },
] as const;

export function actionsFor(read: AnywhereContext): (typeof ANYWHERE_ACTIONS)[number][] {
  const ctx = readable(read);
  if (ctx.selection_cut) return [];
  return ANYWHERE_ACTIONS.filter((a) => (a.needs === "selection" ? ctx.selection.trim() !== "" : ctx.text.trim() !== "" && ctx.selection.trim() === ""));
}

export const ANYWHERE_SYSTEM = "You write for the user inside another app on their Mac; your answer is pasted at their cursor. Reply only with the text to insert, as plain text without Markdown, in the language of the field or selection. No preamble, no closing remarks, no quotation marks around the answer.";

/** Was an das Modell geht: Anweisung, Programm und – als begrenzter Kontext – Markierung oder Feldtext. */
export function anywherePrompt(instruction: string, read: AnywhereContext): string {
  const ctx = readable(read);
  const parts = [`Instruction: ${instruction.trim()}`];
  const where = [ctx.app.trim(), ctx.title.trim()].filter(Boolean).join(" – ");
  if (where) parts.push(`App: ${where}`);
  if (ctx.selection_cut) parts.push(`End of a long selected text (context only, your answer does not replace it):\n${ctx.selection.trim()}`);
  else if (ctx.selection.trim()) parts.push(`Selected text (your answer replaces it):\n${ctx.selection.trim()}`);
  else if (ctx.text.trim()) parts.push(`Text in the field so far (context only, do not repeat it):\n${ctx.text.trim()}`);
  return parts.join("\n\n");
}

/**
 * Leerraum am Rand der Markierung gehört dem Feld, nicht dem Modell: „altes “ wird zu „schönes “, sonst klebte das
 * nächste Wort daran.
 */
export function withEdges(text: string, read: AnywhereContext): string {
  const { selection, selection_cut } = readable(read);
  if (selection_cut || !selection.trim()) return text;
  return /^\s*/.exec(selection)![0] + text + /\s*$/.exec(selection)![0];
}

/** Wonach im Gedächtnis gesucht wird. */
export function anywhereQuery(instruction: string, read: AnywhereContext): string {
  const ctx = readable(read);
  return [instruction, ctx.app, ctx.title, (ctx.selection || ctx.text).slice(-1200)].join("\n");
}

export const ANYWHERE_OFF = "Write anywhere is turned off. Turn it on in Based's settings.";
const UNANSWERED = "Based couldn't connect its small window. Restart Based";

export interface AnywhereService {
  enabled: () => boolean;
  /** Eingestelltes Kürzel (`id` aus ANYWHERE_SHORTCUTS); fehlt es, gilt der Standard. */
  shortcut?: () => string | undefined;
  subscribe: (fn: () => void) => () => void;
  /**
   * Ein Aufruf des Chat-Modells ohne Werkzeuge; wirft, wenn keines eingerichtet ist. Er schwärzt Anweisung und
   * Gedächtnis wie der Chat (nur für Modelle außer Haus) und wirft, bevor etwas rausgeht, wenn das nicht möglich ist.
   */
  write: (system: string, prompt: string, signal: AbortSignal) => Promise<string>;
  /** About me, Schreibstil, passende Memories – leer, wenn es nichts gibt. */
  personal: (query: string) => Promise<string>;
}

/** Eine Anfrage des kleinen Fensters beantworten (rein bis auf `service`; getestet). */
export async function answerAnywhere(ask: AnywhereAsk, service: AnywhereService, signal: AbortSignal): Promise<AnywhereAnswer> {
  if (!ask.instruction.trim()) return { id: ask.id, error: "Tell Based what to write." };
  // Zwischen den Schritten kann gestoppt oder abgeschaltet werden; dann geht nichts mehr an das Modell oder zurück.
  const proceed = () => {
    signal.throwIfAborted();
    if (!service.enabled()) throw new Error(ANYWHERE_OFF);
  };
  try {
    proceed();
    const personal = await service.personal(anywhereQuery(ask.instruction, ask.context)).catch(() => "");
    proceed();
    const system = personal.trim() ? `${ANYWHERE_SYSTEM}\n\n${personal.trim()}` : ANYWHERE_SYSTEM;
    const text = (await service.write(system, anywherePrompt(ask.instruction, ask.context), signal)).trim();
    proceed();
    return text ? { id: ask.id, text: withEdges(text, ask.context) } : { id: ask.id, error: "The model returned nothing. Try again." };
  } catch (e) {
    if (!service.enabled()) return { id: ask.id, error: ANYWHERE_OFF };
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
  // Das Kürzel gilt erst, wenn die Anfragen des kleinen Fensters hier auch ankommen.
  let connected: boolean | undefined;
  const on = () => service.enabled() && !stopped;
  const sync = () => applyShortcut(() => (on() && connected ? anywhereShortcut(service.shortcut?.()) : null), async (shortcut) => {
    await enableInShell(shortcut);
    if (on() && connected === false) throw new Error(UNANSWERED);
  });
  void (async () => {
    try {
      const { listen, emitTo } = await import("@tauri-apps/api/event");
      unlisten.push(await listen<string>(ANYWHERE_CANCEL, (e) => running.get(e.payload)?.abort()));
      unlisten.push(await listen<AnywhereAsk>(ANYWHERE_ASK, (e) => {
        if (stopped) return;
        const abort = new AbortController();
        running.set(e.payload.id, abort);
        void answerAnywhere(e.payload, service, abort.signal).then((a) => {
          running.delete(a.id);
          return emitTo(ANYWHERE_LABEL, ANYWHERE_ANSWER, a);
        }).catch(() => undefined);
      }));
      connected = true;
    } catch {
      connected = false;
    }
    if (stopped || !connected) unlisten.splice(0).forEach((f) => f());
    void sync();
  })();
  const off = service.subscribe(() => {
    // Abgeschaltet gilt auch für das, was gerade geschrieben wird.
    if (!service.enabled()) for (const a of running.values()) a.abort();
    void sync();
  });
  return () => {
    stopped = true;
    off();
    unlisten.splice(0).forEach((f) => f());
    for (const a of running.values()) a.abort();
    void sync();
  };
}
