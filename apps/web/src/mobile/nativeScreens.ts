// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die iPhone-App zeichnet SwiftUI, Schirm für Schirm (Elijá, 25.12.2026: „Die gesamte iPhone App gehört in Swift ui
// gebaut“): Home, Inbox mit Freigaben, Fragen, Suche und die Listen der Datenbanken samt Tasks. Daten und Regeln bleiben hier: Ein Bereich beschreibt, was zu sehen ist (`useNativePart`), die Hülle
// zeichnet es (apps/mobile/ios/App/Screens) und meldet, was angetippt wurde. Es gibt nichts zweimal zu entscheiden,
// weder wer eine Mail bekommt noch was eine Suche findet. Im Browser am Handy bleibt alles gezeichnet wie bisher.
// Regeln: docs/design/elements.md, „In SwiftUI“.
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { PAGE_TONES, pageTone, type PageTone } from "../home/pageTone.js";
import { useEffect, useEffectEvent, useMemo } from "react";
import { isEmojiIcon, type PeerCaret } from "@based/editor";
import type { SystemCell, SystemColumn, SystemField, SystemListProps } from "@based/database-ui";
import type { MailLine } from "./mailText.js";
import type { NativeForm } from "./nativeForm.js";
import type { NativeChart, NativeDashboard, NativeMap, NativeQuestions } from "./nativeViews.js";
import type { PanelView } from "./nativeMirror.js";
import type { NativeStart } from "./nativeStart.js";
import type { NativeBoardModel } from "./NativeBoard.js";
import type { CircleState } from "@based/ui";
import type { IconName } from "../icons.js";
import { phoneGestures } from "../phone/phonePrefs.js";
import { barsPort } from "./nativeBars.js";
import { afterTick, settleTicks, TICK_MS } from "./nativeTicks.js";
import { systemSymbol } from "./systemSymbols.js";

