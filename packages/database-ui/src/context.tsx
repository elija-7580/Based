// BSD-155: Zustand einer Datenbank-Ansicht: Store, QueryEngine, Version (nur Änderungen der eigenen
// Datenbank bzw. ihrer Relationsziele zählen – watchDatabase), Sperre und Rückrufe der Shell.
import type { AutofillWriter } from "./logic/autofill.js";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { QueryEngine, watchDatabase, weekStartForLocale, type Block, type Database, type DatabaseView, type FilterGroup, type WorkspaceStore } from "@based/core";
import type { SystemFieldsProps } from "./layouts/SystemFields.js";
import type { SystemListProps } from "./layouts/SystemList.js";
import { defaultIsAgentEdit } from "./logic/values.js";

export interface DBContextValue {
  store: WorkspaceStore;
  engine: QueryEngine;
  /** Steigt bei jeder Änderung, die diese Datenbank betrifft. */
  version: number;
  db: Database;
  /** Datenbank gesperrt oder `readOnly`: keine Schreiboperationen. */
  locked: boolean;
  /** Nur ansehen: Auch die Ansicht selbst (Filter, Layout, Sperre) lässt sich nicht ändern. Fehlt es, gilt nur `locked`. */
  readOnly?: boolean | undefined;
  onOpenPage: ((rowID: string) => void) | undefined;
  isAgentEdit: (row: Block) => boolean;
  /** Erster Wochentag für Kalender/Timeline (0 = Sonntag … 6 = Samstag): Einstellung der Shell, sonst Locale. */
  weekStart: number;
  /** BSD-213: Sammelaktionen der Shell für ausgewählte Zeilen (Tabs, Links); fehlen sie, gibt es die Knöpfe nicht. */
  rowActions: RowActions | undefined;
  /** Zusätzlicher Filter von außen (DatabaseViewProps.scope), mit dem Filter jeder Ansicht verknüpft. */
  scope?: FilterGroup | undefined;
}

export interface RowActions {
  openInTabs?: ((rowIDs: string[]) => void) | undefined;
  copyLinks?: ((rowIDs: string[]) => void) | undefined;
  /** Review 3 / Register: Befehle, die die App für jedes Ding kennt (Connected, verknüpfte Aufgabe, Link …) – stehen
   *  im Zeilenmenü jeder Ansicht unter den eigenen. */
  menu?: ((rowID: string) => Array<{ label: string; run: () => void }>) | undefined;
}

export const DBContext = createContext<DBContextValue | null>(null);

/** Wie die Zeilen dieser Ansicht heißen (Einzahl, Mehrzahl), z. B. „task“/„tasks“ im Bereich Tasks. Standard „page“. */
/** Die Suche der Ansicht leeren („Clear search“ an der leeren Liste). */
export const ClearSearch = createContext<(() => void) | undefined>(undefined);
/** Ob man hier filtern kann. In einer fertigen App hat der Ersteller gefiltert, eine leere Liste nennt das nicht. */
export const OwnFilters = createContext(true);
export const RowNoun = createContext<readonly [string, string] | undefined>(undefined);

/** Ob ein Zeichen auf einer Tabellenzelle sofort ins Feld schreibt (Standard). Aus, wo Buchstaben Befehle des Bereichs
 *  sind (Tasks: E, N, X …): dort öffnen nur Enter und F2 das Feld, ein Vertipper überschreibt nichts. */
export const TypeToEdit = createContext(true);

/** Was die Shell für die Formular-Ansicht bekommt (gerendert im DBContext der Datenbank). */
export interface FormRenderProps {
  store: WorkspaceStore;
  db: Database;
  view: DatabaseView;
  locked: boolean;
  /** Nur ausfüllen, ohne Umschalter (Baustein einer eigenen App); `false`: nur bearbeiten. */
  fill?: boolean | undefined;
  /** Anzahl der Antworten (Zeilen laut Filter der Ansicht). */
  responses: number;
}

