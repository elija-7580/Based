// BSD-223 Teil 4: Coding-Agenten (#coding) – Sitzungen mit Konsole (Transkript wie im Chat, Modus, Stopp,
// Agentenwechsel), Freigabe-Inbox oben (jedes Gerät mit derselben Server-Verbindung sieht sie), CLI-Verlauf
// (Claude Code, Codex) mit Fortsetzen und Setup-Doctor. Alles läuft auf dem based-server (`--coding-root`).
import { LoadProblem } from "../components/LoadProblem.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { guarded } from "../shell/ViewBoundary.js";
import { cliResumeCommand, cliSessionsByProject, codingErrorMessage, foldTranscript, type AgentStatus, type CliSession, type CodingSessionView, type DoctorTool, type InboxItem, type TranscriptItem } from "@based/brain";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChatMessages } from "../chat/ChatMessages.js";
import { PERMISSIONS } from "../chat/AiSettingsSection.js";
import { Composer } from "./Composer.js";
import { when } from "../home/hooks.js";
// BSD-314: xterm.js erst laden, wenn das Terminal aufgeht (nicht im Start-Bundle).
const TerminalView = lazy(() => import("./TerminalView.js").then((m) => ({ default: m.TerminalView })));
import { codingModelFor, useCodingConnection } from "./connection.js";
import type { CodingModel } from "./model.js";
import "./coding.css";
import { useAccounts, useAccountSettings, runtimeRequest } from "./Accounts.js";
import { Changes } from "./Changes.js";
import { StatusCircle,circleOf } from "@based/ui";
import { BasedEmpty,BasedLinkRow,BasedListRow,BasedField,BasedButton, BasedCheck, BasedPicker, BasedSwitcher } from "@based/ui/astryx";

type Pane = "sessions" | "history" | "setup";

const noop = () => {};

export const CodingScreen = guarded("CodingScreen", CodingScreenContent);
function CodingScreenContent() {
  const { connection, local, pending, turnOnLocal, unreachable, retryLocal, switchToSync } = useCodingConnection();
  // Je Server ein eigener Stand: ein offenes CLI-Gespräch (und seine Kennung zum Fortsetzen) gehört nur dorthin.
  if (connection) return <CodingBody key={`${connection.url}\n${connection.token}`} model={codingModelFor(connection)} />;
  // BSD-251: in der Desktop-App genügt der lokale Server – ein Klick, kein eigener Server nötig.
  const desktop = local.status !== "unavailable";
  const problem = local.error ?? (local.node && !local.node.ok ? local.node.message : undefined);
  return (
    <div className="coding coding-stack">
      {pending ? <span className="t-desc" role="status">Starting the local server…</span> : unreachable ? (
        <>
          <LoadProblem what="the access to the local server on this Mac" retry={retryLocal} />
          {switchToSync ? <div className="coding-actions"><span className="t-desc">Or run agents on the server you sync with. They work with the files there, not on this Mac.</span>
            <BasedButton label="Use the sync server" onClick={switchToSync} /></div> : null}
        </>
      ) : desktop ? (
        <>
          <BasedEmpty title="Turn on the local server" description="Coding agents (Claude Code, Codex …) and your CLI conversations run through a small Based server on this Mac. It only listens on this computer and needs Node.js 22 or newer."
            action={{label:"Turn on",onClick:()=>void turnOnLocal()}} testID="coding-local-on" />
          {problem ? <p role="alert"><strong>Local server</strong> {problem}</p> : null}
        </>
      ) : (
        <BasedEmpty title="Connect a based-server" description="Coding agents (Claude Code, Codex, Gemini CLI …) run on your based-server. Connect one in Settings → Sync & server and start it with --coding-root <folder>." />
      )}
    </div>
  );
}

function CodingBody({ model }: { model: CodingModel }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const [pane, setPane] = useState<Pane>("sessions");
  useEffect(() => model.watch(), [model]);

  return (
    <div className="coding coding-stack" data-testid="coding-screen">
      <div className="coding-actions coding-tabs">
        <BasedSwitcher label="View" value={pane} onChange={(v) => setPane(v as Pane)}
          items={[{ id: "sessions", label: "Sessions" }, { id: "history", label: "CLI history" }, { id: "setup", label: "Setup" }]} />
      </div>
      {s.error ? <p role="alert"><strong>Coding agents</strong> {s.error}</p> : null}
      {s.inbox.length > 0 ? <Inbox items={s.inbox} onAnswer={(id, opt) => model.answer(id, opt)} /> : null}
      {pane === "sessions" ? <Sessions model={model} /> : pane === "history" ? <History model={model} onOpened={() => setPane((now) => (now === "history" ? "sessions" : now))} /> : <Setup model={model} />}
    </div>
  );
}

