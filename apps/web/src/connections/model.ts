// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Verbindungen-Seite, der Teil ohne React (getestet): aus den Ständen der Bereiche (Kalender, MCP, KI-Anbieter) wird
// je Verbindung ein Zustand, dazu Suche, Gruppen und die Zeile unter dem Titel.
import { familyOf, listingRank, PART_LABEL, PROVIDER_FAMILIES, type ProviderFamily } from "./providers.js";
import type { ConnectionGroup, ConnectionItem, ConnectionOffer, ConnectionPart, ConnectionState } from "./sources.js";

export const GROUPS: readonly { id: ConnectionGroup; title: string; ai: boolean }[] = [
  { id: "accounts", title: "Mail & calendar", ai: false },
  { id: "tools", title: "Agent tools", ai: true },
  { id: "models", title: "AI models", ai: true },
];

export const STATE_LABEL: Record<ConnectionState, string> = {
  configured: "Configured",
  connected: "Connected",
  paused: "Paused",
  reconnect: "Not connected",
  connecting: "Connecting…",
  unavailable: "Not available here",
};

type StateOf = Pick<ConnectionItem, "state" | "stateText" | "notice" | "calendarRead">;

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

// MARK: Kalender

export interface CalendarLike { paused?: boolean | undefined; fetchedAt?: number | undefined; error?: string | undefined; events?: number | undefined }

/** Zeitpunkt eines Abrufs mit Datum: an einer gestörten Verbindung kann er Tage her sein (#840). */
export const readTime = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });

/** Was von einer gestörten Verbindung noch belegt ist. Ob der Zugang jetzt gilt, weiß niemand. */
export const lastRead = (at: number): string => `Last successful read ${readTime(at)} · Current access unverified`;

/** Zustand eines Kalender-Abos. `ago` macht aus dem Zeitpunkt „2 min ago“. */
export function calendarState(c: CalendarLike, ago: (ms: number) => string): StateOf {
  if (c.paused) return { state: "paused" };
  if (c.error && c.fetchedAt === undefined) return { state: "reconnect", stateText: c.error };
  if (c.fetchedAt === undefined) return { state: "connecting" };
  const events = c.events === undefined ? "" : `${plural(c.events, "event")} in the next 7 days`;
  // Ein Abruf nach einem guten Stand ist fehlgeschlagen: die Termine stehen noch, aber die Verbindung braucht einen Blick.
  if (c.error) return { state: "reconnect", stateText: c.error, calendarRead: { detail: lastRead(c.fetchedAt), empty: false } };
  return { state: "connected", stateText: [events, `updated ${ago(c.fetchedAt)}`].filter(Boolean).join(" · ") };
}

// MARK: Werkzeuge (MCP)

export interface ToolStatusLike { status: "idle" | "connecting" | "ready" | "failed" | "closed" | "unsupported" | "disabled"; tools: number; error?: string | undefined; place?: "everywhere" | "device" | undefined }

/**
 * Rohmeldung eines MCP-Servers als Satz: „Streamable HTTP error: Error POSTing to endpoint: {"error":"unauthorized"}“
 * sagt niemandem, dass der Token falsch ist. Was nicht erkannt wird, bleibt im Wortlaut (ohne den Transport-Vorspann).
 */
export function toolProblem(raw: string): string {
  if (/\b401\b|unauthori[sz]ed|invalid[_ ]token/i.test(raw)) return "The server did not accept the token. Check it and try again.";
  if (/\b403\b|forbidden/i.test(raw)) return "The server refused access. This token may not use it.";
  if (/\b404\b|not found/i.test(raw)) return "No MCP server answers at this address. Check the address.";
  if (/failed to fetch|networkerror|load failed|fetch failed|econnrefused|enotfound/i.test(raw)) return "Could not reach the server. Check the address and your connection.";
  return raw.replace(/^Streamable HTTP error:\s*/i, "").replace(/^Error POSTing to endpoint:\s*/i, "") || "The server did not answer.";
}

/** Wo eine Anmeldung gilt; ohne Server, der das kann, sagt die Zeile nichts dazu. */
export const placeText = (place: "everywhere" | "device" | undefined): string | undefined =>
  place === "everywhere" ? "all devices" : place === "device" ? "this device only" : undefined;

