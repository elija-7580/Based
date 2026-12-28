// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich Customers (Elija 11.12.2026): was die Listen zeigen – rein, ohne DOM. Suchen, filtern, sortieren, Zeiten
// und welche Aufnahmen zu einer Firma oder Person gehören.
import { dateText } from "@based/core";
import type { CallListItem } from "../worker/calls.js";
import type { CompanyItem, PersonItem } from "../worker/customers.js";
import { normalizeDomain, normalizeEmail } from "./domains.js";

export type ListName = "companies" | "people" | "pipelines" | "sales";

/**
 * `view` der Route: nichts = People, "companies", "pipelines", "pipeline-<ID der Datenbank>" oder "sales". Seit
 * 13.12.2026 ist der Bereich „People“ und öffnet mit den Personen; alte Links auf "people" gelten weiter.
 */
export function parseView(view: string | undefined): { list: ListName; pipelineID?: string } {
  if (view === "people") return { list: "people" };
  if (view === "companies") return { list: "companies" };
  if (view === "pipelines") return { list: "pipelines" };
  if (view === "sales") return { list: "sales" };
  if (view?.startsWith("pipeline-") && view.length > 9) return { list: "pipelines", pipelineID: view.slice(9) };
  return { list: "people" };
}

export const viewFor = (list: ListName, pipelineID?: string): string | undefined =>
  list === "companies" ? "companies" : list === "people" ? "people" : list === "sales" ? "sales" : list === "pipelines" ? (pipelineID ? "pipeline-" + pipelineID : "pipelines") : undefined;

/** Sortierung einer Liste: nach Name (A→Z) oder nach letzter Interaktion (neueste zuerst); `reversed` dreht um. */
export interface Sort { key: "name" | "last"; reversed: boolean }
export const DEFAULT_SORT: Sort = { key: "last", reversed: false };

/** Klick auf einen Spaltenkopf: dieselbe Spalte dreht um, eine andere beginnt in ihrer natürlichen Richtung. */
export const toggleSort = (s: Sort, key: Sort["key"]): Sort => (s.key === key ? { key, reversed: !s.reversed } : { key, reversed: false });

const DAY = 86_400_000;

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

function sorted<T extends { id: string; name: string; lastMs?: number }>(items: readonly T[], sort: Sort, fallback: (x: T) => string): T[] {
  const label = (x: T) => x.name || fallback(x);
  const byName = (a: T, b: T) => {
    // Ohne Name ans Ende (nach der Domain bzw. Adresse geordnet), unabhängig von der Richtung.
    if (!a.name !== !b.name) return a.name ? -1 : 1;
    const c = collator.compare(label(a), label(b));
    return sort.reversed ? -c : c;
  };
  const byLast = (a: T, b: T) => {
    const x = a.lastMs ?? -Infinity, y = b.lastMs ?? -Infinity;
    if (x === y) return 0;
    // Ohne Datum ans Ende, unabhängig von der Richtung.
    if (x === -Infinity) return 1;
    if (y === -Infinity) return -1;
    return sort.reversed ? x - y : y - x;
  };
  const first = sort.key === "name" ? byName : byLast;
  return [...items].sort((a, b) => first(a, b) || (b.lastMs ?? 0) - (a.lastMs ?? 0) || collator.compare(label(a), label(b)) || (a.id < b.id ? -1 : 1));
}

export const sortCompanies = (items: readonly CompanyItem[], sort: Sort) => sorted(items, sort, (c) => c.domains[0] ?? "");
export const sortPeople = (items: readonly PersonItem[], sort: Sort) => sorted(items, sort, (p) => p.email ?? "");

/** Wann zuletzt Kontakt war: alle, vor Kurzem, länger nicht mehr, noch nie. */
export type Contacted = "any" | "recent" | "quiet" | "never";
export const CONTACTED: readonly { id: Contacted; label: string }[] = [
  { id: "any", label: "Any time" }, { id: "recent", label: "Last 30 days" }, { id: "quiet", label: "Not in 90 days" }, { id: "never", label: "Never" },
];

export interface Filter { query: string; archived: boolean; contacted?: Contacted; /** Jetzt; nur für `contacted`. */ now?: number }

/** „Not in 90 days“ meint Leute, mit denen es Kontakt gab; wer nie dran war, steht unter „Never“. */
function wasContacted(lastMs: number | undefined, f: Filter): boolean {
  if (!f.contacted || f.contacted === "any") return true;
  if (lastMs === undefined) return f.contacted === "never";
  const age = (f.now ?? Date.now()) - lastMs;
  return f.contacted === "recent" ? age <= 30 * DAY : f.contacted === "quiet" && age > 90 * DAY;
}

