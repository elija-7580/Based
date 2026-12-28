// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Objekte in der App (Plan „Based benutzbar machen“, Etappe 1, 12.12.2026): Jede Zeile, die ein Ding zeigt, trägt
// `data-object="<art>:<id>"`. Daraus folgen überall gleich: Rechtsklick mit den Befehlen dieser Art (Apple HIG:
// nur Passendes, wenige Einträge, Löschen zuletzt), „Copy link“ mit der einen Adresse `based://<art>/<id>` und
// das Öffnen eines eingefügten Links. Bereiche melden ihre eigenen Befehle mit `registerObjectActions` an, statt
// eigene Menüs zu bauen.
import { syncConfig } from "./storage.js";
import { notionLink } from "@based/brain/mcp";
import { objectLink, parseObjectLink, type ObjectLinkRef } from "@based/core";
import { routeFromHash, type Route } from "./router.js";

export type ObjectRef = ObjectLinkRef;

/** Ein Eintrag im Objektmenü (gleiche Form wie die Einträge des Kontextmenüs). */
export interface ObjectAction {
  label: string;
  icon?: string;
  /** Taste oder kurzer Zusatz rechts. */
  hint?: string;
  /** Löschen, Entfernen: steht immer am Ende. */
  destructive?: boolean;
  run: () => void;
}

export interface ObjectContext {
  open: (route: Route, how?: "tab" | "split") => void;
  copy: (text: string) => void;
}

/** Wo eine Art in der App wohnt. Arten ohne eigene Seite öffnen ihren Bereich. */
export function routeOfObject(ref: ObjectRef): Route | undefined {
  switch (ref.type) {
    case "notion": return /^[a-f0-9-]{36}$/.test(ref.id) ? {name:"connections",setup:`notion/${ref.id}`} : undefined;
    case "page": case "task": return { name: "page", id: ref.id, ...(ref.block ? { block: ref.block } : {}) };
    case "person": return { name: "customer", id: ref.id };
    case "company": return { name: "customer", id: ref.id, kind: "company" };
    case "call": return { name: "call", id: ref.id };
    case "mail": return { name: "mail", thread: ref.id };
    case "file": return { name: "drive", file: ref.id };
    case "folder": return { name: "drive", folder: ref.id };
    case "request": return { name: "notifications", request: ref.id };
    case "run": return { name: "agent", id: ref.id };
    case "project": return { name: "project", id: ref.id };
    case "plan": return { name: "team", plan: ref.id };
    // Codex-Review F04–F06: der Link wählt genau dieses Ding im passenden Reiter
    case "agent": return { name: "team", tab: "agents", item: ref.id };
    case "squad": return { name: "team", tab: "squads", item: ref.id };
    case "routine": return { name: "team", tab: "routines", item: ref.id };
    case "event": return { name: "calendar", event: ref.id };
    case "chat": return { name: "chat", id: ref.id, ...(ref.block ? { message: ref.block } : {}) };
    default: return undefined;
  }
}

/** Umkehrung für Adressen der App (`…#page-<id>`, `#customer-<id>` …), die jemand kopiert hat. */
export function objectOfRoute(r: Route): ObjectRef | undefined {
  switch (r.name) {
    case "connections": return r.setup?.startsWith("notion/") && r.setup !== "notion/browse" ? {type:"notion",id:r.setup.slice(7)} : undefined;
    case "page": return { type: "page", id: r.id, ...(r.block ? { block: r.block } : {}) };
    case "customer": return { type: r.kind === "company" ? "company" : "person", id: r.id };
    case "call": return { type: "call", id: r.id };
    case "calendar": return r.event ? { type: "event", id: r.event } : undefined;
    case "mail": return r.thread ? { type: "mail", id: r.thread } : undefined;
    case "drive": return r.file ? { type: "file", id: r.file } : r.folder ? { type: "folder", id: r.folder } : undefined;
    case "notifications": return r.request ? { type: "request", id: r.request } : undefined;
    case "agent": return { type: "run", id: r.id };
    case "project": return { type: "project", id: r.id };
    case "chat": return r.id ? { type: "chat", id: r.id, ...(r.message ? { block: r.message } : {}) } : undefined;
    case "team": return r.plan ? { type: "plan", id: r.plan } : r.item ? { type: r.tab === "squads" ? "squad" : r.tab === "routines" ? "routine" : "agent", id: r.item } : undefined;
    default: return undefined;
  }
}

