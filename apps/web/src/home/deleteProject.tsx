// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Projekt von Hand löschen, überall gleich (Home, Projekte, Projektseite; 26.12.2026): dieselbe eine Rückfrage wie
// beim Hauptagenten, mit denselben Sätzen aus dem Kern. Danach nimmt „Undo“ und ⌘Z den Schritt zurück.
import { useRef, useState, type ReactNode } from "react";
import type { ProjectContents, TrashedProject } from "@based/brain";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
import { runUndoable } from "../shell/pageUndo.js";
import type { StoreClient } from "../worker/client.js";

export interface DeleteProject {
  /** Öffnet die Rückfrage. */
  ask: (project: { id: string; name: string }) => void;
  confirm: ReactNode;
}

export function useDeleteProject(client: StoreClient): DeleteProject {
  const [asked, setAsked] = useState<{ id: string; name: string; text: string }>();
  /** Nur die Vorschau zur letzten Wahl öffnet die Rückfrage; eine späte zu einem anderen Projekt nicht mehr (Astra, E1-009). */
  const latest = useRef(0);
  const ask = ({ id, name }: { id: string; name: string }) => {
    const mine = ++latest.current;
    client.agents<ProjectContents & { lines: string[] }>({ op: "projectTrashPreview", id })
      .then((p) => { if (mine === latest.current) setAsked({ id, name: p.name || name, text: p.lines.join(" ") }); }, () => { if (mine === latest.current) client.showNotice("Couldn’t open this project. Try again."); });
  };
  const remove = async () => {
    if (!asked) return;
    try {
      await runUndoable(client, { op: "agents", q: { op: "trashProject", id: asked.id } }, `“${asked.name}” moved to Trash`);
    } catch { client.showNotice("Couldn’t delete the project. Try again."); }
  };
  return {
    ask,
    confirm: <BasedConfirm open={!!asked} onClose={() => setAsked(undefined)} title={asked ? `Delete the project “${asked.name}”?` : ""}
      description={asked?.text ?? ""} actionLabel="Delete project" onConfirm={remove} />,
  };
}

/** Wo ein gelöschtes Projekt noch offen ist (Seite, Chat): zurückholen, ohne den Papierkorb zu suchen. */
export function RestoreProject({ client, project }: { client: StoreClient; project: TrashedProject }) {
  const [busy, setBusy] = useState(false);
  return <BasedButton label="Restore project" disabled={busy} onClick={() => {
    setBusy(true);
    client.agents({ op: "restoreProject", id: project.id }).catch(() => client.showNotice("Couldn’t restore the project. Try again.")).finally(() => setBusy(false));
  }} />;
}
