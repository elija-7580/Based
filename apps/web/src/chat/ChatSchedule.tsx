// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { deviceTimeZone, MAIN_AGENT_ID, type AgentSnapshot } from "@based/brain";
import { BasedButton, BasedCheck, BasedConfirm, BasedInlineForm, BasedField, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useNow } from "../home/hooks.js";
import { useNativeForm } from "../mobile/nativeForm.js";
import { isGuest } from "../shell/guest.js";
import { routeToHash } from "../shell/router.js";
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
  /** Was im Formular steht, für den, der es ersetzen will (`useScheduleForm`). */
  held?: RefObject<Held> | undefined;
}

interface Held { dirty: boolean; busy: boolean }

/**
 * Das offene Formular „Schedule task“. Eine andere Nachricht planen ersetzt es; steht schon eine Änderung darin, erst nach
 * einer Rückfrage, und während es speichert gar nicht. `n` ist je Aufruf neu: ein frisches Formular, auch zum selben Text.
 */
export function useScheduleForm() {
  const [form, setForm] = useState<{ text: string; n: number }>();
  const held = useRef<Held>({ dirty: false, busy: false }), count = useRef(0);
  const [next, setNext] = useState<{ text: string; then: (() => void) | undefined }>();
  const put = (text: string, then?: () => void) => { held.current = { dirty: false, busy: false }; setForm({ text, n: ++count.current }); then?.(); };
  const open = (text: string, then?: () => void) => {
    if (form && held.current.busy) return;
    if (form && held.current.dirty) setNext({ text, then });
    else put(text, then);
  };
  const close = () => { held.current = { dirty: false, busy: false }; setForm(undefined); };
  const confirm = <BasedConfirm open={!!next} title="Replace the task you’re scheduling?" description="It isn’t scheduled yet. Your changes to it would be lost." actionLabel="Replace"
    onClose={() => setNext(undefined)} onConfirm={() => { if (next) put(next.text, next.then); }} />;
  return { form, held, open, close, confirm };
}

function useSchedule({ client, snap, initial, projectID }: Pick<Props, "client" | "snap" | "initial" | "projectID">) {
  const [prompt, setPrompt] = useState(initial);
  const [timing, setTiming] = useState(() => tomorrow(new Date()));
  const [zone] = useState(() => deviceTimeZone() ?? "UTC");
  const [first] = useState({ prompt: initial, timing });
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
  const runner = [project?.name, agents.length ? "" : "Main agent", model?.title ?? (server ? "Server model" : "")].filter(Boolean).join(" · ");
  const where = (server ? "Runs on your server. " : "Keep Based open for the run. ") + "The agent’s own permissions apply.";
  return { prompt, setPrompt: (v: string) => { setPrompt(v); setError(""); }, timing, change, next, agent, pickAgent: (v: string) => { setAgent(v); setError(""); },
    unset: !server && !choice, people: agents.length ? [{ id: MAIN_AGENT_ID, label: "Main agent" }, ...agents.map(a => ({ id: a.id, label: a.name }))] : [], runner, where,
    // Was beim Aufgehen schon dastand (der Text aus dem Gespräch), geht beim Schließen nicht verloren.
    dirty: prompt.trim() !== first.prompt.trim() || agent !== MAIN_AGENT_ID || approved !== "" || (Object.keys(first.timing) as (keyof Timing)[]).some((k) => timing[k] !== first.timing[k]),
    billed: !!billing, allowed: approved === billing, allow: (ok: boolean) => { approve(ok ? billing : ""); setError(""); }, error, busy, saved, submit,
    ready: !!next.when && !!prompt.trim() && !!selected && (!billing || approved === billing) };
}

export function ChatSchedule({ close, manage, held, ...given }: Props) {
  const s = useSchedule(given), { timing, change, next, saved, busy } = s, dirty = s.dirty && !saved;
  const [leaving, setLeaving] = useState<() => void>();
  const leave = (go: () => void) => (dirty ? setLeaving(() => go) : go());
  useLayoutEffect(() => { if (held) held.current = { dirty, busy }; }, [held, dirty, busy]);
  if (saved) return <BasedInlineForm title="Task scheduled" onClose={close} testID="chat-scheduled"
    actions={<><BasedButton label="Manage schedule" variant="ghost" onClick={() => manage(saved.id)} />
      <BasedButton label="Done" variant="primary" onClick={close} /></>}>
    <p role="status">Next run · {saved.label}</p>
  </BasedInlineForm>;
  return <BasedInlineForm title="Schedule task" onClose={close} busy={busy} onSubmit={() => void s.submit()} testID="chat-schedule"
    actions={<>
      <BasedButton label="All routines" variant="ghost" disabled={busy} onClick={() => leave(manage)} />
      <BasedButton label="Cancel" variant="ghost" disabled={busy} onClick={close} />
      <BasedButton label="Schedule" keys="Mod+Enter" variant="primary" busy={busy}
        disabled={!s.ready} onClick={() => void s.submit()} />
    </>}>
    <BasedTextArea label="Task" value={s.prompt} onChange={s.setPrompt} rows={2}
      placeholder="Summarize my meetings for the day" hint="The agent doesn’t see this chat." />
    <section className="chat-timing form-stacked">
      <BasedPicker label="Repeat" options={[...repeats]} value={timing.repeat} onChange={repeat => change({ repeat: repeat as Timing["repeat"] })} />
      {timing.repeat === "weekly" && <BasedPicker label="Day" options={weekdays} value={timing.day} onChange={day => change({ day })} />}
      {timing.repeat === "once" && <BasedField label="Date" value={timing.date} placeholder="YYYY-MM-DD" onChange={date => change({ date })} />}
      {timing.repeat === "monthly" && <BasedField label="Day of month" inputMode="numeric" value={timing.monthDay} onChange={monthDay => change({ monthDay })} />}
      <BasedField label="Time" placeholder="09:00" value={timing.time} onChange={time => change({ time })} />
    </section>
    {(next.error || timing.repeat !== "once") && <p className="t-desc" role="status">{next.error ?? "Next run · " + next.label}</p>}
    {s.people.length > 0 && <BasedPicker label="Run by" options={s.people} value={s.agent} onChange={s.pickAgent} />}
    <div className="chat-runner t-desc"><span>{[s.runner, s.where].filter(Boolean).join(" · ")}</span>
      {s.unset && <BasedButton label="Set up a model" disabled={busy} onClick={() => leave(() => { close(); window.location.hash = routeToHash({ name: "settings", page: "agents" }); })} />}</div>
    {s.billed && <BasedCheck checked={s.allowed} label="Allow possible API charges for each run" onChange={s.allow} />}
    {s.error && <p className="chat-error t-desc" role="alert">{s.error}</p>}
    <BasedConfirm open={!!leaving} title="Leave without scheduling?" description="This task isn’t scheduled yet. Your changes to it would be lost." actionLabel="Leave"
      onClose={() => setLeaving(undefined)} onConfirm={() => leaving?.()} />
  </BasedInlineForm>;
}

