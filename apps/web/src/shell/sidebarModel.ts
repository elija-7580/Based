// BSD-153: die Seitenleiste als flache Zeilenliste (für die virtualisierte Liste). Nur Struktur und Auf/Zu-Zustand;
// Titel kommen beim Rendern aus der Titel-Tabelle, damit Tippen die Liste nicht neu aufbaut.
import { outlineNode, PRIVATE_SECTION, sectionKey, type Outline } from "@based/core";

export type SidebarRow =
  /** Abschnittskopf: Favorites, Teamspaces (mit „+“ für einen neuen Teamspace) oder Private (mit „+“ für eine Seite). */
  | { kind: "header"; key: string; label: string; group: string; section?: string; collapsed: boolean; /** „Private“ ohne Teamspaces: ihr Menü bietet „New teamspace…“ an. */ offerTeamspace?: true }
  /** Ein Teamspace unter „Teamspaces“: auf-/zuklappbar, seine Seiten darunter (Tiefe 1). */
  | { kind: "teamspace"; key: string; id: string; name: string; icon?: string; collapsed: boolean; count: number }
  | { kind: "page"; key: string; id: string; depth: number; hasChildren: boolean; expanded: boolean; database: boolean; /** Lässt sich nicht aufklappen (Datenbankzeile als Favorit). */ leaf?: true }
  /** Eine eigene App (apps/). */
  | { kind: "app"; key: string; id: string; name: string; icon: string }
  | { kind: "empty"; key: string; depth: number; parent: string };

export const FAVORITES = "favorites";
export const RECENT = "recent";
export const APPS = "apps";
/** So viele zuletzt geöffnete Seiten zeigt die Leiste ohne Seitenbaum. */
export const RECENT_ROWS = 6;

/**
 * Plätze für „Recent“, die sich nicht von selbst verschieben (Elija 24.12.2026: „immer zur gleichen Position“): Was in
 * der Liste steht, behält seinen Platz, auch wenn man es gerade geöffnet hat. Neu Geöffnetes nimmt den Platz dessen
 * ein, das herausfällt, und kommt sonst unten dazu.
 */
export function steadyRecent(shown: readonly string[], recent: readonly string[], max = RECENT_ROWS): string[] {
  const top = recent.slice(0, max);
  const fresh = top.filter((id) => !shown.includes(id));
  const slots = shown.slice(0, max).map((id) => (top.includes(id) ? id : fresh.shift()));
  return [...slots.filter((id): id is string => id !== undefined), ...fresh].slice(0, max);
}
export const TEAMSPACES = "teamspaces";

/**
 * Zeilen in Anzeigereihenfolge: Favorites, Teamspaces (je Teamspace eine Zeile mit seinen Seiten), Private.
 * Unterseiten nur unter aufgeklappten Seiten. `collapsed` enthält zugeklappte Abschnitte (`favorites`, `teamspaces`,
 * `private`) und zugeklappte Teamspaces (ihre ID).
 */
