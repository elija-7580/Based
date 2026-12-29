import { BasedButton,BasedLinkRow,BasedEmpty,BasedNavRow,BasedField } from "@based/ui/astryx";
// BSD-251: Gespräche aus Claude Code und Codex im Chat von Based – als eigene Gruppe unter den Chats, zum Lesen und
// Fortsetzen. Quelle ist der CLI-Verlauf des Servers (`/coding/history`); in der Desktop-App der lokale Server.
import { ModelLogo } from "../connections/ConnectionIcon.js";
import { copyText } from "../shell/copyText.js";
import { LoadProblem, useRetry } from "../components/LoadProblem.js";
import { CLI_UNTITLED, cliResumeCommand, CodingAPIError, codingErrorMessage, foldTranscript, type CliSession, type TranscriptItem } from "@based/brain";
import { useEffect, useRef, useState } from "react";
import { ChatMessages } from "../chat/ChatMessages.js";
import { relative } from "../shell/format.js";
import { codingModelFor, useCodingConnection, type CodingConnection } from "./connection.js";

const TOOL = { claude: "Claude Code", codex: "Codex" } as const;
const projectOf = (cwd: string) => cwd.split("/").filter(Boolean).pop() ?? "";
/** So viele zeigt die Liste; alle stehen unter Coding → CLI history. */
const SHOWN = 40;
const noop = () => {};

export const cliKey = (x: Pick<CliSession, "tool" | "id">) => `${x.tool}:${x.id}`;

/** Die Gespräche aus Claude Code und Codex, neueste zuerst. `on`: nur laden, solange sie zu sehen sind. */
export function useCliChats(on = true) {
  const { connection, local, pending, turnOnLocal } = useCodingConnection();
  const [list, setList] = useState<CliSession[]>();
  const { failed, setFailed, retry, attempt } = useRetry();
  const key = connection ? `${connection.url}\n${connection.token}` : "";
  useEffect(() => {
    setList(undefined);
    setFailed(false);
    if (!connection || !on) return;
    let generation = 0;
    let alive = true;
    const load = () => {
      const n = ++generation;
      codingModelFor(connection).client.history(200).then((l) => {
        if (alive && n === generation) { setList(l); setFailed(false); }
      }, (e: unknown) => {
        if (!alive || n !== generation) return;
        // Dieser Server hat keine Coding-Agenten: nichts zu laden und nichts zu wiederholen.
        if (e instanceof CodingAPIError && e.status === 404) { clearInterval(timer); setList([]); setFailed(false); }
        else setFailed(true);
      });
    };
    // Neue Gespräche aus dem Terminal tauchen auf, sobald man zu Based zurückkommt.
    window.addEventListener("focus", load);
    // … und während Based offen ist alle 10 s (neue Gespräche, neue Titel, Reihenfolge)
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(); }, 10_000);
    load();
    return () => { alive = false; clearInterval(timer); window.removeEventListener("focus", load); };
  }, [key, attempt, on]);
  return { connection, local, pending, turnOnLocal, failed, retry, list: list && [...list].sort((a, b) => b.updatedAt - a.updatedAt) };
}
export const cliDetail = (x: CliSession) => [TOOL[x.tool], relative(new Date(x.updatedAt)), projectOf(x.cwd)].filter(Boolean).join(" · ");

