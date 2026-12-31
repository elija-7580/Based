// BSD-281 (entschieden von Elija am 11.11.), Aufbau seit 11.12.2026: Einträge der Leiste ganz links. Oben eine
// Zeile je Bereich (Liste `order` in navLayout), unten Trash und Settings; Seltenes (Meetings, People, Drive, Graph,
// Connections) steht unter „More“, CLI-Sitzungen stehen im Chat. Jeder Eintrag lässt sich per Rechtsklick oben anpinnen oder ausblenden und per Ziehen umsortieren oder
// zwischen oben und Fuß verschieben (moveNav); das gilt pro Gerät (localStorage). Alles bleibt über ⌘K erreichbar (NAV_COMMANDS). Rein, ohne DOM.

import { TODAY_NAME } from "./names";
import { CHANNEL, commandVisible, type Channel } from "./beta.js";
import { guestAllowsCommand } from "./guestScope.js";
import type { Route } from "./router.js";

export type NavID = "search" | "home" | "chat" | "tasks" | "projects" | "calendar" | "team" | "connections" | "mail" | "calls" | "customers" | "coding" | "graph" | "library" | "trash" | "settings" | "foryou" | "notifications" | "drive" | "templates" | "apps";

export interface NavDef {
  id: NavID;
  name: string;
  /** Wo der Eintrag ohne eigene Wahl steht. */
  home: "top" | "footer" | "none";
  /** Sprung-Taste: `g` + dieser Buchstabe öffnet den Bereich (shell/goKeys.ts). Je Bereich einer, keiner doppelt. */
  jump?: string;
}

// Elija 11.12.2026 („vom Aufbau her wie Macro, auch die Seitenleiste; es soll nicht mehr Notion sein“): Die Einträge
// stehen als Icon-Leiste ganz links, ein Eintrag je Bereich der App – Home, Chat, Notizen (Library), Tasks, Kalender,
// Agenten. Der Seitenbaum daneben ist die Leiste des Notiz-Bereichs. Unten bleiben Trash und Settings. Anpinnen,
// Ausblenden und Ziehen gelten weiter pro Gerät.
// Elijá 22.12.2026 (Designsprache Runde 3): eine beschriftete Leiste statt Symbolspalte plus zweiter Leiste. Darin stehen
// die neun Bereiche, die man täglich braucht, auch Projects und Chat; alles Übrige steht unter „More“.
// Home redesign (#699): the same nine direct destinations in the menu, expanded sidebar and rail.
// Existing manual order takes precedence. Secondary routes keep their IDs for links, pins and commands.
export const NAV: readonly NavDef[] = [
  { id: "home", name: "Home", home: "top", jump: "h" },
  { id: "notifications", name: "Inbox", home: "top", jump: "i" },
  { id: "chat", name: "Chat", home: "top", jump: "c" },
  { id: "projects", name: "Projects", home: "top", jump: "r" },
  { id: "tasks", name: "Tasks", home: "top", jump: "t" },
  { id: "calendar", name: "Calendar", home: "top", jump: "d" },
  { id: "mail", name: "Mail", home: "top", jump: "m" },
  { id: "library", name: "Library", home: "top", jump: "l" },
  { id: "team", name: "Agents", home: "top", jump: "a" },
  { id: "search", name: "Search", home: "footer" },
  { id: "trash", name: "Trash", home: "footer", jump: "x" },
  { id: "settings", name: "Settings", home: "footer", jump: "," },
  // Secondary in Library. Keep the same ID for old links and custom rail positions.
  { id: "customers", name: "People", home: "none", jump: "u" },
  { id: "connections", name: "Connections", home: "none", jump: "o" },
  { id: "foryou", name: "For you", home: "none", jump: "f" },
  { id: "calls", name: "Meetings", home: "none" },
  { id: "drive", name: "Drive", home: "none", jump: "v" },
  { id: "apps", name: "Apps", home: "none" },
  { id: "graph", name: "Graph", home: "none", jump: "g" },
  { id: "templates", name: "Templates", home: "none" },
  // Existing CLI sessions remain reachable from Chat, saved links and the keyboard.
  { id: "coding", name: "Coding", home: "none", jump: "k" },
];