/** Steckplatz der Shell für Oberflächen aus ihrem Komponenten-Baukasten (Formular). */
/**
 * BSD-208: Dateien für die Files-&-Media-Property. `upload` legt die Datei in den Asset-Speicher der Shell und gibt
 * ihre ID zurück; `open` liefert eine anzeigbare URL (Blob) zu einer Asset-ID und versucht es weiter, solange `wanted` ja sagt.
 */
export interface FileHost {
  upload: (file: File) => Promise<string>;
  open: (assetID: string, wanted?: () => boolean) => Promise<string>;
  /** Sagt, was nicht ging, wenn das Feld dazu nicht (mehr) offen ist. */
  failed?: ((text: string) => void) | undefined;
}

/** Agent oder Squad, dem man eine Zeile geben kann: `value` ist der Personen-Wert (`agent:<id>`, `squad:<id>`). */
export interface Assignable { value: string; name: string; kind: "agent" | "squad" }
export const ShellSlots = createContext<{ renderForm?: ((p: FormRenderProps) => ReactNode) | undefined; /** Zeichnet das System die Liste (iPhone-App), beschreibt sie sich hierüber (layouts/SystemList.tsx). */ renderSystemList?: ((p: SystemListProps) => ReactNode) | undefined; /** Ebenso die Eigenschaften einer Zeile (layouts/SystemFields.tsx). */ renderSystemFields?: ((p: SystemFieldsProps) => ReactNode) | undefined; files?: FileHost | undefined; ai?: AutofillWriter | undefined; databases?: DatabaseSource | undefined; people?: (() => Promise<string[]>) | undefined; assignees?: (() => readonly Assignable[]) | undefined; relations?: RelationSource | undefined; mentions?: MentionHost | undefined; cellDrafts?: CellDrafts | undefined }>({});

/**
 * Der Text einer offenen Zelle steht erst beim Schließen in der Zeile (sonst spränge die sortierte Tabelle beim Tippen und
 * jede Pause wäre ein Schritt für Undo). Bis dahin merkt die Shell ihn sich hier, falls die App vorher endet;
 * `restoreCell` (logic/cellDraft.ts) trägt ihn beim nächsten Start ein. Text leer lassen heißt auch: merken.
 */
export interface CellDrafts {
  keep(rowID: string, propID: string, opened: string, text: string): void;
  drop(rowID: string, propID: string): void;
}

/**
 * Abnahme G-3: „@“ in einer Textzelle. Die Auswahl gehört der Shell (dieselbe wie in Kommentaren und im Editor);
 * `picker` zeichnet sie, solange sie offen ist, `href` gibt die Adresse eines Dings in der App (`based://…` → `#…`),
 * `undefined`, wenn es dort keine Heimat hat. Ohne Host bleibt „@“ ein Zeichen und die Zelle zeigt nur Text.
 */
export interface MentionHost {
  picker(p: { onPick: (ref: { type: string; id: string; title: string }) => void; onClose: () => void }): ReactNode;
  href(link: string): string | undefined;
}

/** BSD-216: andere Datenbanken des Workspaces (Dashboard-Quelle); `include` holt sie in den Store dieser Seite. */
export interface DatabaseSource {
  list(): Promise<{ id: string; title: string; path?: string }[]>;
  include(id: string): Promise<boolean>;
}

/**
 * BSD-666: Relationsziele, die der Store dieser Seite nicht ganz führt. Er hat von einer Ziel-Datenbank nur die
 * verknüpften Zeilen; der Picker fragt die Shell nach passenden Zeilen, die sie vorher in den Store holt.
 */
export interface RelationSource {
  /** Zeilen-IDs der Datenbank `databaseID`, deren Titel `query` enthält (ohne `exclude`), höchstens `limit`. */
  candidates(databaseID: string, query: string, limit: number, exclude: string[]): Promise<string[]>;
  /** Nur den Datenbank-Record (ohne Zeilen) holen, z. B. als neues Relationsziel. */
  includeTarget(databaseID: string): Promise<boolean>;
}

export function useDB(): DBContextValue {
  const c = useContext(DBContext);
  if (!c) throw new Error("DBContext fehlt");
  return c;
}