/** Führt die Adresse zu Based (diese App, die Mac-App, der verbundene Server)? Jede andere Seite mit `#…` bleibt ein Weblink. */
function ownAddress(link: string, server: string | undefined): boolean {
  try {
    const to = new URL(link);
    if (to.protocol === "tauri:" || to.hostname === "tauri.localhost") return true;
    if (typeof location !== "undefined" && to.origin !== "null" && to.origin === location.origin) return true;
    // Die Web-App liegt oft auf einem anderen Port als der Abgleich.
    return !!server && /^https?:$/.test(to.protocol) && to.hostname === new URL(server).hostname;
  } catch { return false; }
}

/**
 * Ein Ding aus beliebigem Link-Text: `based://<art>/<id>`, eine Adresse der App mit `#…` (auch die alte aus der
 * Mac-App, `tauri://localhost/#page-…`) oder ein Teilen-Link mit `#page-…`. Sonst `undefined`.
 */
export function objectFromLink(raw: string, server = syncConfig.get()?.url): ObjectRef | undefined {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return undefined;
  const id = notionLink(s);
  if (id) return {type:"notion",id};
  const direct = parseObjectLink(s);
  if (direct) return direct;
  const hashAt = s.indexOf("#");
  if (hashAt < 0 || !/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return undefined;
  const hash = s.slice(hashAt + 1);
  if (!hash || !ownAddress(s, server)) return undefined;
  return objectOfRoute(routeFromHash(hash));
}

export const linkOf = (ref: ObjectRef) => objectLink(ref);

/** `data-object`-Wert einer Zeile. Ids dürfen „:“ enthalten (Mail-IDs), die Art nicht. */
export const objectAttr = (type: string, id: string) => `${type}:${id}`;

export function readObjectAttr(value: string | null | undefined): ObjectRef | undefined {
  if (!value) return undefined;
  // Erwähnungen im Editor tragen die ganze Adresse (Etappe 3)
  if (value.startsWith("based://")) return parseObjectLink(value);
  const at = value.indexOf(":");
  if (at <= 0 || at === value.length - 1) return undefined;
  return { type: value.slice(0, at), id: value.slice(at + 1) };
}

/**
 * Das Ding unter dem Zeiger: die innerste Zeile mit `data-object`, sonst ein Link der App (`<a href="#customer-…">`),
 * dessen Ziel ein Ding ist. So bekommen auch Zeilen, die schon als Link gebaut sind, ohne Zutun ihr Menü.
 */
export function objectAt(target: Element | null): { ref: ObjectRef; el: HTMLElement; /** Bei einem Link sein genaues Ziel, samt Reiter. */ route?: Route } | undefined {
  const tagged = target?.closest<HTMLElement>("[data-object]");
  const link = target?.closest<HTMLAnchorElement>("a[href^='#']");
  // Die innere Stelle gewinnt: ein Link in einer markierten Zeile meint das Ziel des Links.
  if (link && (!tagged || tagged.contains(link))) {
    const route = routeFromHash(link.getAttribute("href")!.slice(1)), ref = objectOfRoute(route);
    if (ref) return { ref, el: link, route };
  }
  const ref = readObjectAttr(tagged?.dataset.object);
  return tagged && ref ? { ref, el: tagged } : undefined;
}

type Provider = (ref: ObjectRef, el: HTMLElement, ctx: ObjectContext) => ObjectAction[];
const providers = new Map<string, Set<Provider>>();

/** Befehle einer Art anmelden (z. B. Mail: Reply, Archive). Liefert die Funktion zum Abmelden. */
export function registerObjectActions(type: string, provider: Provider): () => void {
  let set = providers.get(type);
  if (!set) providers.set(type, (set = new Set()));
  set.add(provider);
  return () => { set!.delete(provider); };
}

type LeadProvider = (ref: ObjectRef, el: HTMLElement) => ObjectAction[][];
const leads = new Map<string, Set<LeadProvider>>();
/** Befehle des Bereichs, in dem die Zeile steht (Mail: Reply, Archive …): eigene Gruppen gleich nach „Open“, vor dem, was für alle Dinge gilt. */
export function registerObjectLead(type: string, provider: LeadProvider): () => void {
  let set = leads.get(type);
  if (!set) leads.set(type, (set = new Set()));
  set.add(provider);
  return () => { set!.delete(provider); };
}

// Review 3, Restarbeit 2: eigene Menüs der Bereiche (Drive, Datenbank-Zeilen …) zeigen dieselben Befehle wie der
// Rechtsklick auf ein Ding. Die App setzt dafür einmal ihren Kontext (öffnen, kopieren).
let shared: ObjectContext | undefined;
export function setObjectContext(ctx: ObjectContext | undefined) { shared = ctx; }

/** Die gemeinsamen Befehle eines Dings ohne „Open“ und ohne Löschen – zum Anhängen an ein eigenes Menü. */
export function sharedObjectActions(ref: ObjectRef, el: HTMLElement): ObjectAction[] {
  const ctx = shared;
  if (!ctx) return [];
  const own: ObjectAction[] = [];
  for (const p of providers.get(ref.type) ?? []) own.push(...p(ref, el, ctx));
  return [...own.filter((a) => !a.destructive), { label: "Copy link", icon: "link", run: () => ctx.copy(linkOf(ref)) }];
}

export const OBJECT_NOUN: Record<string, string> = {
  notion: "Notion", page: "page", task: "task", project: "project", person: "person", company: "company", call: "meeting", mail: "conversation",
  event: "event", file: "file", folder: "folder", agent: "agent", squad: "squad", run: "run", routine: "routine", plan: "plan", chat: "chat",
};

/**
 * Das Menü für ein Ding: Öffnen (mit Tab und Split, wenn es eine Seite hat), dann die Befehle der Art, dann „Copy
 * link“, Löschen zuletzt. „Open“ auf einem Link führt genau dorthin, wohin er zeigt (`route`; Astra, E16-024). Höchstens drei Gruppen (Apple HIG,
 * Context menus), dazu die des Bereichs (`registerObjectLead`).
 */
export function objectMenu(ref: ObjectRef, el: HTMLElement, ctx: ObjectContext, route = routeOfObject(ref)): Array<ObjectAction | { separator: true }> {
  const open: ObjectAction[] = route
    ? [
      { label: "Open", icon: "forward", run: () => ctx.open(route) },
      ...(route.name === "page" ? [{ label: "Open in new tab", icon: "expand", run: () => ctx.open(route, "tab") }, { label: "Open in split view", icon: "split", run: () => ctx.open(route, "split") }] : []),
    ]
    : [];
  const own: ObjectAction[] = [];
  for (const p of providers.get(ref.type) ?? []) own.push(...p(ref, el, ctx));
  const safe = own.filter((a) => !a.destructive);
  const danger = own.filter((a) => a.destructive);
  const copy: ObjectAction = { label: "Copy link", icon: "link", run: () => ctx.copy(linkOf(ref)) };
  const lead = [...(leads.get(ref.type) ?? [])].flatMap((p) => p(ref, el));
  const groups = [open, ...lead, [...safe, copy], danger].filter((g) => g.length > 0);
  return groups.flatMap((g, i) => (i === 0 ? g : [{ separator: true as const }, ...g]));
}