/**
 * Was zu einem Bereich der Leiste gehört und in seiner Spalte daneben steht. `label` heißt dort die Zeile des Bereichs
 * selbst (Library → „Pages“). For you steht schon als Unterseite in der Inbox, Connections in den Einstellungen.
 */
export const AREA_FAMILY: readonly { parent: NavID; label: string; children: readonly NavID[]; /** Der Bereich listet sie selbst in seiner Spalte; von dort führt nur die Zeile zurück. */ own?: true }[] = [
  { parent: "tasks", label: "Tasks", children: [] },
  { parent: "calendar", label: "Calendar", children: ["calls"], own: true },
  { parent: "team", label: "Agents", children: [] },
  { parent: "library", label: "Pages", children: ["customers", "drive", "apps", "templates", "graph"] },
];
/** Der Eintrag der Leiste, zu dem ein Bereich gehört (er selbst, wenn er dort steht). */
export const areaParent = (id: NavID): NavID =>
  AREA_FAMILY.find((f) => f.children.includes(id))?.parent ?? (id === "foryou" ? "notifications" : id === "connections" ? "settings" : id);

/**
 * Einmaliger Übergang zu sieben Bereichen (Elija 24.12.2026): Was vorher oben angeheftet war und jetzt zu einem
 * Bereich gehört (People, Drive, Calls …), steht in dessen Spalte. Ausgeblendetes, die eigene
 * Reihenfolge und Angeheftetes aus dem Fuß (Trash) bleiben. Danach heftet man selbst wieder an, was man oben will.
 */
