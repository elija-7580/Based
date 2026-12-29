// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { MAIN_AGENT_ID, type AgentSnapshot, type Assignee, type DelegateResult } from "@based/brain";
import { BasedButton, BasedInlineForm, BasedField, BasedLinkRow, BasedPicker, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { aiConfig } from "../chat/aiConfig.js";
import { ModelPicker } from "../chat/ModelPicker.js";
import { AiSettingsSection } from "../chat/AiSettingsSection.js";
import { ModelState } from "../components/ModelState.js";
import { Icon } from "../icons.js";
import { composerDraft } from "../shell/composerDraft.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { assignmentOptions, recipientKey } from "./assignment.js";
import { statusLabel } from "./model.js";
import { DevicePicker } from "./DevicePicker.js";

type TaskHit = { id: string; title: string; status?: string };
type Props = {
  client: StoreClient;
  snap: AgentSnapshot;
  /** Ein neuer Wunsch (auch derselbe Empfänger noch einmal) wählt den Empfänger und holt den Fokus ins Feld. */
  requested: { to: Assignee | "auto" } | undefined;
  /** Zugewiesen: der neue Lauf (bei einem Duplikat nicht, dann bleibt das Formular mit dem Hinweis stehen). */
  onAssigned: (runID: string, agentID: string) => void;
  /** Gesetzt, wenn das Formular geöffnet wurde und wieder schließt (Agents → Vorschau): „Cancel“ und Esc. Der Text bleibt. */
  onCancel?: () => void;
  ready: boolean;
  readOnly: boolean;
  onNavigate: (route: Route) => void;
  /** Aus einem Projekt heraus: steht als Projekt schon da. */
  projectID?: string;
};
/** Was zu einem angefangenen Auftrag gehört: der Text und wofür er gilt (Astra Runde 2, E5-001). */
interface Written { draft: string; note: string; mode?: string; query?: string; picked?: string | undefined; project?: string; device?: string }
interface Kept extends Written { key: string; texts: [string, Written[]][] }
const EMPTY: Kept = { key: "auto", draft: "", note: "", texts: [] };
function readKept(raw: string): Kept {
  try { return raw ? { ...EMPTY, ...JSON.parse(raw) as Partial<Kept> } : EMPTY; } catch { return EMPTY; }
}

export function TaskAssignment({ client, snap, requested, onAssigned, onCancel, ready, readOnly, onNavigate, projectID }: Props) {
  const root = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);

  const store = useMemo(() => composerDraft("assign" + (projectID ? ":" + projectID : "")), [projectID]);
  const [start] = useState(() => readKept(store.read()));
  const [mode, setMode] = useState(start.mode ?? "new");
  const [draft, setDraft] = useState(start.draft);
  const [note, setNote] = useState(start.note);
  const [recipient, setRecipient] = useState(start.key);
  const [deviceID, setDeviceID] = useState(start.device ?? "");
  const [selection, setSelection] = useState<{ model: string; account?: string }>();
  const [project, setProject] = useState(start.project ?? projectID ?? "");
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState(start.query ?? "");
  const [hits, setHits] = useState<TaskHit[]>();
  const [picked, setPicked] = useState(start.picked);
  /** Aus einem Entwurf zurückgeholt: Findet die Suche diese Aufgabe nicht mehr, wählt man neu, statt eine fremde zu treffen. */
  const wanted = useRef(start.picked);
  const [saved, setSaved] = useState<{ rowID: string; runID: string; title: string; duplicate: boolean }>();
  const existing = mode === "existing";
  const title = hits?.find(h => h.id === picked)?.title;
  const { options, target } = assignmentOptions(snap, recipient, existing ? [title, note].join(" ") : draft);
  const to = target?.to;
  const projects = snap.projects.filter(p => p.data.status === "active");
  const run = saved && snap.runs.find(r => r.id === saved.runID);
  const focus = () => {
    const field = root.current?.querySelector<HTMLElement>('input[type="search"], textarea');
    field?.focus({ preventScroll: true });
    root.current?.scrollIntoView({ block: "nearest" });
  };
  // Angefangenes gehört dem, für den es geschrieben war: Wer abbricht und einem anderen etwas gibt, beginnt leer; beim
  // selben Empfänger steht der Text wieder da (Astra, 26.12.2026, Befund 11).
  // Je Empfänger ein Stapel: ein von Hand mitgenommener Text verdrängt den nicht, der dort schon angefangen war.
  const kept = useRef({ key: start.key, texts: new Map(start.texts) });
  const now: Written = { draft, note, mode, query, picked, project, device: deviceID };
  const written = useRef(now);
  written.current = now;
  // Wer kurz nachsieht und zurückkommt, findet alles wieder, auch die Texte für andere Empfänger.
  const keep = (now: Written) => {
    const { key, texts } = kept.current, waiting = [...texts].filter(([, list]) => list.length);
    store.write(now.draft || now.note || waiting.length ? JSON.stringify({ key, ...now, texts: waiting } satisfies Kept) : "");
  };
  useEffect(() => { keep(written.current); }, [store, draft, note, recipient, mode, query, picked, project, deviceID]);
  const isBlank = (t: Written) => !t.draft.trim() && !t.note.trim();
  /** Den zuletzt angefangenen Text für den jetzigen Empfänger ins Feld holen. */
  const takeKept = () => {
    const mine = kept.current.texts.get(kept.current.key)?.pop();
    setDraft(mine?.draft ?? "");
    setNote(mine?.note ?? "");
    setMode(mine?.mode ?? "new");
    setProject(mine?.project ?? projectID ?? "");
    setDeviceID(mine?.device ?? "");
    if ((mine?.query ?? "") !== query) { setQuery(mine?.query ?? ""); setHits(undefined); }
    setPicked(mine?.picked);
    wanted.current = mine?.picked;
  };
  // Vor dem Zeichnen: Sonst steht das Feld schon ein Bild lang da, und was man darin tippt, räumte der Wechsel wieder weg.
  useLayoutEffect(() => {
    if (!requested) return;
    const key = requested.to === "auto" ? "auto" : recipientKey(requested.to), k = kept.current;
    if (key !== k.key || isBlank(written.current)) {
      if (!isBlank(written.current)) k.texts.set(k.key, [...(k.texts.get(k.key) ?? []), written.current]);
      k.key = key;
      takeKept();
    }
    setSelection(undefined);
    setRecipient(requested.to === "auto" ? "auto" : recipientKey(requested.to));
    setError(undefined);
    // Sofort zum Formular, sonst ginge ein Escape bis zum nächsten Bild ins Leere. Noch nicht ins Feld: Dort landete die Taste,
    // die das Formular geöffnet hat.
    root.current?.focus({ preventScroll: true });
    // Das Bild kann spät kommen (Safari unter Last): Wer inzwischen selbst weitergegangen ist, behält seinen Fokus.
    // Sonst landet ein Enter auf „Set up a model“ im Textfeld und vergibt die Aufgabe.
    const before = document.activeElement;
    let left = false;
    const leave = (e: Event) => { if (!root.current?.contains(e.target as Node)) left = true; };
    document.addEventListener("pointerdown", leave, true);
    const frame = requestAnimationFrame(() => {
      document.removeEventListener("pointerdown", leave, true);
      const now = document.activeElement;
      if (!left && (now === before || !root.current?.contains(now))) focus();
    });
    return () => { cancelAnimationFrame(frame); document.removeEventListener("pointerdown", leave, true); };
  }, [requested]);

  useEffect(() => {
    if (!existing) return;
    let active = true;
    const timer = setTimeout(() => void client.agents<TaskHit[]>({ op: "searchTasks", q: query, limit: 8 }).then(result => {
      if (!active) return;
      setHits(result);
      const back = wanted.current;
      wanted.current = undefined;
      setPicked(back ? result.find(h => h.id === back)?.id : result[0]?.id);
    }, () => { if (active) setError("Couldn’t load tasks. Try another search."); }), query ? 120 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [client, existing, query]);
  // Von Hand umgestellt: das Geschriebene geht mit und gehört ab jetzt dem neuen Empfänger, nicht mehr dem vorigen.
  const pickRecipient = (next: string) => {
    kept.current.key = next;
    setSelection(undefined);
    setRecipient(next);
    setError(undefined);
  };
  const search = (value: string) => {
    // A slower response must never assign the previous search result.
    setQuery(value);
    setHits(undefined);
    setPicked(undefined);
    wanted.current = undefined;
    setError(undefined);
  };
  const send = async () => {
    if (pending.current || readOnly) return;
    if (!to) return setError("Choose an available agent or squad.");
    if (project && !projects.some(p => p.id === project)) return setError("Choose an active project.");
    if (!existing && !draft.trim()) return setError("Say what should be done.");
    if (existing && !picked) return setError("Choose a task.");
    pending.current = true;
    const from = kept.current.key;
    setBusy(true);
    setError(undefined);
    try {
      // delegate writes the Tasks row, assignee and run atomically. The runtime picks up the run.
      const result = await client.agents<DelegateResult>({ op: "delegate", to, text: existing ? note : draft,
        ...(selection && { selection }), ...(deviceID ? { deviceID } : {}), ...(existing && picked ? { rowID: picked } : {}), ...(project ? { projectID: project } : {}) });
      if (result.status === "rejected") return setError(result.message);
      setSaved({ rowID: result.rowID, runID: result.run.id, title: result.run.data.title || result.run.name, duplicate: result.status === "duplicate" });
      if (result.status === "duplicate") {
        if (note.trim()) setError("Already assigned. These instructions weren’t sent. Choose another recipient or open the run.");
        return;
      }
      const moved = kept.current.key !== from;
      // Steht inzwischen ein anderer Empfänger da, gehört das Feld ihm; das Abgeschickte liegt dann obenauf beim vorigen.
      // Nur das Abgeschickte geht weg: Ein angefangener neuer Auftrag bleibt neben der Zusatzanweisung liegen (E5-002).
      const rest = (t: Written): Written => ({ ...t, ...(existing ? { note: "", mode: "new", query: "", picked: undefined } : { draft: "" }) });
      if (moved) {
        const list = kept.current.texts.get(from), mine = list?.pop();
        if (mine && !isBlank(rest(mine))) list!.push(rest(mine));
      } else if (isBlank(rest(written.current))) pickRecipient("auto");
      // Auch wenn das Formular inzwischen weg ist: Abgeschicktes darf nicht noch einmal dastehen.
      keep(moved ? written.current : rest(written.current));
      onAssigned(result.run.id, result.run.data.agentID ?? MAIN_AGENT_ID);
      if (!moved) { if (existing) { setNote(""); search(""); setMode("new"); } else setDraft(""); }
      window.dispatchEvent(new Event("based:relations-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t assign the task.");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return <section ref={root} className="team-assignment" data-testid="team-assignment" aria-label="Assign a task" tabIndex={-1}
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing || settings) return;
      if (onCancel && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onCancel(); return; }
      if (!(e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement)) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); root.current?.focus(); }
      if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) void send();
      }
    }}>
    <div className="team-assignment-options">
      <BasedSwitcher label="Which task" items={[{ id: "new", label: "New task" }, { id: "existing", label: "Existing task" }]} value={mode}
        disabled={busy} onChange={v => { if (v !== mode) { setMode(v); setSelection(undefined); search(""); } }} testID="team-assign-mode" />
      <BasedPicker label="To" options={options} defaultValue="auto"
        value={recipient} onChange={v => { if (!pending.current) pickRecipient(v); }} testID="team-assign-to" />
      <DevicePicker snap={snap} value={deviceID} onChange={v => { if (!pending.current) { setDeviceID(v); setSelection(undefined); } }} />
      {!readOnly && (ready || selection) && <ModelPicker config={aiConfig()} label="Task model" short="thinking"
        testID="assignment-model" disabled={busy} fixed={{
          value: selection?.model ?? "", account: selection?.account, id: "", label: "Agent default",
          detail: "", scope: "This task only", onChange: (model, account) => {
            if (!pending.current) setSelection(model ? { model, ...(account && { account }) } : undefined);
          },
        }} />}
      {projects.length || project ? <BasedPicker label="Project" options={[{ id: "", label: "None" }, ...projects.map(p => ({ id: p.id, label: p.name }))]}
        value={project} onChange={v => { if (!pending.current) { setProject(v); setError(undefined); } }} testID="team-assign-project" /> : null}
    </div>
    {existing && <>
      <BasedField label="Find a task" type="search" autoFocus value={query} onChange={search} disabled={busy} placeholder="Open tasks by title"
        onKeyDown={e => {
          if (!hits?.length || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
          e.preventDefault();
          const i = hits.findIndex(h => h.id === picked);
          const next = Math.max(0, Math.min(hits.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
          setPicked(hits[next]!.id);
          root.current?.querySelectorAll('[role="option"]')[next]?.scrollIntoView({ block: "nearest" });
        }} />
      {hits?.length ? <div className="backlinks-list object-picker-list" role="listbox" aria-label="Open tasks" data-testid="team-assign-tasks">
        {hits.map(h => <BasedLinkRow key={h.id} option selected={h.id === picked} label={h.title} {...(h.status ? { meta: h.status } : {})}
          icon={<Icon name="tasks" size={16} />} onClick={() => { if (!pending.current) setPicked(h.id); }} />)}
      </div> : !error && <p className="t-desc" role="status">{!hits ? "Finding open tasks…" : query ? "No matching open task." : "No open tasks yet."}</p>}
    </>}
    <BasedTextArea label={existing ? "Additional instructions" : "Task"} rows={2} disabled={busy || readOnly} value={existing ? note : draft}
      onChange={v => { (existing ? setNote : setDraft)(v); setError(undefined); }}
      placeholder={existing ? "Optional details for this assignment" : "What should be done?"} />
    {!target && !error && <p className="t-desc" role="alert">Recipient unavailable. Choose another agent or squad.</p>}
    {error && <p className="routine-error t-desc" role="alert">{error}</p>}
    <div className="team-assignment-actions">
      {readOnly ? <span className="t-desc">Read-only workspace</span> :
        <BasedButton label="Open Tasks" icon={<Icon name="tasks" size={16} />} variant="ghost" onClick={() => onNavigate({ name: "tasks" })} />}
      <span className="team-assignment-send">
      {onCancel ? <BasedButton label="Cancel" variant="ghost" keys="Escape" onClick={onCancel} disabled={busy} /> : null}
      <BasedButton label="Assign task" variant="primary" {...(onCancel ? { keys: "Enter" } : {})} onClick={() => void send()} busy={busy} disabled={readOnly || !target || (existing && !picked)} />
      </span>
    </div>
    <ModelState context="assignment" ready={ready} testID="team-no-model" onSetup={() => setSettings(true)} />
    {saved && <div role="status" data-testid="team-assigned">
      <BasedLinkRow icon={<Icon name="tasks" size={16} />} label={saved.title} meta={(saved.duplicate ? "Already assigned" : "Saved to Tasks") + (run ? " · " + statusLabel(run.data.status) + (run.data.deviceID ? " · " + run.data.deviceID : "") : "")}
        onClick={() => onNavigate({ name: "page", id: saved.rowID })} testID="team-assigned-row"
        action={<BasedButton label="Open run" variant="ghost" onClick={() => onNavigate({ name: "agent", id: saved.runID })} />} />
      {run?.data.status === "failed" && <p className="t-desc">{!ready ? "Check the model setup, then open the run and choose Retry." : "Open the run to see what failed and retry."}</p>}
    </div>}
    {settings && <BasedInlineForm title="Model settings" onClose={() => setSettings(false)} testID="assignment-settings"
      actions={<BasedButton label="Back to assignment" variant="ghost" onClick={() => setSettings(false)} />}>
      <AiSettingsSection compact />
    </BasedInlineForm>}
  </section>;
}
