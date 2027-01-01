// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// „Email your main agent“ unter Settings → Agents: die eigene Adresse des Hauptagenten (docs/main-agent.md „Per Mail“).
import { BasedButton, BasedPicker } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Row } from "../screens/settings/parts.js";
import { agentMail, type AgentMail } from "../shell/agentMail.js";
import { copyText } from "../shell/copyText.js";
import { syncConfig } from "../shell/storage.js";

const OFF = "off";

export function AgentMailRow() {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [state, setState] = useState<AgentMail>();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const key = server ? server.url + server.token : "";
  useEffect(() => { void agentMail().then(setState, () => undefined); }, [key]);
  // Ohne Mailkonto gibt es keine Adresse; eingerichtet wird Mail unter Connections.
  if (!state || (!state.choices.length && !state.address)) return null;
  const { address } = state;
  const choose = (id: string) => {
    setError(""); setCopied(false);
    void agentMail(id === OFF ? null : id).then(setState, (e: unknown) => setError(e instanceof Error ? e.message : "Could not change the address."));
  };
  return <>
    <Row label="Email your main agent" hint={address
      ? "Send or forward mail here from an account you connected. It lands in your conversation, and so does the answer."
      : "Give it an address, then forward it mails or write to it from any mail app."}>
      {address ? <BasedButton label={copied ? "Copied" : "Copy"} ariaLabel="Copy address" variant="ghost"
        onClick={() => void copyText(address).then((ok) => ok ? setCopied(true) : setError("Could not copy the address."))} /> : null}
      <BasedPicker label="Address of the main agent" brief value={address ?? OFF} onChange={choose}
        options={[{ id: OFF, label: "Off" }, ...state.choices.map((a) => ({ id: a, label: a }))]} />
    </Row>
    {error ? <p role="alert" className="dialog-error">{error}</p> : null}
  </>;
}