export function toolState(enabled: boolean, s: ToolStatusLike | undefined, forAgents: boolean, own = false): StateOf {
  if (!enabled || s?.status === "disabled") return { state: "paused" };
  switch (s?.status) {
    case "ready": return { state: "connected", stateText: [plural(s.tools, "tool"), forAgents ? "" : "chat only", placeText(s.place)].filter(Boolean).join(" · ") };
    case "failed": return { state: "reconnect", stateText: s.error ? (own ? s.error : toolProblem(s.error)) : "The server did not answer." };
    case "unsupported": return { state: "unavailable", stateText: s.error ?? "Needs the desktop app." };
    default: return { state: "connecting" };
  }
}

/** Discovery verifies the endpoint only. Never invoke a tool to check account permissions. */
export function toolAccess(status: ToolStatusLike | undefined, enabled: boolean, forAgents: boolean, drive?: "off" | "read" | "edit"): string {
  if (!enabled || status?.status === "disabled") return "Paused. Resume this connection to use its tools.";
  if (status?.status !== "ready") return status?.status === "failed" || status?.status === "unsupported"
    ? "Unavailable here. Check the connection on the device that runs it." : "Checking the tool list…";
  const use = drive === "off" ? "Chat and agents off" : [
    drive === "read" ? "Read only" : drive === "edit" ? "Edits require approval" : "",
    forAgents ? "Agent access unverified" : "Chat only",
  ].filter(Boolean).join(" · ");
  return [plural(status.tools, "tool") + " listed", placeText(status.place), use, "Account access unverified"].filter(Boolean).join(" · ");
}

// MARK: KI-Anbieter

export interface ProviderLike { needsKey: boolean; viaServer?: boolean | undefined; hasKey: boolean; baseURL: string; models: readonly string[]; active: boolean }

/** Ein Anbieter steht in der Liste, sobald er einen Schlüssel oder Modelle hat. */
export const providerListed = (p: ProviderLike): boolean => p.hasKey || p.models.length > 0;

export function providerState(p: ProviderLike): StateOf {
  if (p.viaServer) return { state: "configured", ...(p.active ? { stateText: "Selected for chat" } : { stateText: "Check sign-in", notice: "Check sign-in" }) };
  if (p.needsKey && !p.hasKey) return { state: "reconnect", stateText: "The API key is missing." };
  if (!p.baseURL.trim()) return { state: "reconnect", stateText: "The server address is missing." };
  if (p.models.length === 0) return { state: "reconnect", stateText: "No models are listed yet." };
  return { state: "configured", stateText: `${plural(p.models.length, "model")}${p.active ? " · in use" : ""}` };
}

/**
 * K3 (einmal anmelden, überall nutzen): ein API-Key liegt verschlüsselt am Gerät und gilt für den Chat dort. Agenten im
 * Hintergrund laufen am Server und brauchen den Anbieter dort noch einmal. Die Zeile sagt, was davon besteht; ohne
 * verbundenen Server (oder wenn er den Anbieter nicht kennt) sagt sie nichts dazu. `place` nennt den Ort, seit ein
 * Schlüssel auch am Server liegen kann (22.12.2026).
 */
export function keyReach(kind: string, server: readonly { id: string; ready: boolean }[], place?: "everywhere" | "device"): string | undefined {
  if (place === "everywhere") return placeText(place);
  const p = server.find((x) => x.id === kind);
  if (!p) return undefined;
  if (p.ready) return "also set up on your server";
  return place ? placeText(place) : "this device only, agents on your server need their own key";
}

// MARK: Suche, Gruppen, Zusammenfassung

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Jedes Wort der Suche muss in Name, Adresse, Zustand oder Stichwörtern vorkommen. */
function matches(query: string, hay: readonly (string | undefined)[]): boolean {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return true;
  const text = norm(hay.filter(Boolean).join(" "));
  return words.every((w) => text.includes(w));
}

export const searchConnections = (items: readonly ConnectionItem[], query: string): ConnectionItem[] =>
  items.filter((i) => matches(query, [i.name, i.detail, i.id.startsWith("tool:") ? "MCP server" : undefined, STATE_LABEL[i.state], i.stateText, GROUPS.find((g) => g.id === i.group)?.title]));

