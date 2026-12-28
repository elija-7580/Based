// Einstellungen: Modell (Gruppen und Seiten), Registry für Abschnitte, die Suche und die Prüfung des
// Sync-Formulars. Ohne React – die Ansicht (screens/Settings.tsx) bleibt dünn.
// Andere Bereiche hängen ihren Abschnitt ein, ohne Settings.tsx anzufassen:
//   registerSettingsSection({ id: "ai-keys", page: "agents", title: "API keys", component: AIKeys, provides: ["API keys"] })
import type { SyncConfig } from "../worker/protocol.js";
import { AI_OPTION } from "./ai.js";
import { productName } from "./beta.js";

/**
 * Elijá, 25.12.2026 („Einstellungen krass überarbeiten“): die Leiste folgt dem, was man tun will. Oben die Übersicht,
 * dann Workspace (die Daten und ihre Wege nach draußen), AI (Modelle, Agenten, was sie wissen) und App (wie Based aussieht).
 */
export type SettingsGroup = "start" | "workspace" | "ai" | "app";

export interface SettingsPageDef {
  id: string;
  title: string;
  group: SettingsGroup;
  /** Ein Satz unter dem Seitentitel. */
  summary: string;
  /** Was die Swift-App hier kann und Based Next noch nicht – wird ehrlich als „Not available yet“ gezeigt. */
  missing: readonly string[];
  /**
   * AI-Schalter (shell/ai.ts): „page“ = die ganze Seite gibt es nur mit AI; „missing“ = nur die Liste „Not available
   * yet“ (sie nennt dann nur AI-Funktionen) fällt ohne AI weg.
   */
  ai?: "page" | "missing";
  /**
   * Eine Ebene tiefer (25.12.2026, statt Reitern): die Seite steht nicht in der Leiste, sondern als Zeile am Ende der
   * Seite `under` („Sync & server“ → „Activity log“). Dort führt ein Weg zurück. Für Seltenes.
   */
  under?: string;
  /**
   * Die Abschnitte dieser Seite stehen auf der Seite `into` („Import“ auf „General“). Kennung und Adresse
   * (#prefs-import) bleiben: sie öffnen die Zielseite und rollen zum ersten Abschnitt.
   */
  into?: string;
  /** Nur mit verbundenem Server (und nicht als Gast): ohne ihn gibt es auf der Seite nichts zu sehen. */
  server?: true;
}

/** Was die Ansicht über den AI-Schalter und den Server weiß; fehlt `ai` oder `server`, gilt an. */
export interface SettingsViewOpts { ai?: boolean; server?: boolean }

/** Seiten, die gerade erscheinen (ohne AI fallen reine AI-Seiten weg, ohne Server die, die ihn brauchen). */
export const visibleSettingsPages = (pages: readonly SettingsPageDef[], opts: SettingsViewOpts = {}) =>
  pages.filter((p) => (opts.ai !== false || p.ai !== "page") && (opts.server !== false || !p.server));

export const SETTINGS_GROUPS: readonly { id: SettingsGroup; title: string }[] = [
  { id: "start", title: "" },
  { id: "workspace", title: "Workspace" },
  { id: "ai", title: "AI" },
  { id: "app", title: "App" },
];

