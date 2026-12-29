// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { BasedButton, BasedCheck, BasedDialog, BasedPicker, BasedTextArea } from "@based/ui/astryx";
import type { JSONValue } from "@based/core";
import type { StoreClient } from "../worker/client.js";
import { mcpRuntime, type ArtifactReader } from "./mcp.js";

type Query = { reader: ArtifactReader; input: JSONValue; repeat: boolean; result: string };

function Connect({ readers, close, apply }: { readers: ArtifactReader[]; close: () => void; apply: (q: Query) => void }) {
  const [selected, select] = useState("");
  const [args, setArgs] = useState("{}");
  const [repeat, setRepeat] = useState(false);
  const [result, setResult] = useState<Query>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | undefined>(undefined);
  const reader = readers.find(r => r.id === selected);
  useEffect(() => () => active.current?.abort(), []);
  const read = async () => {
    if (!reader || busy) return;
    let input: JSONValue;
    try {
      input = JSON.parse(args);
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error();
    } catch { setError("Enter a JSON object for the tool arguments."); return; }
    setError("");
    setBusy(true);
    const ac = new AbortController();
    active.current = ac;
    try {
      const data = await reader.read(input, ac.signal);
      if (!ac.signal.aborted) setResult({ reader, input, repeat, result: data });
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : "Could not load data.");
    } finally { setBusy(false); }
  };
  return <BasedDialog open title="Connect live data" onClose={close} testID="artifact-connect" actions={<>
    <BasedButton label="Cancel" variant="ghost" onClick={close} />
    {reader && result ? <>
      <BasedButton label="Back" variant="secondary" onClick={() => setResult(undefined)} />
      <BasedButton label="Use in preview" variant="primary" onClick={() => apply(result)} />
    </> : <BasedButton label="Read data" variant="primary" disabled={!reader || busy} busy={busy} onClick={() => void read()} />}
  </>}>
    <section className="artifact-data">
      {!readers.length ? <p className="t-desc">No available read-only tools. Check MCP connections and project access.</p> :
        reader && result ? <>
          <strong className="t-label">{reader.label}</strong>
          <pre>{result.result || "(empty result)"}</pre>
          <p className="t-desc">This gives the app code the entire result{repeat ? " and updates every minute" : ""}.
            Only continue if you trust the code. The preview will restart. App state is paused while connected.</p>
        </> : <>
          <BasedPicker label="Source" value={reader?.id ?? ""} testID="artifact-reader"
            options={[{ id: "", label: "Select tool" }, ...readers.map(({ id, label }) => ({ id, label }))]}
            onChange={id => { active.current?.abort(); select(id); setArgs("{}"); setResult(undefined); setError(""); }} />
          {reader && <>
            <p className="t-desc">{reader.description}</p>
            <pre>{JSON.stringify(reader.schema, null, 2)}</pre>
            <BasedTextArea label="Tool arguments (JSON)" value={args} rows={3} disabled={busy} maxLength={16000} onChange={setArgs} />
            <BasedCheck label="Refresh every minute while visible" checked={repeat} disabled={busy} onChange={setRepeat} />
          </>}
          <p className="t-desc">Only use trusted servers. The server marks this tool as read-only.
            Reading sends the arguments to that server. You review the result before sharing it with the preview.</p>
        </>}
      {error && <p role="alert" className="t-desc">{error}</p>}
    </section>
  </BasedDialog>;
}

type Props = {
  client: StoreClient; projectID?: string; close: () => void;
  /** Verbunden oder dabei. Aus steht nur die Vorschau da, an derselben Stelle: So läuft sie weiter, während man auswählt. */
  on: boolean;
  render: (data?: string) => ReactNode;
};

/** The iframe never chooses tools, parameters or refresh intervals. */
export function ArtifactData({ client, projectID, close, on, render }: Props) {
  const rt = useMemo(() => mcpRuntime(client), [client]);
  const state = useSyncExternalStore(rt.subscribe, rt.getState);
  const snap = useSyncExternalStore(client.subscribe, client.getState).agents;
  const readers = useMemo(() => rt.artifactReaders(() => {
    if (!projectID) return {};
    const agents = client.getState().agents;
    const project = agents?.projects.find(p => p.id === projectID)?.data;
    return agents && project?.status === "active" ? { agent: agents.main, project } : undefined;
  }), [client, rt, state, snap, projectID]);
  const [query, setQuery] = useState<Query>();
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  /** Der Zugriff ist weg: Das steht da, bis jemand neu verbindet. Kein Fenster geht von selbst auf. */
  const [revoked, setRevoked] = useState(false);
  useEffect(() => { if (!on) { setQuery(undefined); setFailed(false); setRevoked(false); } }, [on]);
  const reader = on ? readers.find(r => r.id === query?.reader.id) : undefined;
  const latest = useRef(reader);
  latest.current = reader;
  const active = useRef<AbortController | undefined>(undefined);
  const refresh = useCallback(async () => {
    const now = latest.current;
    if (!query || !now || active.current || document.hidden) return;
    const ac = new AbortController();
    active.current = ac;
    setWaiting(true);
    try {
      const result = await now.read(query.input, ac.signal);
      if (!ac.signal.aborted) { setQuery({ ...query, result }); setFailed(false); }
    } catch { if (!ac.signal.aborted) setFailed(true); }
    finally { active.current = undefined; setWaiting(false); }
  }, [query]);
  useEffect(() => {
    if (!reader || !query?.repeat || failed) return;
    const timer = setInterval(() => void refresh(), 60000);
    return () => clearInterval(timer);
  }, [reader?.id, query?.repeat, failed, refresh]);
  useEffect(() => {
    // A later re-grant cannot resume an earlier query without fresh consent.
    if (on && query && !reader) { setQuery(undefined); setFailed(false); setRevoked(true); }
    return () => active.current?.abort();
  }, [reader?.id, query]);
  return <>
    {render(reader && !failed ? query?.result : undefined)}
    {!on ? null : !query && !revoked ? <Connect readers={readers} apply={setQuery} close={close} /> :
      <section className="artifact-connection">
        <span className="t-desc" role="status">{!reader ? "Access changed. Disconnected." :
          failed ? "Refresh failed. Live data paused." : reader.label + (query?.repeat ? " · 1 min" : "")}</span>
        {revoked && !query && <BasedButton label="Connect again" variant="ghost" onClick={() => setRevoked(false)} />}
        {reader && query && <BasedButton label="Refresh data" variant="ghost" busy={waiting} onClick={() => void refresh()} />}
        <BasedButton label="Disconnect" variant="secondary" onClick={close} />
      </section>}
  </>;
}
