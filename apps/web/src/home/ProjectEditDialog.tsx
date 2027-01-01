// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Projekt bearbeiten (Codex-Review F22, 13.12.2026): Name, Ziel, Stand und Budget standen im Record und waren für
// Agenten über `update_project` änderbar, für Menschen nur über den Hauptagenten. Jetzt direkt in der Projektseite
// (Taste F2), über dieselbe Aktion `updateProject` wie die Einstellungen.
import { guarded } from "../shell/ViewBoundary.js";
import type { ProjectData, ProjectStatus, Rec } from "@based/brain";
import { BasedButton, BasedCheck, BasedInlineForm, BasedField, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import "./home.css";
import { useBackgroundWork } from "./BackgroundWork.js";
import { keptForm } from "../shell/keptForm.js";
import type { StoreClient } from "../worker/client.js";
import { commandVisible } from "../shell/beta.js";
import { changeProject } from "./projectChange.js";
import { PROJECT_RULES, projectRuleError, toggleProjectRule } from "./projectPolicy.js";

const STATUSES: Array<{ id: ProjectStatus; label: string }> = [{ id: "active", label: "Active" }, { id: "paused", label: "Paused" }, { id: "done", label: "Done" }];

/** Budget aus der Eingabe: leer = keins, sonst Euro ≥ 0 (Komma oder Punkt). `undefined` = ungültig. */
export function parseBudget(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const t = text.trim().replace(/^(?:€\s*)|(?:\s*€)$/, "").replace(",", ".");
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) && Number.isSafeInteger(Math.round(n * 100)) ? n : undefined;
}