/** Was vor einer Zeile steht: Zeichen von iOS, Emoji der Seite, Anfangsbuchstabe, Stand oder ein Kreis zum Abhaken. */
export type NativeLead = { symbol: string; /** Farbe der Kachel dahinter: die der Seite auf Home oder ihrer Gruppe. */ tone?: PageTone } | { emoji: string; tone?: PageTone } | { letter: string; /** Arbeitet gerade. */ state?: CircleState } | { state: CircleState; /** Erledigt: durchgestrichen. */ on?: true } | { /** Wie weit ein Projekt ist, 0 bis 1. */ part: number } | { check: true; on?: true };
/** Aktion einer Zeile. Mit `edge` liegt sie auch auf der Wischgeste, `leaves`: die Zeile verschwindet danach. */
export interface NativeAction {
  id: string; label: string; symbol?: string; danger?: true; edge?: "leading" | "trailing"; leaves?: true;
  /** Legt nur beiseite und entscheidet nichts: auf der Wischgeste grau statt blau. */ quiet?: true;
  /** Untermenü; die Wahl kommt als Wert zurück. */
  choices?: NativeChoice[];
  /** Fragt nach einem Tag („2026-12-25“, leer: keiner gesetzt); zurück kommt der neue, leer löscht ihn. */
  day?: string;
}
export interface NativeChoice { id: string; label: string; on?: boolean; symbol?: string; /** Gerade nicht zu haben. */ disabled?: true; /** Werkzeug mit wenigen Antworten: Sie stehen gleich im Menü, die Wahl kommt als Wert zurück. */ choices?: NativeChoice[]; /** Mehrere davon können an sein, das Menü bleibt dabei offen. */ many?: true }
export interface NativeEmpty { title: string; text: string; symbol?: string; /** Weg heraus, meldet `clear`. */ button?: string }
export interface NativeRow {
  id: string; title: string; detail?: string; end?: string; tone?: "danger" | "needs"; lead?: NativeLead; unread?: true; /** Name einer Karte, die für sich steht. */ strong?: true;
  actions?: NativeAction[];
  /** Karte einer Galerie: Bild (kommt über `image`), Anfang des Textes, Zeichen oder Farbe. */
  cover?: { image: string } | { text: string } | { emoji: string } | { color: string };
  /** Zeitleiste: erster und letzter Tag. */
  span?: [from: number, to: number];
  /** Termin: Ende neben dem Beginn (`end`), Farbe seines Kalenders, Überschneidung, keine belegte Zeit. */
  until?: string; tint?: NativeTint; clash?: true; free?: true;
  /** Tabelle: was in den Spalten nach dem Namen steht. */
  cells?: SystemCell[];
  /** Nur zu lesen (Schritt eines Plans in „Ask Based“): Text statt Taste. */ plain?: true;
  /** Eine Frage unter „Needs you“: zu welchem Projekt sie gehört. Einzeln gezeigt steht es über ihr. */
  project?: string;
  /** Adresse draußen: iOS öffnet sie selbst, das Web hätte dafür keinen Klick. */
  link?: string;
  /** Dritte Zeile (Anfang einer Mail) und kleine Zeichen von iOS hinter dem Titel. */
  preview?: string; marks?: string[];
  /** Sein Platz im Raster des Tages: Minuten von und bis, Spalte und wie viele Spalten sich die Breite teilen. */
  spot?: [from: number, to: number, column: number, columns: number]; /** Lässt sich ziehen. */ moves?: true;
}
/** Weiche Farben einer Karte ohne Bild: die Tische des Einstiegs (`desk-*`). Dieselbe Kennung bekommt immer dieselbe. */
export const NATIVE_TONES = PAGE_TONES;
export const nativeTone = pageTone;
/** Farben der Kalender, dieselbe Reihe wie `data-calendar` in calendar/planner.css. */
export const NATIVE_TINTS = ["blue", "green", "purple", "orange", "pink"] as const;
export type NativeTint = typeof NATIVE_TINTS[number];
export interface NativeSection { id: string; title?: string; /** Karten zum Schieben statt Zeilen, zwei Kacheln nebeneinander, oder runde Gesichter in einer Reihe. */ cards?: true; tiles?: true; faces?: true; /** Gruppe einer Liste: ihr Stand, wie viele Zeilen sie hat, und ob sie aufgeklappt ist. */ state?: CircleState; count?: number; open?: boolean; rows: NativeRow[] }
/** Bahn eines Boards. Ihre Spalten tragen die Kennung der Zelle; `add`, `move` und `more` nehmen sie statt der Gruppe. */
export interface NativeLane { id: string; title: string; state?: CircleState; count: number; open: boolean; sections: NativeSection[] }
export interface NativeField { label: string; value: string }
export interface NativeApproval {
  /** Wechselt sie, liest man etwas Neues: Die Knöpfe warten dann wieder einen Augenblick. */
  key: string; who: string; action: string; title: string; fields: NativeField[]; body?: string; details: NativeField[]; note?: string;
  busy: boolean; checked: boolean; error?: string; decide: boolean; /** Diese Art künftig ohne Frage erlauben. */ always?: true; open?: string;
  /** Eben hat sich etwas geändert: Einen Augenblick lang nimmt auch „Deny“ nichts an. */ hold?: true;
  /** Erlauben löscht endgültig: Der Knopf ist nicht blau und heißt auch so. */ forever?: true;
}
/** Rückfragen eines Agenten unter seiner Antwort (NativeChatRequests.tsx). */
export interface NativeAsked {
  /** Die Antwort im Verlauf. */ id: string; /** Hier ist gerade nichts zu entscheiden, und warum. */ line?: string;
  outcomes: { id: string; state: CircleState; label: string; text: string; reason?: string }[];
  /** Seiten für den Papierkorb, zusammen zu entscheiden. `key`: die angehakten in den Fassungen, die dastehen. Mit `all` fehlen noch welche: erst zeigen, dann entscheiden. */
  pages?: { key: string; title: string; text: string; rows: { id: string; page: string; title: string; detail?: string; on: boolean }[]; all?: string; allow: string; deny: string; status?: string; missed?: string; busy?: true; off?: true };
  asks: NativeApproval[]; more?: string; error?: string;
  /** So viele sind hier zu entscheiden, zugeklappte mitgezählt: Kommt eine dazu, rückt der Verlauf nach, beim Aufklappen nicht. */ waits?: number;
}
export interface NativeButton { id: string; label: string; primary?: true; quiet?: true; symbol?: string; disabled?: true }
/** Hinweis mit eigenen Knöpfen: über einer Liste, an einer Unterhaltung oder an einer Nachricht. */
export interface NativeNote { id: string; title?: string; lines: string[]; symbol?: string; danger?: true; /** Was vor der Antwort auffallen muss. */ warn?: string; buttons: NativeButton[] }
export interface NativeMailFile { id: string; name: string; size: string; symbol: string; /** Bild, das gleich im Text steht. */ image?: true }
/** Eine Nachricht. Zugeklappt nur ihr Kopf. `html` wechselt mit dem Dokument, das `document` dazu liefert. */
export interface NativeMessage {
  id: string; who: string; letter: string; address: string; time: string; snippet: string; open: boolean;
  when?: string; to?: string; text?: string; quoted?: string; html?: string; notes?: NativeNote[]; details?: NativeField[]; files?: NativeMailFile[]; tools?: NativeChoice[];
  /** Die Mail bringt eigene Farben mit und steht deshalb auf hellem Papier. */ paper?: true;
}
/** Ein Stück einer Antwort. `text` ist Markdown innerhalb der Zeile (fett, kursiv, Code, Links). */
export type NativeBlock = { kind: "text" | "quote" | "code"; text: string } | { kind: "heading"; text: string; level: number }
  | { kind: "item"; text: string; mark: string; depth: number; /** Geht nach einem Bild weiter: ohne Zeichen davor. */ rest?: true } | { kind: "row"; cells: string[]; head?: true }
  /** Ein Bild und sein Name. Mit `host` liegt es anderswo und wird erst nach einem Tipp geladen, sonst kommt es über `image`. */
  | { kind: "image"; src: string; text: string; host?: string };

