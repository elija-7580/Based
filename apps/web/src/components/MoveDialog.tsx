// „Move to…“: Ziel für eine oder mehrere Seiten wählen – Private, ein Teamspace oder eine andere Seite. Aus der
// Seitenleiste (Seitenmenü) und der Library (Bulk-Aktion). Astryx-Dialog mit Suchfeld und Liste; die Ziele kommen aus
// der Seitenleisten-Struktur, verschoben wird im Store-Worker (ein Undo-Schritt).
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedDialog } from "@based/ui/astryx";
import { IconView } from "@based/editor";
import { useReturnFocus } from "@based/ui/native";
import { VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createFuzzyIndex, PRIVATE_SECTION, type Outline } from "@based/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons.js";
import { movedText, runUndoable } from "../shell/pageUndo.js";
import type { ShellState, StoreClient } from "../worker/client.js";

export type MoveTarget = { kind: "section"; id: string; label: string; icon?: string } | { kind: "page"; id: string; label: string; path: string; icon?: string };

const MAX_PAGES = 40;

/** Seiten, in die `ids` nicht dürfen: sie selbst und alles darunter. */
function blocked(outline: Outline, ids: readonly string[]): Set<string> {
  const out = new Set<string>();
  const walk = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const k of outline.children[id] ?? []) walk(k);
  };
  ids.forEach(walk);
  return out;
}

/** Ziele für „Move to…“: Abschnitte zuerst, dann Seiten (keine Datenbanken, nichts unterhalb der bewegten Seiten). */
export function moveTargets(outline: Outline, titles: ReadonlyMap<string, string>, ids: readonly string[], query: string, limit = MAX_PAGES): { sections: MoveTarget[]; pages: MoveTarget[]; more: number } {
  const q = query.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
  const sections: MoveTarget[] = [];
  for (const s of outline.sections) {
    if (q && !s.name.toLowerCase().includes(q)) continue;
    const t: MoveTarget = { kind: "section", id: s.id, label: s.name };
    if (s.icon) t.icon = s.icon;
    sections.push(t);
  }
  const no = blocked(outline, ids);
  const sectionName = new Map(outline.sections.map((s) => [s.id, s.name]));
  const pages: MoveTarget[] = [], inside: MoveTarget[] = [];
  let more = 0;
  for (const [id, node] of Object.entries(outline.nodes)) {
    if (node.kind !== "page" || no.has(id)) continue;
    const label = titles.get(id) ?? "Untitled";
    const named = !q || label.toLowerCase().includes(q);
    if (named && pages.length >= limit) { more += 1; continue; }
    const chain: string[] = [];
    for (let p = node.parent, n = 0; p && n < 50; p = outline.nodes[p]?.parent, n++) chain.unshift(titles.get(p) ?? "Untitled");
    // Gleichnamige Seiten trennt nur ihr Ordner: er zählt mit, nach den Treffern im Titel.
    if (!named) {
      const place = [...chain, label].join(" ").toLowerCase();
      if (!words.every((w) => place.includes(w))) continue;
      if (inside.length >= limit) { more += 1; continue; }
    }
    const t: MoveTarget = { kind: "page", id, label, path: [sectionName.get(node.section) ?? "Private", ...chain].join(" / ") };
    if (node.icon) t.icon = node.icon;
    (named ? pages : inside).push(t);
  }
  const byName = (a: MoveTarget, b: MoveTarget) => a.label.localeCompare(b.label, undefined, { sensitivity: "base", numeric: true });
  const shown = [...pages.sort(byName), ...inside.sort(byName)];
  return { sections, pages: shown.slice(0, limit), more: more + Math.max(0, shown.length - limit) };
}