export const searchOffers = (offers: readonly ConnectionOffer[], query: string): ConnectionOffer[] =>
  offers.filter((o) => matches(query, [o.name, o.purpose, ...(o.keywords ?? []), familyOf(o)?.name, o.worksIn,
    // Ein Konto findet man über das, was es verbindet („calendar“ zeigt keine reinen Adressbücher), sonst über die Gruppe.
    ...(o.group === "accounts" && o.connects ? o.connects.map((p) => PART_LABEL[p]) : [GROUPS.find((g) => g.id === o.group)?.title]),
    o.category, o.access === "write" ? "write edit" : o.access === "read" ? "read only" : undefined]));

/**
 * Einträge für die Suche der Einstellungen: die Verbindungen so, wie die Seite sie zeigt, dann was noch nicht verbunden
 * ist. Gefunden wird eine Verbindung auch unter dem Namen ihres Angebots („GitHub“ für ein Konto mit eigenem Namen).
 */
export function searchItems(rows: readonly ConnectionItem[], offers: readonly ConnectionOffer[], connected: (o: ConnectionOffer) => boolean, opts: { ai?: boolean } = {}): { id: string; label: string; state: string; keywords: string[] }[] {
  const words = (o: ConnectionOffer) => [o.name, ...(o.keywords ?? []), ...(familyOf(o) ? [familyOf(o)!.name] : [])];
  return [
    ...grouped(sortConnections(mergeAccounts([...rows])), opts).flatMap((g) => g.items).map((i) => {
      const ids = i.offerIDs ?? (i.offerID === undefined ? [] : [i.offerID]);
      return { id: i.id, label: i.name, state: STATE_LABEL[i.state], keywords: [...offers.filter((o) => ids.includes(o.id)).flatMap(words), ...(i.account ? [i.account] : [])] };
    }),
    ...grouped(offers.filter((o) => !connected(o)), opts).flatMap((g) => g.items).map((o) => ({ id: "add:" + o.id, label: o.name, state: "Not connected", keywords: words(o) })),
  ];
}

/** Gruppen in fester Reihenfolge, leere fallen weg; ohne AI nur „Mail & calendar“. */
export function grouped<T extends { group: ConnectionGroup }>(list: readonly T[], opts: { ai?: boolean } = {}): { id: ConnectionGroup; title: string; items: T[] }[] {
  return GROUPS.filter((g) => opts.ai !== false || !g.ai)
    .map((g) => ({ id: g.id, title: g.title, items: list.filter((i) => i.group === g.id) }))
    .filter((g) => g.items.length > 0);
}

/** Neben dem Titel, nur wenn etwas abweicht: „1 needs attention“. `unread`: ein Teil der Liste ließ sich nicht laden. */
export function summary(items: readonly ConnectionItem[], unread = false): string {
  if (!items.length) return unread ? "Could not be loaded" : "";
  const broken = items.filter((i) => i.state === "reconnect").length;
  return [broken ? `${broken} ${broken === 1 ? "needs" : "need"} attention` : "", unread ? "Some could not be loaded" : ""].filter(Boolean).join(" · ");
}

/** Was eine Verbindung braucht, zuerst: neu verbinden, dann laufende, angehaltene zuletzt; darin nach Name. */
export function sortConnections(items: readonly ConnectionItem[]): ConnectionItem[] {
  const rank: Record<ConnectionState, number> = { reconnect: 0, configured: 1, connecting: 1, connected: 1, unavailable: 2, paused: 3 };
  return [...items].sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name));
}

// MARK: Ein Konto je Anbieter (Etappe 2, 12.12.2026)

/**
 * Mail- und Kalenderzeilen mit demselben Login (`account`) werden eine Zeile: „iCloud · Mail · Calendar“. Vorher stand
 * dasselbe iCloud-Konto zweimal da, mit zwei Passwörtern. Aktionen beider Dienste bleiben, „Remove“ nimmt beide weg.
 * Zwei Postfächer mit demselben Login bleiben zwei Zeilen: In einer stünde „Pause“ zweimal, ohne zu sagen, welches
 * Postfach gemeint ist, und „Remove“ nähme beide (Astra, 27.12.2026, M216).
 */
