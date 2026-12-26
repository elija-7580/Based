// BSD-223 Teil 4: Coding-Agenten (#coding) – Sitzungen mit Konsole (Transkript wie im Chat, Modus, Stopp,
// Agentenwechsel), Freigabe-Inbox oben (jedes Gerät mit derselben Server-Verbindung sieht sie), CLI-Verlauf
// (Claude Code, Codex) mit Fortsetzen und Setup-Doctor. Alles läuft auf dem based-server (`--coding-root`).
import { Icon } from "../icons.js";
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { guarded } from "../shell/ViewBoundary.js";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { cliResumeCommand, cliSessionsByProject, codingErrorMessage, foldTranscript, type AgentStatus, type CliSession, type DoctorTool, type InboxItem, type TranscriptItem } from "@based/brain";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ChatMessages } from "../chat/ChatMessages.js";
import { PERMISSIONS } from "../chat/AiSettingsSection.js";
import { Composer } from "./Composer.js";
// BSD-314: xterm.js erst laden, wenn das Terminal aufgeht (nicht im Start-Bundle).
const TerminalView = lazy(() => import("./TerminalView.js").then((m) => ({ default: m.TerminalView })));
import { codingModelFor, useCodingConnection } from "./connection.js";
import type { CodingModel } from "./model.js";
import "./coding.css";
import { useAccounts, runtimeRequest } from "./Accounts.js";
import { Changes } from "./Changes.js";
import { BasedButton, BasedCheck, BasedPicker, BasedSwitcher } from "@based/ui/astryx";

type Pane = "sessions" | "history" | "setup";

const STATE_DOT = { starting: "accent", idle: "success", running: "accent", failed: "error", closed: "neutral" } as const;
const noop = () => {};

export const CodingScreen = guarded("CodingScreen", CodingScreenContent);
function CodingScreenContent() {
  const { connection, local, pending, turnOnLocal } = useCodingConnection();
  // Je Server ein eigener Stand: ein offenes CLI-Gespräch (und seine Kennung zum Fortsetzen) gehört nur dorthin.
  if (connection) return <CodingBody key={`${connection.url}\n${connection.token}`} model={codingModelFor(connection)} />;
  // BSD-251: in der Desktop-App genügt der lokale Server – ein Klick, kein eigener Server nötig.
  const desktop = local.status !== "unavailable";
  const problem = local.error ?? (local.node && !local.node.ok ? local.node.message : undefined);
  return (
    <VStack className="coding" gap={4}>
      <Text as="h1" type="large" weight="bold">Coding agents</Text>
      {pending ? <Text type="supporting" role="status">Starting the local server…</Text> : desktop ? (
        <>
          <EmptyState title="Turn on the local server" description="Coding agents (Claude Code, Codex …) and your CLI conversations run through a small Based server on this Mac. It only listens on this computer and needs Node.js 22 or newer."
            actions={<Button variant="primary" label="Turn on" onClick={() => void turnOnLocal()} data-testid="coding-local-on" />} />
          {problem ? <Banner status="error" title="Local server" description={problem} /> : null}
        </>
      ) : (
        <EmptyState title="Connect a based-server" description="Coding agents (Claude Code, Codex, Gemini CLI …) run on your based-server. Connect one in Settings → Sync & server and start it with --coding-root <folder>." />
      )}
    </VStack>
  );
}