/** Firmen nach Name oder Domain; eine eingefügte Adresse („https://www.acme.com/pricing“) findet die Firma über ihre Domain. */
export function filterCompanies(items: readonly CompanyItem[], f: Filter): CompanyItem[] {
  const q = f.query.trim().toLowerCase();
  const domain = /[./@]/.test(q) ? normalizeDomain(q) : undefined;
  return items.filter((c) => c.archived === f.archived && wasContacted(c.lastMs, f) && (!q
    || c.name.toLowerCase().includes(q)
    || c.domains.some((d) => d.includes(q) || (domain !== undefined && (d === domain || domain.endsWith("." + d))))));
}

/** Personen nach Name, Adresse, Firma, Rolle oder Nummer; bei der Nummer zählen nur die Ziffern („+43 660 …“ findet „0660…“ nicht, „660 12“ schon). */
export function filterPeople(items: readonly PersonItem[], f: Filter): PersonItem[] {
  const q = f.query.trim().toLowerCase();
  const digits = /^[\d\s()+/.-]+$/.test(q) ? q.replace(/\D/g, "") : "";
  return items.filter((p) => p.archived === f.archived && wasContacted(p.lastMs, f) && (!q
    || (digits.length > 2 && (p.phone ?? "").replace(/\D/g, "").includes(digits)) || (p.title ?? "").toLowerCase().includes(q)
    || p.name.toLowerCase().includes(q) || (p.email ?? "").toLowerCase().includes(q) || (p.companyName ?? "").toLowerCase().includes(q)));
}

/** Buchstabe für die Kachel einer Firma oder Person. */
export function initial(name: string, fallback = ""): string {
  const s = (name.trim() || fallback.trim()).replace(/^[^\p{L}\p{N}]+/u, "");
  return s ? [...s][0]!.toUpperCase() : "?";
}

/** „Just now“, „5 min ago“, „3 h ago“, „Yesterday“, „4 days ago“, sonst das Datum. */
export function relativeTime(ms: number | undefined, now: number): string {
  if (ms === undefined) return "";
  // `now` läuft im Minutentakt (useNow): was gerade eben passiert ist, liegt sonst bis zu einer Minute „in der Zukunft“
  // und stand als Datum da.
  const d = ms - now <= 60_000 ? Math.max(0, now - ms) : now - ms;
  if (d < 0) return dateLabel(ms, now);
  if (d < 60_000) return "Just now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  if (d < DAY) return `${Math.floor(d / 3_600_000)} h ago`;
  if (d < 2 * DAY) return "Yesterday";
  if (d < 7 * DAY) return `${Math.floor(d / DAY)} days ago`;
  return dateLabel(ms, now);
}