export const SETTINGS_PAGES: readonly SettingsPageDef[] = [
  { id: "overview", group: "start", title: "Overview", summary: "What you change most often, and how this workspace is doing.", missing: [] },
  { id: "workspace", group: "workspace", title: "General", summary: "Name, contents and the way in and out.", missing: ["Clear undo history", "Reset workspace"] },
  { id: "import", into: "workspace", group: "workspace", title: "Import", summary: "Bring in Notion, Markdown or CSV files, or export a copy.", missing: [] },
  // „This computer“ bleibt auf der Seite: das Koppeln eines Geräts (#prefs-pair) und die Sicherungen führen dorthin.
  { id: "sync", group: "workspace", title: "Sync & server", summary: "Connect a device, manage server access and check sync.", missing: [] },
  { id: "activity", under: "sync", group: "workspace", title: "Activity log", summary: "Who signed in, was invited, shared pages or allowed an agent to act.", server: true, missing: [] },
  { id: "account", under: "sync", group: "workspace", title: "This device", summary: "Local storage and offline access.", missing: ["Preferred name and initials", "Based server account (email, password)", "Delete account"] },
  { id: "sync-advanced", under: "sync", group: "workspace", title: "Advanced", summary: "Beta features and how this workspace is stored. You rarely need these.", missing: [] },
  { id: "connections", group: "workspace", title: "Connections", summary: "Connect mail, calendars and tools to this workspace.", ai: "missing", missing: ["MCP connections", "Connected accounts", "Tool permissions"] },
  { id: "people", group: "workspace", title: "People", summary: "Members and guests of this workspace.", missing: ["Members", "Invitations", "Guests"] },
  { id: "teamspaces", group: "workspace", title: "Teamspaces", summary: "Shared areas of the workspace.", missing: ["Default teamspace", "Who may create teamspaces"] },
  { id: "security", group: "workspace", title: "Security", summary: "Access to the app and to your data.", missing: ["App lock (Face ID / Touch ID)", "Export and guest rules", "Agent approval rules"] },
  { id: "agents", group: "ai", title: "Models", summary: "Choose the models Based uses and what it may do alone.", ai: "missing", missing: ["API keys for AI providers", "Permissions", "Sandbox cleanup"] },
  { id: "agent-privacy", under: "agents", group: "ai", title: "Privacy", summary: "What Based hides before anything goes to an AI provider.", ai: "page", missing: [] },
  { id: "agent-work", group: "ai", title: "Agents", summary: "What agents may do and spend, and work that runs in the background.", ai: "page", missing: ["Agents and the main agent"] },
  { id: "agent-skills", group: "ai", title: "Skills & memories", summary: "What agents can do, and what they remember about you.", missing: ["Skills"] },
  { id: "agent-memories", into: "agent-skills", group: "ai", title: "Memories", summary: "What agents remember about you and your work.", missing: [] },
  { id: "ai-apps", group: "ai", title: "Based MCP", summary: "Let Claude Code, Claude Desktop, Cursor and other AI apps use this workspace.", missing: [] },
  { id: "appearance", group: "app", title: "Appearance", summary: "Theme, font and density. Changes apply right away.", missing: [] },
  { id: "sidebar", group: "app", title: "Sidebar", summary: "Which areas show in the sidebar, and how large it is.", missing: [] },
  { id: "editor", group: "app", title: "Home & pages", summary: AI_OPTION ? "What opens first, what Home shows, and how new pages start." : "What opens first, and how new pages start.", missing: ["Semantic search", "Quick capture"] },
  { id: "notifications", group: "app", title: "Notifications", summary: "What Based tells you about, and how this device alerts you.", ai: "page", missing: ["Push notifications", "Email digests"] },
  { id: "language", into: "editor", group: "app", title: "First day of week", summary: "Where weeks start in calendars and date pickers.", missing: ["App language", "Start week on Monday", "Timezone", "Date and time format"] },
  { id: "mac-access", group: "app", title: "Mac permissions", summary: "What macOS lets Based use on this Mac.", missing: [] },
  { id: "meetings", group: "app", title: "Meeting notes", summary: "Recording and transcription on this device.", missing: ["Meeting voices"] },
  { id: "about", group: "app", title: "About", summary: `${productName()} — the notes app that keeps your data yours.`, missing: [] },
  { id: "updates", into: "about", group: "app", title: "Updates", summary: "How this copy of Based stays current.", missing: [] },
  { id: "billing", into: "about", group: "app", title: "Billing", summary: "Based is free for everyone.", ai: "missing", missing: ["AI usage overview"] },
  { id: "diagnostics", under: "about", group: "app", title: "Diagnostics", summary: "Check sync, troubleshoot errors or send a report.", missing: ["Logs", "Hang reports", "Layout audit"] },
];

export const DEFAULT_SETTINGS_PAGE = "overview";

/** Alte Links und Lesezeichen: „My settings“ gibt es nicht mehr, sein Inhalt beginnt jetzt mit Appearance; „Connected accounts“ ist „Connections“. */
const PAGE_ALIASES: Readonly<Record<string, string>> = {
  "my-settings": "appearance", "my-connections": "connections",
  models: "agents", automation: "agents", mail: "connections", calendar: "connections",
  alerts: "notifications", devices: "sync", server: "sync", pair: "sync",
};

/** Seite zu einer ID aus Route/Hash; Unbekanntes fällt auf die Übersicht zurück. */
export function resolveSettingsPage(id: string | undefined, pages: readonly SettingsPageDef[] = SETTINGS_PAGES): SettingsPageDef {
  const wanted = id !== undefined ? PAGE_ALIASES[id] ?? id : undefined;
  return pages.find((p) => p.id === wanted) ?? pages.find((p) => p.id === DEFAULT_SETTINGS_PAGE) ?? pages[0]!;
}