/** BSD-315: schmales Fenster (Handy) – Freigaben dann mit großen Knöpfen zum Tippen. */
function useNarrow(query = "(max-width: 760px)"): boolean {
  const mq = typeof matchMedia === "function" ? matchMedia(query) : undefined;
  return useSyncExternalStore(
    (fn) => { mq?.addEventListener("change", fn); return () => mq?.removeEventListener("change", fn); },
    () => mq?.matches ?? false,
  );
}

type Answer = (id: string, optionId: string | undefined) => Promise<void>;

function Inbox({ items, onAnswer }: { items: readonly InboxItem[]; onAnswer: Answer }) {
  return (
    <div className="coding-stack" data-testid="coding-inbox">
      {items.map((it) => <Ask key={it.id} it={it} onAnswer={onAnswer} />)}
    </div>
  );
}

const MEANING: Record<string, { text: string; says: RegExp }> = {
  allow_once: { text: "Allow", says: /^(?!.*\b(always|session|again)\b)(allow|yes|approve|accept|proceed)\b/i },
  allow_always: { text: "Always allow", says: /^(?=.*\b(always|session|again)\b)(always|allow|yes|approve|accept)\b/i },
  reject_once: { text: "Deny", says: /^(no|deny|reject|decline|cancel|abort|don.t)\b/i },
  reject_always: { text: "Always deny", says: /^(?=.*\b(always|never|again)\b)(always (deny|reject)|no|deny|reject|decline|never)\b/i },
};
/** Den Namen schreibt der Agent, was der Knopf tut, bestimmt die Art. Passen beide nicht zusammen, steht die Art davor. */
export function optionLabel(o: { kind: string; name: string }): string {
  const m = MEANING[o.kind];
  return !m || m.says.test(o.name.trim()) ? o.name : `${m.text}: ${o.name}`;
}

function Ask({ it, onAnswer }: { it: InboxItem; onAnswer: Answer }) {
  const size = useNarrow() ? "lg" : "sm";
  // Die erste Antwort gilt. Frei wird die Frage erst wieder, wenn der Server sie nicht angenommen hat.
  const sent = useRef(false);
  const [busy, setBusy] = useState(false);
  const answer = (optionId: string | undefined) => {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    void onAnswer(it.id, optionId).finally(() => { sent.current = false; setBusy(false); });
  };
  const argument = it.argument?.trim();
  const title = argument && it.title.trimEnd().endsWith(" " + argument)
    ? it.title.trimEnd().slice(0, -argument.length).trimEnd() : it.title;
  return (
    <section className="coding-ask" data-testid="coding-permission">
      <div className="coding-stack">
        <strong>{it.agent} wants to: {title}</strong>
        {it.argument ? <span className="t-desc coding-mono">{it.argument}</span> : null}
        <div className="coding-actions coding-decision">
          <BasedButton size={size} variant="ghost" disabled={busy} onClick={() => answer(undefined)} label="Cancel" />
          {[...it.options].sort((a,b) => Number(a.kind === "allow_once") - Number(b.kind === "allow_once")).map((o) => (
            <BasedButton key={o.optionId} size={size} variant={o.kind === "allow_once" ? "primary" : "secondary"} disabled={busy} onClick={() => answer(o.optionId)} label={optionLabel(o)} />
          ))}
        </div>
      </div>
    </section>
  );
}

interface ScheduledReset { id: string; agentId: string; at: number; failed?: boolean }

