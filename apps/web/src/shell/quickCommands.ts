// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// ⌘K findet jede Funktion, nicht nur die Bereiche (22.12.2026): alles, was „New“ anlegt, jeden Reiter innerhalb eines
// Bereichs und jede Einstellung. Neue Reiter kommen in `PLACES`; Anlegen und Einstellungen kommen aus ihren eigenen
// Registern (App.tsx, screens/settings/registry.ts) und stehen damit von selbst hier.
import { fold } from "@based/core";
import type { IconName } from "../icons.js";
import type { PaletteCommand } from "../components/NewPalette.js";
import { settingsRegistry } from "../screens/settings/registry.js";
import { TABS, type Tab } from "../team/tabs.js";
import { CHANNEL, commandVisible, settingsPageVisible, type Channel } from "./beta.js";
import { isGuest } from "./guest.js";
import { guestAllowsRoute } from "./guestScope.js";
import { hiddenRoute } from "./hiddenRoute.js";
import { routeFromHash, routeToHash, type Route } from "./router.js";
import { listedSettingsPages, searchSettings, SETTINGS_PAGES, visibleSettingsPages } from "./settings.js";
import type { NavCommand } from "./sidebarNav.js";
import { syncConfig } from "./storage.js";

export interface QuickCommand extends NavCommand {
  icon: IconName;
  /** Wort rechts in der Zeile. */
  noun: "Go to" | "Command" | "Setting";
  /** Wo es liegt, z. B. „Agents“. */
  where?: string;
}

interface Place { label: string; where: string; icon: IconName; route: Route; keywords: string }

/** Agents ist selbst ein Bereich (NAV_COMMANDS), die übrigen Reiter stehen hier. */
const TAB_WORDS: Record<Exclude<Tab, "agents">, string> = {
  squads: "teams groups", routines: "automations schedules recurring triggers", analytics: "statistics usage cost charts",
  plans: "workflows graph steps", runtimes: "models limits subscription usage", runs: "history jobs activity log results",
  memory: "memories facts knowledge remembered",
  skills: "abilities instructions SKILL.md import",
};
const PLACES: readonly Place[] = [
  ...TABS.flatMap(({ id, label }) => id === "agents" ? [] : [{ label, where: "Agents", icon: "agent" as const, route: { name: "team" as const, tab: id }, keywords: TAB_WORDS[id] }]),
  { label: "Companies", where: "People", icon: "buildings", route: { name: "customers", view: "companies" }, keywords: "customers crm organizations" },
  { label: "Pipelines", where: "People", icon: "board", route: { name: "customers", view: "pipelines" }, keywords: "deals crm board sales" },
  { label: "Sales", where: "People", icon: "graph", route: { name: "customers", view: "sales" }, keywords: "revenue deals crm forecast" },
  { label: "Voice notes", where: "Meetings", icon: "mic", route: { name: "calls", voice: true }, keywords: "recordings audio memos" },
  { label: "Recent files", where: "Drive", icon: "drive", route: { name: "drive", view: "recent" }, keywords: "documents" },
  { label: "Starred files", where: "Drive", icon: "drive", route: { name: "drive", view: "starred" }, keywords: "favorites documents" },
  { label: "Deleted files", where: "Drive", icon: "trash", route: { name: "drive", view: "trash" }, keywords: "trash restore documents" },
  { label: "UX Upgrade Demo", where: "Diagnostics", icon: "palette", route: { name: "settings", page: "ux-demo" }, keywords: "prototype interactive preview showcase" },
];

const words = (s: string) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Jedes eingegebene Wort beginnt ein Wort im Namen oder in den Stichwörtern; ein Wort im Namen muss dabei sein. */
function matches(q: readonly string[], label: string, keywords: string): number {
  const name = words(label), all = [...name, ...words(keywords)];
  if (!q.length || !q.every((w) => all.some((x) => x.startsWith(w)))) return 0;
  return q.every((w) => name.some((x) => x.startsWith(w))) ? 2 : 1;
}

const GO = "go:", CREATE = "create:", SETTING = "setting:";
/** Wer mit „new“ beginnt, will anlegen: diese Treffer stehen vor den Seiten. */
export const isCreating = (query: string) => /^(?:new|create|add|import|upload|record)\s+\S/i.test(query.trim());