/** Ein Schritt eines Agenten: was er tat, woran, und was daraus wurde. */
export interface NativeStep {
  id: string; label: string; state: CircleState; target?: string; count?: number; failed?: string; items?: string[]; output?: string; /** Von der Ausgabe fehlt das Ende; `whole` holt sie ganz. */ cut?: true; /** Der Schritt legte eine Seite an. */ open?: true;
  undo?: "ready" | "busy"; note?: string;
}
/** Ein Stück einer Antwort, in ihrer Reihenfolge. */
export interface NativePiece { id: string; blocks?: NativeBlock[]; steps?: NativeStep[]; thought?: NativeBlock[]; artifact?: { title: string; detail: string; symbol: string } }
/** Eine Nachricht im Chat: die eigene, eine Antwort oder die Marke, ab der nur noch die Zusammenfassung gilt. */
export interface NativeTurn {
  id: string; kind: "ask" | "answer" | "mark"; /** Eigene Nachricht; Erwähnungen sind Links. */ runs?: { t: string; link?: string }[]; tag?: string; about?: string; label?: string;
  pieces?: NativePiece[]; version?: { at: number; count: number; label?: string };
  /** Eine Zeile über der Antwort. `since`: läuft seit (Millisekunden), `open`: Einzelheiten sind aufgeklappt; fehlt es, gibt es keine. */
  activity?: { label: string; live?: true; needs?: true; count?: string; since?: number; open?: boolean };
  meta?: string; lines?: string[]; notes?: NativeNote[]; tools?: NativeChoice[];
}
/**
 * Das Netz des Graphen mit fertigen Plätzen, einmal je Bild geschickt. Spalten statt Objekte: 20.000 Seiten sind so eine
 * Nachricht von wenigen hundert Kilobyte. Die Reihenfolge ist die der Beschriftung, das Wichtigste zuerst.
 */
export interface GraphNet {
  rev: number; ids: string[]; titles: string[]; /** 0 Zeile, 1 Seite, 2 oberste Ebene. */ kinds: number[]; /** Radius bei Zoom 1. */ sizes: number[]; /** So viele Unterseiten sind darin zusammengefasst. */ more: number[];
  /** x und y abwechselnd. */ at: number[]; /** Je zwei Plätze in der Reihe der Knoten. */ links: number[];
  /** Plätze der Datenbanken. Gezeichnet werden sie wie Seiten, vorgelesen als das, was sie sind. */ databases?: number[];
}
/** Was sich im Verlauf geändert hat. Eine laufende Antwort schickt so nur sich selbst, nie das ganze Gespräch. */
export interface TurnsPatch { page: string; chat: string; order: string[]; set: NativeTurn[] }

