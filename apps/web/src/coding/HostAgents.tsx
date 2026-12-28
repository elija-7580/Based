// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agenten in anderen Programmen (Herdr, T3 Code, Orca; 28.12.2026) in Coding: einschalten, ihre Liste und ein
// geöffneter Agent. Gezeigt wird, was das Programm meldet. Freigaben beantwortet man dort, Based tippt nichts hinein.
import { HOST_NAMES, type HostAgent, type HostID, type HostView } from "@based/brain";
import { StatusCircle } from "@based/ui";
import { BasedButton, BasedCheck, BasedEmpty, BasedLinkRow, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Navigate } from "../shell/router.js";
import { useKeptDraft } from "../shell/useKeptDraft.js";
import type { StoreClient } from "../worker/client.js";
import { useCodingConnection } from "./connection.js";
import { HOST_STATE, hostsModelFor, type HostsModel, type HostsState } from "./hosts.js";
import { SessionTask } from "./SessionTask.js";

export function useHosts(model: HostsModel): HostsState {
  useEffect(() => model.watch(), [model]);
  return useSyncExternalStore(model.subscribe, model.getState);
}

const messageOf = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Ein Schalter je Programm, das der Server anbinden kann. */
export function HostSwitches({ model }: { model: HostsModel }) {
  const { hosts } = useHosts(model);
  const [busy, setBusy] = useState<HostID>();
  const [error, setError] = useState<{ id: HostID; text: string }>();
  if (!hosts.length) return null;
  const change = (id: HostID, value: boolean) => {
    if (busy) return;
    setBusy(id);
    setError(undefined);
    model.enable(id, value).catch((e: unknown) => setError({ id, text: messageOf(e) })).finally(() => setBusy(undefined));
  };
  return (
    <section className="coding-stack coding-hosts" aria-label="Other programs" data-testid="coding-hosts">
      <strong>Other programs</strong>
      {hosts.map((h) => {
        const problem = error?.id === h.id ? error.text : h.problem;
        return (
          <div key={h.id}>
            <BasedCheck label={`Connect to ${HOST_NAMES[h.id]}`} checked={h.enabled} disabled={busy !== undefined} onChange={(v) => change(h.id, v)}
              description={`Shows the agents that run in ${HOST_NAMES[h.id]} on this server and starts tasks there. You answer their questions in ${HOST_NAMES[h.id]}.`} />
            {problem ? <p role="status">{problem}</p> : null}
          </div>
        );
      })}
    </section>
  );
}

/** Für Agents → Runtimes: dieselben Schalter mit der Verbindung dieses Geräts. */
export function HostRuntimes() {
  const { connection } = useCodingConnection();
  return connection ? <HostSwitches model={hostsModelFor(connection)} /> : null;
}

const nameOf = (a: HostAgent) => a.title ?? a.name;

export function HostList({ host, current, onOpen }: { host: HostView; current: string | undefined; onOpen: (id: string) => void }) {
  if (!host.agents.length) return <span className="t-desc coding-host-empty">{host.problem ?? "No agent is open there."}</span>;
  return (
    <ul className="group lines coding-session-list" aria-label={`In ${HOST_NAMES[host.id]}`} data-testid={"coding-host-" + host.id}>
      {host.agents.map((a) => (
        <li key={a.id} aria-current={a.id === current ? "true" : undefined}>
          <BasedLinkRow label={nameOf(a)} snippet={(a.title ? a.name + " · " : "") + (a.folder.split("/").pop() || a.folder)} meta={HOST_STATE[a.state].word}
            icon={<StatusCircle state={HOST_STATE[a.state].circle} />} onClick={() => onOpen(a.id)} />
        </li>
      ))}
    </ul>
  );
}

/** Solange jemand hinsieht, so oft neu lesen. */
const READ_MS = 3_000;