export function familyNavPrefs(v: unknown): unknown {
  if (!v || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  const own = (x: unknown) => (Array.isArray(x) ? x.filter((id) => typeof id !== "string" || !KNOWN.has(id) || areaParent(id as NavID) === id) : x);
  return { ...o, ...(o.pinned !== undefined ? { pinned: own(o.pinned) } : {}), ...(o.order !== undefined ? { order: own(o.order) } : {}) };
}

export interface NavPrefs {
  /** Oben angepinnt (in dieser Reihenfolge, hinter den festen Einträgen). */
  pinned: NavID[];
  /** Ausgeblendet (weder oben noch unten). */
  hidden: NavID[];
  /** Vom Stammplatz oben in den Fuß gezogen (Search, Home, Chat). */
  lowered?: NavID[];
  /** Eigene Reihenfolge oben bzw. im Fuß (durch Ziehen); was hier fehlt, steht in der Standardreihenfolge dahinter. */
  order?: NavID[];
  footerOrder?: NavID[];
}

export const EMPTY_NAV_PREFS: NavPrefs = { pinned: [], hidden: [] };

const KNOWN = new Set<string>(NAV.map((n) => n.id));

/** Gespeicherte Wahl säubern (unbekannte oder doppelte IDs fallen weg). */
export function cleanNavPrefs(v: unknown): NavPrefs {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const list = (x: unknown) => [...new Set(Array.isArray(x) ? x.filter((s): s is NavID => typeof s === "string" && KNOWN.has(s)) : [])];
  const hidden: NavID[] = list(o.hidden).filter(id => id !== "settings");
  const pinned = list(o.pinned).filter((id) => !hidden.includes(id));
  const lowered = list(o.lowered).filter((id) => !hidden.includes(id) && !pinned.includes(id));
  const order = list(o.order);
  const footerOrder = list(o.footerOrder);
  // Prior layouts stored top-level positions without a separate pin.
  if (order.includes("customers") && !hidden.includes("customers") && !lowered.includes("customers") && !pinned.includes("customers")) {
    pinned.push("customers");
  }
  return { pinned, hidden, ...(lowered.length ? { lowered } : {}), ...(order.length ? { order } : {}), ...(footerOrder.length ? { footerOrder } : {}) };
}

/** Optionen: erweiterter Agenten-Modus und AI-Schalter (shell/ai.ts; fehlt `ai`, gilt an). */
export interface NavOpts { workspace?: boolean; advanced: boolean; ai?: boolean; /** Build-Kanal (shell/beta.ts); fehlt er, gilt der des Builds. */ channel?: Channel; /** Gast-Tab (shell/guestScope.ts); fehlt er, gilt der Tab selbst. */ guest?: boolean }

/**
 * Einträge, die nur mit eingeschalteter AI erscheinen. Tasks gehört seit 14.12.2026 nicht mehr dazu (Elijá: der
 * KI-Schalter soll keine Bereiche ausblenden, die auch ohne KI etwas tun); ohne AI fehlen dort nur Requests und Workflow.
 * Bereiche schaltet man je Bereich ab (Einstellungen → Sidebar, „Show in sidebar“).
 */
export const AI_NAV: ReadonlySet<NavID> = new Set<NavID>(["chat", "team", "projects", "coding", "foryou"]);

/**
 * Darf der Eintrag überhaupt erscheinen? CLI-Gespräche gehören in Chat, auch im erweiterten Modus.
 * Ein Gast hat keine Bereiche (shell/guestScope.ts).
 */
export const navAvailable = (id: NavID, opts: NavOpts) =>
  guestAllowsCommand(id, opts.guest) && (opts.ai !== false || !AI_NAV.has(id)) && id !== "coding" && commandVisible(id, opts.channel ?? CHANNEL);

export interface NavLayout {
  top: NavID[];
  footer: NavID[];
}

/** Nach eigener Reihenfolge sortieren; Einträge ohne Platz darin bleiben in ihrer Reihenfolge dahinter. */
function sorted(ids: NavID[], order: readonly NavID[] | undefined): NavID[] {
  if (!order?.length) return ids;
  const at = (id: NavID) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
  return ids.map((id, i) => ({ id, i })).sort((a, b) => at(a.id) - at(b.id) || a.i - b.i).map((x) => x.id);
}

export function navLayout(prefs: NavPrefs, opts: NavOpts): NavLayout {
  const shown = (id: NavID) => navAvailable(id, opts) && !prefs.hidden.includes(id);
  const lowered = prefs.lowered ?? [];
  const top = NAV.filter((n) => n.home === "top" && shown(n.id) && !lowered.includes(n.id)).map((n) => n.id);
  for (const id of prefs.pinned) if (shown(id) && !top.includes(id)) top.push(id);
  const footer = NAV.filter((n) => (n.home === "footer" || lowered.includes(n.id)) && shown(n.id) && !top.includes(n.id)).map((n) => n.id);
  // Keep destinations in place when the user folds the sidebar. Search moves
  // into the quick actions on expansion without losing its saved rail position.
  const visible = (id: NavID) => !opts.workspace || id !== "search";
  return {
    top: sorted(top.filter(visible), prefs.order),
    footer: sorted(footer.filter(visible), prefs.footerOrder),
  };
}

/** Wohin ein Eintrag führt. Projects ist ein Reiter von Agents und hat keine eigene Route. */
export const navRoute = (id: Exclude<NavID, "search">): Route => (id === "projects" ? { name: "team", tab: "projects" } : { name: id });

/** Höhe eines Knopfs der Icon-Leiste samt Abstand (40 + 4 px). */
export const RAIL_PITCH = 44;
/** Abstand der Bereiche oben in der Icon-Leiste: Icon mit Namen darunter (52) plus Lücke (4), seit 15. 12. 2026. */
export const RAIL_PITCH_NAMED = 56;

/**
 * Passen nicht alle Bereiche in die Icon-Leiste (kleines Fenster, viele Bereiche), stehen die letzten hinter „More“
 * (wie bei Macro). `fit`: so viele Knöpfe haben oben Platz, „More“ mitgezählt. Der offene Bereich bleibt sichtbar:
 * er tauscht den Platz mit dem letzten gezeigten. `always`: „More“ steht ohnehin da (dort liegen die selteneren Bereiche).
 */
export function foldRail(top: readonly NavID[], fit: number, active?: NavID, always = false): { shown: NavID[]; more: NavID[] } {
  if (top.length + (always ? 1 : 0) <= fit) return { shown: [...top], more: [] };
  const n = Math.max(1, fit - 1);
  const shown = top.slice(0, n);
  const more = top.slice(n);
  if (active && more.includes(active)) {
    more.splice(more.indexOf(active), 1);
    more.unshift(shown.pop()!);
    shown.push(active);
  }
  return { shown, more };
}

/**
 * Das Layout, wie es zu sehen ist. Ohne Seitenbaum ist die Library der Weg zu allen Seiten: sie steht dann immer bei den
 * Bereichen (`libraryFixed`), auch wenn sie früher ausgeblendet oder in den Fuß gezogen wurde. Leiste, ihr Menü und die
 * Einstellungen lesen alle dieses Layout.
 */
export function shownLayout(prefs: NavPrefs, opts: NavOpts & { pageTree: boolean }): NavLayout & { libraryFixed: boolean } {
  const base = navLayout(prefs, opts);
  const libraryFixed = !opts.pageTree && navAvailable("library", opts);
  if (!libraryFixed || base.top.includes("library")) return { ...base, libraryFixed };
  return { top: [...base.top, "library"], footer: base.footer.filter((id) => id !== "library"), libraryFixed };
}

/** Wo steht der Eintrag gerade? */
export function navPlace(id: NavID, prefs: NavPrefs, opts: NavOpts): "top" | "footer" | "none" {
  const l = navLayout(prefs, opts);
  return l.top.includes(id) ? "top" : l.footer.includes(id) ? "footer" : "none";
}

const without = (list: readonly NavID[] | undefined, id: NavID) => (list ?? []).filter((x) => x !== id);
/** Felder für eigene Reihenfolge und „in den Fuß gezogen“ mitnehmen (leere fallen weg). */
function keep(prefs: NavPrefs, lowered: NavID[]): Pick<NavPrefs, "lowered" | "order" | "footerOrder"> {
  return { ...(lowered.length ? { lowered } : {}), ...(prefs.order?.length ? { order: prefs.order } : {}), ...(prefs.footerOrder?.length ? { footerOrder: prefs.footerOrder } : {}) };
}

/** Oben anpinnen (holt ihn auch aus „ausgeblendet“ und aus dem Fuß zurück). */
export function pinNav(prefs: NavPrefs, id: NavID): NavPrefs {
  const home = NAV.find((n) => n.id === id)?.home;
  const pinned = home === "top" ? without(prefs.pinned, id) : [...without(prefs.pinned, id), id];
  return { pinned, hidden: without(prefs.hidden, id), ...keep(prefs, without(prefs.lowered, id)) };
}

/** Lösen: zurück an seinen Stammplatz (oben feste bleiben oben, Fuß-Einträge gehen zurück in den Fuß). */
export function unpinNav(prefs: NavPrefs, id: NavID): NavPrefs {
  const next = { pinned: without(prefs.pinned, id), hidden: prefs.hidden, ...keep(prefs, prefs.lowered ?? []) };
  if (id === "customers" && next.order) next.order = without(next.order, id);
  return next;
}

export function hideNav(prefs: NavPrefs, id: NavID): NavPrefs {
  return { pinned: without(prefs.pinned, id), hidden: [...without(prefs.hidden, id), id], ...keep(prefs, without(prefs.lowered, id)) };
}

/** Wieder zeigen: an seinem Stammplatz, bzw. oben angepinnt, wenn er keinen hat (Graph). */
export function showNav(prefs: NavPrefs, id: NavID): NavPrefs {
  const next: NavPrefs = { pinned: prefs.pinned, hidden: without(prefs.hidden, id), ...keep(prefs, prefs.lowered ?? []) };
  return NAV.find((n) => n.id === id)?.home === "none" ? pinNav(next, id) : next;
}

/** Die neue Reihe mit dem, was gerade fehlt: jedes wieder hinter dem, hinter dem es stand. */
function withAway(shown: readonly NavID[], old: readonly NavID[] | undefined, away: (x: NavID) => boolean): NavID[] {
  const out = [...shown];
  (old ?? []).forEach((x, i) => {
    if (!away(x) || out.includes(x)) return;
    const before = old!.slice(0, i).reverse().find((y) => out.includes(y));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, x);
  });
  return out;
}

