// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { ModelSetupButton, ModelState, useModelMissing, type ModelSetup } from "../components/ModelState.js";
import { useState, useSyncExternalStore } from "react";
import type { AgentSnapshot } from "@based/brain";
import { BasedPicker } from "@based/ui/astryx";
import { requestContext } from "../chat/requestContext.js";
import { ModelPicker } from "../chat/ModelPicker.js";
import { modelText } from "../chat/modelChoices.js";
import { aiConfig } from "../chat/aiConfig.js";
import type { StoreClient } from "../worker/client.js";

export function PlannerControls({ client, snap, projectID, setProject, hideProject, setup, hideNotice, hideSetup, ready, details, onError, onSaving }: {
  client: StoreClient; snap: AgentSnapshot | undefined; projectID: string; setProject: (id: string) => void; hideProject?: boolean;
  ready: boolean; /** „Show agent details“: am Modell steht auch die Denkstufe. */ details?: boolean; setup?: ModelSetup | undefined; hideNotice?: boolean; /** Another place already offers the setup. */ hideSetup?: boolean; onError: (error: string | undefined) => void; onSaving: (v: boolean) => void;
}) {
  const config = aiConfig();
  useSyncExternalStore(config.subscribe, config.getState);
  const [saving, setSaving] = useState(false);
  const missing = useModelMissing(config) && !ready;
  const choices = config.models().filter((m) => m.usable);
  const fallback = config.taskModel();
  const projects = (snap?.projects ?? []).filter((p) => p.data.status === "active");
  const context = snap && requestContext(snap, projectID);
  const selected = snap?.main.model ? config.taskModel(snap.main.model, snap.main.account) : undefined;
  const save = async (v: string, account?: string) => {
    if (saving || !snap || !context || context.agent) return;
    setSaving(true);
    onSaving(true);
    onError(undefined);
    try {
      await client.agents(v ? { op: "saveMain", patch: { model: v, ...(account && { account }) }, clear: account ? [] : ["account"] } : { op: "saveMain", patch: {}, clear: ["model", "account"] });
    } catch {
      onError("Could not change the planner model. Check your settings.");
    } finally {
      onSaving(false);
      setSaving(false);
    }
  };
  return <section className="home-planner" aria-label={context?.agent ? "Project agent" : "Main agent settings"}>
    {!hideProject && (projects.length || projectID) ? <BasedPicker label="Project" value={projectID} defaultValue="" emptyLabel="Project" testID="home-context"
      options={[{ id: "", label: "None" }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} onChange={setProject} /> : null}
    {context?.note && <span className="t-meta request-context" data-testid="request-context" title={context.label}>{context.note}</span>}
    {snap && context && !context.agent ? setup && missing && !hideSetup ? <span data-testid="home-planner"><ModelSetupButton onSetup={() => setup({ name: "settings", page: "agents" })} /></span> : <ModelPicker label="Planner" short={details ? "thinking" : "name"} config={config} testID="home-planner" disabled={saving}
      setup={setup ? { label: choices.length ? "Manage models…" : "Set up a model…", open: () => setup({ name: "settings", page: "agents" }) } : undefined}
      fixed={{ account: snap.main.account, value: selected?.ref ?? snap.main.model ?? "", id: "", label: choices.length || fallback ? "Auto" : "No model",
        api: !!fallback && modelText(config, fallback).api, detail: fallback ? modelText(config, fallback).title : choices.length ? "Unavailable" : "", scope: context.label + " · Future requests", onChange: save }} /> : null}
    {setup && !hideNotice && context && !context.agent && <ModelState context={hideProject ? "project" : "planner"} inField ready={ready} onSetup={setup} />}
    {snap && !context && projects.some(p => p.id === projectID) && <p role="alert" className="t-desc">Choose an available lead in the project.</p>}
    {!hideProject && projectID && !projects.some((p) => p.id === projectID) ? <p role="alert" className="t-desc">This project is unavailable. Choose another before sending.</p> : null}
  </section>;
}
