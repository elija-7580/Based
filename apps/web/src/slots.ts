// BSD-153: Steckplätze für Editor (@based/editor) und Datenbank-Ansichten (@based/database-ui). Bis die Pakete
// fertig sind, zeigt die Shell eine Lese-Darstellung bzw. einen Platzhalter. Anschließen in main.tsx, z. B.:
//
//   import { BlockEditor } from "@based/editor";
//   registerSlots({ PageEditor: BlockEditor });
//
// Beide bekommen `store`: die Replik der offenen Seite im Hauptthread – ein vollwertiger WorkspaceStore mit der
// Seite und allem darin (Unterblöcke, eigene Datenbanken, deren Zeilen und Ansichten). Änderungen über
// `store.transact(...)`, `setText`, `undo()` usw. speichert der Worker (OPFS) und synct sie; Änderungen von
// anderswo kommen per `applyRemote` an (Herkunft "remote" in `store.observe`).
import type { ComponentType, ReactNode } from "react";
import type { NativeListFrame } from "./mobile/NativeList.js";
import type { FilterGroup, WorkspaceStore } from "@based/core";
import type { AnchoredThread, PagePeer, TextAnchor } from "@based/editor";

export interface PageEditorProps {
  /** Replik der Seite (siehe oben). */
  store: WorkspaceStore;
  /** Die Seite (Block vom Typ `page`); ihre Kinder sind der Inhalt. */
  pageID: string;
  /** Schreibgeschützt (Seite im Papierkorb oder Speichern gescheitert). */
  readOnly: boolean;
  /** Link auf eine andere Seite öffnen (Erwähnung, Unterseite, Link-to-page). */
  onOpenPage: (pageID: string) => void;
  /** BSD-101: zu diesem Block springen (Link auf einen Block). */
  focusBlock?: string | undefined;
  /** Eingebettet (ganze Seite auf einem Board): ohne Backlinks darunter. */
  embedded?: boolean;
  /** Kommentare an Textstellen (PageView): offene Gespräche, neue Stelle, Gespräche am Block zeigen. */
  comments?: readonly AnchoredThread[] | undefined;
  onComment?: ((at: TextAnchor) => void) | undefined;
  onOpenComments?: ((threadIDs: string[]) => void) | undefined;
  /** Wer die Seite sonst noch offen hat (Echtzeit-Text). */
  onPeers?: ((peers: PagePeer[]) => void) | undefined;
}

export interface DatabaseViewProps {
  /** Identität des aktuellen Verlaufseintrags. */
  historyEntry?: object | undefined;
  /** Nur die Eigenschaften auf der ganzen Zeilenseite. */
  rowID?: string;
  /** Mit `rowID`: iOS zeichnet die Eigenschaften (mobile/NativeFields.tsx). */
  drawn?: boolean | undefined;
  /** The current toolbar's create action, including its scope, templates and write protection. */
  createRowRef?: import("react").RefObject<(() => boolean) | null> | undefined;
  store: WorkspaceStore;
  /** Block der Datenbankseite (`databasePage`) bzw. der Inline-Datenbank. */
  blockID: string;
  databaseID: string;
  readOnly: boolean;
  onOpenPage: (pageID: string) => void;
  /** BSD-255: als eigene Seite offen (Datenbankseite oder Inline-Datenbank per „Open as full page“). */
  asPage?: boolean;
  /** Ein Board, dessen Spalten nicht nebeneinander passen, steht als Liste mit denselben Gruppen (Runs). */
  narrowList?: boolean;
  /** Zusätzlicher Filter von außen, für alle Ansichten (z. B. ein Projekt aus der Leiste des Bereichs Tasks); wird nicht gespeichert. */
  scope?: FilterGroup | undefined;
  excludeRows?: ReadonlySet<string> | undefined;
  /** In einer eigenen App: der Baustein trägt den Titel; `use` lässt die Werkzeuge der Ansicht weg, `edit` zeigt sie. */
  inApp?: "use" | "edit" | undefined;
  /** iPhone-App: Rahmen, in dem SwiftUI die Liste zeichnet (mobile/NativeList.tsx). Ohne ihn zeichnet das Web. */
  native?: NativeListFrame | undefined;
}

/** Unter dem Text einer Datenbankzeile (Peek und ganze Seite): Kommentare und Verlauf, wenn sie eine Aufgabe ist (tasks/TaskActivity.tsx). */
export interface RowActivityProps {
  focusPost?: string | undefined;
  rowID: string;
  readOnly: boolean;
  /** iPhone-App: iOS zeichnet diese Abschnitte (mobile/NativeFields.tsx), hier stehen nur ihre Dialoge. */
  drawn?: boolean | undefined;
}

/** Um den Text einer Zeile der Datenbank „Runs“: die Seite, die der Lauf angelegt hat, steht darüber oder an seiner Stelle. */
export interface RunBodyProps {
  rowID: string;
  readOnly: boolean;
  onOpenPage: (id: string) => void;
  children: ReactNode;
}

export interface Slots {
  RunBody?: ComponentType<RunBodyProps>;
  PageEditor?: ComponentType<PageEditorProps>;
  DatabaseView?: ComponentType<DatabaseViewProps>;
  RowActivity?: ComponentType<RowActivityProps>;
}

export const slots: Slots = {};

export function registerSlots(s: Slots) {
  Object.assign(slots, s);
}
