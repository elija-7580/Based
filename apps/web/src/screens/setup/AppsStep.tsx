// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schritt „apps“: Claude, Cursor und Codex lesen und ergänzen über den Based MCP dasselbe Gedächtnis. Hier bekommt jede
// App das Recht zu lesen und Memories zu speichern, sonst nichts; mehr erlaubt man in Settings → Based MCP. Ob sie
// verbunden ist, meldet der Server: Er sieht, wann ihr Zugang zum ersten Mal benutzt wurde. Am lokalen Server des Macs
// gibt es keinen eigenen Zugang je App, also auch keine Bestätigung.
import type { MemoryRecord } from "@based/brain";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BrainClient } from "../../brain/client.js";
import { ModelLogo } from "../../connections/ConnectionIcon.js";
import { AI_APP_CLIENTS, macSetup, ownMemoryOff, serverSetup, serverTarget, tokenName, whereToPaste, type AIAppClient } from "../../desktop/aiApps.js";
import { serverCall, startingAccess, type CommandRight, type ServerToken } from "../../desktop/AIAppsSection.js";
import { localServer, PLACES } from "../../desktop/localServer.js";
import { Icon } from "../../icons.js";
import { copyText } from "../../shell/copyText.js";
import { syncConfig } from "../../shell/storage.js";
import type { SetupProps } from "../AiSetup.js";
import { Snippet } from "../settings/parts.js";
import { Connected, SetupFrame, SetupRow } from "./SetupFrame.js";
import { useMacServer } from "./useMacServer.js";

const POLL_MS = 3000;
interface Setup { text: string; copied: boolean; id?: string; name: string; at: number }