export interface NativeParts {
  home: { title: string; date: string; sections: NativeSection[]; note?: string };
  /** Freigabe auf Home und was sonst noch wartet. */
  approval: NativeApproval;
  waiting: { rows: NativeRow[] };
  inbox: { title: string; views: { id: string; label: string }[]; view: string; filters?: { id: string; label: string }[]; filter?: string; sections: NativeSection[]; empty?: { title: string; text: string } };
  /** Freigabe einer Nachricht im Eingang, als Blatt. */
  request: NativeApproval;
  ask: {
    /** Welcher Auftrag in welchem Stand dasteht. Ein Knopf bringt es zurück: Ein „Go ahead“ für den vorigen gilt nicht dem nächsten. */ key: string;
    title: string; placeholder: string; ideas: NativeRow[]; about?: { title: string; on: boolean }; suggest: NativeRow[];
    /** Wechselt `rev`, übernimmt das Feld diesen Text. `over`: was es dafür ersetzt; steht dort anderes, ist es neuer (nativeDraft.ts). */
    draft: { text: string; rev: number; over?: string[] }; status?: { state: CircleState; text: string }; steps: NativeRow[]; lines: string[]; answer: NativeBlock[]; buttons: NativeButton[]; sources: NativeRow[];
    /** „+“ am Feld: Skill, Projekt, Modell. */ menu?: NativeChoice[]; /** Was davon für diese Frage gilt; ein Tipp nimmt es weg. */ chips?: NativeChoice[];
    notice?: { text: string; button?: string }; error?: string; writable: boolean; sending: boolean; working: boolean;
  };
  search: { sections: NativeSection[]; chips: { id: string; label: string; on: boolean }[]; status?: string; empty?: { title: string; text: string }; retry?: true };
  /** Liste einer Datenbank, auch Tasks (NativeList.tsx). `page` sagt, welche: Jede hat in der Hülle ihren eigenen Schirm. */
  list: {
    page: string; /** Was die Auswahl neben dem Titel wählt, sonst das Projekt. */ scopeLabel?: string; scopeSymbol?: string; notes?: NativeNote[]; /** Fehlt sie, stehen die Zeilen untereinander. */ layout?: "board" | "gallery" | "calendar" | "timeline" | "chart" | "map" | "form" | "dashboard" | "table"; title: string; /** Ein Tipp auf den Titel meldet `rename` (Android). */ renames?: true; detail?: string; icon?: string; tabs?: NativeChoice[]; tab?: string; scopes?: NativeChoice[]; scope?: string;
    views: NativeChoice[]; tools: NativeChoice[]; sections: NativeSection[]; /** Die Zeilen folgen dem Suchfeld. */ searching?: true; more?: true; sortable?: true;
    /** Wechselt `rev`, öffnet sich das Feld für eine neue Zeile. */
    create?: { label: string; rev: number }; note?: { text: string; button: string; /** Welche Änderung sie zurücknimmt; Android schickt sie mit dem Tipp zurück. */ id?: number }; empty?: NativeEmpty;
    /** Kalender: Die erste Gruppe gehört zu `day`; `marks` zählt je Tag. Tage zählen seit 1970, der Monat meldet sich mit `month`. */
    month?: { day: number; today: number; weekStart: number; marks: Record<number, number> };
    /** Board mit Bahnen (`sections` sind dann nur die Köpfe der Spalten) und Tabelle (die erste Spalte ist der Name, `cell` schaltet ein Kästchen). */
    lanes?: NativeLane[]; columns?: SystemColumn[];
    axis?: SystemListProps["axis"]; cards?: SystemListProps["cards"];
    /** Je Darstellung eines davon (nativeViews.ts). */
    chart?: NativeChart; map?: NativeMap; form?: NativeQuestions; dashboard?: NativeDashboard;
    /** Auswahl mehrerer Zeilen. Solange es da ist, wählt ein Tipp (`pick`), unten steht, was mit den gewählten geht (`picked`); `all` und `done` melden `pickAll` und `pickDone`. */
    picks?: { ids: string[]; title: string; all?: string; done: string; buttons: NativeAction[] };
  };
  /** Seite mit Text (NativePage.tsx). Der Text selbst kommt als `PagePatch` (pageText.ts), hier steht, was um ihn herum steht. */
  page: {
    page: string; title: string; icon?: string; /** Bild als Zeichen und als Cover: die Hülle holt es über `image`. */ iconImage?: string; detail?: string; cover?: string; readOnly?: true; links: NativeRow[]; linksTitle?: string;
    /** Wechselt `rev`, geht die Schreibmarke dorthin. */
    focus?: { at: "title" | "end"; rev: number }; /** Wechselt es, öffnet sich die Suche von iOS in der Seite. */ find?: number;
    /** Zwischen Titel und Text: Papierkorb, Sperre, Import, geteilt. Ein Knopf meldet `note`. */ notes?: NativeNote[]; /** Der Text kam nicht an; `again` versucht es noch einmal. */ stuck?: true;
  };
  /** Schreibmarken der anderen auf dieser Seite, nur solange sie live ist (NativePage.tsx). Die Hülle meldet die eigene mit `caret`. */
  peers: { page: string; peers: PeerCaret[] };
  /** Datenbankzeile als Seite (NativeFields.tsx): Eigenschaften über dem Text, darunter Unteraufgaben, Verbundenes und Verlauf. */
  fields: { page: string; fields: NativeProperty[]; /** Die Datenbank war nicht zu laden; `retry` versucht es noch einmal. */ failed?: string };
  /** Zeile der Datenbank „Runs“: der Weg zum Lauf. */
  run: { page: string; row: NativeRow };
  subtasks: { page: string; rows: NativeRow[]; done: number; /** Es lassen sich neue anlegen. */ create?: true };
  /** Issue auf GitHub, das eine Zeile spiegelt (tasks/TaskGithub.tsx): es selbst und seine Pull Requests, Labels, was sich von hier tun lässt. */
  github: { page: string; rows: NativeRow[]; labels?: string[]; /** Leise Sätze: kein Pull Request, nur zu lesen. */ hints?: string[]; /** Was gerade geschehen ist. */ note?: string; tools: NativeChoice[] };
  connected: { page: string; sections: NativeSection[]; tools: NativeChoice[]; note?: { text: string; button?: string } };
  /** Kalender (NativeCalendar.tsx). Tage zählen seit 1970, Uhrzeiten in Minuten. */
  calendar: {
    title: string; layout: "day" | "days" | "month" | "list"; views: NativeChoice[]; tools: NativeChoice[];
    day: number; /** Tage, die geladen sind: der erste und der nach dem letzten. Außerhalb heißt „nichts da“ nicht „frei“. */ range?: [from: number, to: number]; today: number; weekStart: number; /** So viele Tage stehen nebeneinander. */ columns: number;
    /** Höhe einer Stunde (1 = normal), Arbeitszeit in Stunden, und die Minute, bei der sich der Tag öffnet. */
    zoom: number; work?: [from: number, to: number]; open: number;
    /** `whole`: ganztägig und fällig. Tage ohne Eintrag sind leer. */
    days: { day: number; label: string; whole: NativeRow[]; rows: NativeRow[] }[]; marks: Record<number, number>;
    searching?: true; more?: true; create?: true; note?: { text: string; button: string }; empty?: NativeEmpty;
  };
  /** Eine Unterhaltung in Mail (NativeMail.tsx). Was mit ihr verbunden ist, kommt als `connected`. */
  thread: { page: string; title: string; /** Unter dieser Kennung kommt `connected`. */ links?: string; loading?: true; error?: string; notes: NativeNote[]; messages: NativeMessage[]; buttons: NativeButton[] };
  /** Schreiben (NativeCompose.tsx). Betreff und Text gelten beim Öffnen und wenn `id` wechselt; danach schreibt das Blatt sie. */
  compose: {
    id: string; title: string; from?: { value: string; choices: NativeChoice[] }; to: NativeChoice[]; cc: NativeChoice[]; bcc: NativeChoice[]; copies: boolean;
    subject: string; text: string; /** Der eigene Text als Zeilen (MailField.swift); meldet `body`. `rev` wechselt nur, wenn das Web ihn selbst ändert. */ body?: { lines: MailLine[]; rev: number };
    /** Vorschläge für „@“. */ suggest?: { rows: NativeRow[]; note?: string }; quoted?: string; focus: "to" | "text"; files: NativeMailFile[]; originals?: { title: string; choices: NativeChoice[] }; weight?: string;
    signature?: { on: boolean; text: string }; signatures?: { value: string; choices: NativeChoice[] };
    delivery?: { value: string; choices: NativeChoice[]; day?: string; time?: string; note?: string }; after?: { value: string; choices: NativeChoice[]; note?: string };
    problems: { to?: string; cc?: string; bcc?: string }; error?: string; busy?: true; dirty?: true; /** Wird gesichert, sobald die Dateien gelesen sind. */ saves?: true; send: string;
  };
  /** Gespräch mit Based (NativeChat.tsx). Der Verlauf selbst kommt als `TurnsPatch`, hier steht, was um ihn herum steht. */
  chat: {
    page: string; title: string; loading?: true; empty?: NativeEmpty; error?: string; /** Über dem Verlauf, was sonst nirgends steht (Herkunft eines Gesprächs aus Claude Code). */ detail?: string;
    notes: NativeNote[]; queue: { id: string; text: string }[]; approval?: NativeApproval; /** Führt zu einer Nachricht, wenn `rev` wechselt. */ focus?: { at: string; rev: number };
    /** Fehlt es, lässt sich hier nur lesen. */
    field?: { placeholder: string; /** Gehört zu diesem Chat: Wechselt er oder `rev`, übernimmt das Feld den Text. */ draft: { id: string; text: string; rev: number; over?: string[] }; suggest: NativeRow[]; chips: NativeChoice[]; menu: NativeChoice[]; context?: { part: number; label: string; detail: string }; model?: string; /** Logo des Anbieters vor dem Modell. */ logo?: string; running?: true; send: boolean; write: boolean };
  };
  /** Was unter Antworten dieses Gesprächs auf ein Ja wartet oder beantwortet ist. */
  asked: { page: string; chat: string; turns: NativeAsked[] };
  /** Blatt mit Feldern (nativeForm.ts): Termin, Einstellungen eines Bereichs, Freigeben. */
  form: NativeForm;
  /** Jeder Bereich ohne eigenen Schirm, abgelesen von seinen Bausteinen (nativeMirror.ts). */
  panel: PanelView & { page: string; title: string };
  /** Graph (NativeGraph.tsx). Knoten, Plätze und Verbindungen kommen getrennt als `GraphNet`, hier steht, was sich beim Tippen ändert. */
  graph: {
    /** Je Besuch eine andere Zahl: Die Hülle fängt mit ihrem Suchfeld von vorn an. */ visit: number;
    title: string; /** Wie viel zu sehen ist; `brief`, wo der ganze Satz nicht hinpasst. */ detail?: string; brief?: string; tabs?: NativeChoice[]; tab?: string; views: NativeChoice[]; tools: NativeChoice[];
    /** Das neue Bild wird noch geordnet; das alte bleibt so lange stehen. */ waits?: string; /** Was die Übersicht weglässt. */ hint?: string; /** Nur die Umgebung einer Seite. */ around?: { /** Die Seite in der Mitte. */ id: string; text: string; button: string };
    selected?: { id: string; title: string; lead: NativeLead; detail: string; facts: string; links: NativeRow[]; /** Weitere, die nicht in der Reihe stehen. */ more?: string; buttons: NativeButton[] };
    /** `marks`: Plätze der Treffer in dem Netz mit dieser `rev`. */
    search?: { words: string; text: string; rows: NativeRow[]; marks: { rev: number; at: number[] } };
    /** Steigt die Zahl, passt sich die Ansicht ein; mit `focus` rückt ein Knoten in die Mitte, sobald er da ist. */
    fit: number; focus?: { id: string; rev: number }; empty?: NativeEmpty;
  };
  /** Der erste Start und die Tour (nativeStart.ts), über allem anderen. */
  start: NativeStart;
  talk: { page: string; items: NativePost[]; quick: NativeChoice[]; /** Darf man schreiben? */ writable?: true; assign?: true; busy?: true; error?: string; focus?: string };
  /** Whiteboard-Seite (NativeBoard.tsx). Was auf der Fläche liegt, kommt als `objects` in Stücken (boardFeed.ts). */
  board: NativeBoardModel;
  /** Die Seite eines Artefakts (ArtifactFrame.tsx): wo sie liegt, in Punkten des Fensters. `shown`: Sie steht und hat etwas zu zeigen. */
  frame: { id: string; shown: boolean; x: number; y: number; width: number; height: number; look?: string };
}
/** Eine Eigenschaft: ein SystemField (packages/database-ui) mit Zeichen und Tastatur. */
export type NativeProperty = Omit<SystemField, "type"> & { symbol: string; keys?: "number" | "url" | "email" | "phone" };
/** Kommentar oder Lauf im Verlauf einer Aufgabe. */
export type NativePost = { id: string; who: string; when: string } & ({ text: NativeBlock[]; /** Klartext zum Ändern; nur an eigenen. */ source?: string } | { state: CircleState; line: string });
export type NativePart = keyof NativeParts;
export type NativeHandlers = Record<string, (...values: never[]) => unknown>;