function ScheduledRuns({ model, revision }: { model: CodingModel; revision: number }) {
  const [runs, setRuns] = useState<ScheduledReset[]>([]);
  const pending = useRef(new Set<string>());
  // Je Sitzung ihre Meldung. `asked`: eine Liste von vor der letzten Aktion zeigt Angehaltenes noch einmal (Astra, E2-019).
  const [errors, setErrors] = useState<Record<string, string>>({});
  const asked = useRef(0);
  const act = (id: string, action: "retry" | "stop", problem: string) => {
    const mine = ++asked.current;
    setErrors(({ [id]: _, ...rest }) => rest);
    void runtimeRequest<ScheduledReset[]>(model.client.opts, "resets/" + id, { action })
      .then((next) => { if (mine === asked.current) { asked.current++; setRuns(next); } }, () => setErrors((all) => ({ ...all, [id]: problem })));
  };
  useEffect(() => {
    if (!model.client?.opts) return;
    let live = true;
    const load = () => {
      const mine = asked.current;
      void runtimeRequest<ScheduledReset[]>(model.client.opts, "resets").then(result => {
        if (!live || !Array.isArray(result) || mine !== asked.current) return;
        const remaining = new Set(result.map(run => run.id));
        if ([...pending.current].some(id => !remaining.has(id))) void model.refreshSessions();
        pending.current = remaining;
        setRuns(result);
      }).catch(() => {});
    };
    load();
    const timer = setInterval(load, 30000);
    return () => { live = false; clearInterval(timer); };
  }, [model, revision]);
  if (!runs.length) return null;
  return <section aria-label="Scheduled sessions" className="coding-stack">
    <strong>Scheduled sessions</strong>
    {runs.map(run => <div key={run.id} className="coding-actions">
      <span>{run.agentId} · {run.failed ? "Could not resume" : "Waiting for a reset"} · {new Date(run.at).toLocaleString()}</span>
      {run.failed && <BasedButton label="Try again" onClick={() => act(run.id, "retry", "Could not resume this session. Check the connection.")} />}
      <BasedButton label="Stop" onClick={() => act(run.id, "stop", "Could not stop the scheduled session. Check the connection.")} />
      {errors[run.id] && <p role="alert">{errors[run.id]}</p>}
    </div>)}
  </section>;
}

const sessionName = (x: CodingSessionView) => x.agentName + " · " + (x.cwd.split("/").pop() || x.cwd);

/** Zwei Sitzungen mit demselben Agenten im selben Ordner: Erst der Beginn sagt, welche welche ist (Astra F137). */
export function startOf(x: CodingSessionView, all: readonly CodingSessionView[]): string | undefined {
  const same = all.filter((y) => y.id !== x.id && sessionName(y) === sessionName(x));
  if (!same.length) return undefined;
  const short = (y: CodingSessionView) => when(y.createdAt, Date.now()), at = short(x);
  return "Started " + (same.some((y) => short(y) === at) ? new Date(x.createdAt).toLocaleTimeString("en-GB") : at);
}

function Sessions({ model }: { model: CodingModel }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const current = s.sessions.find((x) => x.id === s.selected);
  // BSD-314: Transkript oder echtes Terminal im Arbeitsordner der Sitzung
  const [view, setView] = useState<"transcript" | "terminal" | "changes">("transcript");
  const running = current?.state === "running";
  const [revision, setRevision] = useState(0);
  return (
    <div className="coding-split">
      <div className="coding-side coding-stack">
        <NewSession model={model} />
        <ScheduledRuns model={model} revision={revision} />
        <ul className="group lines coding-session-list" aria-label="Sessions" data-testid="coding-sessions">
          {s.sessions.map((x) => (
            <li key={x.id} aria-current={x.id===s.selected?"true":undefined}>
              <BasedLinkRow label={sessionName(x)} {...(startOf(x, s.sessions) ? { snippet: startOf(x, s.sessions)! } : {})} meta={x.limit ? "Limit reached" : x.state === "idle" ? "Ready" : x.state[0]!.toUpperCase()+x.state.slice(1)}
                icon={<StatusCircle state={x.limit?"needs":x.state==="closed"?"stopped":circleOf(x.state)}/>} onClick={()=>model.select(x.id)}/>
            </li>
          ))}
        </ul>
      </div>
      <div className="coding-main coding-stack">
        {!current ? (
          <BasedEmpty title="No session open" description="Start a new session, or continue a conversation from the CLI history." />
        ) : (
          <>
            <div className="coding-actions">
              <strong>{current.agentName}</strong>
              <span className="t-desc coding-mono coding-folder" title={current.cwd}>{current.cwd}</span>
              <BasedPicker label="Permissions" value={current.mode}
                options={PERMISSIONS.map((p) => ({ id: p.mode, label: p.name }))} onChange={(v) => v && void model.setMode(v)} />
              <SwitchAgent onUpdate={() => setRevision(n => n + 1)} key={current.id} model={model} from={current.id} cwd={current.cwd} />
              <BasedButton variant="ghost" onClick={() => void model.close(current.id)} disabled={current.state === "closed"} label="End session" />
            </div>
            {s.unsent?.id === current.id ? <div className="coding-actions" role="alert">
              <span>This session is open, but the previous request was not passed on.</span>
              <BasedButton label="Continue the request" disabled={current.state !== "idle"} onClick={() => void model.resumeWith(current.id, s.unsent!.text)} />
            </div> : null}
            <BasedSwitcher label="Console view" value={view} onChange={(v) => setView(v as "transcript" | "terminal" | "changes")}
              items={[{ id: "transcript", label: "Transcript" }, { id: "terminal", label: "Terminal" },{ id:"changes",label:"Changes" }]} />
            {view==="changes" ? <Changes key={current.id} session={current} model={model}/> : view === "terminal" ? <Suspense fallback={<span className="t-desc">Loading terminal…</span>}><TerminalView key={current.id} model={model} sessionId={current.id} /></Suspense> : <Console items={s.items} running={running} />}
            <Composer key={current.id} model={model} session={current} />
          </>
        )}
      </div>
    </div>
  );
}