export function AppsStep({ client, steps, next, back, skip, onNavigate }: SetupProps) {
  const brain = useMemo(() => new BrainClient(client), [client]);
  const ls = localServer();
  const local = useSyncExternalStore(ls.subscribe, ls.getState);
  const sync = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const target = serverTarget(sync, local.url);
  const url = target?.url, token = target?.token;
  const here = useMacServer(client);
  const mac = !target && here.syncsHere;
  const [tokens, setTokens] = useState<ServerToken[]>([]);
  const [saved, setSaved] = useState<MemoryRecord[]>([]);
  const [made, setMade] = useState<Partial<Record<AIAppClient, Setup>>>({});
  const [open, setOpen] = useState<AIAppClient>();
  const [busy, setBusy] = useState<AIAppClient>();
  const [error, setError] = useState<string>();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (mac) void ls.cliStatus(); }, [ls, mac]);

  // Solange der Schritt offen ist, regelmäßig nachsehen: Ist die App da, und was hat sie sich gemerkt?
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      if (document.visibilityState !== "hidden") {
        if (url && token) await serverCall<{ devices: ServerToken[] }>({ url, token }, "GET", "/devices").then((v) => { if (live) setTokens(v.devices); }, () => undefined);
        await brain.memories().then((m) => { if (live) setSaved(m); }, () => undefined);
      }
      if (live) timer = setTimeout(() => void look(), POLL_MS);
    };
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [url, token, brain]);

  const own = (id: AIAppClient, name: string) => {
    const known = tokens.filter((t) => t.scope === "mcp" && (t.id === made[id]?.id || t.name === name || new RegExp(`^${name} \\d+$`).test(t.name)));
    const used = known.filter((t) => t.lastSeenAt).sort((a, b) => b.lastSeenAt! - a.lastSeenAt!)[0];
    const theirs = saved.filter((m) => m.app !== undefined && (m.app === name || known.some((t) => t.name === m.app)));
    return { used, first: theirs.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0] };
  };

  /** Nur an der Anleitung, die kopiert wurde: Eine späte Antwort setzt keine alte wieder ein (Astra, E14-036). */
  const markCopied = (id: AIAppClient, text: string, copied: boolean) => setMade((m) => (m[id]?.text === text ? { ...m, [id]: { ...m[id], copied } } : m));

  const connect = async (id: AIAppClient) => {
    if (busy) return;
    setError(undefined);
    setBusy(id);
    try {
      let setup: Omit<Setup, "copied">;
      const name = AI_APP_CLIENTS.find((c) => c.id === id)!.name;
      if (target) {
        const old = made[id];
        const { commands } = await serverCall<{ commands: CommandRight[] }>(target, "GET", "/devices/mcp/commands");
        const allowed = startingAccess(commands);
        const { devices } = await serverCall<{ devices: ServerToken[] }>(target, "GET", "/devices");
        // Die App hat den ersten Zugang inzwischen benutzt: Sie ist verbunden und braucht keinen zweiten.
        if (old?.id && devices.find((d) => d.id === old.id)?.lastSeenAt) { if (alive.current) setTokens(devices); return; }
        const label = tokenName(id, devices.map((d) => d.name));
        const r = await serverCall<{ token: string; device?: { id: string } }>(target, "POST", "/devices/mcp", { commands: allowed, name: label });
        if (!r.token?.startsWith("bdm_")) {
          if (r.device?.id) await serverCall(target, "DELETE", `/devices/${encodeURIComponent(r.device.id)}`).catch(() => undefined);
          throw new Error("Update your Based server to connect apps.");
        }
        setup = { text: serverSetup(id, target.url, r.token, local.cli.target ?? PLACES.cliName), name: label, at: Date.now(), ...(r.device?.id ? { id: r.device.id } : {}) };
        // Der Ersatz steht. Erst jetzt geht der alte Zugang weg, und nur, wenn der Server ihn weiter als unbenutzt führt (Astra, E14-011).
        if (old?.id && setup.id) await serverCall<{ devices: ServerToken[] }>(target, "GET", "/devices").then(async (v) => {
          const now = v.devices.find((d) => d.id === old.id);
          if (now && !now.lastSeenAt) await serverCall(target, "DELETE", `/devices/${encodeURIComponent(old.id!)}`);
        }).catch(() => undefined);
      } else {
        if (!ls.getState().cli.installed) await ls.installCli();
        const cli = ls.getState().cli;
        if (!cli.installed) throw new Error(cli.message ?? "Based couldn’t install its command line tool. Try again under Settings, Based MCP.");
        setup = { text: macSetup(id, cli.target ?? PLACES.cliName), name, at: Date.now() };
      }
      if (!alive.current) return;
      setMade((m) => ({ ...m, [id]: { ...setup, copied: false } }));
      setOpen(id);
      const copied = await copyText(setup.text);
      if (alive.current) markCopied(id, setup.text, copied);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally { if (alive.current) setBusy(undefined); }
  };

  return (
    <SetupFrame step="apps" steps={steps} title="One memory for all of them" lead="Claude, Codex and Cursor can read and add to the same memory in Based."
      back={back} leave={{ label: "Skip", onClick: skip }} next={{ label: "Continue", onClick: next }} forward={next}>
      <ul className="tour-points">
        {target || mac ? AI_APP_CLIENTS.map((c) => {
          const { used, first } = own(c.id, c.name), setup = made[c.id], shown = open === c.id && setup;
          // Eine alte Erinnerung sagt nicht, dass die App noch verbunden ist (Astra, E14-020). Am Mac ist eine neue nach dem Einrichten das einzige Zeichen.
          const on = !!used || (!target && !!first && !!setup && (first.createdAt ?? 0) >= setup.at);
          const text = shown && !on ? whereToPaste(c.id, target ? "server" : "mac") : first ? `It saved a memory: “${first.title}”` : used ? "It can look things up here and save what it learns."
            : "It reads your workspace and saves memories. It can’t change your pages.";
          return <SetupRow key={c.id} testID={`setup-app-${c.id}`} mark={<ModelLogo model={c.id} size={20} />} title={c.name} text={mac && !shown && !first ? "It works with Based while this app is open." : text}
            aside={on ? <Connected /> : <BasedButton label={shown ? "New setup" : "Connect"} ariaLabel={shown ? `New setup for ${c.name}` : `Connect ${c.name}`} variant={shown ? "ghost" : "secondary"} busy={busy === c.id} disabled={!!busy} onClick={() => void connect(c.id)} />}>
            {shown && !on ? <>
              <Snippet>{setup.text}</Snippet>
              <span className="tour-actions">
                <BasedButton label={setup.copied ? "Copied" : "Copy"} ariaLabel={`Copy the setup for ${c.name}`} variant="secondary" onClick={() => void copyText(setup.text).then((copied) => markCopied(c.id, setup.text, copied))} />
                <span className="t-desc" role="status">{target ? `Waiting for ${c.name}. This row changes as soon as it asks Based something.` : `Then ask ${c.name}: “What do you know about me in Based?”`}</span>
              </span>
              {ownMemoryOff(c.id) ? <span className="t-desc">{ownMemoryOff(c.id)}</span> : null}
            </> : null}
          </SetupRow>;
        }) : (
          <SetupRow testID="setup-apps-none" mark={<Icon name="sync" size={20} />} title="They need a place to meet" text={here.offered ? "Based runs a small server on this Mac for them. Only this Mac can reach it." : "Apps reach Based through your Mac or your own Based server. Set one up, then come back here."}
            aside={here.offered ? <BasedButton label="Start on this Mac" variant="secondary" busy={here.busy} onClick={() => void here.start()} /> : <BasedButton label="Open Sync & server" variant="secondary" onClick={() => onNavigate({ name: "settings", page: "sync" })} />} />
        )}
        <SetupRow mark={<Icon name="history" size={20} />} title="What happens then" text="Before an app answers, it can look here. Lasting facts it learns go here too, so the next app knows them. You see who saved what under Agents, Memory." />
      </ul>
      {error ?? here.error ? <p className="chat-error t-desc" role="alert">{error ?? here.error}</p> : null}
    </SetupFrame>
  );
}