type Shell = Window & { basedShell?: { screens?: boolean }; basedScreens?: { act(part: string, name: string, ...values: unknown[]): unknown; /** Wie `act`, aber nur, solange der Teil noch von dort ist (`nativeSeat`). `null`: Es kam nicht an. */ from(part: string, seat: string, name: string, ...values: unknown[]): unknown } };

/** Kann diese Hülle Schirme, Anmeldung und Druck selbst? Steht fest, bevor die Seite lädt. */
export const nativeShell = (): boolean => (window as Shell).basedShell?.screens === true && barsPort() !== undefined;
/** Zeichnet sie die Schirme gerade? Nur im Handy-Layout: Am iPad gibt es keine Leisten und damit keinen Platz für sie, dort zeigt Based seine eigenen. */
export const nativeScreens = (): boolean => nativeShell() && (window.matchMedia?.(PHONE_LAYOUT_QUERY).matches ?? true);

/** Kommt vor jedem Tipp: Die Fläche hält fest, wie sie aussieht (phone/pageSlide.ts), denn einen Klick gibt es hier nicht. */
export const NATIVE_TAP = "based:native-tap";
/** Holt nur etwas ab oder meldet Getipptes: Davon öffnet sich nichts, also braucht es auch kein Abbild. */
const STAYS = new Set(["refresh", "query", "search", "find", "type", "typed", "text", "title", "edit", "image", "document", "lines", "body", "net", "caret"]);

