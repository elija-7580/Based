// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Feedback 20. 11.: Home ohne AI und ohne Home-Seite. Früher rückte nach Löschen oder Zurücksetzen sofort die nächste
// Seite nach; jetzt bleibt Home leer, bis man selbst eine Seite wählt. Kopf wie andere App-Screens (Trash), darunter
// die drei Wege: Seite wählen, neue Seite, suchen.
import { guarded } from "../shell/ViewBoundary.js";
import { BasedButton } from "@based/ui/astryx";
import { useMemo, useState } from "react";
import { PagePickerDialog } from "../components/viewParts.js";
import { Icon } from "../icons.js";
import { startPage } from "../shell/storage.js";
import type { ShellState } from "../worker/client.js";
import type { SyncState } from "../worker/protocol.js";

/** Wenn keine Seite da ist, darf nur ein beschreibbarer, abgeglichener Workspace selbst eine anlegen. */
export function missingHomeAction(sync: SyncState, readOnly: boolean) {
  if (readOnly || sync === "readonly" || sync === "error" || sync === "offline") return "choose";
  return sync === "local" || sync === "memory" || sync === "synced" ? "create" : "wait";
}

export const HomePlain = guarded("HomePlain", HomePlainContent);
function HomePlainContent({ state, onNewPage, onQuickFind }: { state: ShellState; onNewPage: () => void; onQuickFind: () => void }) {
  const [picking, setPicking] = useState(false);
  const { outline, status } = state;
  const readOnly = status.state === "readonly";
  const canChoose = useMemo(() => {
    if (!outline) return false;
    const trashed = new Set(outline.trash.map(t => t.id));
    for (const id in outline.nodes) {
      const kind = outline.nodes[id]?.kind;
      if ((kind === "page" || kind === "database") && !trashed.has(id)) return true;
    }
    return false;
  }, [outline]);
  return (
    <div className="content" data-testid="home-plain">
      <div className="column">
        <header className="trash-head">
          <div className="trash-title"><h1 className="t-heading">Home</h1></div>
        </header>
        <p className="t-desc trash-hint">
          {canChoose ? "Choose a page to open whenever you go Home. You can change it in Settings under Home & pages."
            : readOnly ? "This workspace is read-only. There are no pages to choose from."
            : "Create a page, then choose Set as Home from its menu."}
        </p>
        <div className="home-plain-actions">
          {canChoose && <BasedButton label="Choose a page…" variant="primary" icon={<Icon name="home" size={16} />} onClick={() => setPicking(true)} />}
          {!readOnly && <BasedButton label="New page" variant={canChoose ? "secondary" : "primary"} icon={<Icon name="plus" size={16} />} onClick={onNewPage} />}
          <span className="home-plain-search">
            <BasedButton label="Search" variant="ghost" keys="Mod+K" icon={<Icon name="search" size={16} />} onClick={onQuickFind} />
          </span>
        </div>
      </div>
      {picking && canChoose ? (
        <PagePickerDialog state={state} title="Choose Home" onClose={() => setPicking(false)}
          onPick={(p) => { startPage.set(p.id); setPicking(false); }} />
      ) : null}
    </div>
  );
}