export function dateLabel(ms: number, now: number): string {
  const date = new Date(ms);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return dateText(date, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

export const fullDate = (ms: number): string => dateText(ms, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Betrag ohne Währung (die Pipeline legt keine fest): 12500 → „12,500“. */
export const amount = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export const countLabel = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * Aufnahmen, die zu diesen Personen gehören: ein Sprecher oder eingetragener Teilnehmer trägt den Namen oder die
 * Adresse einer der Personen. Namen zählen ab zwei Wörtern oder genau (damit „Sam“ nicht jede Samantha trifft).
 */
export function matchCalls(calls: readonly CallListItem[], people: readonly { name: string; email?: string }[]): CallListItem[] {
  const names = new Set<string>(), emails = new Set<string>();
  for (const p of people) {
    const n = p.name.trim().toLowerCase();
    if (n) names.add(n);
    if (p.email) emails.add(p.email.toLowerCase());
  }
  if (!names.size && !emails.size) return [];
  const hit = (who: string) => {
    const w = who.trim().toLowerCase();
    if (!w) return false;
    return names.has(w) || emails.has(normalizeEmail(w) ?? "");
  };
  return calls.filter((c) => c.speakers.some(hit) || c.attendees.some(hit)).sort((a, b) => b.atMs - a.atMs);
}

/** Dauer einer Aufnahme: „1 h 5 min“, „12 min“, „42 s“. */
export function durationLabel(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Fälligkeit in Worten: „due today“, „3 days overdue“, „in 5 days“. */
export function dueLabel(ms: number, now: number): string {
  const days = dayNumber(ms) - dayNumber(now);
  if (days === 0) return "due today";
  if (days < 0) return `${-days} ${days === -1 ? "day" : "days"} overdue`;
  return `in ${days} ${days === 1 ? "day" : "days"}`;
}

/** Der örtliche Kalendertag als Nummer: zur Zeitumstellung hat ein Tag 23 oder 25 Stunden (E8-025). */
function dayNumber(ms: number): number {
  const d = new Date(ms);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
}

/** Nummer zum Wählen: nur die erste Hauptnummer. Eine Durchwahl („ext. 23“) hinge sonst an ihr und ergäbe eine andere (E8-005). */
export function dialNumber(phone: string): string {
  const from = phone.search(/[+\d]/);
  if (from < 0) return "";
  const main = phone.slice(from).replace(/^(\+[\d\s]*)\(0\)/, "$1").match(/^\+?[\d\s()./\u2010-\u2013-]*/)![0];
  return main.replace(/[^\d+]/g, "");
}

/** Anteil als Prozent: 0.25 → „25%“. */
export const percent = (p: number): string => `${Math.round(p * 100)}%`;

/** Ein Punkt im Netz einer Person: Lage in Prozent der Fläche (Mitte = die Person selbst). */
export interface NetPoint { id: string; x: number; y: number }

/**
 * Lage der Personen im Netz: die Person in der Mitte, direkt Verbundene auf einem Ring darum, deren Bekannte außen
 * in der Richtung ihrer Verbindung. Fest gerechnet (keine Simulation): dieselben Daten ergeben dasselbe Bild.
 */
export function networkLayout(nodes: readonly { id: string; ring: 0 | 1 | 2; via?: string }[]): NetPoint[] {
  const ring1 = nodes.filter((n) => n.ring === 1), ring2 = nodes.filter((n) => n.ring === 2);
  const out: NetPoint[] = [];
  const angle = new Map<string, number>();
  const at = (id: string, a: number, rx: number, ry: number) => out.push({ id, x: Math.round((50 + rx * Math.cos(a)) * 10) / 10, y: Math.round((50 + ry * Math.sin(a)) * 10) / 10 });
  for (const n of nodes) if (n.ring === 0) out.push({ id: n.id, x: 50, y: 50 });
  // Zwei direkt Verbundene stehen links und rechts, mehr verteilen sich ab oben im Kreis.
  const start = ring1.length === 2 ? Math.PI : -Math.PI / 2;
  ring1.forEach((n, i) => {
    const a = start + (i * 2 * Math.PI) / Math.max(1, ring1.length);
    angle.set(n.id, a);
    at(n.id, a, ring2.length ? 24 : 34, ring2.length ? 24 : 32);
  });
  const step = Math.min(Math.PI / 7, (2 * Math.PI) / Math.max(1, ring2.length));
  for (const parent of ring1) {
    const kids = ring2.filter((n) => n.via === parent.id);
    kids.forEach((n, j) => at(n.id, angle.get(parent.id)! + (j - (kids.length - 1) / 2) * step, 41, 41));
  }
  return out;
}

// MARK: Zusammenführen

const filled = (r: CompanyItem | PersonItem): number =>
  "domains" in r ? [r.name, r.domains[0], r.description].filter(Boolean).length + (r.people ? 1 : 0) : [r.name, r.email, r.phone, r.linkedin, r.companyID, r.title].filter(Boolean).length;

/** Vorschlag, wer bleibt: wer mehr ausgefüllt hat, bei Gleichstand der jüngste Kontakt, sonst der Erste der Auswahl. */
export function bestToKeep<T extends CompanyItem | PersonItem>(items: readonly T[]): T | undefined {
  return items.reduce<T | undefined>((best, r) => (!best || filled(r) > filled(best) || (filled(r) === filled(best) && (r.lastMs ?? 0) > (best.lastMs ?? 0)) ? r : best), undefined);
}

/** Was nach dem Zusammenführen dasteht. `also`: abweichende Angaben der anderen, sie kommen als Zeile in die Notizen. */
export interface MergedField { label: string; value: string; also: string[] }
export function mergedFields(keep: CompanyItem | PersonItem, drop: readonly (CompanyItem | PersonItem)[]): MergedField[] {
  const pick = (label: string, of: (r: never) => string | undefined): MergedField | undefined => {
    const values = [keep, ...drop].map((r) => (of(r as never) ?? "").trim());
    const value = values.find(Boolean);
    if (!value) return undefined;
    const seen = new Set([value.toLowerCase()]);
    return { label, value, also: values.filter((v) => v && !seen.has(v.toLowerCase()) && !!seen.add(v.toLowerCase())) };
  };
  const list = "domains" in keep
    ? [pick("Name", (c: CompanyItem) => c.name), { label: "Domains", value: [...new Set([keep, ...drop].flatMap((c) => (c as CompanyItem).domains))].join(", "), also: [] }, pick("Description", (c: CompanyItem) => c.description)]
    : [pick("Name", (p: PersonItem) => p.name), pick("Email", (p: PersonItem) => p.email), pick("Phone", (p: PersonItem) => p.phone), pick("Role", (p: PersonItem) => p.title), pick("Company", (p: PersonItem) => p.companyName), pick("LinkedIn", (p: PersonItem) => p.linkedin)];
  return list.filter((f): f is MergedField => !!f?.value);
}

/** LinkedIn-Feld → Adresse zum Öffnen: nur https, auch wenn jemand „linkedin.com/in/name“ ohne Anfang eingetragen hat. */
export function webAddress(text: string | undefined): string | undefined {
  const t = text?.trim();
  if (!t || /\s/.test(t)) return undefined;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : "https://" + t);
    return /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url.href : undefined;
  } catch { return undefined; }
}
