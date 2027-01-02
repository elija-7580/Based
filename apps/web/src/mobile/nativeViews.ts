// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Diagramm, Karte, Formular und Dashboard als Teil `list` der Hülle. Was darin steht, beschreibt packages/database-ui
// (layouts/SystemViews.tsx); hier bekommt es die Form, die SwiftUI liest (apps/mobile/ios/App/Screens/View*.swift).
import type { SystemChart, SystemListProps, SystemPin, SystemPlaceRow, SystemQuestion, SystemRow } from "@based/database-ui";
import type { Delivery } from "../database/useDelivery.js";
import type { NativeItem } from "./nativeForm.js";
import type { nativeRows, NativeAction, NativeHandlers, NativeLead, NativeRow } from "./nativeScreens.js";

export type NativeChart = SystemChart & { picked?: { id: string; title: string; rows: NativeRow[] } };
export interface NativeMap {
  /** Wechselt `rev`, fährt die Karte dorthin; dazwischen gehört sie der Hand. Sie meldet mit `region`, wo sie steht. */
  fit: { lat: number; lon: number; latSpan: number; lonSpan: number; rev: number }; pins: SystemPin[]; /** Es gibt Zeilen mit Ort, auch wenn gerade keine im Bild ist. */ placed?: true;
  picked?: { index: number; count: number; row: NativeRow };
  /** Zeilen ohne Ort. */
  none: { count: number; rows: NativeRow[]; more?: true };
}
/** Ein Formular zum Ausfüllen: je Frage ein Abschnitt aus den Feldern der Blätter (nativeForm.ts). Meldet `set`, `press`. */
export interface NativeQuestions {
  title: string; description?: string; error?: string; /** So oft wurde das Absenden abgelehnt: Daran erkennt die Hülle, zu welchem Versuch die Fehler gehören. */ tries?: number;
  questions: { id: string; title: string; required?: true; help?: string; error?: string; /** Antworten als Zeilen mit Haken statt der Felder. */ options?: { choices: { id: string; label: string; on: boolean }[]; many?: true }; items: NativeItem[] }[];
  /** Ohne ihn ist die Datenbank gesperrt. */
  submit?: string; /** Fuß unter „Submit“. Leer, seit die Zahl der Seiten dort nicht mehr steht; ältere Hüllen verlangen das Feld. */ responses: string;
  /** Der Dank nach dem Absenden. */
  done?: { title: string; text: string; button: string; /** Noch nicht beim Server (Gast). */ symbol?: string };
}
export interface NativeDashboard { widgets: { id: string; title: string; symbol?: string; detail?: string; note?: string; chart?: SystemChart; rows?: NativeRow[]; /** Hat eine ganze Ansicht. */ open?: true; /** Dort stehen noch mehr Zeilen. */ more?: string }[] }

const VIEW: Record<string, string> = { chart: "chart.bar", table: "list.bullet", list: "list.bullet", board: "rectangle.split.3x1", gallery: "square.grid.2x2", calendar: "calendar", timeline: "chart.bar.xaxis", map: "map" };
/** So viele Antworten stehen als Zeilen da; mehr klappen in ein Menü. */
const ROWS = 6;
const KEYS: Record<string, "url" | "number" | "email"> = { url: "url", number: "number", email: "email", phone: "number" };
const HINT: Record<string, string> = { url: "https://", email: "name@example.com", number: "0", phone: "+43 …" };

function question(q: SystemQuestion): NativeQuestions["questions"][number] {
  const base = { id: q.id, title: q.label, ...(q.required ? { required: true as const } : {}), ...(q.help ? { help: q.help } : {}), ...(q.error ? { error: q.error } : {}) };
  const field = { id: q.id, label: q.label };
  if (q.parts) return { ...base, items: q.parts.map((x): NativeItem => ({ kind: "text", id: `${q.id}\n${x.id}`, label: x.label, value: x.text, placeholder: x.hint ?? x.label, ...(x.hint ? { keys: "number" as const, named: true as const } : {}) })) };
  if (q.choices && !q.choices.length) return { ...base, items: [{ ...field, label: "", kind: "info", value: `There is nothing to choose from yet. Add options to “${q.label}” in the database first.` }] };
  if (q.choices && (q.type === "multiSelect" || q.choices.length <= ROWS)) return { ...base, options: { choices: q.choices, ...(q.type === "multiSelect" ? { many: true as const } : {}) }, items: [] };
  if (q.choices) return { ...base, items: [{ ...field, kind: "pick", value: q.choices.find((c) => c.on)?.id ?? "", choices: [{ id: "", label: "Choose an option" }, ...q.choices.map(({ id, label }) => ({ id, label }))] }] };
  if (q.type === "checkbox") return { ...base, items: [{ ...field, label: "Yes", kind: "toggle", on: q.on === true }] };
  if (q.type === "date") return { ...base, items: [{ ...field, label: "Date", kind: "date", value: q.text ?? "", none: "Choose a day" }] };
  const keys = KEYS[q.type];
  return { ...base, items: [{ ...field, kind: "text", value: q.text ?? "", placeholder: HINT[q.type] ?? "Your answer", ...(keys ? { keys } : {}), ...(q.type === "text" ? { long: true as const } : {}) }] };
}

