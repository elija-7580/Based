// BSD-207: „Move to“ aus dem Blockmenü – Zielseite suchen (Seitenverzeichnis der Shell, leer = zuletzt benutzt) und
// wählen; Pfeiltasten und Enter wie im @-Menü, Esc schließt. Das Verschieben selbst macht moveBlocksToPage.
import { useCallback, useEffect, useRef, useState } from "react";
import { MenuIcon } from "./menuIcons.js";
import { IconView } from "./phosphor.js";
import type { PageDirectory, PageRef } from "./env.js";

export interface MovePickerProps {
  pages: PageDirectory;
  /** Seite des Editors (kein Ziel). */
  selfID: string;
  /** Die bewegten Blöcke (eine bewegte Unterseite ist kein Ziel). */
  moving: readonly string[];
  onPick: (page: PageRef) => void;
  onClose: () => void;
}

export function MovePicker({ pages, selfID, moving, onPick, onClose }: MovePickerProps) {
  const search = useCallback(async (query: string) => {
    const results = await pages.search(query);
    return results.filter((p) => !p.trashed && moving.length > 0 && moveTargetAllowed(p.kind, p.id, selfID, moving));
  }, [pages, selfID, moving]);
  const n = moving.length;
  return <TargetPicker title="Move to" testID="block-move" search={search} onPick={onPick} onClose={onClose}
    placeholder={n === 1 ? "Move block to…" : `Move ${n} blocks to…`} />;
}

/** BSD-212: eine Datenbank für „Linked view of database“. */
export interface DatabaseRef {
  id: string;
  title: string;
  /** Pfad über dem Datenbank-Block. */
  path?: string | undefined;
}

/** Alle Datenbanken des Workspaces (Auswahl für verknüpfte Ansichten); `include` holt eine in den Store des Editors. */
export interface DatabaseSource {
  list(query: string): Promise<DatabaseRef[]>;
  include?: ((databaseID: string) => Promise<boolean>) | undefined;
}

/** BSD-212: „Linked view of database“ – Datenbank suchen und wählen, Bedienung wie „Move to“. */
export function DatabasePicker(props: { source: DatabaseSource; onPick: (db: DatabaseRef) => void; onClose: () => void }) {
  const { source, onPick, onClose } = props;
  const search = useCallback((query: string) => source.list(query), [source]);
  return <TargetPicker database title="Linked view of database" testID="database-link-picker"
    placeholder="Link to a database…" search={search} onPick={onPick} onClose={onClose} />;
}

/** BSD-210: eine Seite als Ziel wählen (Button „Open page“), Bedienung wie „Move to“. */
export function PageTargetPicker(props: { pages: PageDirectory; onPick: (page: PageRef) => void; onClose: () => void }) {
  const { pages, onPick, onClose } = props;
  const search = useCallback(async (query: string) => {
    const results = await pages.search(query);
    return results.filter((p) => !p.trashed && !p.missing && p.kind !== "database");
  }, [pages]);
  return <TargetPicker title="Choose a page" testID="page-target-picker" placeholder="Open which page…"
    search={search} onPick={onPick} onClose={onClose} />;
}

function TargetPicker(props: {
  title: string;
  testID: string;
  placeholder: string;
  database?: boolean;
  search: (query: string) => Promise<PageRef[]>;
  onPick: (item: PageRef) => void;
  onClose: () => void;
}) {
  const { search, database } = props;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PageRef[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    void search(query).then((r) => {
      if (!live) return;
      setResults(r.slice(0, 8));
      setActive(0);
    });
    return () => { live = false; };
  }, [search, query]);
  useEffect(() => input.current?.focus(), []);
  return (
    <div className="bx-move-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div className="bx-move" role="dialog" aria-label={props.title} data-testid={props.testID}>
        <input ref={input} className="bx-field" placeholder={props.placeholder} aria-label={database ? "Find a database" : "Find a page"}
          value={query} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") props.onClose();
            else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter") {
              e.preventDefault();
              const hit = results[active];
              if (hit) props.onPick(hit);
            }
          }} />
        <ul className="bx-picker-list" role="listbox" aria-label={database ? "Databases" : "Pages"}>
          {results.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <button type="button" className="bx-move-item" data-active={i === active} onMouseEnter={() => setActive(i)} onClick={() => props.onPick(p)}>
                <span className="bx-move-icon" aria-hidden="true">{database ? <MenuIcon name="database" /> : <IconView icon={p.icon} fallback={<MenuIcon name="page" />} />}</span>
                <span className="bx-move-text">
                  <span className="bx-move-title">{p.title || "Untitled"}</span>
                  {p.path ? <span className="bx-move-path">{p.path}</span> : null}
                </span>
              </button>
            </li>
          ))}
          {results.length === 0 ? <li className="bx-muted bx-move-empty">{database ? "No matching database." : "No matching page."}</li> : null}
        </ul>
      </div>
    </div>
  );
}

/** Ziele für „Move to“: Seiten und Zeilen (keine Datenbanken), nicht die eigene Seite und nichts, was bewegt wird. */
export function moveTargetAllowed(kind: string | undefined, id: string, selfID: string, moving: readonly string[]): boolean {
  return kind !== "database" && id !== selfID && !moving.includes(id);
}
