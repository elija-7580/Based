// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Priorität und Zieltag in den Eigenschaften einer Projektseite. Beide stehen nur da, wenn sie gesetzt sind oder jemand
// sie gerade über „Add property“ anlegt, und werden an der Stelle geändert wie Stand und Budget.
import type { ReactNode } from "react";
import { PROJECT_PRIORITY_LEVELS, type ProjectData, type Rec } from "@based/brain";
import { BasedButton, BasedEditableText, BasedInlineName, BasedMenu, BasedPropertyRow } from "@based/ui/astryx";
import { formatDay, parseDay } from "./milestoneDay.js";
import type { ProjectPatch } from "./projectFields.js";
import { knownPriority, PRIORITY_LABEL, targetMissed } from "./projectOverview.js";

interface Props {
  project: Rec<ProjectData>;
  now: number;
  writable: boolean;
  /** Die Zeile steht da, obwohl noch nichts gewählt ist. */
  choosingPriority: boolean;
  editingTarget: boolean;
  onEditTarget: (editing: boolean) => void;
  update: (patch: ProjectPatch) => Promise<void>;
  onError: (error: unknown) => void;
  /** Zeichen hinter dem änderbaren Text, wie beim Budget. */
  mark?: ReactNode;
}

export function ProjectPlanRows({ project, now, writable, choosingPriority, editingTarget, onEditTarget, update, onError, mark }: Props): ReactNode {
  const priority = knownPriority(project.data.priority), day = project.data.targetDay;
  const set = (patch: ProjectPatch) => void update(patch).catch(onError);
  const saveTarget = (text: string) => {
    const next = text.trim() ? parseDay(text) : null;
    if (next === undefined) throw new Error("Enter a date like 2027-01-31.");
    return update({ targetDay: next });
  };
  return <>
    {priority || choosingPriority ? <BasedPropertyRow label="Priority" testID="project-priority">
      {writable
        ? <BasedMenu label={priority ? PRIORITY_LABEL[priority] : "None"} variant="ghost" items={[
            ...PROJECT_PRIORITY_LEVELS.map((level) => ({ label: PRIORITY_LABEL[level], disabled: level === priority, onSelect: () => set({ priority: level }) })),
            ...(priority ? [{}, { label: "Remove priority", onSelect: () => set({ priority: null }) }] : []),
          ]} />
        : <span>{priority ? PRIORITY_LABEL[priority] : "None"}</span>}
    </BasedPropertyRow> : null}
    {day || editingTarget ? <BasedPropertyRow label="Target date" testID="project-target">
      {editingTarget
        ? <BasedInlineName label="Target date" value={day ?? ""} placeholder="YYYY-MM-DD" allowEmpty testID="project-target-field" onClose={() => onEditTarget(false)} onSave={saveTarget} />
        : <>
            <BasedEditableText label="Target date" value={(targetMissed(project, new Date(now)) ? "Overdue since " : "") + formatDay(day ?? "")} onEdit={writable ? () => onEditTarget(true) : undefined} testID="project-target-text" {...(mark ? { mark } : {})} />
            {writable ? <span className="quiet-action"><BasedButton variant="ghost" label="Remove date" onClick={() => set({ targetDay: null })} /></span> : null}
          </>}
    </BasedPropertyRow> : null}
  </>;
}
