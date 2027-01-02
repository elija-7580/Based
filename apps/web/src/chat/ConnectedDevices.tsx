// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import { BasedAsk, BasedButton, BasedDialog, BasedField, BasedPicker } from "@based/ui/astryx";
import { MAIN_AGENT_ID } from "@based/brain";
import type { Action, Station, StationStatus } from "@based/brain/stations";
import { syncConfig } from "../shell/storage.js";
import { connectStations, type Connection } from "./stations.js";

const agentLabel = (id: string) => id === "chat" ? "Personal chat" : id === MAIN_AGENT_ID ? "Main agent" : id;
/** Was Agenten auf dem Gerät dürfen; was leer ist, fehlt statt „None“. */
function access(s: StationStatus): string[] {
  const lists = ([["Sites", s.origins], ["Apps", s.apps], ["Folders", s.folders], ["Commands", s.commands]] as const)
    .flatMap(([label, list]) => (list.length ? [`${label} · ${list.join(", ")}`] : []));
  return [...(lists.length ? lists : ["No sites, apps, folders or commands"]), `Images to model · ${s.vision ? "Allowed" : "Off"}`];
}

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
  // Noch keins da: nachsehen, wenn das Netz zurückkommt, der Server wechselt oder jemand wieder hierher schaut (Astra, E4-020).
  const [look, again] = useState(0);
  useEffect(() => {
    if (known) return;
    const next = () => again((n) => n + 1);
    addEventListener("online", next);
    addEventListener("focus", next);
    const off = syncConfig.subscribe(next);
    return () => { removeEventListener("online", next); removeEventListener("focus", next); off(); };
  }, [known]);
  useEffect(() => {
    if (known) return;
    const controller = new AbortController();
    connectStations(AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]))
      .then((value) => { if (!controller.signal.aborted) setKnown(!!value?.devices.length); }, () => undefined);
    return () => controller.abort();
  }, [look, known]);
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

const READ_MS = 10_000, ACT_MS = 20_000;
const placeOf = (s: { id: string; origin: string }) => s.id + "\n" + s.origin;