function CodingBody({ model }: { model: CodingModel }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const [pane, setPane] = useState<Pane>("sessions");
  useEffect(() => { void model.start(); }, [model]);

  return (
    <VStack className="coding" gap={4} data-testid="coding-screen">
      <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
        <Text as="h1" type="large" weight="bold">Coding agents</Text>
        <BasedSwitcher label="View" value={pane} onChange={(v) => setPane(v as Pane)}
          items={[{ id: "sessions", label: "Sessions" }, { id: "history", label: "CLI history" }, { id: "setup", label: "Setup" }]} />
      </HStack>
      {s.error ? <Banner status="error" title="Coding agents" description={s.error} /> : null}
      {s.inbox.length > 0 ? <Inbox items={s.inbox} onAnswer={(id, opt) => model.answer(id, opt)} /> : null}
      {pane === "sessions" ? <Sessions model={model} /> : pane === "history" ? <History model={model} onOpened={() => setPane("sessions")} /> : <Setup model={model} />}
    </VStack>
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
    <VStack gap={2} data-testid="coding-inbox">
      {items.map((it) => <Ask key={it.id} it={it} onAnswer={onAnswer} />)}
    </VStack>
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
  return (
    <Card padding={3} className="coding-ask" data-testid="coding-permission">
      <VStack gap={2}>
        <Text weight="semibold">{it.agent} wants to: {it.title}</Text>
        {it.argument && it.title.trim() !== it.argument.trim() ? <Text type="supporting" className="coding-mono">{it.argument}</Text> : null}
        <HStack gap={2} wrap="wrap">
          {it.options.map((o) => (
            <Button key={o.optionId} size={size} variant={o.kind === "allow_once" ? "primary" : "secondary"} isDisabled={busy} onClick={() => answer(o.optionId)} label={optionLabel(o)} />
          ))}
          <Button size={size} variant="ghost" isDisabled={busy} onClick={() => answer(undefined)} label="Cancel" />
        </HStack>
      </VStack>
    </Card>
  );
}

function Sessions({ model }: { model: CodingModel }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const current = s.sessions.find((x) => x.id === s.selected);
  // BSD-314: Transkript oder echtes Terminal im Arbeitsordner der Sitzung
  const [view, setView] = useState<"transcript" | "terminal" | "changes">("transcript");
  const running = current?.state === "running";
  return (
    <HStack gap={4} vAlign="start" className="coding-split">
      <VStack gap={3} className="coding-side">
        <NewSession model={model} />
        <List aria-label="Sessions" data-testid="coding-sessions">
          {s.sessions.map((x) => (
            <ListItem key={x.id} label={`${x.agentName} · ${x.cwd.split("/").pop() || x.cwd}`} description={x.error ?? x.state}
              startContent={<StatusDot variant={STATE_DOT[x.state]} label={x.state} />} isSelected={x.id === s.selected} onClick={() => model.select(x.id)} />
          ))}
        </List>
      </VStack>
      <VStack gap={3} className="coding-main">
        {!current ? (
          <EmptyState title="No session open" description="Start a new session, or continue a conversation from the CLI history." isCompact />
        ) : (
          <>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Text weight="semibold">{current.agentName}</Text>
              <Text type="supporting" className="coding-mono">{current.cwd}</Text>
              <Selector label="Permissions" isLabelHidden value={current.mode} width="auto"
                options={PERMISSIONS.map((p) => ({ value: p.mode, label: p.name }))} onChange={(v) => v && void model.setMode(v)} />
              <SwitchAgent key={current.id} model={model} from={current.id} cwd={current.cwd} />
              <Button variant="ghost" onClick={() => void model.close(current.id)} isDisabled={current.state === "closed"} label="End session" />
            </HStack>
            <BasedSwitcher label="Console view" value={view} onChange={(v) => setView(v as "transcript" | "terminal" | "changes")}
              items={[{ id: "transcript", label: "Transcript" }, { id: "terminal", label: "Terminal" },{ id:"changes",label:"Changes" }]} />
            {view==="changes" ? <Changes key={current.id} session={current} model={model}/> : view === "terminal" ? <Suspense fallback={<Text type="supporting">Loading terminal…</Text>}><TerminalView model={model} sessionId={current.id} /></Suspense> : <Console items={s.items} running={running} />}
            <Composer key={current.id} model={model} session={current} />
          </>
        )}
      </VStack>
    </HStack>
  );
}

function Console({ items, running }: { items: readonly TranscriptItem[]; running: boolean }) {
  return (
    <VStack className="coding-console" data-testid="coding-console">
      <ChatMessages items={items} running={running} approvals={[]} onAnswer={noop} onRetry={noop}
        empty={<EmptyState title="Say what to do" description="The agent works in this folder. File edits and commands ask first, unless the permission mode allows them." isCompact />} />
    </VStack>
  );
}

function NewSession({ model }: { model: CodingModel }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const [agent, setAgent] = useState<string>();
  const [cwd, setCwd] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = agent ?? s.agents[0]?.id;
  const [worktree,isolate]=useState(false);
  const [account,setAccount]=useState<string>();
  const accounts=useAccounts(model.client?.opts).filter(a=>a.provider===chosen&&!a.disconnected);
  const selected=accounts.find(a=>a.id===account);
  const start = async () => {
    if (!chosen || !cwd.trim()) return;
    setBusy(true);
    await model.create({ agent: chosen, cwd: cwd.trim(), ...(worktree&&{worktree}), ...(selected && !selected.original && {account:selected.id}) });
    setBusy(false);
  };
  return (
    <Card padding={3}>
      <VStack gap={2}>
        <Selector label="Agent" value={chosen ?? ""} width="100%" options={s.agents.map((a) => ({ value: a.id, label: a.name, icon: <ModelLogo model={a.id} fallback={<Icon name="terminal" size={16} />} /> }))} onChange={(v) => v && setAgent(v)} />
        {accounts.some(a=>!a.original)?<BasedPicker label="Account" value={selected?.id??chosen??""} options={accounts.map(a=>({id:a.id,label:a.name}))} onChange={setAccount}/>:null}
        <TextInput label="Folder on the server" placeholder="/home/me/code/project" value={cwd} onChange={setCwd} onEnter={() => void start()} />
        <BasedCheck label="Use a separate Git worktree" checked={worktree} onChange={isolate}/>
        <Button variant="primary" onClick={() => void start()} isDisabled={busy || !chosen || !cwd.trim()} data-testid="coding-start" label={busy ? "Starting…" : "Start session"} />
      </VStack>
    </Card>
  );
}

function SwitchAgent({ model, from, cwd }: { model: CodingModel; from: string; cwd: string }) {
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
      if(session.limit && next?.state==="idle")await model.client.prompt(next.id,"Continue the previous request. Check the current work first, and do not repeat completed actions.");
    }finally{wait(false);}
  };
  const reset=session.limit?.reset;
  return <>
    {busy?<span role="status">Switching…</span>:<BasedPicker label="Switch agent" emptyLabel="Switch agent…" value="" options={options} onChange={id=>void switchTo(id)}/>}
    {session.limit?<section role="status"><p>{session.limit.message}</p>
      {reset && reset>Date.now()?<BasedButton label={"Resume at "+new Date(reset).toLocaleString()} onClick={()=>void runtimeRequest(model.client.opts,"resets/"+from,{action:"schedule"}).then(()=>setNote("Scheduled for this account."),e=>setNote(String(e)))}/>:<p>The program did not give a future reset time.</p>}
      <BasedButton label="Stop" onClick={()=>void runtimeRequest(model.client.opts,"resets/"+from,{action:"stop"}).then(()=>setNote("Stopped. Nothing will run."),e=>setNote(String(e)))}/>
      {note}</section>:null}
  </>;
}