export function mergeAccounts(items: readonly ConnectionItem[]): ConnectionItem[] {
  const byKey = new Map<string, ConnectionItem[]>();
  for (const i of items) if (i.group === "accounts" && i.account) byKey.set(i.account, [...(byKey.get(i.account) ?? []), i]);
  const worst: Record<ConnectionState, number> = { reconnect: 0, connecting: 1, unavailable: 2, paused: 3, connected: 4, configured: 5 };
  const out: ConnectionItem[] = [];
  const done = new Set<string>();
  for (const i of items) {
    // Mail vor Kalender, gleich in welcher Reihenfolge die Quellen sich angemeldet haben.
    const parts = i.group === "accounts" && i.account ? [...byKey.get(i.account)!].sort((a, b) => Number(a.icon === "calendar") - Number(b.icon === "calendar")) : undefined;
    // A provider with a missing calendar can have the same login as a different CalDAV server.
    // Never let that hide the setup action or make Remove operate on unrelated accounts.
    if (!parts || parts.length !== 2 || parts[0]!.icon !== "mail" || parts[1]!.icon !== "calendar" || parts[0]!.Finish) { out.push(i); continue; }
    if (done.has(i.account!)) continue;
    done.add(i.account!);
    const state = parts.map((p) => p.state).sort((a, b) => worst[a] - worst[b])[0]!;
    const services = parts.map((p) => (p.icon === "calendar" ? "Calendar" : "Mail"));
    // Confirmation is also used to opt in to contact sync. Never run that action during removal.
    const removes = parts.flatMap((p) => p.actions.filter((a) => a.danger && a.id.startsWith("remove")));
    const offerID = parts.find(p => p.offerID)?.offerID;
    const offerIDs = [...new Set(parts.flatMap((p) => (p.offerID ? [p.offerID] : [])))];
    const edit = parts.find((p) => p.Edit)?.Edit;
    // Lehnt die Mail das Passwort ab, hilft „Check again“ am Kalender nicht: dann führt der Weg über „Edit“.
    const fixInEdit = parts.some((p) => p.Edit && p.state === "reconnect" && !p.actions.some((a) => a.id === "reconnect"));
    const notice = parts.map((p) => p.notice).filter(Boolean).join(" · ");
    const text = parts.filter((p) => (p.state === state || p.actions.some(a => a.id.startsWith("contacts-"))) && p.stateText).map((p) => p.stateText!);
    out.push({
      ...(offerID ? { offerID } : {}), ...(offerIDs.length > 1 ? { offerIDs } : {}),
      id: `account:${i.account}`, group: "accounts", account: i.account, name: parts[0]!.name,
      detail: [i.account, services.join(" and ")].join(" · "), icon: parts[0]!.icon, state, serves: parts.map((p) => (p.icon === "calendar" ? "calendar" : "mail")),
      serviceStates: { mail: parts[0]!.state, calendar: parts[1]!.state },
      ...(parts[1]!.calendarRead ? { calendarRead: parts[1]!.calendarRead } : {}),
      ...(text.length ? { stateText: text.join(" · ") } : {}), ...(notice ? { notice } : {}),
      actions: [
        ...parts.flatMap((p) => p.actions.filter((a) => !removes.includes(a))),
        ...(removes.length ? [{ id: "remove", label: "Remove", danger: true, confirm: "Based forgets this account and its password for mail and calendar. Nothing changes in the account itself.", run: async () => { for (const a of removes) await a.run(); } }] : []),
      ],
      ...(edit ? { Edit: edit } : {}), ...(fixInEdit ? { fixInEdit } : {}),
    });
  }
  return out;
}

// MARK: Kalender-Anbieter (Hinweise im Formular)

/** Name und Zweck sind die Rückfallwerte der Quelle; wie die Angebote im Marktplatz heißen, steht in ./providers.ts. */
export interface CalendarKind { id: string; name: string; purpose: string; placeholder: string; steps: string; keywords: readonly string[] }

export const CALENDAR_KINDS: readonly CalendarKind[] = [
  { id: "google", name: "Google calendar link", purpose: "Subscribe to one Google calendar by its secret iCal link. Read only.",
    placeholder: "https://calendar.google.com/calendar/ical/…/basic.ics",
    steps: "In Google Calendar open Settings, pick your calendar, go to “Integrate calendar” and copy the “Secret address in iCal format”.",
    keywords: ["gmail", "gcal", "events", "meetings", "agenda"] },
  { id: "icloud", name: "iCloud calendar link", purpose: "Subscribe to one public iCloud calendar by its link. Read only.",
    placeholder: "webcal://p01-caldav.icloud.com/published/…",
    steps: "In the Calendar app share the calendar as “Public Calendar” and copy its link.",
    keywords: ["apple", "events", "meetings", "agenda"] },
  { id: "ics", name: "Calendar link", purpose: "Subscribe to any calendar by its iCal (.ics) link, such as Outlook. Read only.",
    placeholder: "https://…/calendar.ics",
    steps: "Copy the calendar's iCal or .ics link from its sharing settings.",
    keywords: ["ical", "ics", "webcal", "outlook", "fastmail", "events"] },
];

