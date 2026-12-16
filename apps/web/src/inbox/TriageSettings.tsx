// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState, useSyncExternalStore } from "react";
import { BasedButton, BasedConfirm } from "@based/ui/astryx";
import { FilingRules } from "./FilingRules.js";
import { Group, Row } from "../screens/settings/parts.js";
import { syncConfig } from "../shell/storage.js";
import type { ShellState, StoreClient } from "../worker/client.js";

interface Status { available: boolean; enabled: boolean; model: string | null }

export function TriageSettings({ state }: { client: StoreClient; state: ShellState }) {
  const server = useSyncExternalStore(syncConfig.subscribe, syncConfig.get);
  const [current, setCurrent] = useState<{ server: typeof server; status: Status }>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [retry, setRetry] = useState(0);
  const status = current?.server === server ? current?.status : undefined;

  useEffect(() => {
    setConfirm(false);
    setError(false);
    setBusy(false);
    if (!server) return;
    const abort = new AbortController();
    void request(server, abort.signal).then(
      status => { if (!abort.signal.aborted) setCurrent({ server, status }); },
      () => { if (!abort.signal.aborted) setError(true); },
    );
    return () => abort.abort();
  }, [server, retry]);

  async function update(enabled: boolean) {
    if (!server || !status || busy || server !== syncConfig.get()) return;
    setBusy(true);
    try {
      const result = await request(server, AbortSignal.timeout(15_000), { enabled, model: status.model });
      if (server === syncConfig.get()) setCurrent({ server, status: result });
    } catch {
      if (server === syncConfig.get()) setError(true);
    } finally {
      if (server === syncConfig.get()) setBusy(false);
    }
  }

  const label = "Summarize new Inbox captures";
  const hint = !server ? "Connect a Based server in Sync & server to use automatic summaries."
    : error ? "Couldn’t check the server setting. Reload to see whether summaries are enabled."
    : !status ? "Checking the workspace setting…"
    : status.enabled ? `On for this workspace with ${status.model}. Files wait for review unless you enable a rule below. Turning summaries off also removes the rules.`
    : !status.available ? "Off. Configure a project model and background processing on your Based server to enable this."
    : `Off. Use ${status.model} to suggest a category, a summary and filing details for new captures.`;

  return (
    <Group>
      <Row label={label} hint={hint}>
        {error ? <BasedButton label="Reload" onClick={() => setRetry(n => n + 1)} />
          : status?.available || status?.enabled ? (
            <BasedButton label={status.enabled ? "Turn off" : "Turn on"} ariaLabel={status.enabled ? "Turn off capture summaries" : "Turn on capture summaries"}
              busy={busy} disabled={state.status.state === "readonly"} onClick={() => status.enabled ? void update(false) : setConfirm(true)} />
          ) : null}
      </Row>
      {server && status?.enabled && state.status.state !== "readonly" ? <FilingRules target={server} /> : null}
      {confirm && status ? (
        <BasedConfirm open title="Summarize new captures?" actionLabel="Turn on" danger={false} busy={busy}
          description={`For every device in this workspace, your server will send new capture text, filenames, available transcripts and recognized image text to ${status.model}. This may incur model costs. Original files stay out of the model request. Only Inbox suggestions change.`}
          onClose={() => setConfirm(false)} onConfirm={() => update(true)} />
      ) : null}
    </Group>
  );
}

async function request(server: { url: string; token: string }, signal: AbortSignal, change?: { enabled: boolean; model: string | null }): Promise<Status> {
  const response = await fetch(server.url.replace(/\/+$/, "") + "/agents/v1/capture-triage", {
    method: change ? "POST" : "GET", signal, cache: "no-store", redirect: "error",
    headers: { Authorization: "Bearer " + server.token, ...(change ? { "Content-Type": "application/json" } : {}) },
    ...(change ? { body: JSON.stringify(change) } : {}),
  });
  if (!response.ok) throw new Error("Could not read workspace settings.");
  const value = await response.json() as Status;
  if (typeof value?.enabled !== "boolean" || typeof value.available !== "boolean"
    || (value.available && typeof value.model !== "string")) throw new Error("Unsupported workspace settings.");
  return value;
}