function History({ model, onOpened }: { model: CodingModel; onOpened: () => void }) {
  const s = useSyncExternalStore(model.subscribe, model.getState);
  const [list, setList] = useState<CliSession[]>();
  const [open, setOpen] = useState<{ session: CliSession; items: TranscriptItem[] }>();
  const [error, setError] = useState<string>();
  useEffect(() => { model.client.history().then(setList, (e: unknown) => setError(codingErrorMessage(e))); }, [model]);
  const groups = useMemo(() => cliSessionsByProject(list ?? []), [list]);
  const show = async (x: CliSession) => {
    try {
      const r = await model.client.historyTranscript(x.tool, x.id);
      setOpen({ session: r.session, items: foldTranscript(r.events).items });
    } catch (e) { setError(codingErrorMessage(e)); }
  };
  const resume = async (x: CliSession) => {
    const agent = s.agents.find((a) => a.id === x.tool);
    if (!agent) { setError(`No ${x.tool} agent is enabled on the server.`); return; }
    const created = await model.create({ agent: agent.id, cwd: x.cwd, resume: x.id });
    if (created) onOpened();
  };
  if (error) return <Banner status="error" title="CLI history" description={error} />;
  if (!list) return <Text type="supporting">Loading…</Text>;
  if (list.length === 0) return <EmptyState title="No CLI conversations" description="Conversations from Claude Code (~/.claude/projects) and Codex (~/.codex/sessions) on the server appear here." isCompact />;
  return (
    <HStack gap={4} vAlign="start" className="coding-split">
      <VStack gap={3} className="coding-side" data-testid="coding-history">
        {groups.map((g) => (
          <VStack key={g.cwd} gap={1}>
            <Text type="supporting" weight="semibold">{g.project}</Text>
            <List aria-label={g.project}>
              {g.sessions.map((x) => (
                <ListItem key={`${x.tool}-${x.id}`} label={x.title} startContent={<ModelLogo model={x.tool} />} description={`${x.tool === "codex" ? "Codex" : "Claude Code"} · ${new Date(x.updatedAt).toLocaleString()}`}
                  isSelected={open?.session.id === x.id} onClick={() => void show(x)} />
              ))}
            </List>
          </VStack>
        ))}
      </VStack>
      <VStack gap={3} className="coding-main">
        {open ? (
          <>
            <HStack gap={2} vAlign="center" wrap="wrap">
              <Text weight="semibold">{open.session.title}</Text>
              <Button variant="primary" onClick={() => void resume(open.session)} label="Continue in Based" />
            </HStack>
            <CodeBlock code={cliResumeCommand(open.session)} language="bash" hasLanguageLabel={false} />
            <Console items={open.items} running={false} />
          </>
        ) : <EmptyState title="Pick a conversation" description="Read it here, continue it in Based, or copy the command to resume it in a terminal." isCompact />}
      </VStack>
    </HStack>
  );
}

