// BSD-223 Teil 4: Coding-Agenten (#coding) – Sitzungen mit Konsole (Transkript wie im Chat, Modus, Stopp,
// Agentenwechsel), Freigabe-Inbox oben (jedes Gerät mit derselben Server-Verbindung sieht sie), CLI-Verlauf
// (Claude Code, Codex) mit Fortsetzen und Setup-Doctor. Alles läuft auf dem based-server (`--coding-root`).
import { LoadProblem } from "../components/LoadProblem.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { guarded } from "../shell/ViewBoundary.js";
import { cliSessionsByProject, codingErrorMessage, HOST_NAMES, type AgentStatus, type CliSession, type CodingSessionView, type DoctorTool, type HostID, type HostView, type InboxItem, type TranscriptItem } from "@based/brain";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { sidePart } from "../shell/part.js";
import { ChatMessages } from "../chat/ChatMessages.js";
import { PERMISSIONS } from "../chat/AiSettingsSection.js";
import { Composer } from "./Composer.js";
import { when } from "../home/hooks.js";
// BSD-314: xterm.js erst laden, wenn das Terminal aufgeht (nicht im Start-Bundle).
const TerminalView = sidePart("Terminal", () => import("./TerminalView.js").then((m) => m.TerminalView), <span className="t-desc">Loading terminal…</span>);
import { codingModelFor, useCodingConnection, type CodingConnection } from "./connection.js";
import type { CodingModel } from "./model.js";
import "./coding.css";
import { useAccounts, useAccountSettings, runtimeRequest } from "./Accounts.js";
import { CliChatView, cliKey, cliTitle, useCliChats } from "./CliChats.js";
import { AreaSection, AreaSidebar, useAreaSidebarShown } from "../shell/areaSidebar.js";
import { Changes } from "./Changes.js";
import { SessionTask } from "./SessionTask.js";
import { HostList, HostSession, HostSwitches, useHosts } from "./HostAgents.js";
import { followHostWork, hostAddress, hostOfAddress, hostsModelFor, startInHost, type HostsModel } from "./hosts.js";
import { followCodingWork, startCodingOnTask, useCodingTask } from "./work.js";
import { codingPlacePref } from "../shell/storage.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import type { Navigate } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { StatusCircle,circleOf } from "@based/ui";
import { BasedEmpty,BasedLinkRow,BasedListRow,BasedField,BasedButton, BasedCheck, BasedNavRow, BasedPicker, BasedShowMore, BasedSwitcher, BasedTextArea } from "@based/ui/astryx";

const noop = () => {};

interface ScreenProps {
  client?: StoreClient;
  /** Aus der Adresse: diese Sitzung öffnen, oder eine neue für diese Aufgabe beginnen. */
  session?: string | undefined;
  task?: string | undefined;
  onNavigate?: Navigate;
}