/** Name in den Listen. Ohne erkennbaren Inhalt hießen sonst alle gleich: Dann steht da, wann das Gespräch begann. */
export function cliTitle(x: Pick<CliSession, "title" | "tool" | "startedAt" | "updatedAt">): string {
  if (x.title && x.title !== CLI_UNTITLED[x.tool]) return x.title;
  return "Started " + new Date(x.startedAt ?? x.updatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Gruppe „Claude Code & Codex“ in der Chat-Liste. Ohne Verbindung: in der Desktop-App ein Knopf, sonst nichts. */
export function CliChatList({ current, onOpen }: { current: string | undefined; onOpen: (x: CliSession, c: CodingConnection) => void }) {
  const { connection, local, pending, turnOnLocal, failed, retry, list } = useCliChats();
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  if (!connection) {
    if (local.status === "unavailable" || pending) return null;
    return (
      <div className="chat-cli-offer" data-testid="cli-chats-offer">
        <p className="t-desc">Your Claude Code and Codex conversations on this Mac can show up here.</p>
        <BasedButton variant="ghost" label={local.status === "starting" ? "Starting…" : "Show them"} disabled={local.status === "starting"} onClick={() => void turnOnLocal()} />
        {local.error ?? (local.node && !local.node.ok ? local.node.message : undefined) ? <p className="t-meta" role="status">{local.error ?? local.node?.message}</p> : null}
      </div>
    );
  }
  if (failed) return <LoadProblem what="CLI chats" retry={retry} />;
  if (!list || list.length === 0) return null;
  const query = search.trim().toLowerCase();
  const matches = !query ? list : list.filter(x => [cliTitle(x), TOOL[x.tool], projectOf(x.cwd)].some(v => v.toLowerCase().includes(query)));
  return (
    <div data-testid="cli-chats">
      <BasedNavRow label="Claude Code &amp; Codex" expanded={expanded} onClick={() => setExpanded(!expanded)} />
      {expanded && <>
      <BasedField type="search" label="Find coding sessions" labelHidden placeholder="Search sessions or projects" value={search} onChange={setSearch} />
      {!matches.length && <p className="t-desc">No matching sessions.</p>}
      <ul className="group lines">
        {matches.slice(0, SHOWN).map((x) => (
          <li key={cliKey(x)} aria-current={current===cliKey(x)?"true":undefined}>
            <BasedLinkRow label={cliTitle(x)} icon={<ModelLogo model={x.tool}/>} snippet={cliDetail(x)} onClick={()=>onOpen(x,connection)}/>
          </li>
        ))}
      </ul>
      {matches.length > SHOWN ? <p className="t-meta chat-cli-more">{matches.length - SHOWN} more · <a href="#coding">All sessions</a></p> : null}
      </>}
    </div>
  );
}

/** Das Transkript eines CLI-Gesprächs, und wie es weitergeht: im Terminal oder in Based. */
export function useCliTranscript(session: CliSession, connection: CodingConnection) {
  const [items, setItems] = useState<TranscriptItem[]>();
  const { attempt, retry } = useRetry();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [copied, setCopied] = useState(false);
  const model = codingModelFor(connection);
  // Live: läuft das Gespräch im Terminal weiter, kommt jede neue Zeile sofort dazu (Long-Poll auf die Datei).
  const [live, setLive] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    setItems(undefined);
    setError(undefined);
    setLive(false);
    // „Live“, solange in den letzten zwei Minuten geschrieben wurde. Öffnen ist kein Schreiben (Astra, E2-031).
    let quiet: ReturnType<typeof setTimeout> | undefined;
    let wroteAt = session.updatedAt;
    const show = () => {
      clearTimeout(quiet);
      const left = wroteAt + 120_000 - Date.now();
      setLive(left > 0);
      if (left > 0) quiet = setTimeout(() => setLive(false), left);
    };
    void (async () => {
      let size: number | undefined;
      try {
        const r = await model.client.historyTranscript(session.tool, session.id);
        if (stop.signal.aborted) return;
        setItems(foldTranscript(r.events).items);
        size = r.size;
      } catch (e) {
        if (!stop.signal.aborted) setError(codingErrorMessage(e));
        return;
      }
      if (size === undefined) return; // älterer Server ohne Live
      while (!stop.signal.aborted) {
        try {
          const r = await model.client.watchTranscript(session.tool, session.id, size, 25_000, stop.signal);
          if (stop.signal.aborted) return;
          if (!r.unchanged) {
            setItems(foldTranscript(r.events).items);
            wroteAt = Date.now();
          }
          size = r.size;
          show();
        } catch {
          if (stop.signal.aborted) return;
          clearTimeout(quiet);
          setLive(false);
          await new Promise((res) => setTimeout(res, 3000));
        }
      }
    })();
    return () => { stop.abort(); clearTimeout(quiet); };
  }, [model, session.tool, session.id, attempt]);

  const resume = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (!(await model.start())) { setError(model.getState().error ?? "Couldn't reach the coding agents. Try again."); return; }
      const agent = model.getState().agents.find((a) => a.id === session.tool);
      if (!agent) { setError(`${TOOL[session.tool]} isn't set up as a coding agent here. Check Coding → Setup.`); return; }
      const created = await model.create({ agent: agent.id, cwd: session.cwd, resume: session.id });
      // Wer inzwischen woanders ist, bleibt dort; die Sitzung steht in Coding.
      if (created) { if (alive.current) window.location.hash = "#coding"; }
      else setError(model.getState().error ?? "Couldn't continue this conversation.");
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (await copyText(cliResumeCommand(session))) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else setError(`Copy this into a terminal: ${cliResumeCommand(session)}`);
  };
  return { items, retry, error, busy, copied, live, resume, copy, origin: [TOOL[session.tool], session.cwd, relative(new Date(session.updatedAt))].filter(Boolean).join(" · ") };
}

/** Ein CLI-Gespräch im Chat: Kopfzeile mit Herkunft und Fortsetzen, darunter das Transkript (nur lesen). */
export function CliChatView({ session, connection }: { session: CliSession; connection: CodingConnection }) {
  const { items, retry, error, busy, copied, live, resume, copy, origin } = useCliTranscript(session, connection);
  return (
    <>
      <div className="chat-cli-bar" data-testid="cli-chat-bar">
        <span className="t-meta chat-cli-origin" title={session.cwd}>{origin}</span>
        {live ? <span className="chat-cli-live t-meta" data-testid="cli-chat-live" role="status"><span className="chat-cli-live-dot" aria-hidden="true" />Live</span> : null}
        <span className="chat-cli-actions">
          <BasedButton variant="ghost" label={copied ? "Copied" : "Copy terminal command"} onClick={() => void copy()} />
          <BasedButton variant="primary" label={busy ? "Opening…" : "Continue in Based"} disabled={busy} onClick={() => void resume()} />
        </span>
      </div>
      <div className="chat-scroll" data-testid="cli-chat-messages">
        {error && !items ? <LoadProblem what="transcript" retry={retry} /> : error ? <p className="chat-error t-desc" role="alert">{error}</p> : null}
        {items ? (
          <ChatMessages items={items} running={false} approvals={[]} onAnswer={noop} onRetry={noop}
            empty={<BasedEmpty title="Nothing to show" description="This conversation has no messages Based can read." />} />
        ) : error ? null : <p className="t-meta" role="status">Loading…</p>}
      </div>
    </>
  );
}