export function flattenSidebar(outline: Outline, expanded: ReadonlySet<string>, collapsed: ReadonlySet<string> = new Set(), opts: { guest?: boolean; /** Ohne Seitenbaum (Elija 24.12.2026): nur Favorites und diese zuletzt geöffneten Seiten. */ recent?: readonly string[] } = {}): SidebarRow[] {
  const rows: SidebarRow[] = [];
  const pages = (ids: readonly string[], depth: number, scope: string, path: Set<string>) => {
    for (const id of ids) {
      const node = outlineNode(outline, id);
      if (!node || path.has(id)) continue;
      const kids = outline.children[id] ?? [];
      // Eine Datenbankzeile als Favorit: was in ihr liegt, kennt die Leiste nicht, also gibt es nichts aufzuklappen.
      const leaf = !outline.nodes[id];
      const exp = !leaf && expanded.has(id);
      const key = `${scope}/${id}`;
      rows.push({ kind: "page", key, id, depth, hasChildren: kids.length > 0, expanded: exp, database: node.kind === "database", ...(leaf ? { leaf: true as const } : {}) });
      if (!exp) continue;
      if (kids.length === 0) {
        if (node.kind === "page") rows.push({ kind: "empty", key: key + "/empty", depth: depth + 1, parent: id });
        continue;
      }
      path.add(id);
      pages(kids, depth + 1, key, path);
      path.delete(id);
    }
  };
  // Eigene Apps stehen oben: sie sind feste Orte wie die Bereiche darüber. Ohne Apps kein leerer Abschnitt.
  if (outline.apps?.length && !opts.guest) {
    const c = collapsed.has(APPS);
    rows.push({ kind: "header", key: "h/" + APPS, label: "Apps", group: APPS, collapsed: c });
    if (!c) for (const a of outline.apps) rows.push({ kind: "app", key: "app/" + a.id, ...a });
  }
  if (outline.favorites.length > 0) {
    const c = collapsed.has(FAVORITES);
    rows.push({ kind: "header", key: "h/" + FAVORITES, label: "Favorites", group: FAVORITES, collapsed: c });
    if (!c) pages(outline.favorites, 0, "fav", new Set());
  }
  if (opts.guest) {
    // BSD-235: ein Gast sieht nur, was mit ihm geteilt ist – ein Abschnitt, kein „+“, keine Teamspaces.
    const c = collapsed.has(PRIVATE_SECTION);
    rows.push({ kind: "header", key: "h/" + PRIVATE_SECTION, label: "Shared with you", group: PRIVATE_SECTION, collapsed: c });
    if (!c) for (const s of [...outline.sections].reverse()) pages(outline.children[sectionKey(s.id)] ?? [], 0, "s:" + s.id, new Set());
    return rows;
  }
  if (opts.recent) {
    // Was schon unter Favorites steht, wird nicht wiederholt; Seiten im Papierkorb fehlen im Gerüst und fallen weg.
    const ids = opts.recent.filter((id) => outline.nodes[id] && !outline.favorites.includes(id)).slice(0, RECENT_ROWS);
    if (ids.length > 0) {
      const c = collapsed.has(RECENT);
      rows.push({ kind: "header", key: "h/" + RECENT, label: "Recent", group: RECENT, collapsed: c });
      if (!c) pages(ids, 0, "rec", new Set());
    }
    return rows;
  }
  const teamspaces = outline.sections.filter((s) => s.id !== PRIVATE_SECTION);
  // 22. 11. 2026 (wie basednotes.app): ohne Teamspaces kein leerer Abschnitt – angelegt wird über das Menü an „Private“.
  const tc = collapsed.has(TEAMSPACES);
  if (teamspaces.length > 0) rows.push({ kind: "header", key: "h/" + TEAMSPACES, label: "Teamspaces", group: TEAMSPACES, collapsed: tc });
  if (!tc) {
    for (const s of teamspaces) {
      const c = collapsed.has(s.id);
      const kids = outline.children[sectionKey(s.id)] ?? [];
      const row: SidebarRow = { kind: "teamspace", key: "ts/" + s.id, id: s.id, name: s.name, collapsed: c, count: kids.length };
      if (s.icon) row.icon = s.icon;
      rows.push(row);
      if (!c) pages(kids, 1, "s:" + s.id, new Set());
    }
  }
  const pc = collapsed.has(PRIVATE_SECTION);
  rows.push({ kind: "header", key: "h/" + PRIVATE_SECTION, label: "Private", group: PRIVATE_SECTION, section: PRIVATE_SECTION, collapsed: pc, ...(teamspaces.length === 0 ? { offerTeamspace: true as const } : {}) });
  if (!pc) pages(outline.children[sectionKey(PRIVATE_SECTION)] ?? [], 0, "s:" + PRIVATE_SECTION, new Set());
  return rows;
}

/** Index der ersten Zeile, die die Seite zeigt (für „aktive Seite sichtbar halten“). */
export const rowIndexOf = (rows: readonly SidebarRow[], id: string | undefined) =>
  id === undefined ? -1 : rows.findIndex((r) => r.kind === "page" && r.id === id && !r.key.startsWith("fav/"));

/** Alle Vorfahren einer Seite (zum Aufklappen bis zur aktiven Seite). */
export function ancestorsInOutline(outline: Outline, id: string): string[] {
  const out: string[] = [];
  let p = outline.nodes[id]?.parent;
  for (let n = 0; p && n < 1000; n++) {
    out.unshift(p);
    p = outline.nodes[p]?.parent;
  }
  return out;
}

/**
 * Was in der Seitenleiste aufgeklappt ist: von Hand Aufgeklapptes (gemerkt) und der Weg zur offenen Seite (`path`,
 * nur solange sie offen ist) – ohne die Vorfahren, die man für diese Seite wieder zugeklappt hat.
 */
export function openPages(byHand: ReadonlySet<string>, path: readonly string[], dismissed?: ReadonlySet<string>): ReadonlySet<string> {
  const extra = path.filter((id) => !byHand.has(id) && !dismissed?.has(id));
  return extra.length ? new Set([...byHand, ...extra]) : byHand;
}

/** Wo eine gezogene Seite landet: oberes/unteres Viertel = davor/dahinter, Mitte = hinein. */
export function dropZone(offsetY: number, height: number, canNest: boolean): "before" | "inside" | "after" {
  const f = height > 0 ? offsetY / height : 0.5;
  if (!canNest) return f < 0.5 ? "before" : "after";
  return f < 0.25 ? "before" : f > 0.75 ? "after" : "inside";
}