/** Ein Suchwort; steht es so nicht auf der Seite, nennt `[Wort, Zeile]` die Zeile, die es meint („Dark mode“ → „Theme“). */
export type SettingsKeyword = string | readonly [word: string, row: string];

export interface SettingsItem {
  /** `data-row` der Zeile auf der Seite. */
  id: string;
  label: string;
  /** Kurz, wie es darum steht („Connected“). */
  state?: string;
  keywords?: readonly string[];
}

export interface SettingsSection<C = unknown> {
  /** Eindeutig; ein zweites `register` mit derselben ID ersetzt den Abschnitt. */
  id: string;
  title: string;
  /** Seite, auf der der Abschnitt erscheint (ID aus SETTINGS_PAGES). Standard: „workspace“. */
  page?: string;
  description?: string;
  /** Kleinere Zahl = weiter oben; Standard 100. Gleiche Zahl: Reihenfolge der Anmeldung. */
  order?: number;
  /** Einträge aus `missing` der Seite, die dieser Abschnitt jetzt liefert (verschwinden aus „Not available yet“). */
  provides?: readonly string[];
  /** AI-Schalter: nur mit eingeschalteter AI zeigen (Modelle, Hauptagent, Privacy-Redact, MCP-Connections …). */
  ai?: boolean;
  /**
   * Wonach man sucht, um hier zu landen (Suchfeld der Einstellungen): die Namen der Einstellungen im Abschnitt und
   * Wörter, die Leute dafür benutzen („dark mode“ für Theme). Nur nennen, was der Abschnitt in diesem Kanal zeigt.
   */
  keywords?: readonly SettingsKeyword[];
  /** Suchwörter für Teile, die der Abschnitt nur mit eingeschalteter AI zeigt. */
  aiKeywords?: readonly SettingsKeyword[];
  /** Einträge, die der Abschnitt gerade zeigt und die man einzeln sucht (Connections: GitHub, Gmail, Notion …). */
  items?: (opts: SettingsViewOpts) => readonly SettingsItem[];
  component: C;
}

export type PageStatus = "available" | "partial" | "unavailable";

/** Only navigable screens belong in settings. Registry metadata remains available for diagnostics. */
export function listedSettingsPages(pages: readonly SettingsPageDef[], registry: { status(pageID: string, opts?: SettingsViewOpts): PageStatus }, opts: SettingsViewOpts = {}): SettingsPageDef[] {
  return pages.filter((p) => registry.status(p.id, opts) !== "unavailable");
}

/** Die Seite, auf der `page` erscheint (`into`), sonst sie selbst. Fehlt das Ziel (Beta, ohne AI), steht sie allein. */
export const settingsHost = (page: SettingsPageDef, pages: readonly SettingsPageDef[]): SettingsPageDef =>
  (page.into !== undefined ? pages.find((p) => p.id === page.into) : undefined) ?? page;

/** Die Seite eine Ebene höher (`under`), wenn es sie gerade gibt. */
export const settingsParent = (page: SettingsPageDef, pages: readonly SettingsPageDef[]): SettingsPageDef | undefined =>
  page.under !== undefined ? pages.find((p) => p.id === page.under) : undefined;

/** Der Eintrag der Leiste, unter dem `page` zu finden ist. */
export function settingsHome(page: SettingsPageDef, pages: readonly SettingsPageDef[]): SettingsPageDef {
  const host = settingsHost(page, pages);
  return settingsParent(host, pages) ?? host;
}

/** Seiten, deren Abschnitte auf `page` stehen: sie selbst, dann alles mit `into: page.id`. */
export const settingsParts = (page: SettingsPageDef, pages: readonly SettingsPageDef[]): SettingsPageDef[] =>
  [page, ...pages.filter((p) => p.into === page.id)];

/** Zeilen am Ende von `page`, die eine Ebene tiefer führen. */
export const settingsDeeper = (page: SettingsPageDef, pages: readonly SettingsPageDef[]): SettingsPageDef[] =>
  pages.filter((p) => p.under === page.id);

/** Die Leiste: je Gruppe nur die Seiten, die weder woanders erscheinen noch eine Ebene tiefer liegen. */
export function settingsNavigation(pages: readonly SettingsPageDef[]) {
  return SETTINGS_GROUPS.map((group) => ({
    ...group, pages: pages.filter((page) => page.group === group.id && settingsHome(page, pages).id === page.id),
  })).filter((group) => group.pages.length > 0);
}