/**
 * Ziehen: `id` nach oben oder in den Fuß, vor `before` (ohne `before` ans Ende). Legt die Reihenfolge beider Listen
 * fest und merkt, was dadurch seinen Stammplatz verlassen hat.
 */
export function moveNav(prefs: NavPrefs, id: NavID, to: "top" | "footer", before: NavID | undefined, opts: NavOpts): NavPrefs {
  if (before === id) return prefs;
  const shownPrefs: NavPrefs = { ...prefs, hidden: without(prefs.hidden, id) };
  const l = navLayout(shownPrefs, opts);
  const top = l.top.filter((x) => x !== id);
  const footer = l.footer.filter((x) => x !== id);
  const list = to === "top" ? top : footer;
  const at = before ? list.indexOf(before) : -1;
  list.splice(at < 0 ? list.length : at, 0, id);
  const home = (x: NavID) => NAV.find((n) => n.id === x)?.home;
  const pinned = top.filter((x) => home(x) !== "top");
  const lowered = footer.filter((x) => home(x) !== "footer");
  // Angepinntes, das gerade nicht erscheinen darf (Coding ohne Agenten-Modus), bleibt angepinnt.
  const away = (x: NavID) => x !== id && !top.includes(x) && !footer.includes(x) && !shownPrefs.hidden.includes(x);
  for (const x of prefs.pinned) if (away(x) && !pinned.includes(x)) pinned.push(x);
  // Ebenso, was im Fuß lag, und sein Platz in beiden Reihen (Agents bei ausgeschalteter AI; Astra, E16-028).
  for (const x of prefs.lowered ?? []) if (away(x)) lowered.push(x);
  return { pinned, hidden: shownPrefs.hidden, ...(lowered.length ? { lowered } : {}), order: withAway(top, prefs.order, away), footerOrder: withAway(footer, prefs.footerOrder, away) };
}