// MARK: Tastatur (Elija 11.12.2026: alles ohne Maus, wie in Home und Notifications: j/k, Enter, Esc)

export type ListKey = "next" | "prev" | "first" | "last" | "open" | "pause" | "reconnect" | "remove" | "leave";

/** Taste → Befehl der Liste. Mit Strg/⌘/Alt gehört die Taste der App, nicht der Liste. */
export function listKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): ListKey | undefined {
  if (e.metaKey || e.ctrlKey || e.altKey) return undefined;
  switch (e.key) {
    case "j": case "ArrowDown": return "next";
    case "k": case "ArrowUp": return "prev";
    case "Home": return "first";
    case "End": return "last";
    case "Enter": return "open";
    case "p": return "pause";
    case "r": return "reconnect";
    case "Backspace": case "Delete": return "remove";
    case "Escape": return "leave";
    default: return undefined;
  }
}

/** Nächste Zeile: ohne Auswahl die erste (bzw. letzte), an den Enden bleibt die Auswahl stehen. */
export function moveRow(keys: readonly string[], current: string | undefined, delta: 1 | -1): string | undefined {
  if (!keys.length) return undefined;
  const i = current === undefined ? -1 : keys.indexOf(current);
  if (i < 0) return delta > 0 ? keys[0] : keys[keys.length - 1];
  return keys[Math.min(keys.length - 1, Math.max(0, i + delta))];
}

/** Was Enter auf einer Verbindung tut: erst beheben, sonst bearbeiten, sonst auffrischen. */
export function primaryAction(item: Pick<ConnectionItem, "state" | "actions" | "Edit" | "fixInEdit">): { kind: "action"; id: string } | { kind: "edit" } | undefined {
  const fix = item.actions.find((a) => a.id === "reconnect");
  if (item.fixInEdit && item.Edit) return { kind: "edit" };
  if (item.state === "reconnect" && fix) return { kind: "action", id: fix.id };
  if (item.Edit) return { kind: "edit" };
  const resume = item.actions.find((a) => a.id === "resume" || a.id === "enable");
  return fix ? { kind: "action", id: fix.id } : resume ? { kind: "action", id: resume.id } : undefined;
}

// MARK: Marktplatz

/** Text zu „was darf die KI“ in einer Zeile des Marktplatzes. */
export const ACCESS_LABEL = { read: "Reads", write: "Reads and edits" } as const;
/** Dasselbe für Konten (Mail, Kalender, Kontakte): dort liest und schreibt Based selbst, nicht nur die KI. */
export const ACCOUNT_ACCESS_LABEL = { read: "Read only", write: "Read and write" } as const;

/** Abschnitt der Angebote ohne festen Anbieter (IMAP, CalDAV, Kalender-Link). */
export const OTHER_ACCOUNTS = "Other mail & calendar";

/** Abschnitt eines Angebots: sein Anbieter („Google“), sonst die eigene Kategorie oder der Titel seiner Gruppe. */
export const offerCategory = (o: { group: ConnectionGroup; category?: string | undefined; provider?: string | undefined }): string =>
  familyOf(o)?.name ?? o.category ?? (o.group === "accounts" ? OTHER_ACCOUNTS : GROUPS.find((g) => g.id === o.group)!.title);

/** Filter „was verbindet es“ (Mail, Calendar, Contacts): quer über alle Anbieter. Andere Bereiche springen damit hierher. */
export const PART_FILTERS: readonly ConnectionPart[] = ["mail", "calendar", "contacts"];
export const partCategory = (part: ConnectionPart): string => `part:${part}`;
const inCategory = (o: MarketOffer, category: string): boolean =>
  category.startsWith("part:") ? Boolean(o.connects?.includes(category.slice(5) as ConnectionPart)) : offerCategory(o) === category;

