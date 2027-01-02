// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-595: Zustand des Chat-Panels ohne den Chat selbst (bis 19.11.2026 in chat/runtime.ts). Kopfzeile, Befehle und
// Seitenansicht lesen ihn, ohne den Chat-Code (Anbieter, Werkzeuge, Agent Brain) in den Start-Chunk zu ziehen.
import { composing } from "../shell/composing.js";

export interface PanelTarget { main: boolean; projectID?: string | undefined }
type PanelListener = (open: boolean, target?: PanelTarget) => void;
const panelListeners = new Set<PanelListener>();
const MAIN_KEY = "based.chatMain";
/** Zeigt das Panel das Gespräch mit dem Hauptagenten statt eines Chats? Gemerkt je Gerät, so geht es dort wieder auf. */
export function mainInPanel(): boolean {
  try { return globalThis.localStorage?.getItem(MAIN_KEY) === "1"; } catch { return false; }
}
export function setMainInPanel(main: boolean) {
  try { globalThis.localStorage?.setItem(MAIN_KEY, main ? "1" : "0"); } catch { /* nur für diese Sitzung */ }
}

/** Das Chat-Panel öffnen (ChatDock hört zu): mit einem Chat oder dem Gespräch mit dem Hauptagenten. */
export function openChatPanel(main = false, projectID?: string) {
  setMainInPanel(main);
  for (const fn of panelListeners) fn(true, { main, projectID });
}
export function onOpenChatPanel(fn: PanelListener): () => void {
  panelListeners.add(fn);
  return () => void panelListeners.delete(fn);
}

// BSD-168: Zustand des Panels für den AI-Knopf in der Kopfzeile (aktiv, solange das Panel offen ist; wie Swift
// NotionChrome „Ask AI (⌘J)“). ChatDock meldet jede Änderung, der Knopf liest per useSyncExternalStore.
let panelOpen = false;
const panelStateListeners = new Set<() => void>();
export function setChatPanelOpen(open: boolean) {
  if (panelOpen === open) return;
  panelOpen = open;
  for (const fn of panelStateListeners) fn();
}
export const isChatPanelOpen = (): boolean => panelOpen;
export function subscribeChatPanel(fn: () => void): () => void {
  panelStateListeners.add(fn);
  return () => void panelStateListeners.delete(fn);
}
/** Panel auf/zu wie ⌘J. */
export function toggleChatPanel() {
  const next = !panelOpen;
  for (const fn of panelListeners) fn(next);
}

/** ⌘J/Strg+J, auch mit Umschalt: dieselbe Taste vor und nach dem Laden des Chats. */
export const isChatKey = (e: KeyboardEvent): boolean =>
  (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "j" && !e.defaultPrevented && !composing(e);

// Solange der Code des ChatDock lädt (ChatDockLoading): Das Panel gilt schon als offen, der nächste Druck nimmt es zurück.
let early: { target?: PanelTarget | undefined } | undefined;
export function holdEarlyPanel(): () => void {
  return onOpenChatPanel((open, target) => {
    early = open ? { target } : undefined;
    setChatPanelOpen(open);
  });
}
/** Was vor dem Laden verlangt wurde, genau einmal (ChatDock). */
export function takeEarlyPanel() {
  const held = early;
  early = undefined;
  return held;
}
export function dropEarlyPanel() {
  if (takeEarlyPanel()) setChatPanelOpen(false);
}