// MARK: ⌘K – alles bleibt erreichbar

export interface NavCommand {
  id: string;
  label: string;
  /** Weitere Suchwörter. */
  keywords: string[];
  /** Suchwörter für Funktionen, die nur mit eingeschalteter KI verfügbar sind. */
  aiKeywords?: string[];
}

export const NAV_COMMANDS: readonly NavCommand[] = [
  { id: "notifications", label: "Inbox", keywords: ["notifications", "unread", "alerts", "updates"] },
  { id: "home", label: "Home", keywords: ["start"] },
  // immer das Dashboard (Zeitbogen), auch wenn als Home eine Seite gewählt ist
  { id: "dashboard", label: TODAY_NAME, keywords: ["arc", "agents", "overview", "dashboard", "home dashboard"] },
  { id: "chat", label: "Chat", keywords: ["ask", "ai"] },
  { id: "tasks", label: "All tasks", keywords: ["tasks", "inbox"], aiKeywords: ["agents"] },
  { id: "projects", label: "Projects", keywords: ["goals", "roadmap", "timeline"] },
  { id: "calendar", label: "Calendar", keywords: ["events", "agenda", "schedule"] },
  { id: "team", label: "Agents", keywords: ["team", "squads", "assign", "routines", "automations"] },
  { id: "customers", label: "People", keywords: ["customers", "crm", "companies", "people", "contacts", "pipelines", "deals"] },
  { id: "mail", label: "Mail", keywords: ["email", "inbox", "gmail", "icloud"] },
  { id: "connections", label: "Connections", keywords: ["integrations", "accounts", "mcp", "tools", "api key", "models"] },
  { id: "foryou", label: "For you", keywords: ["suggestions", "to do", "next", "ideas"] },
  { id: "apps", label: "Apps", keywords: ["builder", "crm", "sales", "custom"] },
  { id: "drive", label: "Drive", keywords: ["files", "pdf", "documents", "folders", "upload"] },
  { id: "coding", label: "Coding", keywords: ["code", "agent", "terminal"] },
  { id: "graph", label: "Graph", keywords: ["links", "map"] },
  { id: "templates", label: "Templates", keywords: ["starter", "gallery", "examples"] },
  { id: "meetings", label: "Meetings", keywords: ["meeting notes", "calls", "recordings", "transcripts", "voice notes", "summaries"] },
  { id: "meeting", label: "New meeting", keywords: ["meeting", "notes", "record", "transcribe"] },
  { id: "library", label: "Library", keywords: ["all pages", "pages", "databases"] },
  { id: "trash", label: "Trash", keywords: ["deleted", "bin"] },
  { id: "settings", label: "Settings", keywords: ["preferences", "options"] },
  // Abnahme Runde 2: die Ablage für Ideen ist von überall einzurichten, nicht nur in den Einstellungen.
  { id: "ideaFiling", label: "Set up idea filing", keywords: ["idea filing", "ideas", "filing", "file ideas", "capture"] },
  // BSD-319: Fehler festhalten (⇧⌘B)
  { id: "report", label: "Report a problem", keywords: ["bug", "feedback", "diagnostics", "issue"] },
  // Übersicht aller Tastenkürzel (⇧⌘/)
  { id: "shortcuts", label: "Keyboard shortcuts", keywords: ["keys", "hotkeys", "cheat sheet", "help"] },
  // BSD-551: den Einstieg erneut zeigen (wie Hilfe → Show Welcome Tour in der Mac-App). Kein Wort, das mit „welcome“
  // anfängt: sonst stünde der Befehl bei der Suche „welcome“ vor der Seite „Welcome to Based“ (shell.spec @perf).
  { id: "welcomeTour", label: "Show the tour", keywords: ["tour", "onboarding", "intro", "getting started", "help"] },
];