export const MoveDialog = guarded("MoveDialog", MoveDialogContent);
function MoveDialogContent({ client, state, ids, onClose, onMoved }: { client: StoreClient; state: ShellState; ids: readonly string[]; onClose: () => void; onMoved?: (target: MoveTarget) => void }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  useReturnFocus(); // BSD-304
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const [error, setError] = useState<string | undefined>();
  const outline = state.outline;
  const targets = useMemo(() => (outline ? moveTargets(outline, state.titles, ids, query) : { sections: [], pages: [], more: 0 }), [outline, state.titles, ids, query]);
  /** „Private“ unter jeder Seite sagt nichts, solange es nur diesen Bereich gibt. */
  const severalSections = (outline?.sections.length ?? 0) > 1;
  const what = ids.length === 1 ? `“${state.titles.get(ids[0]!) ?? "Untitled"}”` : `${ids.length} items`;

  const move = async (t: MoveTarget) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const ok = t.kind === "section"
        ? await runUndoable(client, { op: "moveToSection", ids: [...ids], section: t.id }, movedText(ids.length, t.label))
        : await runUndoable(client, { op: "moveInto", ids: [...ids], parent: t.id }, movedText(ids.length, t.label));
      if (!open.current) return; // eine späte Antwort schließt nie das nächste Fenster
      if (!ok) {
        setError("Nothing to move there — a page can't go inside itself.");
        setBusy(false);
        return;
      }
      onMoved?.(t);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const tile = (t: MoveTarget) => (
    <span className="move-tile" aria-hidden="true">
      <IconView icon={t.icon} fallback={<Icon name={t.kind === "page" ? "page" : t.id === PRIVATE_SECTION ? "lock" : "teamspace"} size={16} />} />
    </span>
  );

  return (
    // BSD-352: Hülle und Knopf aus @based/ui/astryx.
    <BasedDialog open busy={busy} onClose={onClose} title={`Move ${what} to`} width={480} testID="move-dialog"
      actions={<BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={onClose} />}>
      <VStack gap={3}>
              <TextInput type="search" label="Find a page or teamspace" isLabelHidden placeholder="Find a page or teamspace" value={query} onChange={setQuery} hasAutoFocus hasClear />
              {error ? <p role="alert" className="dialog-error">{error}</p> : null}
              <div className="move-list">
                {targets.sections.length ? (
                  <List density="compact" aria-label="Sections">
                    {targets.sections.map((t) => (
                      <ListItem key={t.id} label={t.label} startContent={tile(t)} isDisabled={busy} onClick={() => void move(t)} />
                    ))}
                  </List>
                ) : null}
                {targets.pages.length ? (
                  <List density="compact" aria-label="Pages">
                    {targets.pages.map((t) => (
                      <ListItem key={t.id} label={t.label} description={t.kind === "page" && (severalSections || t.path.includes(" / ")) ? t.path : undefined} startContent={tile(t)} isDisabled={busy} onClick={() => void move(t)} />
                    ))}
                  </List>
                ) : null}
                {targets.more > 0 ? <Text type="supporting" color="secondary">{targets.more} more. Type to narrow down.</Text> : null}
                {targets.sections.length + targets.pages.length === 0 ? <Text type="body" color="secondary">No matching destination.</Text> : null}
              </div>
            </VStack>
    </BasedDialog>
  );
}

export interface PickedPage { id: string; label: string; path: string; icon?: string; kind: "page" | "database" }

/** Seiten und Datenbanken (ohne Papierkorb) mit Pfad – Grundlage der Seitenwahl. */
export function pickablePages(outline: Outline, titles: ReadonlyMap<string, string>): PickedPage[] {
  const trashed = new Set((outline.trash ?? []).map((t) => t.id));
  const sectionName = new Map(outline.sections.map((s) => [s.id, s.name]));
  const out: PickedPage[] = [];
  for (const [id, node] of Object.entries(outline.nodes)) {
    if ((node.kind !== "page" && node.kind !== "database") || trashed.has(id)) continue;
    const chain: string[] = [];
    for (let p = node.parent, n = 0; p && n < 50; p = outline.nodes[p]?.parent, n++) chain.unshift(titles.get(p) || "Untitled");
    const t: PickedPage = { id, label: titles.get(id) || "Untitled", path: [sectionName.get(node.section) ?? "Private", ...chain].join(" / "), kind: node.kind };
    if (node.icon) t.icon = node.icon;
    out.push(t);
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base", numeric: true }));
}

/**
 * Feedback 14. 11.: Seite wählen (z. B. Home) mit Suche statt einer langen Auswahlliste. Einmal indexiert, sucht über
 * Titel und Pfad, tolerant (Wortanfänge, Abkürzungen, ein Tippfehler); höchstens 40 Treffer auf einmal.
 */
export const PagePickerDialog = guarded("PagePickerDialog", PagePickerDialogContent);
function PagePickerDialogContent({ state, title, pagesOnly, onPick, onClose }: { state: ShellState; pagesOnly?: boolean; title: string; onPick: (page: PickedPage) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  useReturnFocus();
  const outline = state.outline;
  const index = useMemo(() => createFuzzyIndex(outline ? pickablePages(outline, state.titles).filter(p => !pagesOnly || p.kind === "page") : [], (p) => ({ label: p.label, terms: [p.path] })), [outline, state.titles, pagesOnly]);
  const hits = useMemo(() => index.search(query, MAX_PAGES + 1), [index, query]);
  const shown = hits.slice(0, MAX_PAGES);
  return (
    <BasedDialog open onClose={onClose} title={title} width={480} testID="page-picker"
      actions={<BasedButton label="Cancel" variant="ghost" onClick={onClose} />}>
      <VStack gap={3}>
        <TextInput type="search" label="Find a page" isLabelHidden placeholder="Find a page" value={query} onChange={setQuery} hasAutoFocus hasClear />
        <div className="move-list">
          {shown.length ? (
            <List density="compact">
              {shown.map((p) => (
                <ListItem key={p.id} label={p.label} description={(outline?.sections.length ?? 0) > 1 || p.path.includes(" / ") ? p.path : undefined} onClick={() => onPick(p)}
                  startContent={<span className="move-tile" aria-hidden="true"><IconView icon={p.icon} fallback={<Icon name={p.kind === "database" ? "database" : "page"} size={16} />} /></span>} />
              ))}
            </List>
          ) : <Text type="body" color="secondary">{index.size ? "No matching page." : "No pages yet."}</Text>}
          {hits.length > MAX_PAGES ? <Text type="supporting" color="secondary">More pages match. Type to narrow down.</Text> : null}
        </div>
      </VStack>
    </BasedDialog>
  );
}