/** Registry der Einstellungs-Abschnitte. Generisch im Komponententyp, damit sie ohne React testbar ist. */
export class SettingsRegistry<C = unknown> {
  private sections = new Map<string, { section: SettingsSection<C>; seq: number }>();
  private listeners = new Set<() => void>();
  private seq = 0;
  private version = 0;

  constructor(private readonly pages: readonly SettingsPageDef[] = SETTINGS_PAGES) {}

  /** Meldet einen Abschnitt an; die Rückgabe meldet ihn wieder ab. Unbekannte Seite → Fehler (Tippfehler früh sehen). */
  register = (section: SettingsSection<C>): (() => void) => {
    const page = section.page ?? "workspace";
    if (!this.pages.some((p) => p.id === page)) throw new Error(`Unknown settings page: ${page}`);
    if (!section.id.trim() || !section.title.trim()) throw new Error("A settings section needs an id and a title");
    const entry = { section: { ...section, page }, seq: this.sections.get(section.id)?.seq ?? this.seq++ };
    this.sections.set(section.id, entry);
    this.changed();
    return () => {
      if (this.sections.get(section.id) === entry) {
        this.sections.delete(section.id);
        this.changed();
      }
    };
  };

  /** Abschnitte einer Seite in Anzeigereihenfolge. */
  sectionsFor(pageID: string, opts: SettingsViewOpts = {}): SettingsSection<C>[] {
    return [...this.sections.values()]
      .filter((e) => e.section.page === pageID && (opts.ai !== false || !e.section.ai))
      .sort((a, b) => (a.section.order ?? 100) - (b.section.order ?? 100) || a.seq - b.seq)
      .map((e) => e.section);
  }

  /** Was auf der Seite noch fehlt, nach Abzug dessen, was angemeldete Abschnitte liefern. */
  missingFor(pageID: string, opts: SettingsViewOpts = {}): string[] {
    const page = this.pages.find((p) => p.id === pageID);
    if (!page || (opts.ai === false && page.ai)) return [];
    const provided = new Set(this.sectionsFor(pageID, opts).flatMap((s) => s.provides ?? []));
    return page.missing.filter((m) => !provided.has(m));
  }

  status(pageID: string, opts: SettingsViewOpts = {}): PageStatus {
    const has = this.sectionsFor(pageID, opts).length > 0;
    const missing = this.missingFor(pageID, opts).length > 0;
    return has ? (missing ? "partial" : "available") : "unavailable";
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** Ändert sich bei jeder An-/Abmeldung (für useSyncExternalStore). */
  getVersion = (): number => this.version;

  private changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }
}

// MARK: Suche

