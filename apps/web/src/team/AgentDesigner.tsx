// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AgentSnapshot } from "@based/brain";
import { BasedButton, BasedCheck, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import type { StoreClient } from "../worker/client.js";
import { aiConfig } from "../chat/aiConfig.js";
import { contextPrompt, DESIGNER_SYSTEM, distinctName, parseDesign, templates, type Blueprint, type Named } from "./agentBlueprint.js";
import { draftText } from "./draftText.js";
import "./agentDesigner.css";

interface Props {
  client: StoreClient; snap: AgentSnapshot; skills: Named[]; connections: Named[]; editing: boolean;
  current: Blueprint; onApply: (draft: Blueprint) => void; onBusy: (busy: boolean) => void;
}

export function AgentDesigner({ client, snap, skills, connections, editing, current, onApply, onBusy }: Props) {
  const config = aiConfig();
  useSyncExternalStore(config.subscribe, config.getState);
  const models = config.models().filter((m) => m.usable);
  const [ref, choose] = useState("");
  const choice = ref ? models.find((m) => m.ref === ref) : config.activeModel();
  const [open, show] = useState(false);
  const [seed, setSeed] = useState("");
  const [project, pickProject] = useState("");
  const [brief, describe] = useState("");
  const [include, setInclude] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [previous, setPrevious] = useState<{ before: Blueprint; after: Blueprint }>();
  const [recommendations, recommend] = useState<string[]>([]);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const team = snap.agents ?? [];
  const source = team.find((a) => "copy:" + a.id === seed);
  const template = source ? { name: source.name, role: source.data.role ?? "", instructions: source.data.instructions ?? "" } : templates[seed];
  const context = snap.projects.find((p) => p.id === project);
  const allowed = connections.filter((c) => !context?.data.connections || context.data.connections.includes(c.id));
  const apply = (draft: Blueprint, suggestions: string[]) => {
    const after = { ...draft, name: editing && current.name.trim() ? current.name : distinctName(draft.name, team.map((a) => a.name)) };
    setPrevious({ before: current, after });
    onApply(after);
    recommend(suggestions); setNote(""); show(false);
  };
  async function generate() {
    if (!choice?.usable || !brief.trim() || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); onBusy(true); setNote("");
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const data = contextPrompt({ brief, draft: template ?? (current.name || current.instructions || current.role ? current : undefined),
        project: context && { name: context.name, goal: context.data.goal },
        agents: include ? team.map((a) => ({ name: a.name, role: a.data.role })) : [],
        skills: include ? skills : [], connections: include ? allowed : [] });
      const answer = await draftText({ client, config, choice, data, system: DESIGNER_SYSTEM, signal: controller.signal, maxTokens: 1800 });
      const result = parseDesign(answer, include ? skills : [], include ? allowed : []);
      apply(result.draft, [...result.skills, ...result.connections].map((s) => s.name));
    } catch (e) {
      setNote(controller.signal.aborted ? "Draft canceled." : e instanceof Error ? e.message : "No response. Try again.");
    } finally {
      clearTimeout(timeout); request.current = undefined; setBusy(false); onBusy(false);
    }
  }

  return <section className="agent-designer" aria-label="Design an agent">
    <div className="agent-designer-actions">
      <BasedButton label={open ? "Hide assistant" : editing ? "Refine with AI" : "Templates & AI"} variant="secondary"
        disabled={busy} onClick={() => show(!open)} />
      {previous ? <BasedButton label="Undo draft" variant="ghost" disabled={busy} onClick={() => {
        // Was man nach dem Vorschlag selbst geschrieben hat, bleibt (Astra Runde 2, E5-013).
        const { before, after } = previous, back = (k: keyof Blueprint) => (current[k] === after[k] ? before[k] : current[k]);
        onApply({ name: back("name"), role: back("role"), instructions: back("instructions") }); setPrevious(undefined); recommend([]); setNote("");
      }} /> : null}
    </div>
    {open && !busy ? <>
      <BasedPicker label="Start from" value={seed} onChange={setSeed} options={[
        { id: "", label: current.name || current.instructions ? "Current draft" : "A description" },
        ...Object.entries(templates).map(([id,t]) => ({ id, label: t.name, description: t.role })),
        ...team.map((a) => ({ id: "copy:" + a.id, label: "Copy · " + a.name }))]} />
      {template ? <div className="agent-designer-actions">
        <span className="t-desc">{template.role}</span>
        <BasedButton label={source ? "Copy instructions" : "Use template"} onClick={() => apply(template, [])} />
      </div> : null}
      <BasedTextArea label="Describe the work" placeholder="Summarize open issues every Monday" rows={3} value={brief} onChange={describe} />
      {snap.projects.length ? <BasedPicker label="Project context" value={project} onChange={pickProject}
        options={[{ id: "", label: "No project" }, ...snap.projects.map((p) => ({ id: p.id, label: p.name }))]} /> : null}
      {context ? <p className="t-desc">{context.name} · {context.data.budgetEUR === undefined ? "No project cap" : "€" + context.data.budgetEUR + " budget"}</p> : null}
      <BasedCheck label="Consider existing agents, skills and connections" checked={include} onChange={setInclude} />
      {models.length ? <>
        <BasedPicker label="Draft with" options={models.map((m) => ({ id: m.ref, label: m.ref, icon: <ModelLogo model={m.ref} fallback={<Icon name="model" size={16} />} /> }))} value={choice?.ref ?? ""} onChange={choose} />
        <p className="t-desc">This sends your brief and draft{context ? ", the project name and goal" : ""}{include ? ", agent names and roles, skill and connection names" : ""} to the model. Usage charges may apply.</p>
        <BasedButton label="Draft agent" disabled={!brief.trim() || !choice?.usable} onClick={generate} />
      </> : <p className="t-desc">For AI drafts, connect a model in Settings → Models.</p>}
    </> : null}
    {busy ? <div className="agent-designer-actions"><span role="status">Drafting with {choice?.ref}…</span>
      <BasedButton label="Stop" onClick={() => request.current?.abort()} /></div> : null}
    {note ? <span role="status" className="t-desc">{note}</span> : null}
    {recommendations.length ? <p className="t-desc">Suggested · {recommendations.join(", ")}</p> : null}
  </section>;
}