/** Haken selbst und was an einer Zeile geschieht: Der nächste Haken drängt den vorigen nicht, und ein Wischen entscheidet `tickRow`. */
const TICKS = new Set(["check", "action"]);

/**
 * Wessen Platz ein Teil einnimmt (`seat`): welche Liste in welcher Ansicht, welches Formular, welcher Schritt, welches Gespräch. Es geht mit dem Teil hinaus und kommt
 * mit dem Tipp zurück, denn ein Tipp braucht seine Zeit: Steht bis dahin eine andere Liste da, gilt er nicht ihr.
 */
export function nativeSeat(part: NativePart, model: unknown): string | undefined {
  const m = model as { page?: string; id?: string; at?: string; visit?: number; scope?: string; views?: { id: string; on?: boolean }[]; field?: { draft: { id: string } } };
  switch (part) {
    // Dasselbe Postfach gibt es in jedem Konto.
    case "list": return `${m.page}\n${m.views?.find((v) => v.on)?.id ?? ""}${m.page === "mail" && m.scope ? "\n" + m.scope : ""}`;
    case "form": case "compose": return m.id;
    case "start": return m.at;
    case "graph": return String(m.visit);
    case "chat": return m.field?.draft.id ?? m.page;
    default: return m.page;
  }
}

const parts = new Map<NativePart, { sent: string; on: NativeHandlers; owner: object; seat: string | undefined; /** Der Platz, dem `on` in diesem Augenblick gilt: `seat` folgt erst nach dem Zeichnen. */ at: () => string | undefined; failed?: () => void; /** Die Hülle konnte diesen Stand nicht lesen. */ refused?: true }>();
/** Schickt einen Teil. Der Text einer Seite geht so an React vorbei: jede Änderung einmal, in ihrer Reihenfolge. `page` steht nur neben `null`: Diese Seite ist noch offen, hat den Teil aber nicht mehr. */
export const sendPart = (part: NativePart | "text" | "turns" | "net" | "objects", model: unknown, failed?: () => void, page?: string) => { void barsPort()?.postMessage({ op: "part", part, model, ...(page === undefined ? {} : { page }) }).catch(() => failed?.()); };

