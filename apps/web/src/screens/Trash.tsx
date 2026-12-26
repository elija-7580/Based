// Papierkorb: gelöschte Seiten, Datenbanken und Zeilen (neueste zuerst) – wiederherstellen oder endgültig löschen.
import { AreaActions } from "../shell/AreaActions.js";
import { useBatchSelection, useListPreference } from "../shell/batchSelection.js";
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton, BasedEmpty, BasedField, BasedPicker } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons.js";
import { fromSwift, relative } from "../shell/format.js";
import { guestKeepsTrash, guestTrashHint, mayDeleteForever } from "../shell/guest.js";
import { restoreTargets } from "../shell/guestTrash.js";
import type { ShellState, StoreClient } from "../worker/client.js";

const PAGE = 100;

export const Trash = guarded("Trash", TrashContent);
function TrashContent({ client, state, onOpenPage }: { client: StoreClient; state: ShellState; onOpenPage: (id: string) => void }) {
  const items = state.outline?.trash ?? [];
  const [query, setQuery] = useState("");
  const [sort, setSort] = useListPreference("trash.sort", "recent");
  const entries = items.filter(e => (state.titles.get(e.id) ?? "Untitled").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  if (sort === "name") entries.sort((a,b) => (state.titles.get(a.id) ?? "").localeCompare(state.titles.get(b.id) ?? ""));
  const [restored, setRestored] = useState<string[]>([]);
  const [error, setError] = useState(false);
  // Die Frage gilt für genau diese Seiten; was währenddessen in den Papierkorb kommt, bleibt liegen.
  const [confirm, setConfirm] = useState<string[]>();
  // BSD-505: „Delete forever“ an einer Zeile fragt in der Zeile nach (wie „Empty Trash“) – ein Klick löscht nichts.
  const [asking, setAsking] = useState<string | undefined>();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (asking) list.current?.querySelector<HTMLButtonElement>(`[data-asking="${CSS.escape(asking)}"] button`)?.focus();
  }, [asking]);
  const forever = mayDeleteForever();
  // Nach „alles löschen“ liegen hier Tausende Seiten; alle als Zeilen zu zeichnen machte jeden Klick träge.
  // Erst eine Seite voll, auf Wunsch mehr. „Empty Trash“ gilt immer für alle.
  const [shown, setShown] = useState(PAGE);
  // „Papierkorb leeren“ mit Tausenden Seiten dauert: sofort zeigen, dass es läuft, und nicht doppelt auslösen.
  const [emptying, setEmptying] = useState<number | undefined>();
  const batch = useBatchSelection(entries.slice(0, shown).map(e => e.id));
  const restore = async (picked: string[], undo = false) => {
    setError(false);
    try {
      // Gast: eine Seite kommt nur an ihre alte Stelle zurück – liegt die Seite darüber auch hier, kommt sie mit.
      const ids = undo ? picked : await restoreTargets(client, picked, items);
      await client.command({ op: undo ? "trash" : "restore", ids });
      setRestored(undo ? [] : ids);
      batch.clear();
    } catch { setError(true); }
  };
  const empty = (ids: string[]) => {
    setConfirm(undefined);
    setEmptying(ids.length);
    void client.command({ op: "emptyTrash", ids }).finally(() => setEmptying(undefined));
  };
  return (
    <div className="content">
      <div className="column">
        <AreaActions count={<p className="t-meta area-count" data-head-count="" data-testid="trash-count">{items.length.toLocaleString("en-US")} {items.length === 1 ? "page" : "pages"}</p>}>
          {emptying !== undefined ? (
            <span className="t-desc" role="status" data-testid="trash-emptying">Deleting {emptying} {emptying === 1 ? "page" : "pages"} forever…</span>
          ) : items.length && forever && !query ? (
            confirm ? (
              <span className="actions">
                <BasedButton label={`Delete ${confirm.length} forever`} variant="danger" onClick={() => empty(confirm)} />
                <BasedButton label="Cancel" variant="ghost" onClick={() => setConfirm(undefined)} />
              </span>
            ) : (
              <BasedButton label="Empty Trash" variant="danger" onClick={() => setConfirm(items.map((e) => e.id))} />
            )
          ) : null}
        </AreaActions>
        <p className="t-desc trash-hint" data-testid="trash-hint">{guestKeepsTrash() ? guestTrashHint(forever) : forever ? "Pages stay here until you delete them forever." : "Pages stay here until the owner deletes them."}</p>
        {error && <p role="alert">Couldn’t update Trash. Try again.</p>}
        {!!restored.length && <section role="status">Restored {restored.length} <BasedButton label="Undo" onClick={() => void restore(restored, true)} /></section>}
        {!!items.length && <section className="trash-head" aria-label="Trash filters">
          <BasedField label="Search Trash" type="search" value={query} onChange={value => { setConfirm(undefined); setQuery(value); }} />
          <BasedPicker label="Sort" value={sort} options={[{ id: "recent", label: "Recently deleted" }, { id: "name", label: "Name" }]} onChange={setSort} />
          {batch.controls}
          {!!batch.ids.length && <BasedButton label="Restore selected" onClick={() => void restore(batch.ids)} />}
        </section>}
        {!entries.length && items.length ? <BasedButton label="Clear search" onClick={() => setQuery("")} /> : entries.length === 0 ? (
          <BasedEmpty icon={<Icon name="trash" />} title="The Trash is empty" description="Deleted pages wait here, so nothing is lost by accident." testID="trash-empty" />
        ) : (
          <ul data-batch-list="" ref={list} className="group" aria-label="Pages in Trash" onKeyDown={(e) => { if (e.key === "Escape" && asking) { e.stopPropagation(); setAsking(undefined); } }}>
            {entries.slice(0, shown).map((e) => {
              const title = state.titles.get(e.id) ?? "Untitled";
              return (
                <li {...(!asking && batch.row(e.id))} data-object={"page:" + e.id} key={e.id} className="row" aria-label={title}>
                  {batch.check(e.id, title)}
                  <span className="tile"><Icon name="page" /></span>
                  <button type="button" className="grow link-button" onClick={() => onOpenPage(e.id)}>
                    <strong>{title}</strong>
                    <span className="t-desc" style={{ display: "block" }}>{e.from ? `in ${e.from} · ` : ""}deleted {relative(fromSwift(e.trashedAt))}</span>
                  </button>
                  {asking === e.id ? (
                    <span className="actions" data-asking={e.id}>
                      <BasedButton label="Delete forever" variant="danger" ariaLabel={`Delete “${title}” forever`} onClick={() => { setAsking(undefined); void client.command({ op: "deleteForever", ids: [e.id], trashedOnly: true }); }} />
                      <BasedButton label="Cancel" variant="ghost" onClick={() => setAsking(undefined)} />
                    </span>
                  ) : (
                    <>
                      <BasedButton label="Restore" icon={<Icon name="restore" size={16} />} onClick={() => void restore([e.id])} />
                      {forever ? <BasedButton label="Delete forever" variant="ghost" onClick={() => setAsking(e.id)} /> : null}
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {entries.length > shown ? (
          <p className="t-desc trash-more" data-testid="trash-more">
            {entries.length - shown} more in Trash.{" "}
            <BasedButton label="Show more" variant="ghost" onClick={() => setShown((n) => n + PAGE * 5)} />
          </p>
        ) : null}
      </div>
    </div>
  );
}