export function quickCommands(query: string, opts: { ai: boolean; create: readonly PaletteCommand[]; channel?: Channel; guest?: boolean }): { create: QuickCommand[]; more: QuickCommand[] } {
  const q = words(query);
  if (!q.length || (q.length === 1 && q[0]!.length < 2)) return { create: [], more: [] };
  // Ein Gast legt nichts an, hat keine Bereiche und keine Einstellungen (shell/guestScope.ts): ⌘K findet nur Seiten.
  if (!guestAllowsRoute({ name: "settings" }, opts.guest)) return { create: [], more: [] };
  const channel = opts.channel ?? CHANNEL;
  const ranked = <T,>(list: readonly T[], of: (x: T) => number) => list.map((x) => ({ x, s: of(x) })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s).map((r) => r.x);
  // „create task“, „add person“: dasselbe wie „new …“
  const making = isCreating(query) ? [q[0] === "create" || q[0] === "add" ? "new" : q[0]!, ...q.slice(1)] : q;
  const create = ranked(opts.create, (c) => matches(making, c.title, c.keywords ?? "") || matches(making, c.title, "new " + (c.keywords ?? "")))
    // „New meeting“ steht schon bei den festen Befehlen (NAV_COMMANDS).
    .filter((c) => c.id !== "meeting")
    .map((c): QuickCommand => ({ id: CREATE + c.id, label: c.title, keywords: [], icon: c.icon, noun: "Command" }));
  const places = ranked(PLACES.filter((p) => !hiddenRoute(p.route, opts.ai, (id) => commandVisible(id, channel))), (p) => matches(q, p.label, `${p.where} ${p.keywords}`))
    .map((p): QuickCommand => ({ id: GO + routeToHash(p.route), label: p.label, keywords: [], icon: p.icon, noun: "Go to", where: p.where }));
  const view = { ai: opts.ai, server: !!syncConfig.get() && !isGuest() };
  const pages = listedSettingsPages(visibleSettingsPages(SETTINGS_PAGES, view).filter((p) => settingsPageVisible(p.id)), settingsRegistry, view);
  const settings = fold(query).trim().length < 3 ? [] : searchSettings(query, pages, settingsRegistry, view, 3)
    .map((h): QuickCommand => ({ id: SETTING + (h.page === "sync" && /^(Add|Pair) a device$/.test(h.label) ? "pair/" : [h.page, h.section ?? "", ...(h.item ? ["i", encodeURIComponent(h.item)] : h.row ? ["r", encodeURIComponent(h.row)] : [])].join("/")), label: h.label, keywords: [], icon: "settings", noun: "Setting", ...(h.where !== "Page" && h.where !== h.label ? { where: h.where } : {}) }));
  return isCreating(query)
    ? { create: create.slice(0, 4), more: [...places.slice(0, 2), ...settings.slice(0, 1)] }
    : { create: [], more: [...places.slice(0, 3), ...create.slice(0, 3), ...settings] };
}

export type QuickTarget = { create: string } | { route: Route; section?: SettingsTarget };

/** Stelle in den Einstellungen: ein Abschnitt und darin (wenn bekannt) die Zeile, siehe SettingsHit. */
export interface SettingsTarget { section: string; row?: string; item?: string }

/** Kennung eines Befehls → was zu tun ist. */
export function parseQuickCommand(id: string): QuickTarget | undefined {
  if (id.startsWith(CREATE)) return { create: id.slice(CREATE.length) };
  if (id.startsWith(GO)) return { route: routeFromHash(id.slice(GO.length)) };
  if (!id.startsWith(SETTING)) return undefined;
  const [page = "", section, kind, at] = id.slice(SETTING.length).split("/");
  const line = at === undefined ? {} : kind === "i" ? { item: decodeURIComponent(at) } : { row: decodeURIComponent(at) };
  return { route: { name: "settings", page }, ...(section ? { section: { section, ...line } } : {}) };
}

// Stelle, zu der die Einstellungen nach dem Öffnen rollen (Settings.tsx holt sie ab).
let wanted: SettingsTarget | undefined;
export const requestSettingsSection = (to: SettingsTarget | string | undefined) => { wanted = typeof to === "string" ? { section: to } : to; };
export function takeSettingsSection(): SettingsTarget | undefined {
  const to = wanted;
  wanted = undefined;
  return to;
}