export function Controls({ device, agent, connection }: { device: string; agent: string; connection: Connection }) {
  const [status, update] = useState<StationStatus>();
  const [session, select] = useState("");
  // Bild und private Eingabe gehören zu genau einer Sitzung auf genau einer Seite. Wechselt eines davon, ist die Eingabe
  // weg und das Bild nicht mehr klickbar, damit nichts in einem anderen Browser landet.
  const [frame, render] = useState<{ session: string; at: string; jpeg: string; /** Aufgenommen nach der letzten Aktion? Nur dann stimmt, was man anklickt (Astra, E4-004). */ after: number }>();
  const [typed, setTyped] = useState({ at: "", text: "" });
  const [error, fail] = useState("");
  // Stop geht auch, während anderes läuft: gezählt wird, was noch offen ist.
  const [open, pending] = useState(0);
  // Der letzte Stand ließ sich nicht holen: Die Knöpfe darunter gälten einem Bild von vorhin.
  const [lost, setLost] = useState(false);
  const busy = open > 0 || lost;
  const [revision, refresh] = useState(0);
  const [confirm, ask] = useState(false);
  // Die erste Sitzung wird beim ersten Stand gewählt und bleibt es. Verschwindet sie, springt die Wahl nicht von selbst weiter.
  const selected = status?.sessions.find(s => s.id === session);
  const id = selected?.id, here = selected ? placeOf(selected) : "";
  const entry = typed.at === here ? typed.text : "", type = (text: string) => setTyped({ at: here, text });
  useEffect(() => { setTyped({ at: "", text: "" }); ask(false); }, [here]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const read = (action: Action) => connection.act(device, agent, action, AbortSignal.any([controller.signal, AbortSignal.timeout(READ_MS)]));
        const current = JSON.parse((await read({ op: "status" })).text) as StationStatus;
        if (controller.signal.aborted) return;
        update(current);
        setLost(was => { if (was) fail(""); return false; });
        if (!session && current.sessions[0]) select(current.sessions[0].id);
        const now = current.sessions.find(s => s.id === id);
        if (now) {
          const preview = await read({ op: "preview", session: now.id });
          if (!controller.signal.aborted) render(preview.jpeg ? { session: now.id, at: placeOf(now), jpeg: preview.jpeg, after: revision } : undefined);
        } else render(undefined);
      } catch {
        if (!controller.signal.aborted) { render(undefined); setLost(true); fail("Could not refresh this device. Check its connection and access."); }
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, id ? 1000 : 3500);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [connection, device, agent, session, id, revision]);

  async function act(action: Action) {
    if (busy && action.op !== "stop") return;
    fail(""); pending(n => n + 1);
    try {
      await connection.act(device, agent, { ...action, ...(id ? { session: id } : {}) }, AbortSignal.timeout(ACT_MS));
      // Erst wenn es drüben angekommen ist: sonst wäre die Eingabe nach einem Fehler weg.
      if (action.op === "manualText") setTyped(now => now.at === here && now.text === action.text ? { at: "", text: "" } : now);
    } catch (e) {
      // Ob es drüben ankam, ist offen: nicht von selbst wiederholen, sondern nachsehen lassen (Astra, E4-021).
      fail(e instanceof Error && e.name === "TimeoutError" ? "No answer from this device. Check the preview before you try again." : e instanceof Error ? e.message : "Action failed.");
    } finally { pending(n => n - 1); refresh(n => n + 1); }
  }
  return <>
    {error && <p role="alert" className="t-desc">{error}</p>}
    {!status && !error && <p role="status">Connecting…</p>}
    {status && <p className="t-desc" role="status">{status.stopped ? "Stopped until the station restarts · " : ""}{status.platform}</p>}
    {status && !status.stopped && <>
      {!selected && session && <p className="t-desc" role="status">{status.sessions.length ? "This session ended. Choose another one to go on." : "This session ended."}</p>}
      {(selected || session) && status.sessions.length > 0 && <section className="chat-contexts">
          <BasedPicker label="Session" options={status.sessions.map(s => ({ id: s.id, label: s.id }))} value={selected?.id ?? ""}
            onChange={next => { type(""); render(undefined); select(next); }} />
          {selected && <BasedButton label={selected.manual ? "Resume agent" : "Take over"} disabled={busy} variant="primary"
            onClick={() => void act({ op: selected.manual ? "resume" : "pause" })} />}
        </section>}
      {selected && <>
        <p className="t-desc">{selected.origin} · {selected.manual ? "You have control. Click the preview or use Tab to select a field." : "Agent control"}</p>
        {frame && frame.session === selected.id && <img alt="Live browser preview" draggable={false} src={"data:image/jpeg;base64," + frame.jpeg}
          style={{ width: "100%", cursor: selected.manual ? "crosshair" : "default", borderRadius: "var(--radius-md)" }}
          onClick={e => {
            if (!selected.manual || !e.isTrusted || busy || frame.at !== here || frame.after !== revision) return;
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
      <section aria-label="Agents may use">
        <strong className="t-label">Agents may use</strong>
        {access(status).map(line => <p className="t-desc" key={line}>{line}</p>)}
      </section>
      <section className="chat-contexts">
        {confirm ? <BasedAsk label="Stop until restart" onCancel={() => ask(false)}
          onConfirm={() => { ask(false); render(undefined); void act({ op: "stop" }); }} />
          : <BasedButton variant="danger" label="Stop access" onClick={() => ask(true)} />}
      </section>
    </>}
    {!!status?.history.length && <section aria-label="Recent activity">
      <strong className="t-label">Recent activity</strong>
      {status.history.slice(0, 6).map((row, i) => <p className="t-desc" key={i}>{new Date(row.at).toLocaleTimeString()} · {row.op} · {row.ok ? "Done" : "Failed"}</p>)}
    </section>}
  </>;
}