const READY_DOT: Record<AgentStatus["state"], "success" | "warning" | "error" | "neutral"> = { ready: "success", needsLogin: "warning", missing: "error", unknown: "neutral" };

function Setup({ model }: { model: CodingModel }) {
  const [doc, setDoc] = useState<{ tools: DoctorTool[]; agents: AgentStatus[] }>();
  const [error, setError] = useState<string>();
  const [tests, setTests] = useState<Record<string, string>>({});
  const load = () => { model.client.doctor().then(setDoc, (e: unknown) => setError(codingErrorMessage(e))); };
  useEffect(load, [model]);
  const test = async (id: string) => {
    setTests((t) => ({ ...t, [id]: "Testing…" }));
    try {
      const r = await model.client.testAgent(id);
      setTests((t) => ({ ...t, [id]: r.message }));
    } catch (e) { setTests((t) => ({ ...t, [id]: codingErrorMessage(e) })); }
  };
  if (error) return <Banner status="error" title="Setup" description={error} />;
  if (!doc) return <Text type="supporting">Checking the server…</Text>;
  return (
    <VStack gap={4} data-testid="coding-setup">
      <VStack gap={2}>
        <HStack hAlign="between" vAlign="center">
          <Text weight="semibold">Agents</Text>
          <Button variant="ghost" onClick={load} label="Check again" />
        </HStack>
        <List aria-label="Agents">
          {doc.agents.map((a) => (
            <ListItem key={a.id} label={a.name} description={tests[a.id] ?? a.summary} startContent={<StatusDot variant={READY_DOT[a.state]} label={a.state} />}
              endContent={<Button variant="secondary" onClick={() => void test(a.id)} label="Test" />} />
          ))}
        </List>
        {doc.agents.filter((a) => a.fix).map((a) => (
          <VStack key={a.id} gap={1}>
            <Text type="supporting">To fix {a.name}, run on the server:</Text>
            <CodeBlock code={a.fix!} language="bash" hasLanguageLabel={false} />
          </VStack>
        ))}
      </VStack>
      <VStack gap={2}>
        <Text weight="semibold">Tools on the server</Text>
        <List aria-label="Tools">
          {doc.tools.map((t) => (
            <ListItem key={t.id} label={t.name} description={t.path ? `${t.version ?? ""} ${t.path}`.trim() : `Not found – ${t.install}`}
              startContent={<StatusDot variant={t.path ? "success" : t.required ? "error" : "neutral"} label={t.path ? "found" : "missing"} />} />
          ))}
        </List>
      </VStack>
    </VStack>
  );
}