function useScreen(model: HostsModel, host: HostID, agent: HostAgent | undefined): { text?: string; failed?: string } {
  const [got, setGot] = useState<{ text?: string; failed?: string }>({});
  const id = agent?.id, state = agent?.state;
  useEffect(() => {
    if (!id) return;
    let live = true, busy = false;
    const read = () => {
      if (busy || document.hidden) return;
      busy = true;
      model.act<{ text: string }>(host, { action: "read", agent: id }).then((r) => { if (live) setGot({ text: r.text }); },
        (e: unknown) => { if (live) setGot((g) => ({ ...g, failed: messageOf(e) })); }).finally(() => { busy = false; });
    };
    read();
    const timer = setInterval(read, READ_MS);
    document.addEventListener("visibilitychange", read);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", read); };
  }, [model, host, id, state]);
  return got;
}

export function HostSession({ model, host, agent, client, onNavigate }: { model: HostsModel; host: HostView; agent: string; client: StoreClient | undefined; onNavigate: Navigate | undefined }) {
  const program = HOST_NAMES[host.id];
  const a = host.agents.find((x) => x.id === agent);
  const screen = useScreen(model, host.id, a);
  const [text, setText, clearSent] = useKeptDraft(`coding-host:${host.id}:${agent}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!a) return host.problem
    ? <BasedEmpty title={`${program} does not answer`} description={host.problem} />
    : <BasedEmpty title="This agent is no longer open" description={`It was closed in ${program}.`} />;
  const act = async (body: object) => {
    if (busy) return false;
    setBusy(true);
    setError(undefined);
    try { await model.act(host.id, { agent: a.id, ...body }); return true; }
    catch (e) { setError(messageOf(e)); return false; }
    finally { setBusy(false); }
  };
  const send = async () => {
    if (!text.trim() || a.state !== "ready") return;
    // Nur die verschickte Fassung geht weg, nicht was seither dazukam (Astra, E2-004).
    if (await act({ action: "send", text })) clearSent(text);
  };
  return (
    <div className="coding-main coding-stack" data-testid="coding-host-session">
      <div className="coding-actions coding-title-row">
        <StatusCircle state={HOST_STATE[a.state].circle} />
        <strong className="coding-name" title={nameOf(a)}>{nameOf(a)}</strong>
        <span className="t-desc coding-mono coding-folder" title={a.folder}>{a.title ? a.name + " · " : ""}{a.folder}</span>
        <BasedButton variant={a.state === "needs" ? "primary" : "ghost"} label={`Open in ${program}`} disabled={busy} onClick={() => void act({ action: "open" })} />
      </div>
      {client && a.work ? <SessionTask key={a.work.runID} client={client} work={a.work} items={[]} busy={a.state === "working"} onNavigate={onNavigate} /> : null}
      {a.state === "working" && host.cannot?.includes("stop") ? <p className="t-desc">To stop {a.name}, open it in {program}.</p> : null}
      {a.state === "needs" ? <p role="status">{a.name} waits for your answer. Give it in {program}.</p> : null}
      <pre className="coding-console coding-screen coding-mono" tabIndex={0} aria-label={`Screen of ${nameOf(a)} in ${program}`}>{screen.text ?? (screen.failed ? "" : "Loading…")}</pre>
      {error ?? screen.failed ? <p role="alert">{error ?? screen.failed}</p> : null}
      <div className="coding-composer coding-actions">
        <BasedTextArea label="Message" labelHidden rows={2} value={text} onChange={setText}
          placeholder={a.state === "ready" ? `Ask ${a.name}…` : a.state === "needs" ? `Answer in ${program} first` : `${a.name} is working. You can write when it is ready.`}
          onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />
        {a.state === "working" && !host.cannot?.includes("stop") ? <BasedButton variant="secondary" label="Stop" disabled={busy} onClick={() => void act({ action: "stop" })} />
          : <BasedButton variant={a.state === "ready" ? "primary" : "secondary"} label="Send" disabled={busy || !text.trim() || a.state !== "ready"} onClick={() => void send()} />}
      </div>
    </div>
  );
}