/** Befehle, die nur mit eingeschalteter AI erscheinen (Dashboard = Zeitbogen der Agenten). */
const AI_COMMANDS = new Set(["chat", "team", "projects", "coding", "dashboard", "foryou", "ideaFiling"]);

/**
 * Befehle passend zur Eingabe (Wortanfang in Name oder Suchwort); leere Eingabe: keine. Coding gibt es hier immer,
 * solange AI an ist; ohne AI bleibt die persönliche Aufgabenliste erreichbar.
 */
export function matchCommands(query: string, opts: { ai?: boolean; channel?: Channel; guest?: boolean } = {}): NavCommand[] {
  // „create meeting“, „add meeting“: dasselbe wie „new …“, wie bei den Befehlen zum Anlegen (Astra, E16-025).
  const q = query.trim().toLowerCase().replace(/^(?:create|add)\s+(?=\S)/, "new ");
  if (!q) return [];
  const starts = (s: string) => s.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || s.toLowerCase().startsWith(q);
  const channel = opts.channel ?? CHANNEL;
  const fixed = NAV_COMMANDS.filter((c) => guestAllowsCommand(c.id, opts.guest) && (opts.ai !== false || !AI_COMMANDS.has(c.id))
    && commandVisible(c.id, channel) && (starts(c.label) || c.keywords.some(starts) || (opts.ai !== false && c.aiKeywords?.some(starts))));
  // Auch ohne Desktop-Sortierung soll „Agents“ zuerst den gleichnamigen Bereich öffnen.
  fixed.sort((a, b) => Number(b.label.toLowerCase() === q) - Number(a.label.toLowerCase() === q));
  // Befehle aus dem Workspace (Agenten) gibt es für Gäste nicht.
  return opts.ai === false || !dynamicCommands || !guestAllowsCommand("team", opts.guest) ? fixed : [...fixed, ...dynamicCommands(query.trim())];
}

/**
 * Befehle, die aus dem Workspace kommen (Multica-Abgleich: „Assign to agent“, „Chat with agent“ in ⌘K): ein Bereich
 * meldet hier eine Funktion an, die zur Eingabe passende Befehle liefert. Kennungen tragen einen Doppelpunkt
 * (`team.assign:agent:<id>`); App.tsx reicht sie an den Bereich weiter. Nur mit AI an.
 */
let dynamicCommands: ((query: string) => NavCommand[]) | undefined;
export function setDynamicCommands(fn: ((query: string) => NavCommand[]) | undefined) { dynamicCommands = fn; }

/** A deliberate choice for existing installations with a long list of old pins.
 * Preserve hidden destinations and footer placement. Secondary areas stay in More or their parent. */
export function dailyNavigation(prefs: NavPrefs): NavPrefs {
  const daily: NavID[] = ["home", "notifications", "chat", "tasks", "projects", "calendar", "mail", "library"];
  const pinned = prefs.pinned.filter(id => id === "search" || id === "trash" || id === "settings");
  const lowered = [...new Set([...(prefs.lowered ?? []), "team"])];
  return cleanNavPrefs({ ...prefs, order: daily, pinned, lowered });
}