/** Version, die nur bei Änderungen dieser Datenbank (oder ihrer Relationsziele) steigt. */
export function useDatabaseVersion(store: WorkspaceStore, databaseID: string): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    setVersion((v) => v + 1);
    return watchDatabase(store, databaseID, () => setVersion((v) => v + 1));
  }, [store, databaseID]);
  return version;
}

export interface ContextOptions {
  excludeRows?: ReadonlySet<string> | undefined;
  readOnly?: boolean | undefined;
  scope?: FilterGroup | undefined;
  onOpenPage?: ((rowID: string) => void) | undefined;
  isAgentEdit?: ((row: Block) => boolean) | undefined;
  weekStart?: number | undefined;
  rowActions?: RowActions | undefined;
}

/**
 * Datenbanken eines Dashboards, die der Store dieser Seite noch nicht führt, von der Shell holen. Nach dem Neuladen
 * standen sie sonst als „gone“ da, obwohl es sie gibt (Astra, 27.12.2026, M218). `missing`: Kennungen, je Zeile eine.
 */
export function useIncluded(store: WorkspaceStore, missing: string): { state: "loading" | "failed" | "gone"; retry: () => void } {
  const { databases } = useContext(ShellSlots);
  const [done, setDone] = useState<{ missing: string; state: "failed" | "gone" }>();
  const [attempt, setAttempt] = useState(0);
  const include = databases?.include;
  useEffect(() => {
    if (!missing || !include) return;
    let live = true;
    void Promise.all(missing.split("\n").map(include)).then(
      // Gefunden: Die Datenbank kommt in den Store und zeichnet neu. Sonst gibt es wenigstens eine davon nicht mehr.
      () => { if (live) setDone({ missing, state: "gone" }); },
      () => { if (live) setDone({ missing, state: "failed" }); });
    return () => { live = false; };
  }, [store, missing, include, attempt]);
  return { state: !include ? "gone" : done?.missing === missing ? done.state : "loading", retry: () => { setDone(undefined); setAttempt((n) => n + 1); } };
}

/** Baut den Kontext für eine Datenbank; `undefined`, wenn es sie (noch) nicht gibt. */
export function useDatabaseContext(store: WorkspaceStore, databaseID: string, opts: ContextOptions): DBContextValue | undefined {
  const version = useDatabaseVersion(store, databaseID);
  const engine = useMemo(() => new QueryEngine(store, { excludeRows: opts.excludeRows }), [store, opts.excludeRows]);
  // Neu rechnen nur bei betroffenen Änderungen: der Memo der Engine wird pro Version einmal geleert.
  useMemo(() => engine.reset(), [engine, version]);
  const db = store.databases.get(databaseID);
  const { readOnly, onOpenPage, isAgentEdit, rowActions, scope } = opts;
  const weekStart = opts.weekStart !== undefined && opts.weekStart >= 0 && opts.weekStart <= 6 ? Math.floor(opts.weekStart) : weekStartForLocale();
  return useMemo(() => db && {
    store, engine, version, db, locked: readOnly === true || db.locked === true, readOnly: readOnly === true, onOpenPage, isAgentEdit: isAgentEdit ?? defaultIsAgentEdit, weekStart, rowActions, scope,
  }, [store, engine, version, db, readOnly, onOpenPage, isAgentEdit, weekStart, rowActions, scope]);
}

/**
 * BSD-255: Die Datenbank steht inline in einer Seite – ohne eigenen senkrechten Scroller, Zeilen begrenzt mit
 * „Load more“ (wie Notion). `null` = ganze Seite oder Peek.
 */
export const InlineView = createContext<{ pageSize: number } | null>(null);
/** Handy: Listenzeilen mit den wichtigsten Feldern unter dem Namen statt daneben. */
export const PhoneRows = createContext(false);
/** Zeilen je Seite einer Inline-Tabelle (Notions Standard „Load limit“ für Inline-Datenbanken liegt bei 10–25). */
export const INLINE_PAGE_SIZE = 25;