export const ProjectEditDialog = guarded("ProjectEditDialog", ProjectEditDialogContent);
function ProjectEditDialogContent({ client, project, devices, onClose: closed }: { devices: string[]; client: StoreClient; project: Rec<ProjectData>; onClose: () => void }) {
  const [initial] = useState(project);
  const initialRules = initial.data.permissions ?? "";
  const background = useBackgroundWork();
  const [backgroundTasks, setBackgroundTasks] = useState(initial.data.backgroundTasks === true);
  const backgroundChanged = backgroundTasks !== (initial.data.backgroundTasks === true);
  const [autoReview, setAutoReview] = useState(initial.data.autoReview === true);
  const [rules, setRules] = useState(initialRules);
  const [advanced, setAdvanced] = useState(initialRules.split("\n").some((s) => s.trim() && !PROJECT_RULES.some((r) => r.line === s)));
  const [busy, setBusy] = useState(false);
  const rulesChanged = rules !== initialRules;
  // Nach „Save“ kommen die eigenen Regeln zurück, bevor sich das Formular schließt: kein Widerspruch (M206).
  const ruleError = rulesChanged && !busy && (project.data.permissions ?? "") !== initialRules
    ? "The project rules changed elsewhere. Cancel and edit again to get the latest rules."
    : rulesChanged ? projectRuleError(rules) : undefined;
  const json = rules.trimStart().startsWith("{");
  const [kept] = useState(() => keptForm("project:" + project.id, { name: project.name, goal: project.data.goal ?? "" }));
  const [name, setName] = useState(kept.begun?.name ?? project.name);
  const [goal, setGoal] = useState(kept.begun?.goal ?? project.data.goal ?? "");
  useEffect(() => kept.keep({ name, goal }), [kept, name, goal]);
  const onClose = () => { kept.drop(); closed(); };
  const [status, setStatus] = useState<ProjectStatus>(project.data.status);
  const initialBudget = String(initial.data.budgetEUR ?? "");
  const [budget, setBudget] = useState(initialBudget);
  const [selected, setSelected] = useState(initial.data.deviceGroup?.devices ?? []);
  const [tool, setTool] = useState(initial.data.deviceGroup?.tool ?? "");
  const available = [...new Set([...devices, ...initial.data.deviceGroup?.devices ?? []])].sort();
  const group = selected.length ? { devices: selected, ...(tool.trim() && { tool: tool.trim() }) } : null;
  const [folder, setFolder] = useState(initial.data.codeFolder ?? "");
  const [error, setError] = useState<string>();
  /** Speichern gescheitert. Nach einem Widerspruch gilt für den nächsten Versuch der Stand von jetzt: ersetzt wird erst mit dem zweiten „Save“. */
  const [problem, setProblem] = useState<string>();
  const budgetValue = parseBudget(budget);
  const invalid = (backgroundChanged && backgroundTasks && !background.data?.enabled) || (budget !== initialBudget && budgetValue === undefined) || ruleError !== undefined;
  const save = () => {
    if (!name.trim()) return setError("Give the project a name.");
    if (busy || invalid) return;
    setBusy(true);
    const patch = {
      ...(name.trim() !== initial.name ? { name: name.trim() } : {}),
      ...(goal !== (initial.data.goal ?? "") ? { goal: goal.trim() } : {}),
      ...(status !== initial.data.status ? { status } : {}),
      ...(budget !== initialBudget && budgetValue !== undefined ? { budgetEUR: budgetValue } : {}),
      ...(JSON.stringify(group) !== JSON.stringify(initial.data.deviceGroup ?? null) ? { deviceGroup: group } : {}),
      ...(folder.trim() !== (initial.data.codeFolder ?? "") ? { codeFolder: folder.trim() } : {}),
      ...(backgroundChanged ? { backgroundTasks } : {}),
      ...(autoReview !== (initial.data.autoReview === true) ? { autoReview } : {}),
      ...(rulesChanged ? { permissions: rules } : {}),
    };
    setProblem(undefined);
    changeProject(client, problem ? project : initial, patch).then(onClose, (e: unknown) => { setBusy(false); setProblem(e instanceof Error ? e.message : String(e)); });
  };
  return (
    <BasedInlineForm onClose={onClose} title="Edit project" subtitle={project.name} busy={busy} onSubmit={save} testID="project-edit-dialog" restored={!!kept.begun}
      actions={<><BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} /><BasedButton label="Save" variant="primary" keys="Mod+Enter" busy={busy} disabled={invalid} onClick={save} /></>}>
      <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} autoFocus required {...(error ? { error } : {})} />
      <BasedTextArea label="Goal" value={goal} onChange={setGoal} rows={3} placeholder="What this project is for and when it's done" />
      <BasedSwitcher label="Status" items={STATUSES} value={status} onChange={(v) => setStatus(v as ProjectStatus)} testID="project-edit-status" />
      <BasedField label="Budget (€)" value={budget} onChange={setBudget} inputMode="decimal" placeholder="No limit"
        hint="Monthly limit for the main agent and all specialists in this project. Enter 0 to stop paid runs or leave blank for no project limit."
        {...(budget !== initialBudget && budgetValue === undefined ? { error: "Enter an amount like 20 or 12.50, or leave it empty." } : {})} />
      {commandVisible("coding") ? <BasedField label="Code folder" value={folder} onChange={setFolder} placeholder="/home/me/code/project"
        hint="Where the project's code is on the computer your coding agents run on. Tasks in this project then offer “Start coding”." /> : null}
      <section className="panel-box" aria-label="Background work">
        <BasedCheck label="Run project requests on the server" checked={backgroundTasks} disabled={!backgroundTasks && !background.data?.enabled} onChange={setBackgroundTasks} />
        <span className="t-desc">{background.data?.enabled ? "The server handles new requests while this app is closed. Switching this off pauses pending server work." :
          background.error ?? (!background.target ? "Connect this workspace under Sync & server first." : "Set BASED_PROJECT_MODEL on the server and restart it.")}</span>
      </section>
      {available.length > 0 && <section className="panel-box" aria-label="Execution devices">
        <strong>Execution devices</strong>
        <span className="t-desc">Choose which computers can run new agent tasks and routines in this project. Leave all unchecked to use the usual runner. A fixed device takes priority.</span>
        {available.map(id => <BasedCheck key={id} label={id} checked={selected.includes(id)}
          onChange={checked => setSelected(ids => checked ? [...ids, id] : ids.filter(device => device !== id))} />)}
        {selected.length > 0 && <BasedField label="Required coding tool" value={tool} onChange={setTool}
          placeholder="Optional, e.g. codex" hint="Use the local coding agent ID. A computer without its executable will wait." />}
      </section>}
      <section className="panel-box" aria-label="Result review">
        <BasedCheck label="Review results automatically" checked={autoReview} onChange={setAutoReview} />
        <span className="t-desc">Reviews use the project budget.</span>
      </section>
      <section className="panel-box project-rules" aria-label="Agent permissions">
        <strong>Agent permissions</strong>
        <span className="t-desc">Blocked actions always take priority.</span>
        {!json && PROJECT_RULES.map(({ label, line }) => (
          <BasedCheck key={line} label={label} checked={rules.split("\n").includes(line)}
            onChange={(checked) => setRules((current) => toggleProjectRule(current, line, checked))} />
        ))}
        {!json && <span><BasedButton label={advanced ? "Hide rules" : "Edit rules"} variant="ghost" onClick={() => setAdvanced(!advanced)} /></span>}
        {advanced || json || ruleError ? (
          <BasedTextArea label="Project rules" value={rules} onChange={setRules} rows={4}
            hint={json ? "Keep the JSON format or replace it with one rule per line." : "One rule per line, e.g. ask based.create_page or deny based.drive_read."}
            {...(ruleError ? { error: ruleError } : {})} />
        ) : null}
      </section>
      {problem ? <p role="alert" className="t-desc">{problem}</p> : null}
    </BasedInlineForm>
  );
}