function install() {
  const shell = window as Shell;
  shell.basedScreens ??= {
    act(part, name, ...values) {
      if (!STAYS.has(name)) window.dispatchEvent(new Event(NATIVE_TAP));
      if (!STAYS.has(name) && !TICKS.has(name) || name === "action" && waits(values[0], values[1])) settleTicks();
      return (parts.get(part as NativePart)?.on[name] as ((...v: unknown[]) => unknown) | undefined)?.(...values) ?? null;
    },
    from(part, seat, name, ...values) { const held = parts.get(part as NativePart); return held?.seat === seat && held.at() === seat ? this.act(part, name, ...values) : null; },
  };
}

/** Schließt die Suche der Hülle, bevor es woanders hingeht. */
export const closeNativeSearch = () => { void (parts.get("search")?.on["close"] as (() => void) | undefined)?.(); };

/**
 * Hält einen Teil der Hülle auf dem Stand der Seite. `model` ist `undefined`, solange er nicht gezeigt wird; `on` nennt,
 * was ein Tipp dort bewirkt. Aufrufen darf man es überall, ohne Hülle geschieht nichts. `failed`: Die Hülle konnte es nicht lesen.
 */
export function useNativePart<K extends NativePart>(part: K, model: NativeParts[K] | undefined, on: NativeHandlers, failed?: () => void) {
  const owner = useMemo(() => ({}), []);
  const run = useEffectEvent((name: string, values: unknown[]) => (on[name] as ((...v: unknown[]) => unknown) | undefined)?.(...values));
  const refused = useEffectEvent(() => failed?.());
  const seat = model && nativeSeat(part, model);
  const at = useEffectEvent(() => seat);
  const next = model && nativeScreens() ? JSON.stringify(seat === undefined ? model : { ...model, seat }) : "";
  useEffect(() => {
    if (!next) return;
    install();
    // Die nächste Freigabe rückt an dieselbe Stelle: Der neue Besitzer übernimmt, bevor der alte geht.
    const handlers: NativeHandlers = new Proxy({}, { get: (_, name: string) => (...values: unknown[]) => run(name, values) });
    const old = parts.get(part);
    parts.set(part, { sent: next, on: handlers, owner, seat, at: () => at(), failed: () => refused() });
    if (old?.sent === next && !old.refused) return;
    // Die Antwort braucht ihre Zeit. Sie gilt nur dem Stand, den sie meint, und wer ihn dann zeigt, erfährt es.
    sendPart(part, JSON.parse(next), () => {
      const now = parts.get(part);
      if (now?.sent !== next) return;
      now.refused = true;
      now.failed?.();
    });
  }, [part, next, owner, seat]);
  const shown = !!next;
  // Folgt im selben Augenblick ein anderer Besitzer, geht der Teil nur über: Ein Blatt schlösse sich sonst und käme neu.
  useEffect(() => () => {
    const held = parts.get(part);
    if (held?.owner !== owner) return;
    parts.delete(part);
    // Geht die ganze Seite, bleibt sie in der Hülle, wie sie war: Sie liegt unter der nächsten. Geht nur ein Abschnitt, muss er dort weg.
    queueMicrotask(() => { if (!parts.has(part)) sendPart(part, null, undefined, part !== "page" && held.seat !== undefined && parts.get("page")?.seat === held.seat ? held.seat : undefined); });
  }, [part, owner, shown]);
}