function Console({ items, running }: { items: readonly TranscriptItem[]; running: boolean }) {
  return (
    <div className="coding-console coding-stack" data-testid="coding-console">
      <ChatMessages items={items} running={running} approvals={[]} onAnswer={noop} onRetry={noop}
        empty={<BasedEmpty title="Say what to do" description="The agent works in this folder. File edits and commands ask first, unless the permission mode allows them." />} />
    </div>
  );
}

function NewSession({ model }: { model: CodingModel }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const [agent, setAgent] = useState<string>();
  const settings = useAccountSettings(model.client?.opts);
  const [editedFolder, setCwd] = useState<string>();
  const { projectFolder, projectFolderLabel } = settings;
  const folder = editedFolder ?? projectFolderLabel ?? projectFolder ?? "";
  const path = folder.trim();
  // Expand only the suggested path and its children. The server still checks the absolute path.
  const cwd = projectFolder && projectFolderLabel && (path === projectFolderLabel || path.startsWith(projectFolderLabel + "/"))
    ? projectFolder + path.slice(projectFolderLabel.length) : path;
  const [busy, setBusy] = useState(false);
  const chosen = agent ?? s.agents[0]?.id;
  const [worktree,isolate]=useState(false);
  const [account,setAccount]=useState<string>();
  const profiles = settings.accounts.filter(a => a.provider === chosen);
  const accounts = profiles.filter(a => !a.disconnected);
  const selected = accounts.find(a => account ? a.id === account : a.original);
  const needsAccount = !settings.known || (profiles.length > 0 && !selected);
  const start = async () => {
    if (busy || needsAccount || !chosen || !cwd) return;
    setBusy(true);
    await model.create({ agent: chosen, cwd, ...(worktree&&{worktree}), ...(selected && !selected.original && {account:selected.id}) });
    setBusy(false);
  };
  return (
    <section aria-label="New session">
      <div className="coding-stack">
        <BasedPicker label="Agent" value={chosen ?? ""} options={s.agents.map((a) => ({ id:a.id,label:a.name }))} onChange={(v) => { if (v) { setAgent(v); setAccount(undefined); } }} />
        {accounts.some(a=>!a.original)?<BasedPicker label="Account" value={selected?.id ?? ""} emptyLabel="Choose an account" options={accounts.map(a=>({id:a.id,label:a.name}))} onChange={setAccount}/>:null}
        {settings.failed ? <LoadProblem what="your accounts" retry={settings.retry} /> : null}
        {settings.known && needsAccount && !accounts.length && <span className="t-desc">Reconnect an account in Agents → Runtimes.</span>}
        <BasedField label="Folder on the server" placeholder="/home/me/code/project" value={folder} onChange={setCwd} onEnter={() => void start()} />
        <BasedCheck label="Use a separate Git worktree" checked={worktree} onChange={isolate}/>
        <BasedButton variant="secondary" onClick={() => void start()} disabled={busy || s.creating || needsAccount || !chosen || !cwd} testID="coding-start" label={busy ? "Starting…" : "Start session"} />
      </div>
    </section>
  );
}