/** Das Kästchen einer Aufgabe, oder nur ihr Stand, wo er sich nicht ändern lässt. */
export const checkLead = ({ done, fixed }: Pick<SystemRow, "done" | "fixed">): NativeLead => ({ ...(fixed ? { state: done ? "done" as const : "open" as const } : { check: true as const }), ...(done ? { on: true as const } : {}) });

/** Was nach dem Absenden dasteht. Ein Gast hat keinen Speicher: Seine Antwort ginge mit der App verloren, bis der Server sie hat. */
const thanks = (submitted: number, delivery: Delivery): NonNullable<NativeQuestions["done"]> => ({
  ...(delivery === "sent" ? { title: submitted === 1 ? "Response submitted" : `${submitted} responses submitted`, text: "A new page was added to the database." }
    : delivery === "sending" ? { title: "Sending your response…", text: "Keep the app open until it’s sent.", symbol: "arrow.up.circle" }
      : { title: "Not sent yet", text: "Can’t reach the server. Keep the app open: your response is sent as soon as the server answers.", symbol: "exclamationmark.circle" }),
  button: "Submit another response",
});

/** `closed`: Hier entsteht keine Zeile über das Feld der Liste. */
export function nativeViews(list: SystemListProps, rows: ReturnType<typeof nativeRows>, delivery: Delivery = "sent"): { model: { chart?: NativeChart; map?: NativeMap; form?: NativeQuestions; dashboard?: NativeDashboard }; on: NativeHandlers; closed: boolean } {
  const { chart, map, form, dashboard } = list;
  const row = (r: SystemRow | SystemPlaceRow, actions: readonly (NativeAction & { run: () => void })[] = []): NativeRow => {
    const { done, due } = r as SystemRow, lead: NativeLead | undefined = done === undefined ? r.icon ? { emoji: r.icon } : undefined : checkLead(r as SystemRow);
    return rows.row({ id: r.id, title: r.title, ...(r.detail ? { detail: r.detail } : {}), ...(lead ? { lead } : {}), ...(due ? { end: due.text, ...(done || !due.tone ? {} : { tone: due.tone === "late" ? "danger" as const : "needs" as const }) } : {}) }, () => list.onOpen(r.id), actions);
  };
  if (chart) {
    const { picked, onPick, ...drawn } = chart;
    return { closed: false, model: { chart: { ...drawn, ...(picked ? { picked: { ...picked, rows: picked.rows.map((r) => row(r)) } } : {}) } }, on: { pick: (id: string) => onPick(id) } };
  }
  if (map) return {
    closed: false,
    model: { map: {
      fit: { ...map.fit.region, rev: map.fit.rev }, pins: map.pins, ...(map.placed ? { placed: true as const } : {}), ...(map.picked ? { picked: { ...map.picked, row: row(map.picked.row) } } : {}),
      none: { count: map.none.count, rows: map.none.rows.map((r) => row(r, map.none.add ? [{ id: "locate", label: "Add location", symbol: "mappin.and.ellipse", edge: "trailing", quiet: true, run: () => map.onLocate(r.id) }] : [])), ...(map.none.more ? { more: true as const } : {}) },
    } },
    on: {
      region: (lat: number, lon: number, latSpan: number, lonSpan: number, width: number, height: number) => map.onRegion({ lat, lon, latSpan, lonSpan }, { width, height }),
      pin: map.onPin, turn: map.onTurn, center: map.onCenter, all: map.onAll, close: map.onClose, more: map.onMore,
    },
  };
  if (form) return {
    closed: true,
    model: { form: {
      title: form.title, ...(form.description ? { description: form.description } : {}), ...(form.error ? { error: form.error } : {}), ...(form.refused ? { tries: form.refused } : {}), questions: form.questions.map(question),
      ...(list.locked ? {} : { submit: "Submit" }), responses: "",
      ...(form.submitted ? { done: thanks(form.submitted, delivery) } : {}),
    } },
    // „Submit“ sagt, ob es ging: Die Hülle rollt sonst zur ersten Frage, an der etwas fehlt.
    // Abgeschickt ist abgeschickt: Was danach noch kommt, gehört nicht in das nächste, leere Formular.
    on: { set: (id: string, value: string | boolean, on?: boolean) => { if (!form.submitted && !list.locked) form.onSet(id, value, on); }, press: (id: string) => (id === "again" ? form.onAgain() : !list.locked && (form.submitted > 0 || form.onSubmit())) },
  };
  if (dashboard) return {
    closed: true,
    model: { dashboard: { widgets: dashboard.widgets.map(({ id, title, type, source, note, chart, rows: some, count, opens }) => {
      const more = opens && count !== undefined && some && count > some.length ? `Show all ${count.toLocaleString("en-US")}` : undefined;
      return { id, title, ...(VIEW[type] ? { symbol: VIEW[type]! } : {}), ...(source ? { detail: source } : {}), ...(note ? { note } : {}), ...(chart ? { chart } : {}), ...(some?.length ? { rows: some.map((r) => row(r)) } : {}), ...(opens ? { open: true as const } : {}), ...(more ? { more } : {}) };
    }) } },
    on: { widget: dashboard.onWidget },
  };
  return { closed: false, model: {}, on: {} };
}