/** Lässt einen Teil stehen, wenn sein Besitzer geht und der nächste noch lädt. Zurück kommt, was ihn schließt, falls ihn dann niemand übernommen hat. */
export function keepPart<K extends NativePart>(part: K, change: (model: NativeParts[K]) => NativeParts[K]): (() => void) | undefined {
  const held = parts.get(part);
  if (!held) return undefined;
  const owner = {}, model = change(JSON.parse(held.sent) as NativeParts[K]);
  parts.set(part, { sent: JSON.stringify(model), on: {}, owner, seat: held.seat, at: () => held.seat });
  sendPart(part, model);
  return () => { if (parts.get(part)?.owner === owner) { parts.delete(part); sendPart(part, null); } };
}

/** Zeilen, deren Haken gerade dasteht. */
const ticking = new Set<string>();
/** Der Haken einer Zeile, `afterTick`. Bis er gilt, bewirkt dieselbe Zeile ihn kein zweites Mal, auch nicht mit einem Wischen. */
export function tickRow(id: string, run: () => unknown) {
  if (ticking.has(id)) return;
  ticking.add(id);
  afterTick(() => { ticking.delete(id); run(); });
}
/** Erledigt eine Zeile, wie der Haken davor: So heißt die Handlung bei Aufgaben (`done`) und in Datenbanken (`check`). */
const finishes = (action: string) => action === "done" || action === "check";
/** Etwas anderes geschieht mit einer Zeile, deren Haken noch nicht gilt: Er kommt zuerst. */
const waits = (id: unknown, action: unknown) => ticking.has(String(id)) && !finishes(String(action));
/** Umgekehrt ebenso: Erledigt ein Wischen die Zeile, kommt ihr Haken einen Augenblick lang zu spät. */
const finish = (id: string, run: () => unknown) => {
  if (ticking.has(id)) return;
  ticking.add(id);
  setTimeout(() => ticking.delete(id), TICK_MS);
  run();
};

/** Zeilen und was sie tun, an einer Stelle geschrieben: `row` merkt sich die Handlung zur Kennung. */
export function nativeRows() {
  const taps = new Map<string, () => unknown>(), acts = new Map<string, (value?: string) => unknown>(), checks = new Map<string, () => unknown>();
  return {
    row(row: Omit<NativeRow, "actions">, tap: () => unknown, actions: readonly (NativeAction & { run: (value?: string) => unknown })[] = []): NativeRow {
      taps.set(row.id, tap);
      for (const a of actions) acts.set(row.id + "\n" + a.id, a.run);
      const done = row.lead && "check" in row.lead ? actions.find((a) => finishes(a.id)) : undefined;
      if (done) checks.set(row.id, () => done.run());
      return { ...row, ...(actions.length ? { actions: actions.map(({ run: _, edge, ...a }) => ({ ...a, ...(edge && phoneGestures.get() !== "off" ? { edge } : {}) })) } : {}) };
    },
    on: { tap: (id: string) => { taps.get(id)?.(); }, action: (id: string, action: string, value?: string) => { const run = acts.get(id + "\n" + action); if (!run) return; if (finishes(action)) finish(id, () => run(value)); else run(value); },
      /** Das Kästchen vor der Zeile. */ check: (id: string) => { const run = checks.get(id); if (run) tickRow(id, run); } },
  };
}

export const symbolLead = (icon: IconName, label = ""): NativeLead => ({ symbol: systemSymbol(icon, label) ?? "circle" });
/** Zeichen einer Seite. Gezeichnete Sätze (Phosphor) kennt iOS nicht, dort steht das Zeichen ihrer Art. Mit `id` steht es auf der Farbe, die ihre Karte auf Home hat. */
export const pageLead = (icon: string | undefined, database: boolean, id?: string): NativeLead =>
  ({ ...(isEmojiIcon(icon) ? { emoji: icon! } : symbolLead(database ? "database" : "page")), ...(id === undefined ? {} : { tone: nativeTone(id) }) });