function SwitchAgent({ model, from, cwd, onUpdate }: { model: CodingModel; from: string; cwd: string; onUpdate: () => void }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const accounts=useAccounts(model.client?.opts);
  const session=s.sessions.find(x=>x.id===from);
  const [note,setNote]=useState("");
  const [busy,wait]=useState(false);
  if(!session || session.state==="running" || session.state==="starting")return null;
  const options=s.agents.flatMap(a=>{
    const rows=accounts.filter(x=>x.provider===a.id);
    return rows.length?rows.filter(x=>!x.disconnected).map(x=>({id:x.id,label:"Continue with "+x.name+" · "+a.name})):
      [{id:a.id,label:"Continue with "+a.name}];
  });
  const switchTo=async(id:string)=>{
    const row=accounts.find(x=>x.id===id);
    wait(true);
    try{
      const next=await model.create({agent:row?.provider??id,...(row && !row.original && {account:id}),cwd,handoffFrom:from});
      // Das Modell führt die Fortsetzung: diese Ansicht verschwindet, sobald die neue Sitzung aufgeht (Astra, E2-013).
      if(session.limit && next && next.state!=="failed"){onUpdate();await model.resumeWith(next.id,"Continue the previous request. Check the current work first, and do not repeat completed actions.");}
    }catch {setNote("Could not continue. Check the session and try again.");}finally{wait(false);}
  };
  const reset=session.limit?.reset;
  return <>
    {busy || s.creating?<span role="status">Switching…</span>:<BasedPicker label="Switch agent" emptyLabel="Switch agent…" value="" options={options} onChange={id=>void switchTo(id)}/>}
    {session.limit?<section role="status"><p>{session.limit.message}</p>
      {reset && reset>Date.now()?<BasedButton label={"Resume at "+new Date(reset).toLocaleString()} onClick={()=>void runtimeRequest(model.client.opts,"resets/"+from,{action:"schedule"}).then(()=>{ onUpdate(); setNote("Scheduled for this account."); },e=>setNote(String(e)))}/>:<p>The program did not give a future reset time.</p>}
      <BasedButton label="Stop" onClick={()=>void runtimeRequest(model.client.opts,"resets/"+from,{action:"stop"}).then(()=>{ onUpdate(); setNote("Stopped. Nothing will run."); },e=>setNote(String(e)))}/>
      {note}</section>:null}
  </>;
}

