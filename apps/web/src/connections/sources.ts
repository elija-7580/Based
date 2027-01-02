// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindungen (Elija 11.12.2026: eine Seite für alles, was Based mit der Außenwelt verbindet): Kalender, Mail-Konten,
// Werkzeuge für Agenten (MCP) und KI-Anbieter. Jeder Bereich meldet hier eine Quelle an und muss die Seite nicht
// anfassen:
//
//   registerConnectionSource({ id: "mail", subscribe, getVersion, items, offers });
//
// `items()` sind die bestehenden Verbindungen, `offers()` das, was sich hinzufügen lässt. Die Seite
// (ConnectionsScreen.tsx) zeichnet Liste, Suche, Zustand und die Dialoghülle; Formulare bringt die Quelle mit.
import type { ComponentType } from "react";
import type { IconName } from "../icons.js";
import { listingRank, listOffer } from "./providers.js";

/** Die drei Abschnitte der Seite. */
export type ConnectionGroup = "accounts" | "tools" | "models";

/** Was eine Verbindung verbindet (Abnahme K2, 22.12.2026): danach filtert der Marktplatz, und so heißen die Einträge. */
export type ConnectionPart = "mail" | "calendar" | "contacts" | "files" | "tools" | "models";

/**
 * connected = läuft; paused = vom Nutzer angehalten; reconnect = war eingerichtet und geht nicht mehr (Token
 * abgelaufen, Adresse falsch, Schlüssel fehlt); connecting = wird gerade aufgebaut; unavailable = geht auf diesem
 * Gerät nicht (z. B. lokaler Befehl im Browser).
 */
export type ConnectionState = "configured" | "connected" | "paused" | "reconnect" | "connecting" | "unavailable";

export interface ConnectionAction {
  id: string;
  label: string;
  /** `signal` bricht ab, was auf den Menschen wartet (nur mit `waits`). */
  run(signal?: AbortSignal): Promise<void> | void;
  /** Wartet auf eine Anmeldung im Browser: die Zeile zeigt so lange „Cancel“. */
  waits?: boolean;
  /** Lässt sich nicht zurücknehmen: die Seite fragt vorher nach. */
  danger?: boolean;
  /** Text der Rückfrage (nur mit `danger`). */
  confirm?: string;
  /** Anfang der Frage, wenn vor dem Namen mehr stehen muss als im Menü: „Enable sync for“ → „Enable sync for iCloud?“. */
  confirmTitle?: string;
}

export interface ConnectionItem {
  /** Eindeutig über alle Quellen (z. B. „calendar:<id>“). */
  id: string;
  /** Verified built-in offer used to display the provider logo. */
  offerID?: string;
  /** Zusammengelegte Zeile (Mail und Kalender eines Kontos): die Angebote aller Teile, für „schon verbunden“ im Marktplatz. */
  offerIDs?: readonly string[];
  group: ConnectionGroup;
  name: string;
  /** Zweite Zeile: wo die Verbindung hinführt („calendar.google.com“). Nie ein Geheimnis. */
  detail?: string;
  icon: IconName;
  state: ConnectionState;
  /** Genauer als der Zustand („2 tools“, „Not connected: 401“). */
  stateText?: string;
  /** Abweichung an einer Verbindung, die sonst läuft („Review deletions in People“): bleibt sichtbar, der Rest steht im Tooltip. */
  notice?: string;
  actions: ConnectionAction[];
  /** Login des Kontos, klein geschrieben: Zeilen mit demselben Login (Mail und Kalender) zeigt die Seite als eine. */
  account?: string;
  /** Inhalt des Dialogs „Edit …“ (z. B. neues Token); fehlt er, gibt es den Menüeintrag nicht. */
  Edit?: ComponentType<{ onDone(message?: string): void }>;
  /** Zusammengelegte Zeile: was sie alles verbindet. Die geführte Einrichtung zeigt sie in jedem dieser Schritte. */
  serves?: readonly ConnectionPart[];
  /** Status of each service stays available after combining the two account rows. */
  serviceStates?: { mail: ConnectionState; calendar: ConnectionState };
  calendarRead?: { detail: string; empty: boolean };
  /** Gestört ist der Teil, den man in „Edit“ behebt (neues Passwort), nicht der mit der Aktion „reconnect“. */
  fixInEdit?: boolean;
  /** Ein Teil des Kontos fehlt noch und lässt sich in „Edit“ verbinden: Beschriftung des Knopfs („Connect calendar“). */
  finishInEdit?: string;
  /** Optional dedicated form for the missing service, independent of Edit. */
  Finish?: ComponentType<{ onDone(message?: string): void }>;
}

