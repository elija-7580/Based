// Anschluss des Editors an die Shell: Client, Seiten- und Objektverzeichnis, Aufnahme. Diese Datei gehört zum Start;
// den Editor selbst (editorView.tsx mit @based/editor und Yjs) lädt slotParts.ts nach.
//
// Phase 2: @based/editor in den PageEditor-Steckplatz der Shell. Theme folgt dem Wurzel-Attribut data-theme;
// Inline-Datenbanken rendert der DatabaseView-Steckplatz (sobald @based/database-ui eingesteckt ist), Gleichungen
// KaTeX offline (BSD-10, src/equation.tsx). Erwähnungen, Seitensuche und Backlinks kommen aus dem Store-Worker
// (shell/pageDirectory.ts); Synced Blocks von anderen Seiten holt `loadSynced` in die Seiten-Replik.
import { migrateEditorPref } from "./shell/storage.js";
import { lazyMeetingHost, type LazyMeetingHost } from "./meeting/lazyHost.js";
import { featureVisible } from "./shell/beta.js";
import { ShellPageDirectory } from "./shell/pageDirectory.js";
import { objectDirectory } from "./shell/objectDirectory.js";
import { registerBuiltinObjectSources } from "./shell/objectSources.js";
import { pushOpenLinks } from "./shell/openLinks.js";
import type { ObjectDirectory } from "@based/editor";
import type { StoreClient } from "./worker/client.js";

let shellClient: StoreClient | undefined;
let directory: ShellPageDirectory | undefined;
/** Etappe 3: Aufgaben, Personen, Calls, Mails, Dateien, Agenten … im @-Menü und als Erwähnung. */
let objects: ObjectDirectory | undefined;
let dropSources: (() => void) | undefined;
let meeting: LazyMeetingHost | undefined;

/** Titel, Icon und Papierkorb beliebiger Seiten, wie Erwähnungen im Editor sie zeigen (Chat-Antworten). */
export const pageDirectory = (): ShellPageDirectory | undefined => directory;
/** Codex-Review F20: dieselbe Objektsuche wie im @-Menü, für den Verbinden-Dialog (Connected). */
export const objectSearch = (): ObjectDirectory | undefined => objects;
/** BSD-281: die Aufnahme-Pille in der Seitenleiste liest den Zustand der laufenden Aufnahme. */
export const meetingHost = (): LazyMeetingHost | undefined => meeting;
/** BSD-225 Teil 2: Store-Client für Datenbank-Autofill (gleiches Modell wie „Ask AI“ im Editor). */
export const editorClient = (): StoreClient | undefined => shellClient;

/** Der Editor-Steckplatz braucht den Store-Client (Seitensuche, Backlinks). Einmal beim Start setzen (main.tsx). */
export function connectEditor(client: StoreClient) {
  // BSD-407: Block-Editor für alle; die alten Schalter „New editor“/„Old editor“ werden einmalig entfernt.
  migrateEditorPref();
  shellClient = client;
  directory = new ShellPageDirectory(client);
  dropSources?.();
  dropSources = registerBuiltinObjectSources(client);
  objects = objectDirectory((link) => pushOpenLinks([link]));
  // Beta-Gate: ohne Host lassen sich vorhandene Meeting-Blöcke lesen, aber nicht aufnehmen (BSD-453).
  meeting = featureVisible("meetings") ? lazyMeetingHost(client) : undefined;
  // Echtzeit-Text (editorView.tsx) verbindet sich erst, wenn der Editor geladen ist: vorher ist kein Dokument offen.
}
