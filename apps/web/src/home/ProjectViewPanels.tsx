// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die zwei Zeilen unter der Werkzeugleiste der Projektübersicht: eine Ansicht speichern und wählen, welche Angaben sie zeigt.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedCheck, BasedField } from "@based/ui/astryx";
import { savedProjectViews, type SavedProjectView } from "../shell/storage.js";
import { changedElsewhere, columnsIn, sameView, viewNamed, viewVersion, withView, type AppliedView, type ProjectColumnID, type ViewSettings } from "./projectOverview.js";

interface SaveViewFormProps {
  current: ViewSettings;
  applied: AppliedView;
  onApplied: (view: SavedProjectView | undefined) => void;
  onClose: () => void;
}

type ViewAction = "Update view" | "Delete view";

/**
 * Speichern, ersetzen und löschen unter einem Namen. Hat ein anderes Fenster die Ansicht inzwischen geändert, bleibt sie beim
 * ersten Druck stehen und die Zeile sagt es. Erst derselbe Druck noch einmal ersetzt oder löscht genau diesen Stand.
 */
export function SaveViewForm({ current, applied, onApplied, onClose }: SaveViewFormProps) {
  const saved = useSyncExternalStore(savedProjectViews.subscribe, savedProjectViews.get);
  const [name, setName] = useState(applied.name);
  const [seen] = useState(savedProjectViews.get);
  const [kept, setKept] = useState<{ action: ViewAction; name: string; version: string }>();
  const label = name.trim();
  const existing = viewNamed(saved, label);

  const keeps = (action: ViewAction, stored: SavedProjectView): boolean => {
    const version = viewVersion(stored);
    if (!changedElsewhere(stored, seen, applied) || (kept?.action === action && kept.version === version)) return false;
    setKept({ action, name: stored.name, version });
    return true;
  };
  const save = () => {
    if (!label) return;
    const all = savedProjectViews.latest(), stored = viewNamed(all, label);
    if (stored && !sameView(stored, current) && keeps("Update view", stored)) return;
    const view: SavedProjectView = { name: label, ...current };
    savedProjectViews.set(withView(all, view));
    onApplied(view);
    onClose();
  };
  const remove = () => {
    const all = savedProjectViews.latest(), stored = viewNamed(all, label);
    if (stored) {
      if (keeps("Delete view", stored)) return;
      savedProjectViews.set(all.filter((view) => view !== stored));
      if (viewNamed([stored], applied.name)) onApplied(undefined);
    }
    onClose();
  };
  return <>
    <div className="portfolio-panel">
      {/* Enter bestätigt keinen Hinweis: Ersetzen bleibt ein eigener Druck. Ohne preventDefault träfe derselbe Tastendruck danach den Views-Knopf. */}
      <BasedField label="View name" autoFocus onEnter={() => { if (!kept) save(); }} value={name}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault(); }}
        onChange={(next) => { setName(next); setKept(undefined); }} />
      <BasedButton label={existing ? "Update view" : "Save view"} disabled={!label} onClick={save} />
      {existing && <BasedButton label="Delete view" variant="ghost" onClick={remove} />}
      <BasedButton label="Cancel" variant="ghost" onClick={onClose} />
    </div>
    {kept ? <p className="t-desc" role="alert">“{kept.name}” was changed in another window, so it was kept. Choose {kept.action} again to {kept.action === "Update view" ? "replace" : "delete"} it.</p> : null}
  </>;
}

interface ProjectPropertiesProps {
  layout: string;
  shows: (column: ProjectColumnID) => boolean;
  onShow: (column: ProjectColumnID, on: boolean) => void;
  onClose: () => void;
}

/** Ein Häkchen je Angabe; jede Änderung ist sofort zu sehen und gehört erst mit „Save view…“ zu einer Ansicht. */
export function ProjectProperties({ layout, shows, onShow, onClose }: ProjectPropertiesProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.querySelector("input")?.focus(); }, []);
  return <div ref={root} className="portfolio-panel" role="group" aria-label="Properties">
    {columnsIn(layout).map(({ id, label }) => <BasedCheck key={id} label={label} checked={shows(id)} onChange={(on) => onShow(id, on)} />)}
    <BasedButton label="Close" variant="ghost" onClick={onClose} />
  </div>;
}
