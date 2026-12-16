// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { runTurn, type AgentSnapshot } from "@based/brain";
import { BasedButton, BasedCheck, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import type { StoreClient } from "../worker/client.js";
import { aiConfig } from "../chat/aiConfig.js";
import { contextPrompt, DESIGNER_SYSTEM, distinctName, parseDesign, templates, type Blueprint, type Named } from "./agentBlueprint.js";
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
  const [previous, setPrevious] = useState<Blueprint>();
  const [recommendations, recommend] = useState<string[]>([]);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const team = snap.agents ?? [];
  const source = team.find((a) => "copy:" + a.id === seed);
  const template = source ? { name: source.name, role: source.data.role ?? "", instructions: source.data.instructions ?? "" } : templates[seed];
  const context = snap.projects.find((p) => p.id === project);
  const allowed = connections.filter((c) => !context?.data.connections || context.data.connections.includes(c.id));
  const apply = (draft: Blueprint, suggestions: string[]) => {
    setPrevious(current);
    onApply({ ...draft, name: editing && current.name.trim() ? current.name : distinctName(draft.name, team.map((a) => a.name)) });
    recommend(suggestions); setNote("Review the draft below. Access and budgets haven’t changed."); show(false);
  };
  async function generate() {
    if (!choice?.usable || !brief.trim() || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); onBusy(true); setNote("");
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const { brainChatOf } = await import("../brain/setup.js");
      const { chatController } = await import("../chat/runtime.js");
      const mask = await brainChatOf(chatController(client))?.comparisonMask();
      const data = contextPrompt({ brief, draft: template ?? (current.name || current.instructions || current.role ? current : undefined),
        project: context && { name: context.name, goal: context.data.goal },
        agents: include ? team.map((a) => ({ name: a.name, role: a.data.role })) : [],
        skills: include ? skills : [], connections: include ? allowed : [] });
      const engine = await config.engine(choice, { policy: { mode: "plan" }, maxSteps: 1, maxTokensPerReply: 1800 });
      let answer = "";
      const signal = controller.signal;
      signal.throwIfAborted();
      for await (const event of runTurn(engine, { prompt: mask?.redact(data).text ?? data, system: DESIGNER_SYSTEM }, signal)) {
        if (event.type === "failed" || (event.type === "result" && event.isError)) throw new Error("The model could not complete the draft. Check the selected account.");
        if (event.type === "text") answer += event.text;
        if (event.type === "result") answer = event.text || answer;
      }
      signal.throwIfAborted();
      const result = parseDesign(mask?.restore(answer) ?? answer, include ? skills : [], include ? allowed : []);
      apply(result.draft, [...result.skills, ...result.connections].map((s) => s.name));
    } catch (e) {
      setNote(controller.signal.aborted ? "Draft stopped. Your changes are still here." : e instanceof Error ? e.message : "No response. Try again.");
    } finally {
      clearTimeout(timeout); request.current = undefined; setBusy(false); onBusy(false);
    }
  }

  return <section className="agent-designer" aria-label="Design an agent">
    <div className="agent-designer-actions">
      <BasedButton label={open ? "Hide assistant" : editing ? "Refine with AI" : "Templates & AI"} variant="secondary"
        disabled={busy} onClick={() => show(!open)} />
      {previous ? <BasedButton label="Undo draft" variant="ghost" disabled={busy} onClick={() => {
        onApply(previous); setPrevious(undefined); recommend([]); setNote("");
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
      <BasedTextArea label="Describe the work" placeholder="Prepare a Monday briefing from open issues. Ask me only about blocked tasks." rows={3} value={brief} onChange={describe} />
      {snap.projects.length ? <BasedPicker label="Project context" value={project} onChange={pickProject}
        options={[{ id: "", label: "No project" }, ...snap.projects.map((p) => ({ id: p.id, label: p.name }))]} /> : null}
      {context ? <p className="t-desc">Use the project goal for this draft. Its rules and {context.data.budgetEUR === undefined ? "budget settings" : "€" + context.data.budgetEUR + " budget"} apply only when running in that project.</p> : null}
      <BasedCheck label="Consider existing agents, skills and connections" checked={include} onChange={setInclude} />
      {models.length ? <>
        <BasedPicker label="Draft with" options={models.map((m) => ({ id: m.ref, label: m.ref }))} value={choice?.ref ?? ""} onChange={choose} />
        <p className="t-desc">The model receives your description, the starting draft{context ? ", the project name and goal" : ""}{include ? ", agent names and roles, skill and connection names" : ""}. Model charges may apply.</p>
        <BasedButton label="Draft agent" disabled={!brief.trim() || !choice?.usable} onClick={generate} />
      </> : <p className="t-desc">Use a template now, or connect a model in Settings → Agents &amp; AI for a custom draft.</p>}
    </> : null}
    {busy ? <div className="agent-designer-actions"><span role="status">Drafting with {choice?.ref}…</span>
      <BasedButton label="Stop" onClick={() => request.current?.abort()} /></div> : null}
    {note ? <span role="status" className="t-desc">{note}</span> : null}
    {recommendations.length ? <p className="t-desc">Suggested for review · {recommendations.join(", ")}. Select them below to enable them.</p> : null}
    {previous ? <p className="t-desc">Main agent · {snap.main.permissions.mode} mode · {snap.main.monthlyBudgetEUR !== undefined ? "€" + snap.main.monthlyBudgetEUR + " monthly budget" : "No monthly cap"}</p> : null}
  </section>;
}