type MarketOffer = { id?: string | undefined; group: ConnectionGroup; category?: string | undefined; provider?: string | undefined; connects?: readonly ConnectionPart[] | undefined };
export interface MarketSection<T> { id: string; title: string; items: T[]; provider?: ProviderFamily }

/**
 * Abschnitte des Marktplatzes in fester Reihenfolge: zuerst je Anbieter mit mehreren Einträgen eine Gruppe (Google,
 * iCloud, Infomaniak, Fastmail), dann übrige Konten, die Kategorien in der Reihenfolge von `order`, übrige Werkzeuge,
 * zuletzt KI-Modelle. `category` filtert auf einen Abschnitt oder (`part:calendar`) auf das, was verbunden wird.
 */
export function marketplace<T extends MarketOffer>(list: readonly T[], opts: { ai?: boolean; order?: readonly string[]; category?: string } = {}): MarketSection<T>[] {
  const visible = list.filter((o) => opts.ai !== false || !GROUPS.find((g) => g.id === o.group)!.ai)
    .filter((o) => !opts.category || inCategory(o, opts.category));
  const titles = [...PROVIDER_FAMILIES.map((f) => f.name), OTHER_ACCOUNTS, ...(opts.order ?? []), GROUPS[1]!.title, GROUPS[2]!.title];
  for (const o of visible) if (!titles.includes(offerCategory(o))) titles.splice(titles.length - 2, 0, offerCategory(o));
  return titles
    .map((t): MarketSection<T> => {
      const provider = PROVIDER_FAMILIES.find((f) => f.name === t);
      // Innerhalb eines Abschnitts in der Reihenfolge von ./providers.ts (Mail, Kalender, Kontakte, Werkzeuge, zuletzt der Link).
      const items = visible.filter((o) => offerCategory(o) === t).map((o, i) => ({ o, i })).sort((a, b) => listingRank(a.o.id) - listingRank(b.o.id) || a.i - b.i).map((x) => x.o);
      return { id: t, title: t, items, ...(provider ? { provider } : {}) };
    })
    .filter((g) => g.items.length > 0);
}

/** Auswahl des Filters: „All“, dann was verbunden wird (Mail, Calendar, Contacts), dann die Abschnitte ohne Anbieter. */
export function marketCategories<T extends MarketOffer>(list: readonly T[], opts: { ai?: boolean; order?: readonly string[] } = {}): { id: string; label: string }[] {
  const sections = marketplace(list, opts);
  const offers = sections.flatMap((g) => g.items);
  return [
    { id: "all", label: "All" },
    ...PART_FILTERS.filter((p) => offers.some((o) => o.connects?.includes(p))).map((p) => ({ id: partCategory(p), label: PART_LABEL[p] })),
    ...sections.filter((g) => !g.provider && g.title !== OTHER_ACCOUNTS).map((g) => ({ id: g.id, label: g.title })),
  ];
}

/** Zeile unter dem Namen eines Angebots: wo es wirkt, was Based dort darf, wie man sich anmeldet. */
export function offerFacts(o: Pick<ConnectionOffer, "group" | "provider" | "worksIn" | "access" | "how">): string {
  const account = o.group === "accounts";
  return [
    o.worksIn && (account || o.provider) ? `Works in ${o.worksIn}` : undefined,
    o.access ? (account ? ACCOUNT_ACCESS_LABEL : ACCESS_LABEL)[o.access] : undefined,
    o.how,
  ].filter(Boolean).join(" · ");
}


/** Never display URL paths, embedded credentials, query strings or fragments. */
export function serverLabel(url?: string): string {
  if (!url) return "No server";
  try {
    const target = new URL(url);
    if (!["http:", "https:"].includes(target.protocol)) return "Unknown server";
    return ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) ? "This computer" : target.host;
  } catch { return "Unknown server"; }
}

/** Dasselbe mitten im Satz („stored on this computer“ statt „stored on This computer“). */
export function serverPlace(url?: string): string {
  const label = serverLabel(url);
  return label === "This computer" ? "this computer" : label === "No server" ? "no server" : label === "Unknown server" ? "an unknown server" : label;
}

/** A provider may offer several products. Filter installed services by the
 * actual account, retaining mail-only accounts with a direct calendar action. */
export function calendarConnection(item: ConnectionItem): boolean {
  return item.group === "accounts" && (item.icon === "calendar" || !!item.serves?.includes("calendar") || !!item.Finish);
}