/** Dasselbe als Blatt der iPhone-App: Tag und Uhrzeit wählt man dort mit den Rädern von iOS. */
/** Bis die Agenten da sind: Ohne das Blatt geschähe auf „Schedule“ sichtbar nichts, und abbrechen ließe es sich auch nicht. */
export function NativeScheduleWait({ close }: { close: () => void }) {
  useNativeForm({ id: "chat-schedule-wait", title: "Schedule task", half: true, close: "Cancel", sections: [{ id: "wait", items: [{ kind: "info", id: "wait", label: "Loading routines…" }] }] }, { close });
  return null;
}
/** Wird der Workspace nur lesbar, bleibt das Blatt mit dem Geschriebenen offen und sagt, warum es gerade nicht geht. */
export function NativeSchedule({ close, manage, writable, ...given }: Props & { writable: boolean }) {
  const s = useSchedule(given), { timing, saved } = s, error = s.error || (writable ? "" : "This workspace is read-only.");
  useNativeForm(saved ? {
    id: "chat-scheduled", title: "Task scheduled", half: true, close: "Done", lead: { title: "Next run", lines: [saved.label] },
    sections: [{ id: "more", items: [{ kind: "button", id: "manage", label: "Manage schedule" }] }],
  } : {
    id: "chat-schedule", title: "Schedule task", ...(s.dirty ? { dirty: true as const } : {}), save: { label: "Schedule", ...(s.ready && writable ? {} : { disabled: true as const }) }, ...(s.busy ? { busy: true as const } : {}), ...(error ? { error } : {}),
    sections: [
      { id: "task", note: "The agent doesn’t see this chat.", items: [{ kind: "text", id: "prompt", label: "Task", value: s.prompt, placeholder: "Summarize my meetings for the day", long: true, ...(given.initial ? {} : { focus: true as const }) }] },
      { id: "when", title: "When", note: s.next.error ?? "Next run · " + s.next.label, items: [
        { kind: "pick", id: "repeat", label: "Repeat", value: timing.repeat, choices: [...repeats] },
        ...(timing.repeat === "weekly" ? [{ kind: "pick" as const, id: "day", label: "Day", value: timing.day, choices: weekdays }] : []),
        ...(timing.repeat === "monthly" ? [{ kind: "pick" as const, id: "monthDay", label: "Day of month", value: timing.monthDay, choices: MONTH_DAYS }] : []),
        timing.repeat === "once" ? { kind: "date", id: "at", label: "Date", value: timing.date, time: timing.time } : { kind: "time", id: "time", label: "Time", value: timing.time },
      ] },
      { id: "who", title: "Runs", note: s.where, items: [
        ...(s.people.length ? [{ kind: "pick" as const, id: "agent", label: "Run by", value: s.agent, choices: s.people }] : []),
        { kind: "info", id: "model", label: s.people.length ? "Model" : "Run by", value: s.runner || "No model" },
        ...(s.billed ? [{ kind: "toggle" as const, id: "charges", label: "Allow possible API charges for each run", on: s.allowed }] : []),
      ] },
      { id: "all", items: [{ kind: "button", id: "all", label: "All routines", leaves: true, ...(s.busy ? { disabled: true as const } : {}) }] },
    ],
  }, {
    close, save: s.submit, press: (id) => { if (!s.busy) manage(id === "manage" ? saved?.id : undefined); },
    set: (id, value) => {
      const text = String(value);
      if (id === "prompt") s.setPrompt(text);
      else if (id === "agent") s.pickAgent(text);
      else if (id === "charges") s.allow(value === true);
      else if (id === "at") { const [date = "", time = timing.time] = text.split(" "); s.change({ date, time }); }
      else s.change({ [id]: text });
    },
  });
  return null;
}
const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => ({ id: String(i + 1), label: String(i + 1) }));
