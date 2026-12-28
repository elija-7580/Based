// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Browser for agents“ unter Settings → Agents: ein Schalter für den eingebauten Browser am Server (docs/agent-browser.md).
import { agentName, type AgentSnapshot } from "@based/brain";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { AgentBrowserPanel, siteName } from "../chat/AgentBrowserPanel.js";
import { Group, Row } from "../screens/settings/parts.js";
import { changeAgentBrowser, loadAgentBrowser, type AgentBrowserState } from "../shell/agentBrowser.js";
import { syncConfig } from "../shell/storage.js";
import { Switch } from "@astryxdesign/core/Switch";

const INSTALL = "This server has no browser yet. See “Agent browser” in the Based docs: one line in the server’s settings adds it.";

export function AgentBrowserGroup({ agents }: { agents: AgentSnapshot["agents"] | undefined }) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [state, setState] = useState<AgentBrowserState>();
  const [error, setError] = useState("");
  const [watching, watch] = useState<string>();
  const [asking, ask] = useState(false);
  const [done, setDone] = useState("");
  const load = useCallback(() => loadAgentBrowser().then((s) => { setState(s); }, () => undefined), []);
  const key = server ? server.url + server.token : "";
  useEffect(() => { void load(); }, [load, key, watching]);
  if (!state) return null;
  const nameOf = (id: string) => (id === "chat" ? "Chat" : agentName(id, agents ?? []));
  const change = (c: Parameters<typeof changeAgentBrowser>[0], said = "") => {
    setError(""); setDone("");
    void changeAgentBrowser(c).then((s) => { setState(s); setDone(said); }, (e: unknown) => setError(e instanceof Error ? e.message : "Could not change the agent browser."));
  };
  return (
    <Group>
      <Row label="Browser for agents" hint={!state.available ? INSTALL : `Agents open websites on your server, read and click. They ask before anything is sent, bought or deleted, and you do the sign-ins.${state.canChange ? "" : " Only the owner of this server can change this."}`}>
        <Switch label="Browser for agents" isLabelHidden value={state.enabled && state.available} isDisabled={!state.canChange || (!state.available && !state.enabled)} onChange={(enabled) => change({ enabled })} />
      </Row>
      {state.canChange ? state.sessions.map((s) => (
        <Row key={s.agent} label={nameOf(s.agent)} hint={`${s.waiting ? "Waits for you on" : s.manual ? "You are in control of" : "Working on"} ${siteName(s.site)}`}>
          <BasedButton label="Show" ariaLabel={`Show ${nameOf(s.agent)}’s browser`} onClick={() => watch(s.agent)} />
        </Row>
      )) : null}
      {state.enabled && state.available && state.canChange ? (
        <Row label="Website sign-ins" hint="Each agent keeps the sign-ins you did in its browser. They stay on your server.">
          <BasedButton label="Sign out everywhere" onClick={() => ask(true)} />
        </Row>
      ) : null}
      {error ? <p role="alert" className="dialog-error">{error}</p> : null}
      {done ? <p role="status" className="t-desc">{done}</p> : null}
      <BasedConfirm open={asking} title="Sign agents out of all websites?" description="Open pages close. You can sign in again any time." actionLabel="Sign out" onClose={() => ask(false)}
        onConfirm={() => { change({ forget: true }, "Signed out everywhere."); }} />
      {watching ? <AgentBrowserPanel agent={watching} name={nameOf(watching)} onClose={() => watch(undefined)} /> : null}
    </Group>
  );
}