export interface ConnectionOffer {
  id: string;
  group: ConnectionGroup;
  name: string;
  /** Ein Satz, wofür die Verbindung da ist. */
  purpose: string;
  icon: IconName;
  /** Wonach man außer dem Namen sucht. */
  keywords?: readonly string[];
  /** Abschnitt im Marktplatz (sonst der Titel der Gruppe). */
  category?: string;
  /** Was die KI dort darf. */
  access?: "read" | "write";
  /** Wie man sich verbindet, kurz („Sign in with Google“, „Access token“). */
  how?: string;
  /** Anbieter mit mehreren Einträgen (`google`, `icloud` …, ./providers.ts): der Marktplatz zeigt sie als eine Gruppe. */
  provider?: string;
  /** Was dieser Eintrag verbindet (Mail, Kalender, Kontakte …). */
  connects?: readonly ConnectionPart[];
  /** Wo die Verbindung danach wirkt („Mail“, „Calendar and Home“). */
  worksIn?: string;
  /** Teil eines Sammelangebots mit dieser Kennung: die Liste „All connections“ zeigt nur das Sammelangebot. */
  bundle?: string;
  /** Inhalt des Dialogs „Add …“. `onDone` schließt ihn und zeigt die Meldung, `onCancel` führt zur Auswahl zurück. `id`: die Zeile, die dabei entstanden ist. */
  Form: ComponentType<{ onDone(message?: string, id?: string): void; onCancel(): void }>;
}

export interface ConnectionSource {
  id: string;
  subscribe(fn: () => void): () => void;
  /** Ändert sich mit jedem neuen Stand (für useSyncExternalStore). */
  getVersion(): number;
  items(): ConnectionItem[];
  offers(): ConnectionOffer[];
  /** Warum die Verbindungen dieser Quelle gerade nicht zu lesen sind (Server antwortet nicht); sonst heißt leer „keine“. */
  problem?(): string | undefined;
  /** Was sich gerade nicht nachsehen lässt („Address books“): die Seite sagt es, auch wenn es keine Zeile dazu gibt. */
  unreachable?(): string | undefined;
  /** Beim Öffnen der Seite: Stand auffrischen (Kalender neu holen, Server prüfen). */
  refresh?(): void;
}

const sources = new Map<string, ConnectionSource>();
const listeners = new Set<() => void>();
const unsubscribe = new Map<string, () => void>();
let version = 0;

const changed = () => {
  version++;
  for (const fn of listeners) fn();
};

/** Quelle anmelden (dieselbe ID ersetzt die alte); die Rückgabe meldet sie wieder ab. */
export function registerConnectionSource(source: ConnectionSource): () => void {
  unsubscribe.get(source.id)?.();
  sources.set(source.id, source);
  unsubscribe.set(source.id, source.subscribe(changed));
  changed();
  return () => {
    if (sources.get(source.id) !== source) return;
    unsubscribe.get(source.id)?.();
    unsubscribe.delete(source.id);
    sources.delete(source.id);
    changed();
  };
}

/** Alle Quellen als ein Abo: ändert sich eine, ändert sich die Version. */
export const connectionSources = {
  subscribe: (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  getVersion: (): number => version,
  list: (): ConnectionSource[] => [...sources.values()],
  items: (): ConnectionItem[] => [...sources.values()].flatMap((s) => safe(() => s.items())),
  /** Der erste Grund, aus dem ein Teil der Liste fehlt. */
  problem: (): string | undefined => [...sources.values()].flatMap((s) => safe(() => { const p = s.problem?.(); return p ? [p] : []; }))[0],
  /**
   * Jedes Angebot so benannt und einsortiert, wie ./providers.ts es für alle festlegt (eine Regel, nicht je Quelle):
   * dieselbe Reihenfolge im Marktplatz und in der geführten Einrichtung. Was die Regel nicht kennt, behält seinen Platz.
   */
  offers: (): ConnectionOffer[] => [...sources.values()].flatMap((s) => safe(() => s.offers())).map(listOffer)
    .sort((a, b) => listingRank(a.id) - listingRank(b.id)),
  /** Was gerade nicht zu erreichen ist, je Quelle ein Name. */
  unreachable: (): string[] => [...sources.values()].flatMap((s) => safe(() => { const what = s.unreachable?.(); return what ? [what] : []; })),
  refresh: (): void => { for (const s of sources.values()) safe(() => { s.refresh?.(); return []; }); },
};

/** Eine kaputte Quelle nimmt die Seite nicht mit. */
function safe<T>(f: () => T[]): T[] {
  try {
    return f();
  } catch {
    return [];
  }
}