export const CodingScreen = guarded("CodingScreen", CodingScreenContent);
function CodingScreenContent(props: ScreenProps) {
  const { connection, local, pending, turnOnLocal, unreachable, retryLocal, switchToSync } = useCodingConnection();
  // Je Server ein eigener Stand: ein offenes CLI-Gespräch (und seine Kennung zum Fortsetzen) gehört nur dorthin.
  if (connection) return <CodingBody key={`${connection.url}\n${connection.token}`} model={codingModelFor(connection)} connection={connection} {...props} />;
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

type Place = { at: "new" | "setup" | "session" | "history" } | { at: "cli"; session: CliSession } | { at: "host"; host: HostID; agent: string };
/** So viele Gespräche zeigt ein Projekt in der Spalte, bevor man es aufklappt. */
const PER_PROJECT = 6;

/**
 * Breites Fenster: Sitzungen und Gespräche stehen in der Spalte des Bereichs, rechts steht, was man gewählt hat.
 * Ohne Platz für die Spalte stehen sie im Inhalt, hinter einem Umschalter. Die offene Sitzung bleibt beim Wechsel
 * dieselbe Ansicht: Terminal und angefangene Nachricht gehen nicht verloren, wenn man das Fenster kleiner zieht.
 */
function CodingBody({ model, connection, client, session: asked, task, onNavigate }: ScreenProps & { model: CodingModel; connection: CodingConnection }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  useEffect(() => model.watch(), [model]);
  useEffect(() => { if (client) followCodingWork(client, model); }, [client, model]);
  const hosts = hostsModelFor(connection), outside = useHosts(hosts);
  useEffect(() => { if (client) followHostWork(client, hosts); }, [client, hosts]);
  const side = useAreaSidebarShown();
  const current = s.sessions.find((x) => x.id === s.selected);
  const [chosen, setChosen] = useState<Place>();
  // Eine neue oder fortgesetzte Sitzung wählt sich selbst: Dann steht sie da und nicht mehr, was vorher offen war.
  useEffect(() => setChosen(undefined), [s.selected]);
  useEffect(() => {
    if (!asked) return;
    const there = hostOfAddress(asked);
    if (there) setChosen({ at: "host", ...there });
    else { model.select(asked); setChosen(undefined); }
  }, [asked, model]);
  useEffect(() => { if (task) { model.select(undefined); setChosen(undefined); } }, [task, model]);
  // Eine andere Sitzung oder „New session“: Die Aufgabe aus der Adresse gilt nicht mehr.
  const leave = () => { if (task || asked) onNavigate?.({ name: "coding" }); };
  const forms = useRef(new Map<string, FormChoice>());
  const fresh = <NewSession key={task ?? ""} kept={forms.current} model={model} hosts={hosts} {...(client && task ? { client, task } : {})} onStarted={(id) => onNavigate?.({ name: "coding", session: id })} />;
  const wanted = chosen ?? { at: "session" };
  // „New session“ und die Übersicht der Gespräche gibt es je nur in einer der beiden Aufteilungen.
  const place: Place = wanted.at === "session" || (side ? wanted.at === "history" : wanted.at === "new") ? { at: current ? "session" : "new" } : wanted;
  const pane = place.at === "setup" ? "setup" : place.at === "history" || place.at === "cli" ? "history" : "sessions";
  const [revision, setRevision] = useState(0);
  const cli = useCliChats(side || pane === "history");
  const openCli = (session: CliSession) => setChosen({ at: "cli", session });
  const conversations = <Conversations list={cli.list ?? []} current={place.at === "cli" ? cliKey(place.session) : undefined} onOpen={openCli} />;
  const select = (id: string) => { model.select(id); setChosen({ at: "session" }); leave(); };
  const openHost = (host: HostID, agent: string) => { setChosen({ at: "host", host, agent }); onNavigate?.({ name: "coding", session: hostAddress(host, agent) }); };
  const shown = outside.hosts.filter((h) => h.enabled);
  const list = (h: HostView) => <HostList host={h} current={place.at === "host" && place.host === h.id ? place.agent : undefined} onOpen={(id) => openHost(h.id, id)} />;
  const opened = place.at === "host" ? outside.hosts.find((h) => h.id === place.host) : undefined;
  const problem = cli.failed ? <LoadProblem what="the CLI history" retry={cli.retry} /> : null;
  return (
    <div className="coding coding-stack" data-testid="coding-screen">
      {side ? (
        <AreaSidebar label="Coding" sub={<>
          <BasedNavRow label="New session" current={place.at === "new"} onClick={() => { setChosen({ at: "new" }); leave(); }} testID="coding-nav-new" />
          <BasedNavRow label="Setup" current={place.at === "setup"} onClick={() => setChosen({ at: "setup" })} testID="coding-nav-setup" />
        </>}>
          {s.sessions.length ? <AreaSection label="Open in Based"><SessionList sessions={s.sessions} current={place.at === "session" ? s.selected : undefined} onOpen={select} /></AreaSection> : null}
          {shown.map((h) => <AreaSection key={h.id} label={`In ${HOST_NAMES[h.id]}`}>{list(h)}</AreaSection>)}
          {problem}
          {cli.list?.length ? conversations : null}
        </AreaSidebar>
      ) : (
        <div className="coding-actions coding-tabs">
          <BasedSwitcher label="View" value={pane} onChange={(v) => setChosen({ at: v === "sessions" ? "session" : v as "history" | "setup" })}
            items={[{ id: "sessions", label: "Sessions" }, { id: "history", label: "CLI history" }, { id: "setup", label: "Setup" }]} />
        </div>
      )}
      {s.error ? <p role="alert"><strong>Coding agents</strong> {s.error}</p> : null}
      {s.inbox.length > 0 ? <Inbox items={s.inbox} onAnswer={(id, opt) => model.answer(id, opt)} /> : null}
      <ScheduledRuns model={model} revision={revision} />
      {place.at === "setup" ? <Setup model={model} hosts={hosts} /> : (
        <div className="coding-split">
          {side ? null : pane === "sessions" ? (
            <div className="coding-side coding-stack" key="sessions">
              {place.at === "host" ? <BasedButton label="New session" onClick={() => { model.select(undefined); setChosen(undefined); leave(); }} /> : fresh}
              {s.sessions.length || !shown.length ? <SessionList sessions={s.sessions} current={place.at === "host" ? undefined : s.selected} onOpen={select} /> : null}
              {shown.map((h) => <section key={h.id} className="coding-stack" aria-label={`In ${HOST_NAMES[h.id]}`}><strong>In {HOST_NAMES[h.id]}</strong>{list(h)}</section>)}
            </div>
          ) : problem ?? (!cli.list ? <span className="t-desc">Loading…</span> : cli.list.length ? <div className="coding-side coding-stack" key="history">{conversations}</div>
            : <BasedEmpty title="No CLI conversations" description="Conversations from Claude Code (~/.claude/projects) and Codex (~/.codex/sessions) on the server appear here." />)}
          {place.at === "session" && current ? <OpenSession key="open" model={model} current={current} onUpdate={() => setRevision((n) => n + 1)} client={client} onNavigate={onNavigate} />
            : place.at === "host" ? opened ? <HostSession key={opened.id + place.agent} model={hosts} host={opened} agent={place.agent} client={client} onNavigate={onNavigate} /> : outside.loaded ? <BasedEmpty title={`${HOST_NAMES[place.host]} is not connected`} description="Turn it on under Setup." /> : <span className="t-desc">Loading…</span>
            : place.at === "cli" ? <div key="cli" className="coding-main coding-cli chat-page"><CliChatView key={cliKey(place.session)} session={place.session} connection={connection} /></div>
            : side ? <div key="new" className="coding-new">{fresh}</div>
            : pane === "sessions" ? <div key="none" className="coding-main coding-stack"><BasedEmpty title="No session open" description="Start a new session, or continue a conversation from the CLI history." /></div>
            : cli.list?.length ? <div key="none" className="coding-main coding-stack"><BasedEmpty title="Pick a conversation" description="Read it here, continue it in Based, or copy the command to resume it in a terminal." /></div> : null}
        </div>
      )}
    </div>
  );
}

/** Gespräche aus Claude Code und Codex, je Projekt ein Abschnitt. */
function Conversations({ list, current, onOpen }: { list: readonly CliSession[]; current: string | undefined; onOpen: (x: CliSession) => void }) {
  const groups = useMemo(() => cliSessionsByProject(list), [list]);
  return (
    <div className="coding-projects" data-testid="coding-history">
      {groups.map((g) => (
        <AreaSection key={g.cwd} label={g.project}>
          <BasedShowMore items={g.sessions} limit={PER_PROJECT} noun="conversations">{(shown) => (
            <ul className="group lines" aria-label={g.project}>
              {shown.map((x) => (
                <li key={cliKey(x)} aria-current={current === cliKey(x) ? "true" : undefined}>
                  <BasedLinkRow label={cliTitle(x)} icon={<ModelLogo model={x.tool} />} onClick={() => onOpen(x)} />
                </li>
              ))}
            </ul>
          )}</BasedShowMore>
        </AreaSection>
      ))}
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

export function Ask({ it, onAnswer }: { it: InboxItem; onAnswer: Answer }) {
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

const folderOf = (x: CodingSessionView) => x.cwd.split("/").pop() || x.cwd;
const sessionName = (x: CodingSessionView) => x.title ?? x.agentName + " · " + folderOf(x);

/** Zwei Sitzungen mit demselben Agenten im selben Ordner: Erst der Beginn sagt, welche welche ist (Astra F137). */
export function startOf(x: CodingSessionView, all: readonly CodingSessionView[]): string | undefined {
  const same = all.filter((y) => y.id !== x.id && sessionName(y) === sessionName(x));
  if (!same.length) return undefined;
  const short = (y: CodingSessionView) => when(y.createdAt, Date.now()), at = short(x);
  return "Started " + (same.some((y) => short(y) === at) ? new Date(x.createdAt).toLocaleTimeString("en-GB") : at);
}

function SessionList({ sessions, current, onOpen }: { sessions: readonly CodingSessionView[]; current: string | undefined; onOpen: (id: string) => void }) {
  return (
    <ul className="group lines coding-session-list" aria-label="Sessions" data-testid="coding-sessions">
      {sessions.map((x) => {
        const detail = startOf(x, sessions);
        return (
          <li key={x.id} aria-current={x.id===current?"true":undefined}>
            <BasedLinkRow label={sessionName(x)} {...(detail ? { snippet: detail } : {})} meta={x.limit ? "Limit reached" : x.state === "idle" ? "Ready" : x.state[0]!.toUpperCase()+x.state.slice(1)}
              icon={<StatusCircle state={x.limit?"needs":x.state==="closed"?"stopped":circleOf(x.state)}/>} onClick={()=>onOpen(x.id)}/>
          </li>
        );
      })}
    </ul>
  );
}

/** Die offene Sitzung: Kopf, Transkript, Terminal oder Änderungen, darunter die Eingabe. */
function OpenSession({ model, current, onUpdate, client, onNavigate }: { model: CodingModel; current: CodingSessionView; onUpdate: () => void; client: StoreClient | undefined; onNavigate: Navigate | undefined }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  // BSD-314: Transkript oder echtes Terminal im Arbeitsordner der Sitzung
  const [view, setView] = useState<"transcript" | "terminal" | "changes">("transcript");
  const running = current.state === "running";
  return (
    <div className="coding-main coding-stack">
      <div className="coding-actions coding-title-row">
        <strong className="coding-name" title={current.title}>{current.title ?? current.agentName}</strong>
        <span className="t-desc coding-mono coding-folder" title={current.cwd}>{current.title ? current.agentName + " · " : ""}{current.cwd}</span>
        <BasedButton variant="ghost" onClick={() => void model.close(current.id)} disabled={current.state === "closed"} label="End session" />
      </div>
      {client && current.work ? <SessionTask key={current.work.runID} client={client} work={current.work} items={s.items} busy={current.state !== "idle"} onNavigate={onNavigate} /> : null}
      {s.unsent?.id === current.id ? <div className="coding-actions" role="alert">
        <span>This session is open, but the previous request was not passed on.</span>
        <BasedButton label="Continue the request" disabled={current.state !== "idle"} onClick={() => void model.resumeWith(current.id, s.unsent!.text)} />
      </div> : null}
      <div className="coding-actions">
        <BasedSwitcher label="Console view" value={view} onChange={(v) => setView(v as "transcript" | "terminal" | "changes")}
          items={[{ id: "transcript", label: "Transcript" }, { id: "terminal", label: "Terminal" },{ id:"changes",label:"Changes" }]} />
        <BasedPicker label="Permissions" value={current.mode}
          options={PERMISSIONS.map((p) => ({ id: p.mode, label: p.name }))} onChange={(v) => v && void model.setMode(v)} />
        <SwitchAgent onUpdate={onUpdate} key={current.id} model={model} from={current.id} cwd={current.cwd} />
      </div>
      {/* Eigene Schlüssel: Mit dem des Eingabefelds darunter baute React die vorige Ansicht nicht ab, samt Verbindung. */}
      {view==="changes" ? <Changes key={"changes:" + current.id} session={current} model={model}/> : view === "terminal" ? <TerminalView key={"terminal:" + current.id} model={model} sessionId={current.id} /> : <Console items={s.items} running={running} />}
      <Composer key={current.id} model={model} session={current} />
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

/** Was im Startformular gewählt ist. Es steht je nach Fensterbreite woanders und soll den Wechsel überleben. */
interface FormChoice { agent?: string | undefined; folder?: string | undefined; worktree: boolean; account?: string | undefined; remember: boolean }

function NewSession({ model, hosts, kept, client, task: rowID, onStarted }: { model: CodingModel; hosts: HostsModel; kept: Map<string, FormChoice>; client?: StoreClient; task?: string; onStarted?: (id: string) => void }) {
  const task = useCodingTask(client, rowID);
  const [instructions, setInstructions] = useKeptDraft("coding-task:" + (rowID ?? ""));
  const before = kept.get(rowID ?? "");
  const [remember, setRemember] = useState(before?.remember ?? true);
  const [problem, setProblem] = useState<string>();
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const [agent, setAgent] = useState(before?.agent);
  const settings = useAccountSettings(model.client?.opts);
  const [editedFolder, setCwd] = useState(before?.folder);
  const { projectFolder, projectFolderLabel } = settings;
  const folder = editedFolder ?? task?.project?.folder ?? projectFolderLabel ?? projectFolder ?? "";
  const path = folder.trim();
  // Expand only the suggested path and its children. The server still checks the absolute path.
  const cwd = projectFolder && projectFolderLabel && (path === projectFolderLabel || path.startsWith(projectFolderLabel + "/"))
    ? projectFolder + path.slice(projectFolderLabel.length) : path;
  const [busy, setBusy] = useState(false);
  const places = useHosts(hosts).hosts.filter((h) => h.programs.length);
  const [where, setWhere] = useState(codingPlacePref.get);
  const host = places.find((h) => h.id === where);
  const agents = host?.programs ?? s.agents;
  const chosen = agents.find((a) => a.id === agent)?.id ?? agents[0]?.id;
  const [worktree,isolate]=useState(before?.worktree ?? false);
  const [account,setAccount]=useState(before?.account);
  useEffect(() => { kept.set(rowID ?? "", { agent, folder: editedFolder, worktree, account, remember }); }, [kept, rowID, agent, editedFolder, worktree, account, remember]);
  const profiles = host ? [] : settings.accounts.filter(a => a.provider === chosen);
  const accounts = profiles.filter(a => !a.disconnected);
  const selected = accounts.find(a => account ? a.id === account : a.original);
  const needsAccount = !settings.known || (profiles.length > 0 && !selected);
  const asksFolder = !!task?.project && !task.project.folder;
  const start = async () => {
    if ((host && !rowID && !instructions.trim()) || busy || needsAccount || !chosen || !cwd || (rowID && !task)) return;
    setBusy(true);
    setProblem(undefined);
    const input = { agent: chosen, cwd, ...(worktree&&{worktree}), ...(selected && !selected.original && {account:selected.id}) };
    const keepFolder = async () => { if (client && task && asksFolder && remember) await client.agents({ op: "updateProject", id: task.project!.id, patch: { codeFolder: cwd } }); };
    try {
      if (host) {
        const id = await startInHost(hosts, host.id, { program: chosen, folder: cwd, worktree }, instructions, client && rowID && task ? { client, rowID, title: task.title || "Untitled" } : undefined);
        setInstructions("");
        await keepFolder();
        onStarted?.(id);
      } else if (client && rowID && task) {
        const id = await startCodingOnTask(client, model, input, rowID, instructions);
        if (!id) return;
        setInstructions("");
        await keepFolder();
        onStarted?.(id);
      } else await model.create(input);
    } catch (e) { setProblem(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <section aria-label="New session">
      <div className="coding-stack">
        {rowID ? task === null ? <p role="alert">This task no longer exists.</p> : task ? <strong className="coding-task-title">Task: {task.title || "Untitled"}</strong> : <span className="t-desc">Loading…</span> : null}
        {places.length ? <BasedPicker label="Runs in" value={host?.id ?? "based"} options={[{ id: "based", label: "Based" }, ...places.map((h) => ({ id: h.id, label: HOST_NAMES[h.id] }))]} onChange={(v) => { if (v) { setWhere(v); codingPlacePref.set(v); } }} /> : null}
        <BasedPicker label="Agent" value={chosen ?? ""} options={agents.map((a) => ({ id:a.id,label:a.name }))} onChange={(v) => { if (v) { setAgent(v); setAccount(undefined); } }} />
        {accounts.some(a=>!a.original)?<BasedPicker label="Account" value={selected?.id ?? ""} emptyLabel="Choose an account" options={accounts.map(a=>({id:a.id,label:a.name}))} onChange={setAccount}/>:null}
        {settings.failed ? <LoadProblem what="your accounts" retry={settings.retry} /> : null}
        {settings.known && needsAccount && !accounts.length && <span className="t-desc">Reconnect an account in Agents → Runtimes.</span>}
        <BasedField label="Folder on the server" placeholder="/home/me/code/project" value={folder} onChange={setCwd} onEnter={() => void start()} />
        {asksFolder ? <BasedCheck label={`Use this folder for all tasks in ${task!.project!.name}`} checked={remember} onChange={setRemember} /> : null}
        <BasedCheck label="Use a separate Git worktree" checked={worktree} onChange={isolate}/>
        {rowID ? <BasedTextArea label="Instructions" value={instructions} onChange={setInstructions} rows={3} placeholder="Optional. The agent gets the task with its notes." />
          : host ? <BasedTextArea label="What to do" value={instructions} onChange={setInstructions} rows={3} placeholder="The first message to the agent" /> : null}
        {problem ? <p role="alert">{problem}</p> : null}
        <BasedButton variant={rowID ? "primary" : "secondary"} onClick={() => void start()} disabled={busy || (!!host && !rowID && !instructions.trim()) || s.creating || needsAccount || !chosen || !cwd || (!!rowID && !task)} testID="coding-start" label={busy ? "Starting…" : rowID ? "Start coding" : "Start session"} />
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

function Setup({ model, hosts }: { model: CodingModel; hosts: HostsModel }) {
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
      <HostSwitches model={hosts} />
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
