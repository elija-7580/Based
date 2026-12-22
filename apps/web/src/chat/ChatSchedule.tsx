// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { deviceTimeZone, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { BasedButton, BasedCheck, BasedInlineForm, BasedField, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { useRef, useState, useSyncExternalStore } from "react";
import { useNow } from "../home/hooks.js";
import { isGuest } from "../shell/guest.js";
import type { StoreClient } from "../worker/client.js";
import { aiConfig } from "./aiConfig.js";
import { modelText } from "./modelChoices.js";
import { runsOnServer, serverRuntime } from "./serverRuntime.js";
import { previewSchedule, repeats, tomorrow, weekdays, type Timing } from "./schedule.js";

interface Props {
  client: StoreClient;
  snap: AgentSnapshot;
  initial: string;
  projectID?: string;
  close: () => void;
  manage: (id?: string) => void;
}

export function ChatSchedule({ client, snap, initial, projectID, close, manage }: Props) {
  const [prompt, setPrompt] = useState(initial);
  const [timing, setTiming] = useState(() => tomorrow(new Date()));
  const [zone] = useState(() => deviceTimeZone() ?? "UTC");
  const [agent, setAgent] = useState<string>(MAIN_AGENT_ID);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [approved, approve] = useState("");
  const saving = useRef(false);
  const now = useNow(15_000);
  const next = previewSchedule(timing, now, zone);
  const change = (patch: Partial<Timing>) => { setError(""); setTiming(t => ({ ...t, ...patch })); };
  const agents = snap.agents ?? [];
  const selected = agent === MAIN_AGENT_ID ? snap.main : agents.find(a => a.id === agent)?.data;
  const project = snap.projects.find(p => p.id === projectID);
  const config = aiConfig();
  useSyncExternalStore(config.subscribe, config.getState);
  const rt = serverRuntime();
  const server = runsOnServer(useSyncExternalStore(rt.subscribe, rt.getState));
  const choice = server && !selected?.model ? config.serverDefault() : config.taskModel(selected?.model);
  const model = choice && modelText(config, choice);
  const billing = model?.api || (server && !model) ? JSON.stringify([agent, server, choice?.ref, timing.repeat]) : "";
  const [saved, setSaved] = useState<{ id: string; label: string }>();
  const submit = async () => {
    if (saving.current || saved) return;
    const preview = previewSchedule(timing, Date.now(), zone);
    if (preview.error !== undefined) return setError(preview.error);
    if (!prompt.trim()) return setError("Describe the task first.");
    if (!selected || (projectID && project?.data.status !== "active")) return setError("Check the agent and project.");
    if (billing && approved !== billing) return setError("Review the possible charges first.");
    if (isGuest() || client.getState().status.state === "readonly") return setError("This workspace is read-only.");
    const name = prompt.trim().replace(/\s+/g, " ").slice(0, 72);
    saving.current = true;
    setBusy(true);
    try {
      const result = await client.agents<{ id: string }>({
        op: "createSchedule", agentID: agent, when: preview.when, timeZone: zone, name, prompt: prompt.trim(),
        ...(projectID ? { projectID } : {}),
      });
      setSaved({ id: result.id, label: preview.label });
    } catch (e) {
      saving.current = false;
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally { setBusy(false); }
  };
  if (saved) return <BasedInlineForm title="Task scheduled" onClose={close} testID="chat-scheduled"
    actions={<><BasedButton label="Manage schedule" variant="ghost" onClick={() => manage(saved.id)} />
      <BasedButton label="Done" variant="primary" onClick={close} /></>}>
    <p role="status">Next run · {saved.label}</p>
    <p className="t-desc">Find results in Agents → Runs. Your chat draft stays here.</p>
  </BasedInlineForm>;
  return <BasedInlineForm title="Schedule task" onClose={close} busy={busy} onSubmit={() => void submit()} testID="chat-schedule"
    actions={<>
      <BasedButton label="All routines" variant="ghost" disabled={busy} onClick={() => manage()} />
      <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
      <BasedButton label="Schedule" keys="Mod+Enter" variant="primary" busy={busy}
        disabled={!next.when || !prompt.trim() || !selected || (!!billing && approved !== billing)} onClick={() => void submit()} />
    </>}>
    <BasedTextArea label="Task" value={prompt} onChange={v => { setPrompt(v); setError(""); }} rows={2}
      placeholder="Summarize my meetings for the day" hint="The agent receives the task without chat history." />
    <section className="chat-timing">
      <BasedPicker label="Repeat" options={[...repeats]} value={timing.repeat} onChange={repeat => change({ repeat: repeat as Timing["repeat"] })} />
      {timing.repeat === "weekly" && <BasedPicker label="Day" options={weekdays} value={timing.day} onChange={day => change({ day })} />}
      {timing.repeat === "once" && <BasedField label="Date" value={timing.date} placeholder="YYYY-MM-DD" onChange={date => change({ date })} />}
      {timing.repeat === "monthly" && <BasedField label="Day of month" inputMode="numeric" value={timing.monthDay} onChange={monthDay => change({ monthDay })} />}
      <BasedField label="Time" placeholder="09:00" value={timing.time} onChange={time => change({ time })} />
    </section>
    <p className="t-desc" role="status">{next.error ?? "Next run · " + next.label}</p>
    {agents.length > 0 && <BasedPicker label="Run by" options={[{ id: MAIN_AGENT_ID, label: "Main agent" }, ...agents.map(a => ({ id: a.id, label: a.name }))]}
      value={agent} onChange={v => { setAgent(v); setError(""); }} />}
    <section className="chat-runner">
      <strong>{project ? project.name + " · " : ""}{!agents.length && "Main agent · "}{model?.title ?? (server ? "Server model" : "No task model available")}</strong>
      <p className="t-desc">{server ? "Runs on your server, even when Based is closed." :
        choice ? "Keep Based open on this device for the run." : "Set up a task model and keep Based open."} The agent uses its own permissions.</p>
    </section>
    {billing && <BasedCheck checked={approved === billing} label="Allow possible API charges for each run" onChange={ok => { approve(ok ? billing : ""); setError(""); }} />}
    {error && <p className="chat-error t-desc" role="alert">{error}</p>}
  </BasedInlineForm>;
}