export interface SettingsHit {
  /** Seite, die geöffnet wird. */
  page: string;
  /** Abschnitt auf der Seite, zu dem gerollt wird (fehlt bei einem Treffer auf die Seite selbst). */
  section?: string;
  /** Was in der Trefferliste steht: die Einstellung, der Abschnitt oder die Seite. */
  label: string;
  /** Die Zeile im Abschnitt, zu der es geht: ihre Beschriftung oder (`item`) ihr `data-row`. Fehlt beides: der Abschnitt. */
  row?: string;
  item?: string;
  /** Zweite Zeile: wo der Treffer liegt („Appearance“, „Sync & server · Backups“). */
  where: string;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Höchstens ein Tippfehler (ersetzt, fehlt, zu viel, vertauscht) – nur für Wörter ab vier Zeichen und nur, wenn der
 * erste Buchstabe stimmt (sonst findet „font“ auch „content“).
 */
function nearly(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const ra = a.slice(i), rb = b.slice(i);
  return ra.slice(1) === rb.slice(1) || ra.slice(1) === rb || ra === rb.slice(1) || (ra.length > 1 && rb.length > 1 && ra[0] === rb[1] && ra[1] === rb[0] && ra.slice(2) === rb.slice(2));
}

/** 3 = Wort beginnt so, 2 = steht im Wort, 1 = bis auf einen Tippfehler, 0 = passt nicht. */
function wordScore(q: string, words: readonly string[]): number {
  let best = 0;
  for (const w of words) {
    if (w.startsWith(q)) return 3;
    if (q.length >= 3 && w.includes(q)) best = Math.max(best, 2);
    // Tippfehler im Wortanfang erst ab fünf Zeichen – sonst findet „calm“ den „Calendar“.
    else if (nearly(q, w) || (q.length >= 5 && nearly(q, w.slice(0, q.length)))) best = Math.max(best, 1);
  }
  return best;
}

/** Jedes Wort der Anfrage muss im Text vorkommen; die Zahl sagt, wie gut. */
function textScore(query: readonly string[], text: string): number {
  const words = norm(text).split(" ").filter(Boolean);
  let sum = 0;
  for (const q of query) {
    const s = wordScore(q, words);
    if (!s) return 0;
    sum += s;
  }
  return sum / query.length;
}

/**
 * Suche in den Einstellungen: Seiten (Titel, Satz darunter), Abschnitte (Titel, Beschreibung) und deren Stichwörter.
 * Verzeiht einen Tippfehler pro Wort. Nur was `pages`/`opts` gerade zeigen (Beta-Kanal, AI-Schalter) wird gefunden.
 */
export function searchSettings<C>(query: string, pages: readonly SettingsPageDef[], registry: SettingsRegistry<C>, opts: SettingsViewOpts = {}, limit = 8): SettingsHit[] {
  const q = norm(query).split(" ").filter(Boolean);
  if (!q.length) return [];
  const hits: { hit: SettingsHit; score: number; order: number }[] = [];
  let order = 0;
  const add = (hit: SettingsHit, score: number) => { if (score > 0) hits.push({ hit, score, order: order++ }); };
  for (const p of pages) {
    // Wo man landet: eine Seite, die auf einer anderen erscheint, nennt diese.
    const host = settingsHost(p, pages).title;
    add({ page: p.id, label: p.title, where: p.into !== undefined && host !== p.title ? host : "Page" }, textScore(q, p.title) * 1.2 || textScore(q, p.summary) * 0.5);
    for (const s of registry.sectionsFor(p.id, opts)) {
      const where = s.title === host ? host : `${host} · ${s.title}`;
      if (s.title !== p.title) add({ page: p.id, section: s.id, label: s.title, where: host }, textScore(q, s.title) * 1.1 || textScore(q, s.description ?? "") * 0.5);
      let items = 0;
      for (const i of s.items?.(opts) ?? []) {
        const score = textScore(q, i.label) * 1.1 || Math.max(0, ...(i.keywords ?? []).map((k) => textScore(q, k) * 0.8));
        if (score > 0) items++;
        add({ page: p.id, section: s.id, item: i.id, label: i.label, where: i.state ? `${where} · ${i.state}` : where }, score);
      }
      // Ein Eintrag führt genauer als das Suchwort, das für ihn steht.
      if (!items) for (const k of [...(s.keywords ?? []), ...(opts.ai === false ? [] : s.aiKeywords ?? [])]) {
        const [label, row] = typeof k === "string" ? [k, k] : k;
        add({ page: p.id, section: s.id, label, row, where }, textScore(q, label));
      }
    }
  }
  hits.sort((a, b) => b.score - a.score || a.order - b.order);
  // je Abschnitt nur der beste Treffer – sonst füllt ein Abschnitt mit vielen Stichwörtern die ganze Liste. Einträge
  // (Connections) sind verschiedene Ziele: davon höchstens fünf.
  const seen = new Set<string>();
  const items = new Map<string, number>();
  const out: SettingsHit[] = [];
  for (const { hit } of hits) {
    const section = hit.page + "/" + (hit.section ?? "");
    const key = hit.item ? `${section}/${hit.item}` : section;
    if (seen.has(key)) continue;
    if (hit.item) {
      const n = items.get(section) ?? 0;
      if (n >= 5) continue;
      items.set(section, n + 1);
    }
    seen.add(key);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return out;
}

export type SyncFormResult = { ok: true; config: SyncConfig } | { ok: false; field: "url"; error: string };

/** Prüft die Eingabe im Sync-Formular: http(s)-Adresse, Leerzeichen ab; das Token darf leer sein. */
export function validateSyncForm(input: { url: string; token: string }): SyncFormResult {
  const raw = input.url.trim();
  if (!raw) return { ok: false, field: "url", error: "Enter the address of your based-server." };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, field: "url", error: "This doesn't look like an address. It should start with https://" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, field: "url", error: "The address must start with https:// or http://" };
  if (url.username || url.password) return { ok: false, field: "url", error: "Leave the token out of the address and put it in the Token field." };
  if (url.search || url.hash || /[?#]$/.test(raw)) return { ok: false, field: "url", error: "Leave out everything from “?” or “#” on. The address ends before it." };
  return { ok: true, config: { url: raw.replace(/\/+$/, ""), token: input.token.trim() } };
}