function History({ model, onOpened }: { model: CodingModel; onOpened: () => void }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const [list, setList] = useState<CliSession[]>();
  const [open, setOpen] = useState<{ session: CliSession; items: TranscriptItem[] }>();
  const [error, setError] = useState<string>();
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { setFailed(false); model.client.history().then(setList, () => setFailed(true)); }, [model]);
  useEffect(load, [load]);
  // Nur die Antwort auf den letzten Klick zählt.
  const asked = useRef(0);
  const groups = useMemo(() => cliSessionsByProject(list ?? []), [list]);
  const show = async (x: CliSession) => {
    const n = ++asked.current;
    setError(undefined);
    try {
      const r = await model.client.historyTranscript(x.tool, x.id);
      if (n !== asked.current) return;
      setOpen({ session: r.session, items: foldTranscript(r.events).items });
    } catch (e) { if (n === asked.current) setError(codingErrorMessage(e)); }
  };
  const resume = async (x: CliSession) => {
    setError(undefined);
    const agent = s.agents.find((a) => a.id === x.tool);
    if (!agent) { setError(`No ${x.tool} agent is enabled on the server.`); return; }
    const created = await model.create({ agent: agent.id, cwd: x.cwd, resume: x.id });
    if (created) onOpened();
  };
  if (failed) return <LoadProblem what="the CLI history" retry={load} />;
  if (!list) return <span className="t-desc">Loading…</span>;
  if (list.length === 0) return <BasedEmpty title="No CLI conversations" description="Conversations from Claude Code (~/.claude/projects) and Codex (~/.codex/sessions) on the server appear here." />;
  return (
    <div className="coding-stack">
    {error ? <p role="alert"><strong>CLI history</strong> {error}</p> : null}
    <div className="coding-split">
      <div className="coding-side coding-stack" data-testid="coding-history">
        {groups.map((g) => (
          <div className="coding-stack" key={g.cwd}>
            <strong>{g.project}</strong>
            <ul className="group lines" aria-label={g.project}>
              {g.sessions.map((x) => (
                <li key={x.tool+x.id} aria-current={open?.session.id===x.id?"true":undefined}>
                  <BasedLinkRow label={x.title} icon={<ModelLogo model={x.tool}/>} snippet={(x.tool==="codex"?"Codex":"Claude Code")+" · "+new Date(x.updatedAt).toLocaleString()} onClick={()=>void show(x)}/>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="coding-main coding-stack">
        {open ? (
          <>
            <div className="coding-actions">
              <strong>{open.session.title}</strong>
              <BasedButton variant="primary" disabled={s.creating} onClick={() => void resume(open.session)} label={s.creating ? "Opening…" : "Continue in Based"} />
            </div>
            <code className="coding-mono">{cliResumeCommand(open.session)}</code>
            <Console items={open.items} running={false} />
          </>
        ) : <BasedEmpty title="Pick a conversation" description="Read it here, continue it in Based, or copy the command to resume it in a terminal." />}
      </div>
    </div>
    </div>
  );
}


function Setup({ model }: { model: CodingModel }) {
  const [doc, setDoc] = useState<{ tools: DoctorTool[]; agents: AgentStatus[] }>();
  const [failed, setFailed] = useState(false);
  // Ein Testergebnis gilt bis zum nächsten gelungenen „Check again“, sonst widerspricht es dem Kreis daneben (Astra, E2-028).
  const [tests, setTests] = useState<Record<string, { text: string; at: number }>>({});
  const turn = useRef(0);
  const load = useCallback(() => {
    const at = ++turn.current;
    setFailed(false);
    model.client.doctor().then((next) => {
      if (at !== turn.current) return;
      setDoc(next);
      setTests((all) => Object.fromEntries(Object.entries(all).filter(([, t]) => t.at >= at)));
    }, () => { if (at === turn.current) setFailed(true); });
  }, [model]);
  useEffect(load, [load]);
  const test = async (id: string) => {
    const mine = { text: "Testing…", at: turn.current };
    setTests((t) => ({ ...t, [id]: mine }));
    const text = await model.client.testAgent(id).then((r) => r.message, codingErrorMessage);
    setTests((t) => (t[id] === mine ? { ...t, [id]: { ...mine, text } } : t));
  };
  // Scheitert „Check again“, bleibt der letzte Stand stehen.
  const problem = failed ? <LoadProblem what="the setup" retry={load} /> : null;
  if (!doc) return problem ?? <span className="t-desc">Checking the server…</span>;
  return (
    <div className="coding-stack" data-testid="coding-setup">
      {problem}
      <div className="coding-stack">
        <div className="coding-actions">
          <strong>Agents</strong>
          <BasedButton variant="ghost" onClick={load} label="Check again" />
        </div>
        <ul className="group lines" aria-label="Agents">
          {doc.agents.map((a) => (
            <BasedListRow as="li" lines={2} key={a.id} title={a.name} description={tests[a.id]?.text ?? a.summary} icon={<StatusCircle state={a.state==="ready"?"done":a.state==="needsLogin"?"needs":"open"}/>}
              actionsShown="always" actions={<BasedButton variant="secondary" onClick={() => void test(a.id)} label="Test" />} />
          ))}
        </ul>
        {doc.agents.filter((a) => a.fix).map((a) => (
          <div className="coding-stack" key={a.id}>
            <span className="t-desc">To fix {a.name}, run on the server:</span>
            <code className="coding-mono">{a.fix!}</code>
          </div>
        ))}
      </div>
      <div className="coding-stack">
        <strong>Tools on the server</strong>
        <ul className="group lines" aria-label="Tools">
          {doc.tools.map((t) => (
            <BasedListRow as="li" lines={2} key={t.id} title={t.name} description={t.path ? `${t.version ?? ""} ${t.path}`.trim() : `Not found – ${t.install}`}
              icon={<StatusCircle state={t.path?"done":t.required?"needs":"open"}/>} />
          ))}
        </ul>
      </div>
    </div>
  );
}