/**
 * Darf die gezogene Seite dorthin? Sie muss hier bekannt sein (nicht aus einem anderen Workspace), und wer sie oder ihren
 * neuen Platz nur ansehen darf, verschiebt nichts (Gast mit „Can view“). `mayEdit` ist für den Besitzer immer wahr.
 */
export function mayDrop(outline: Outline | undefined, id: string, row: SidebarRow, zone: "before" | "inside" | "after", mayEdit: (id: string) => boolean): boolean {
  if (!outline?.nodes[id] || !mayEdit(id)) return false;
  return row.kind !== "page" || mayEdit(zone === "inside" ? row.id : outline.nodes[row.id]?.parent ?? row.id);
}

/**
 * Die Plätze von „Recent“ aus dem ganzen Verlauf: die jüngsten Seiten, die es noch gibt und die nicht schon unter
 * Favorites stehen, auf ihren bisherigen Plätzen. Erst aussieben, dann Plätze vergeben: sonst landet neu Geöffnetes
 * hinter den sichtbaren Zeilen und Recent veraltet.
 */
export function recentRows(shown: readonly string[], history: readonly string[], outline: Outline, max = RECENT_ROWS): string[] {
  return steadyRecent(shown, history.filter((id) => outline.nodes[id] && !outline.favorites.includes(id)), max);
}

/**
 * ⇧-Klick über Zeilen: die Seiten vom Anker bis zur geklickten Zeile. Zeilen haben eigene Schlüssel, weil eine Seite in
 * „Recent“ zweimal stehen kann (selbst geöffnet und unter ihrer aufgeklappten Elternseite). Ohne passenden Schlüssel
 * (Favorites, zugeklappt) zählt die erste Zeile der Seite.
 */
export function pickRows(rows: readonly { key: string; id: string }[], from: { id: string; key?: string | undefined }, to: { id: string; key?: string | undefined }): string[] {
  const keyOf = (x: { id: string; key?: string | undefined }) => (rows.find((r) => r.key === x.key) ?? rows.find((r) => r.id === x.id))?.key ?? "";
  const ids = new Map(rows.map((r) => [r.key, r.id]));
  return [...new Set(pickRange(rows.map((r) => r.key), keyOf(from), keyOf(to)).map((k) => ids.get(k)!))];
}

/** BSD-203: Seiten zwischen `from` und `to` (beide eingeschlossen) in Anzeige-Reihenfolge; leer, wenn eine fehlt. */
export function pickRange(order: readonly string[], from: string, to: string): string[] {
  const a = order.indexOf(from), b = order.indexOf(to);
  if (a < 0 || b < 0) return [];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Was um eine Seite herum liegt, für das Blatt „Pages around this one“ der iPhone-App: der Weg nach oben, was in ihr liegt, was neben ihr. */
export function pagesAround(outline: Outline | undefined, id: string, max = NEIGHBOURS): { title: string; ids: string[] }[] {
  const node = outline?.nodes[id];
  if (!outline || !node) return [];
  // Jede Seite steht einmal da, und nur, wenn es sie in der Seitenliste gibt: Zeilen tragen die Seite als Kennung.
  const seen = new Set([id]);
  const fresh = (ids: readonly string[]) => ids.filter((x) => outline.nodes[x] && !seen.has(x) && seen.add(x));
  const above: string[] = [];
  for (let at = node.parent; at && outline.nodes[at] && !seen.has(at); at = outline.nodes[at]!.parent) { seen.add(at); above.unshift(at); }
  const inside = fresh(outline.children[id] ?? []);
  const row = outline.children[node.parent ?? sectionKey(node.section)] ?? [];
  // Sehr viele Nachbarn: die um diese Seite herum, nicht die ersten der Liste.
  const from = Math.max(0, Math.min(row.indexOf(id) - Math.floor(max / 2), row.length - max));
  const beside = fresh(row.slice(from, from + max + 1)).slice(0, max);
  return [{ title: "Above", ids: above }, { title: "Inside", ids: inside }, { title: "Next to it", ids: beside }].filter((s) => s.ids.length);
}
/** Mehr Zeilen nebeneinander zeichnet das Blatt nicht. */
const NEIGHBOURS = 1000;

/** Liegt überhaupt etwas um die Seite herum? Billig genug für jedes Zeichnen der Seite, im Gegensatz zur Liste selbst. */
export function hasPagesAround(outline: Outline | undefined, id: string): boolean {
  const node = outline?.nodes[id];
  if (!outline || !node) return false;
  const other = (x: string) => x !== id && !!outline.nodes[x];
  return (!!node.parent && other(node.parent)) || (outline.children[id] ?? []).some(other) || (outline.children[node.parent ?? sectionKey(node.section)] ?? []).some(other);
}
