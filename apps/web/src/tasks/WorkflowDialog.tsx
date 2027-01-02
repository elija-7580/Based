// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Workflow des Aufgaben-Trackers (Elija 11.12.2026, Multica-Abgleich): je Status ein zuständiger Agent oder Squad mit
// Anweisungen und dem Status danach. Kommt eine Aufgabe in den Status, arbeitet er daran (brain agents/taskWorkflow.ts).
import { agentPerson, squadPerson, WORKSPACE_TASKS_DATABASE_ID } from "@based/core";
import { MAIN_AGENT_ID, type AgentSnapshot, type WorkflowStep } from "@based/brain";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { BasedButton, BasedInlineForm, BasedField, BasedPicker } from "@based/ui/astryx";
import { useEffect, useState } from "react";
import type { StoreClient } from "../worker/client.js";

const NONE = "none";
const DEFAULT_NEXT = "review";

export function WorkflowDialog({ client, snap, onClose }: { client: StoreClient; snap: AgentSnapshot | undefined; onClose: () => void }) {
  const [statuses, setStatuses] = useState<{ id: string; name: string }[]>();
  const [steps, setSteps] = useState<Record<string, WorkflowStep>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    void client.agents<{ statuses: { id: string; name: string }[]; steps: WorkflowStep[] }>({ op: "workflow", databaseID: WORKSPACE_TASKS_DATABASE_ID }).then((w) => {
      setStatuses(w.statuses);
      setSteps(Object.fromEntries(w.steps.map((s) => [s.statusID, s])));
    }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [client]);
  const handlers = [
    { id: NONE, label: "Nobody" },
    { id: agentPerson(MAIN_AGENT_ID), label: "Main agent" },
    ...(snap?.agents ?? []).map((a) => ({ id: agentPerson(a.id), label: a.name })),
    ...(snap?.squads ?? []).map((q) => ({ id: squadPerson(q.id), label: `${q.name} (squad)` })),
  ];
  const set = (statusID: string, patch: Partial<WorkflowStep> | null) => setSteps((cur) => {
    const next = { ...cur };
    if (patch === null) delete next[statusID];
    else next[statusID] = { ...(cur[statusID] ?? { statusID, handler: "" }), ...patch } as WorkflowStep;
    return next;
  });
  const save = () => {
    // Noch nicht geladen (oder gescheitert): Speichern ersetzte den ganzen Workflow durch einen leeren.
    if (!statuses || busy) return;
    setBusy(true);
    const list = Object.values(steps).map((s) => { const { nextStatusID, ...rest } = s; return nextStatusID && nextStatusID !== DEFAULT_NEXT ? { ...rest, nextStatusID } : rest; });
    client.agents({ op: "saveWorkflow", databaseID: WORKSPACE_TASKS_DATABASE_ID, steps: list }).then(onClose, (e: unknown) => { setBusy(false); setError(e instanceof Error ? e.message : String(e)); });
  };
  return (
    <BasedInlineForm onClose={onClose} title="Workflow" subtitle="An agent works on every task that reaches its status." busy={busy} testID="tasks-workflow-dialog" onSubmit={save}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Save" variant="primary" onClick={save} busy={busy} disabled={!statuses} keys="Mod+Enter" />
      </>}>
      {error ? <p className="t-desc" role="alert">{error}</p> : null}
      {statuses?.map((st) => {
        const step = steps[st.id];
        return (
          <div key={st.id} role="group" className="tasks-workflow-step" data-testid="tasks-workflow-step" aria-label={st.name}>
            <span className="t-label">{st.name}</span>
            <BasedPicker label="Handled by" brief={!nativeScreens()} defaultValue={NONE} options={handlers} value={step?.handler || NONE} onChange={(v) => set(st.id, v === NONE ? null : { handler: v })} testID={`workflow-handler-${st.name}`} />
            {step ? (
              <>
                <BasedField label="Instructions" value={step.instructions ?? ""} onChange={(v) => set(st.id, { instructions: v })} placeholder="What should happen in this step?" />
                <BasedPicker label="Then move to" options={[{ id: DEFAULT_NEXT, label: "In review (default)" }, ...statuses.filter((o) => o.id !== st.id).map((o) => ({ id: o.id, label: o.name }))]}
                  value={step.nextStatusID ?? DEFAULT_NEXT} onChange={(v) => set(st.id, { nextStatusID: v })} testID={`workflow-next-${st.name}`} />
              </>
            ) : null}
          </div>
        );
      })}
    </BasedInlineForm>
  );
}
