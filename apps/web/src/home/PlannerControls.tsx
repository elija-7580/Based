// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { ModelState, type ModelSetup } from "../components/ModelState.js";
import { useState, useSyncExternalStore } from "react";
import type { AgentSnapshot } from "@based/brain";
import { BasedButton, BasedPicker } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { ModelPicker } from "../chat/ModelPicker.js";
import { modelText } from "../chat/modelChoices.js";
import { aiConfig } from "../chat/aiConfig.js";
import type { StoreClient } from "../worker/client.js";

export function PlannerControls({ client, snap, projectID, setProject, hideProject, setup, hideNotice, openChat, ready, onError, onSaving }: {
  client: StoreClient; snap: AgentSnapshot | undefined; projectID: string; setProject: (id: string) => void; hideProject?: boolean;
  ready: boolean; setup?: ModelSetup | undefined; hideNotice?: boolean; openChat?: (() => void) | undefined; onError: (error: string | undefined) => void; onSaving: (v: boolean) => void;
}) {
  const config = aiConfig();
  useSyncExternalStore(config.subscribe, config.getState);
  const [saving, setSaving] = useState(false);
  const choices = config.models().filter((m) => m.usable);
  const fallback = config.taskModel();
  const projects = (snap?.projects ?? []).filter((p) => p.data.status === "active");
  const selected = choices.find((m) => m.ref === snap?.main.model || m.model === snap?.main.model);
  const save = async (v: string) => {
    if (saving || !snap) return;
    setSaving(true);
    onSaving(true);
    onError(undefined);
    try {
      await client.agents(v ? { op: "saveMain", patch: { model: v } } : { op: "saveMain", patch: {}, clear: ["model"] });
    } catch {
      onError("Could not change the planner model. Check your settings.");
    } finally {
      onSaving(false);
      setSaving(false);
    }
  };
  return <section className="home-planner" aria-label="Main agent settings">
    {!hideProject && (projects.length || projectID) ? <BasedPicker label="Project" value={projectID} defaultValue="" testID="home-context"
      options={[{ id: "", label: "None" }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} onChange={setProject} /> : null}
    {snap ? <ModelPicker label="Planner" config={config} testID="home-planner" disabled={saving}
      setup={setup ? { label: choices.length ? "Manage models…" : "Set up a model…", open: () => setup({ name: "settings", page: "agents" }) } : undefined}
      fixed={{ value: selected?.ref ?? snap.main.model ?? "", id: "", label: choices.length || fallback ? "Task default" : "No model",
        api: !!fallback && modelText(config, fallback).api, detail: fallback ? modelText(config, fallback).title : choices.length ? "Unavailable" : "", scope: "Main agent · Future requests", onChange: save }} /> : null}
    {setup && !hideNotice && <ModelState context={hideProject ? "project" : "planner"} ready={ready} onSetup={setup} />}
    {!hideProject && projectID && !projects.some((p) => p.id === projectID) ? <p role="alert" className="t-desc">This project is unavailable. Choose another before sending.</p> : null}
    {openChat ? <span className="home-open-chat"><BasedButton label="Chat" ariaLabel="Open chat with the main agent" variant="ghost" icon={<Icon name="chat" size={16} />} onClick={openChat} /></span> : null}
  </section>;
}
