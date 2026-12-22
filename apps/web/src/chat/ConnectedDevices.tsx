// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import { BasedButton, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import { MAIN_AGENT_ID } from "@based/brain";
import type { Action, Station, StationStatus } from "@based/brain/stations";
import { connectStations, type Connection } from "./stations.js";

const agentLabel = (id: string) => id === "chat" ? "Personal chat" : id === MAIN_AGENT_ID ? "Main agent" : id;

export function ConnectedDevices() {
  const [open, show] = useState(false);
  const [attempt, retry] = useState(0);
  const [connection, setConnection] = useState<Connection>();
  const [error, setError] = useState("");
  const [selected, select] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError(""); setConnection(undefined);
    connectStations(AbortSignal.any([controller.signal, AbortSignal.timeout(6000)])).then(value => {
      if (controller.signal.aborted) return;
      if (!value?.devices.length) setError("No devices available. Start a Based station and connect its registry to your Based server.");
      else setConnection(value);
    }).catch(() => { if (!controller.signal.aborted) setError("Could not reach your Based server."); });
    return () => controller.abort();
  }, [open, attempt]);
  // Der Knopf erscheint erst, wenn der Server wirklich ein Gerät kennt; sonst führte er nur in einen leeren Dialog.
  const [known, setKnown] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    connectStations(AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]))
      .then((value) => { if (!controller.signal.aborted) setKnown(!!value?.devices.length); }, () => undefined);
    return () => controller.abort();
  }, []);
  const device = connection?.devices.find(d => d.id === selected) ?? connection?.devices[0];
  if (!known && !open) return null;
  return <>
    <BasedButton label="Devices" variant="ghost" onClick={() => show(true)} />
    <BasedDialog open={open} title="Connected devices" form onClose={() => show(false)}
      actions={<><BasedButton label="Refresh" variant="ghost" onClick={() => retry(n => n + 1)} />
        <BasedButton label="Done" onClick={() => show(false)} /></>}>
      {error ? <p role="status" className="t-desc">{error}</p> : connection && device ?
        <section className="fields">
          <BasedPicker label="Device" options={connection.devices.map(d => ({id: d.id, label: d.name}))} value={device.id} onChange={select} />
          <StationPanel key={device.id} device={device} connection={connection} />
        </section> : <p role="status">Looking for devices…</p>}
    </BasedDialog>
  </>;
}

function StationPanel({ device, connection }: { device: Station; connection: Connection }) {
  const [agent, setAgent] = useState(device.agents[0]!);
  return <>
    <BasedPicker label="Access for" options={device.agents.map(id => ({id, label: agentLabel(id)}))} value={agent} onChange={setAgent} />
    <Controls key={agent} device={device.id} agent={agent} connection={connection} />
  </>;
}

function Controls({ device, agent, connection }: { device: string; agent: string; connection: Connection }) {
  const [status, update] = useState<StationStatus>();
  const [session, select] = useState("");
  const [frame, render] = useState("");
  const [entry, type] = useState("");
  const [error, fail] = useState("");
  const [busy, pending] = useState(false);
  const [revision, refresh] = useState(0);
  const [confirm, ask] = useState(false);
  const selected = status?.sessions.find(s => s.id === session) ?? status?.sessions[0];
  const id = selected?.id;
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const read = (action: Action) => connection.act(device, agent, action, controller.signal);
        const current = JSON.parse((await read({ op: "status" })).text) as StationStatus;
        if (controller.signal.aborted) return;
        update(current);
        if (id && current.sessions.some(s => s.id === id)) {
          const preview = await read({ op: "preview", session: id });
          if (!controller.signal.aborted) render(preview.jpeg ?? "");
        } else render("");
      } catch {
        if (!controller.signal.aborted) { render(""); fail("Could not refresh this device. Check its connection and access."); }
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, id ? 1000 : 3500);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [connection, device, agent, id, revision]);

  async function act(action: Action) {
    if (busy && action.op !== "stop") return;
    fail(""); pending(true); type("");
    try {
      await connection.act(device, agent, { ...action, ...(id ? { session: id } : {}) });
      refresh(n => n + 1);
    } catch (e) { fail(e instanceof Error ? e.message : "Action failed."); }
    finally { pending(false); }
  }
  return <>
    {error && <p role="alert" className="t-desc">{error}</p>}
    {!status && !error && <p role="status">Connecting…</p>}
    {status && <p className="t-desc" role="status">{status.stopped ? "Stopped until the station restarts" : "Connected"} · {status.platform}</p>}
    {status && !status.stopped && <>
      {selected && <>
        <section className="chat-contexts">
          <BasedPicker label="Session" options={status.sessions.map(s => ({ id: s.id, label: s.id }))} value={selected.id}
            onChange={next => { type(""); render(""); select(next); }} />
          <BasedButton label={selected.manual ? "Resume agent" : "Take over"} disabled={busy} variant="primary"
            onClick={() => void act({ op: selected.manual ? "resume" : "pause" })} />
        </section>
        <p className="t-desc">{selected.origin} · {selected.manual ? "You have control. Click the preview or use Tab to select a field." : "Agent control"}</p>
        {frame && <img alt="Live browser preview" draggable={false} src={"data:image/jpeg;base64," + frame}
          style={{ width: "100%", cursor: selected.manual ? "crosshair" : "default", borderRadius: "var(--radius-md)" }}
          onClick={e => {
            if (!selected.manual || !e.isTrusted || busy) return;
            const box = e.currentTarget.getBoundingClientRect();
            void act({ op: "manualClick", x: Math.floor(1280 * (e.clientX - box.left) / box.width), y: Math.floor(800 * (e.clientY - box.top) / box.height) });
          }} />}
        {selected.manual && <>
          <BasedField label="Private input" type="password" autoComplete="off" value={entry} onChange={type}
            hint="The website and preview may show what you type. Use Private actions for secrets." />
          <section className="chat-contexts">
            <BasedButton label="Insert" disabled={busy || !entry} onClick={() => void act({ op: "manualText", text: entry })} />
            {["Tab","Enter","Backspace"].map(key => <BasedButton key={key} label={key} disabled={busy} onClick={() => void act({ op: "manualKey", key })} />)}
            {[-500,500].map(delta => <BasedButton key={delta} label={delta < 0 ? "Up" : "Down"} disabled={busy} onClick={() => void act({ op: "manualScroll", delta })} />)}
          </section>
        </>}
      </>}
      <p className="t-desc">Sites · {status.origins.join(", ") || "None"}<br />Apps · {status.apps.join(", ") || "None"}<br />
        Folders · {status.folders.join(", ") || "None"}<br />Commands · {status.commands.join(", ") || "None"}<br />
        Images to model · {status.vision ? "Allowed" : "Off"}</p>
      <section className="chat-contexts">
        <BasedButton variant="danger" label={confirm ? "Stop until restart" : "Stop access"} onClick={() => {
          if (!confirm) ask(true);
          else { ask(false); render(""); void act({ op: "stop" }); }
        }} />
        {confirm && <BasedButton label="Cancel" variant="ghost" onClick={() => ask(false)} />}
      </section>
    </>}
    {!!status?.history.length && <section aria-label="Recent activity">
      <strong className="t-label">Recent activity</strong>
      {status.history.slice(0, 6).map((row, i) => <p className="t-desc" key={i}>{new Date(row.at).toLocaleTimeString()} · {row.op} · {row.ok ? "Done" : "Failed"}</p>)}
    </section>}
  </>;
}
